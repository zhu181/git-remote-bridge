/**
 * Retry policy and backoff — spec chapter 05 §7.
 *
 * Every constant of the policy is fixed by the spec; the transport never invents a delay.
 */

import type { HostProfile } from './profile.js';
import type { HttpRequest, HttpResponse } from './types.js';

/**
 * The retry policy — spec chapter 05 §7.1.
 */
export interface RetryPolicy {
  /** Total attempts, including the first. */
  maxAttempts: number;
  /** First backoff delay in ms. */
  baseDelayMs: number;
  /** Growth factor per attempt. */
  factor: number;
  /** Upper bound on a single computed backoff, in ms. */
  maxDelayMs: number;
  /** Upper bound on a server-directed wait (Retry-After / reset), in ms. */
  maxWaitMs: number;
  /** Upper bound on total time spent sleeping across all retries, in ms. */
  maxTotalDelayMs: number;
  /** Methods eligible for automatic retry. */
  retryMethods: string[];
  /** Retry non-idempotent methods when an Idempotency-Key is present. */
  retryWithIdempotencyKey: boolean;
  /** HTTP status codes that are retried. */
  retryStatusCodes: number[];
  /** Socket/transport error codes that are retried. */
  retryErrorCodes: string[];
}

/**
 * The shipped retry policy — spec chapter 05 §7.1.
 *
 * Four total attempts (one initial plus up to three retries), backoff `500ms, 1000ms, 2000ms`
 * before jitter.
 */
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 4,
  baseDelayMs: 500,
  factor: 2,
  maxDelayMs: 30_000,
  maxWaitMs: 60_000,
  maxTotalDelayMs: 120_000,
  retryMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'],
  retryWithIdempotencyKey: true,
  retryStatusCodes: [408, 425, 429, 500, 502, 503, 504],
  retryErrorCodes: [
    'ECONNRESET',
    'ECONNREFUSED',
    'EPIPE',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_SOCKET',
  ],
};

/**
 * Whether a method may be retried — spec chapter 05 §7.3 and §7.5.
 *
 * A method in `retryMethods` is eligible; `POST`/`PATCH` become eligible when the request
 * carries an idempotency key and the policy allows it.
 */
export function isMethodEligible(
  request: HttpRequest,
  policy: RetryPolicy,
  profile?: HostProfile,
): boolean {
  if (policy.retryMethods.includes(request.method)) return true;
  if (!policy.retryWithIdempotencyKey || request.idempotencyKey === undefined) return false;
  // Without a profile (legacy unit-level check), preserve the historical policy-only rule.
  if (profile !== undefined && profile.idempotencyHeader === undefined) return false;
  return true;
}

/**
 * Whether a status is retried — spec chapter 05 §7.1 and §7.3.
 */
export function isRetriableStatus(status: number, policy: RetryPolicy): boolean {
  // These statuses carry non-retryable semantics even if a caller widens the policy.
  if (RETRY_BLOCKED_STATUSES.includes(status)) return false;
  return policy.retryStatusCodes.includes(status);
}

/** Statuses that are never automatically retried, even with a server-provided wait. */
export const RETRY_BLOCKED_STATUSES: readonly number[] = [409, 410, 412, 413, 418, 423, 555];

/**
 * Whether a socket failure is retried — spec chapter 05 §7.3.
 */
export function isRetriableSocketError(code: string | undefined, policy: RetryPolicy): boolean {
  if (code === undefined) return false;
  return policy.retryErrorCodes.includes(code);
}

/**
 * The jittered exponential backoff — spec chapter 05 §7.2.
 *
 * Full jitter (AWS-style) on the *n*-th retry (`n` is 1 for the first retry):
 *
 * ```
 * base  = min(maxDelayMs, baseDelayMs * factor^(n-1))
 * delay = random(0, base)
 * ```
 */
export function computeDelay(policy: RetryPolicy, retryNumber: number, rng: () => number): number {
  const base = Math.min(policy.maxDelayMs, policy.baseDelayMs * policy.factor ** (retryNumber - 1));
  const delay = rng() * base;
  return Math.min(base, Math.max(0, delay));
}

/**
 * Parse a `Retry-After` header — spec chapter 05 §7.6.
 *
 * An integer number of seconds becomes milliseconds; an HTTP-date becomes the difference to
 * `nowMs`, floored at 0. Anything else is ignored.
 */
export function parseRetryAfter(value: string | undefined, nowMs: number): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - nowMs);
}

/** Where a server-directed wait came from — spec chapter 05 §7.4. */
export type ServerWaitSource = 'retry-after' | 'reset' | 'reset-time';

/** A server-directed wait — spec chapter 05 §7.4. */
export interface ServerWait {
  /** The wait, capped at `maxWaitMs`. */
  waitMs: number;
  /** The wait the host asked for, uncapped. */
  instructionMs: number;
  source: ServerWaitSource;
}

/**
 * Compute the server-directed wait of a response — spec chapter 05 §7.4.
 *
 * The precedence is `Retry-After`, then the host's `reset` header, then its `resetTime` header.
 * Returns `undefined` when the host gave no usable hint.
 *
 * The `reset` headers are only honoured for a rate-limit failure (`rateLimited` is true): a
 * host that reports its window on every response would otherwise make every retriable response
 * wait for the next window.
 */
export function computeServerWait(
  response: HttpResponse,
  profile: HostProfile,
  nowMs: number,
  policy: RetryPolicy,
  rateLimited = true,
): ServerWait | undefined {
  const names = profile.rateLimitHeaders;

  if (names.retryAfter !== undefined) {
    const retryAfter = headerValue(response.headers, names.retryAfter);
    const parsed = parseRetryAfter(retryAfter, nowMs);
    if (parsed !== undefined) {
      return {
        waitMs: Math.min(parsed, policy.maxWaitMs),
        instructionMs: parsed,
        source: 'retry-after',
      };
    }
  }

  if (rateLimited && names.reset !== undefined) {
    const reset = numberHeader(response.headers, names.reset);
    if (reset !== undefined) {
      const instructionMs = Math.max(0, reset * 1000 - nowMs);
      return {
        waitMs: Math.min(instructionMs, policy.maxWaitMs),
        instructionMs,
        source: 'reset',
      };
    }
  }

  if (rateLimited && names.resetTime !== undefined) {
    const resetTime = headerValue(response.headers, names.resetTime);
    if (resetTime !== undefined) {
      const at = Date.parse(resetTime);
      if (!Number.isNaN(at)) {
        const instructionMs = Math.max(0, at - nowMs);
        return {
          waitMs: Math.min(instructionMs, policy.maxWaitMs),
          instructionMs,
          source: 'reset-time',
        };
      }
    }
  }

  return undefined;
}

/** Read a header, case-insensitively. */
function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Read a numeric header, case-insensitively. */
function numberHeader(headers: Record<string, string>, name: string): number | undefined {
  const raw = headerValue(headers, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}
