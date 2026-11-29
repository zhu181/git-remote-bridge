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
 * - R1 — a GitHub 404 for a hidden private repository is `NotFoundError`, not
 *   `PermissionError`.
 * - R2 — a 403 that carries rate-limit signals is `RateLimitError`, even if the body also says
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

  const status = input.status;

  if (status === 401) {
    return new AuthError(authMessage(input.host), base);
  }

  if (status === 403) {
    if (hasRateLimitSignal(input)) {
      return new RateLimitError(rateLimitMessage(input.host, input.retryAfterMs), {
        ...base,
        retryAfterMs: input.retryAfterMs,
        details: { ...requestIdDetails, ...rateLimitDetails(input.rateLimit) },
      });
    }
    return new PermissionError(permissionMessage(input.host, undefined, input.operation), {
      ...base,
      ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
    });
  }

  if (status === 404) {
    return new NotFoundError(notFoundMessage('resource', input.path), {
      ...base,
      ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
    });
  }

  if (status === 409) {
    return new ConflictError(conflictMessage(), {
      ...base,
      ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
    });
  }

  if (status === 400 || status === 422) {
    const fields = validationFields(input.host, input.body);
    return new ValidationError(validationMessage(input.operation, firstFieldMessage(fields)), {
      ...base,
      details: { ...requestIdDetails, ...(fields !== undefined ? { fields } : {}) },
    });
  }

  if (status === 429) {
    return new RateLimitError(rateLimitMessage(input.host, input.retryAfterMs), {
      ...base,
      retryAfterMs: input.retryAfterMs,
      details: { ...requestIdDetails, ...rateLimitDetails(input.rateLimit) },
    });
  }

  if (status >= 500) {
    const attempts = input.attempts ?? 1;
    return new HostUnavailableError(hostUnavailableMessage(input.host, status, attempts), {
      ...base,
      details: { ...requestIdDetails, attempts },
    });
  }

  // Every other status — other 4xx, and a 2xx whose body could not be classified (R4).
  return new UpstreamError(upstreamMessage(input.host, status), {
    ...base,
    ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
  });
}

/**
 * Whether a 403 carries rate-limit signals — spec chapter 09 §5 (R3), chapter 05 §8.2.
 *
 * The rule is host-agnostic and body-driven: GitHub's secondary-rate-limit body, GitLab's
 * abuse-detection `Retry later` body, and an exhausted quota with a wait instruction all mean
 * "rate limited". Every other 403 is a permission failure.
 */
function hasRateLimitSignal(input: HostErrorInput): boolean {
  const message = hostMessage(input.body);
  if (message !== undefined) {
    if (/secondary rate limit/i.test(message)) return true;
    if (/rate limit/i.test(message)) return true;
    if (/retry later/i.test(message)) return true;
    if (/429/.test(message)) return true;
    if (/abuse detection/i.test(message)) return true;
  }
  // A wait instruction together with an exhausted quota is a rate limit.
  if (input.retryAfterMs !== undefined && input.rateLimit?.remaining === 0) return true;
  if (input.rateLimit?.exhausted === true) return true;
  return false;
}

/**
 * The host-native error identifier — spec chapter 09 §4.6.
 *
 * GitHub: `body.message` when it looks like a code, otherwise `body.code`. GitLab: `body.error`, falling
 * back to `body.message` — the host code of a GitLab error body is its `message`.
 */
export function extractHostCode(host: HostId, body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  if (host === 'gitlab') {
    const error = body['error'];
    if (typeof error === 'string') return error;
    if (typeof error === 'number') return String(error);
    const message = body['message'];
    if (typeof message === 'string' && message.length > 0) return message;
    return undefined;
  }
  const message = body['message'];
  if (typeof message === 'string' && looksLikeCode(message)) return message;
  if (typeof message === 'number') return String(message);
  const code = body['code'];
  if (typeof code === 'string') return code;
  if (typeof code === 'number') return String(code);
  return undefined;
}

/**
 * The human message of a host error body, used for the rate-limit signal checks.
 */
function hostMessage(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const message = body['message'];
  if (typeof message === 'string') return message;
  const description = body['error_description'];
  if (typeof description === 'string') return description;
  const error = body['error'];
  if (typeof error === 'string') return error;
  return undefined;
}

/**
 * Whether a GitHub message looks like a machine-readable code — spec chapter 09 §4.6.
 *
 * GitHub uses short, code-like phrases ('Not Found', 'Bad credentials', 'Resource not accessible
 * by integration') rather than prose sentences.
 */
function looksLikeCode(message: string): boolean {
  if (message.length > 120) return false;
  if (message.includes('\n')) return false;
  if (/^You (have|are|exceeded|don't)/i.test(message)) return false;
  return true;
}

/**
 * The client-safe validation fields of a host error payload — spec chapter 09 R5.
 *
 * GitHub: `errors[].field` + `errors[].message`. GitLab: `error_description` / `message[].field`.
 */
export function validationFields(host: HostId, body: unknown): Record<string, string> | undefined {
  if (!isRecord(body)) return undefined;
  const fields: Record<string, string> = {};

  if (host === 'github') {
    const errors = body['errors'];
    if (Array.isArray(errors)) {
      for (const entry of errors) {
        if (!isRecord(entry)) continue;
        const message = entry['message'];
        if (typeof message !== 'string') continue;
        const field = typeof entry['field'] === 'string' ? entry['field'] : 'request';
        fields[field] = message;
      }
    }
    if (Object.keys(fields).length === 0) {
      const message = body['message'];
      if (typeof message === 'string') fields['request'] = message;
    }
  } else {
    const message = body['message'];
    if (isRecord(message)) {
      for (const [field, value] of Object.entries(message)) {
        if (Array.isArray(value)) {
          fields[field] = value.filter((entry) => typeof entry === 'string').join('; ');
        } else if (typeof value === 'string') {
          fields[field] = value;
        }
      }
    } else if (typeof message === 'string') {
      fields['request'] = message;
    }
    if (Object.keys(fields).length === 0) {
      const description = body['error_description'];
      if (typeof description === 'string') fields['request'] = description;
    }
  }

  return Object.keys(fields).length > 0 ? fields : undefined;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
