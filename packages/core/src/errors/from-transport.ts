/**
 * The single translation point from a transport failure to a canonical class — spec chapter 09
 * §4.3. It replaces the provisional table of `05-transport.md` §8.3, which this section
 * supersedes.
 *
 * The mapping table lives in exactly one file, this one (`05-transport.md` §8.3).
 */

import {
  AuthError,
  ConflictError,
  HostUnavailableError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  TimeoutError,
  UpstreamError,
  ValidationError,
} from './classes.js';
import { type BridgeError, type ErrorContext, type RateLimitState } from './base.js';
import { fromHostError } from './from-host.js';
import type { HostId } from '../model/index.js';
import {
  authMessage,
  conflictMessage,
  hostUnavailableMessage,
  networkMessage,
  permissionMessage,
  rateLimitMessage,
  timeoutMessage,
  upstreamMessage,
  validationMessage,
} from './messages.js';

/**
 * The transport-level failure kinds — spec chapter 05 §8.1.
 *
 * Mirrored structurally so that this slice does not depend on the transport package; a real
 * `TransportError` is assignable to {@link TransportErrorLike}.
 */
export type TransportErrorKind =
  | 'auth'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'validation'
  | 'rate-limit'
  | 'server'
  | 'network'
  | 'timeout'
  | 'malformed'
  | 'unknown';

/** The structural shape of a transport failure used by this translation. */
export interface TransportErrorLike {
  readonly kind: TransportErrorKind;
  /** The HTTP method the adapter used, when the failure came from a request. */
  readonly method?: string | undefined;
  /** The redacted URL, used as the request path in the translated error. */
  readonly url?: string | undefined;
  /** The HTTP status the host answered with, when there was a response. */
  readonly status?: number | undefined;
  /** The host-native error identifier, e.g. 'Not Found'. */
  readonly code?: string | undefined;
  /** The socket error code for socket failures, e.g. 'ECONNRESET'. */
  readonly socketCode?: string | undefined;
  /** How many transport attempts were made. */
  readonly attempts?: number | undefined;
  /** The wait instruction the host gave, in milliseconds. */
  readonly retryAfterMs?: number | undefined;
  /** The rate-limit state observed for the request. */
  readonly rateLimit?: RateLimitState | undefined;
  /** The parsed host error body, already redacted. */
  readonly body?: unknown;
  /** The raw body text, truncated to 2048 characters. */
  readonly raw?: string | undefined;
  /** The per-request timeout, for client-side timeouts. */
  readonly timeoutMs?: number | undefined;
  /** The host's request id, when the host sent one. */
  readonly requestId?: string | undefined;
}

/** The context every translated failure carries. */
export interface TransportErrorContext {
  /** The host the request was sent to. */
  host: HostId;
  /** The remote that was in effect. */
  remote?: string | undefined;
  /** The Provider operation that was running. */
  operation?: string | undefined;
}

/** The default per-request timeout of the transport — spec chapter 05 §10.1. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * The kinds that a host *response* produced, as opposed to a structural failure.
 *
 * A response that arrived and then failed is translated by {@link fromHostError} — chapter 09
 * §5's table lives in exactly one place, so the 403-by-body rule of R2/R3 and the host request
 * id of chapter 08 §8.1 apply whether the adapter sees the response itself or the transport
 * threw it. The remaining kinds (`network`, `timeout`, `malformed`, `unknown`) have no response
 * to hand to that table, so they stay here.
 */
export const RESPONSE_KINDS: ReadonlySet<TransportErrorKind> = new Set<TransportErrorKind>([
  'auth',
  'forbidden',
  'not-found',
  'conflict',
  'validation',
  'rate-limit',
  'server',
]);

/**
 * The mapping table of spec chapter 09 §4.3 / `05-transport.md` §8.3.
 *
 * The kinds are listed here so that the table is machine-checkable; the implementation below
 * follows it row for row.
 */
