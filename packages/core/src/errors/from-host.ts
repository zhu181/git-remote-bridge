/**
 * The translation from a host response to a canonical class — spec chapter 09 §4.4 and §5.
 *
 * Adapters call this when the host's body carries more than the status does. `status` alone is
 * sufficient for most rows of the §5 table; the body is consulted only where the table says so.
 */

import {
  AuthError,
  ConflictError,
  HostUnavailableError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  UpstreamError,
  ValidationError,
} from './classes.js';
import { type BridgeError, type ErrorContext, type RateLimitState } from './base.js';
import type { HostId } from '../model/index.js';
import {
  hasHostRateLimitMessage,
  hostErrorCode,
  hostStatusCategory,
  hostValidationFields,
} from './host-error-profiles.js';
import {
  authMessage,
  conflictMessage,
  hostUnavailableMessage,
  notFoundMessage,
  permissionMessage,
  rateLimitMessage,
  upstreamMessage,
  validationMessage,
} from './messages.js';

/** The input an adapter hands to {@link fromHostError} — spec chapter 09 §4.4. */
export interface HostErrorInput {
  host: HostId;
  status: number;
  method: string;
  path: string;
  /** Parsed host error payload, if any. */
  body?: unknown;
  /** Raw body text (redacted, truncated). */
  rawText?: string;
  requestId?: string | undefined;
  /** The wait instruction the host gave, in milliseconds. */
  retryAfterMs?: number | undefined;
  /** The rate-limit state observed for the request. */
  rateLimit?: RateLimitState | undefined;
  operation?: string | undefined;
  remote?: string | undefined;
  /** How many transport attempts were made, when the adapter knows. */
  attempts?: number | undefined;
}

/**
 * Translate a host response into the canonical class — spec chapter 09 §5.
 *
 * The rules that resolve the ambiguous cases are the spec's R1–R5:
 *
 * - R1 — a hidden private repository answers 404 on GitHub; keeping it `NotFoundError` avoids
 *   leaking whether the repository exists.
 * - R2 — a 403 carrying rate-limit signals is a `RateLimitError` even when the body says
 *   "forbidden".
 * - R3 — A 403 is classified by its body, on both hosts. GitLab normally signals a rate
 *   limit with `429`, but its abuse-detection mechanism answers 403 with a `Retry later` body;
 *   such a 403 is a `RateLimitError`. Every other 403 is a `PermissionError`.
 * - R4 — a 2xx response whose body fails to parse where JSON was required is `UpstreamError`.
 * - R5 — `ValidationError.details.fields` is populated from the host's validation payload.
 */
export function fromHostError(input: HostErrorInput): BridgeError {
  const hostCode = extractHostCode(input.host, input.body);
  // `raw` is the payload as received — the bytes, when the caller has them. The parsed body is
  // for classification only (`extractHostCode`, R3/R5), so `body` never becomes `raw`.
  const raw = input.rawText ?? input.body;
  const base: ErrorContext = {
    host: input.host,
    remote: input.remote,
    operation: input.operation,
    status: input.status,
    hostCode,
    raw,
  };

  // The host's request id travels in the error details — spec chapter 08 §8.1 (`details.hostRequestId`).
  const requestIdDetails =
    input.requestId !== undefined ? { hostRequestId: input.requestId } : undefined;
  const withRequestId = requestIdDetails === undefined ? {} : { details: requestIdDetails };

  const status = input.status;

  switch (hostStatusCategory(input.host, status)) {
    case 'auth':
      return new AuthError(authMessage(input.host), { ...base, ...withRequestId });
    case 'permission':
      if (hasRateLimitSignal(input)) {
        return new RateLimitError(rateLimitMessage(input.host, input.retryAfterMs), {
          ...base,
          retryAfterMs: input.retryAfterMs,
          details: { ...requestIdDetails, ...rateLimitDetails(input.rateLimit) },
        });
      }
      return new PermissionError(permissionMessage(input.host, undefined, input.operation), {
        ...base,
        ...withRequestId,
      });
    case 'not-found':
      return new NotFoundError(notFoundMessage('resource', input.path), {
        ...base,
        ...withRequestId,
      });
    case 'conflict':
      return new ConflictError(conflictMessage(), { ...base, ...withRequestId });
    case 'validation': {
      const fields = validationFields(input.host, input.body);
      return new ValidationError(validationMessage(input.operation, firstFieldMessage(fields)), {
        ...base,
        details: { ...requestIdDetails, ...(fields !== undefined ? { fields } : {}) },
      });
    }
    case 'rate-limit':
      return new RateLimitError(rateLimitMessage(input.host, input.retryAfterMs), {
        ...base,
        retryAfterMs: input.retryAfterMs,
        details: { ...requestIdDetails, ...rateLimitDetails(input.rateLimit) },
      });
    case 'host-unavailable': {
      const attempts = input.attempts ?? 1;
      return new HostUnavailableError(hostUnavailableMessage(input.host, status, attempts), {
        ...base,
        details: { ...requestIdDetails, attempts },
      });
    }
    case 'upstream':
      // Every other status — other 4xx, and a 2xx whose body could not be classified (R4).
      return new UpstreamError(upstreamMessage(input.host, status), {
        ...base,
        ...withRequestId,
      });
  }
}

/**
 * Whether a 403 carries rate-limit signals — spec chapter 09 §5 (R3), chapter 05 §8.2.
 *
 * The rule is profile-driven and body-driven: GitHub's secondary-rate-limit body, GitLab's
 * abuse-detection `Retry later` body, Forgejo's typed quota errors and an exhausted quota with a
 * wait instruction all mean "rate limited". Every other 403 is a permission failure.
 */
function hasRateLimitSignal(input: HostErrorInput): boolean {
  if (hasHostRateLimitMessage(input.host, input.body)) return true;
  // A wait instruction together with an exhausted quota is a rate limit.
  if (input.retryAfterMs !== undefined && input.rateLimit?.remaining === 0) return true;
  if (input.rateLimit?.exhausted === true) return true;
  return false;
}

/**
 * The host-native error identifier — spec chapter 09 §4.6.
 *
 * Host-specific extraction lives in the host error profile table.
 */
export function extractHostCode(host: HostId, body: unknown): string | undefined {
  return hostErrorCode(host, body);
}

/**
 * The client-safe validation fields of a host error payload — spec chapter 09 R5.
 *
 * Host-specific extraction lives in the host error profile table.
 */
export function validationFields(host: HostId, body: unknown): Record<string, string> | undefined {
  return hostValidationFields(host, body);
}

/** The client-safe rate-limit detail — spec chapter 09 §3.4. */
function rateLimitDetails(rateLimit: RateLimitState | undefined) {
  const details: { limit?: number; remaining?: number; resetAt?: string } = {};
  if (!rateLimit) return details;
  if (rateLimit.limit !== undefined) details.limit = rateLimit.limit;
  if (rateLimit.remaining !== undefined) details.remaining = rateLimit.remaining;
  if (rateLimit.resetAt !== undefined) details.resetAt = new Date(rateLimit.resetAt).toISOString();
  return details;
}

/** The first field message of a validation detail, for the error message. */
function firstFieldMessage(fields: Record<string, string> | undefined): string | undefined {
  if (!fields) return undefined;
  const first = Object.values(fields)[0];
  return first;
}