export const TRANSPORT_KIND_TO_CLASS: Readonly<Record<TransportErrorKind, string>> = {
  auth: 'AuthError',
  forbidden: 'PermissionError',
  'not-found': 'NotFoundError',
  validation: 'ValidationError',
  conflict: 'ConflictError',
  'rate-limit': 'RateLimitError',
  server: 'HostUnavailableError',
  network: 'NetworkError',
  timeout: 'TimeoutError',
  malformed: 'UpstreamError',
  unknown: 'UpstreamError',
};

/**
 * Translate a transport failure into the canonical class — spec chapter 09 §4.3.
 */
export function fromTransportError(
  err: TransportErrorLike,
  context: TransportErrorContext,
): BridgeError {
  // A response that arrived and failed carries everything chapter 09 §4.4 needs, so the
  // host-failure table does the translation — one table, whichever side of the throw sees it.
  if (err.status !== undefined && RESPONSE_KINDS.has(err.kind)) {
    return fromHostError({
      host: context.host,
      status: err.status,
      method: err.method ?? 'GET',
      path: err.url ?? '',
      ...(err.body === undefined ? {} : { body: err.body }),
      ...(err.raw === undefined ? {} : { rawText: err.raw }),
      requestId: err.requestId,
      retryAfterMs: err.retryAfterMs,
      rateLimit: err.rateLimit,
      operation: context.operation,
      remote: context.remote,
      attempts: err.attempts ?? 1,
    });
  }

  const requestIdDetails =
    err.requestId !== undefined ? { hostRequestId: err.requestId } : undefined;
  const base: ErrorContext = {
    host: context.host,
    remote: context.remote,
    operation: context.operation,
    status: err.status,
    hostCode: err.code,
    raw: err.raw ?? err.body,
  };

  switch (err.kind) {
    case 'auth': {
      return new AuthError(authMessage(context.host), {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    case 'forbidden': {
      return new PermissionError(permissionMessage(context.host, undefined, context.operation), {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    case 'not-found': {
      return new NotFoundError(`not found on ${context.host}`, {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    case 'validation': {
      return new ValidationError(validationMessage(context.operation), {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    case 'conflict': {
      return new ConflictError(conflictMessage(), {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    case 'rate-limit': {
      const details = rateLimitDetails(err.rateLimit);
      return new RateLimitError(rateLimitMessage(context.host, err.retryAfterMs), {
        ...base,
        retryAfterMs: err.retryAfterMs,
        details: { ...requestIdDetails, ...details },
      });
    }
    case 'server': {
      const attempts = err.attempts ?? 1;
      return new HostUnavailableError(hostUnavailableMessage(context.host, err.status, attempts), {
        ...base,
        details: { attempts },
      });
    }
    case 'network': {
      const socketCode = err.socketCode ?? err.code;
      return new NetworkError(networkMessage(context.host, socketCode), {
        ...base,
        hostCode: undefined,
        details: {
          ...requestIdDetails,
          ...(socketCode !== undefined ? { code: socketCode } : {}),
        },
      });
    }
    case 'timeout': {
      const timeoutMs = err.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      return new TimeoutError(timeoutMessage(context.host, timeoutMs), {
        ...base,
        details: { ...requestIdDetails, timeoutMs },
      });
    }
    case 'malformed':
    case 'unknown': {
      return new UpstreamError(upstreamMessage(context.host, err.status), {
        ...base,
        ...(requestIdDetails === undefined ? {} : { details: requestIdDetails }),
      });
    }
    default: {
      const exhaustive: never = err.kind;
      throw new Error(`unhandled transport error kind: ${String(exhaustive)}`);
    }
  }
}

/** The client-safe rate-limit detail of a rate-limited failure — spec chapter 09 §3.4. */
function rateLimitDetails(rateLimit: RateLimitState | undefined) {
  const details: { limit?: number; remaining?: number; resetAt?: string } = {};
  if (!rateLimit) return details;
  if (rateLimit.limit !== undefined) details.limit = rateLimit.limit;
  if (rateLimit.remaining !== undefined) details.remaining = rateLimit.remaining;
  if (rateLimit.resetAt !== undefined) details.resetAt = new Date(rateLimit.resetAt).toISOString();
  return details;
}
