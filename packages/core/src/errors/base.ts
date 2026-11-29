/**
 * Base types of the error taxonomy — spec chapter 09 §2.
 *
 * The taxonomy is a closed set of typed errors. Every failure a client can observe is one of the
 * twenty classes in `classes.ts`; surfaces map a class to a CLI exit code or an HTTP status but
 * never reinterpret it (spec chapter 09 §1, invariants I1–I7).
 */

import type { HostId } from '../model/index.js';

/**
 * Host identifiers.
 *
 * The canonical declaration lives in the model slice (spec chapter 02 §2.1) and is imported here —
 * never re-declared, so that the two can never drift apart.
 */
export type { HostId };

/**
 * Capability identifier.
 *
 * The closed union of capability ids is owned by the provider slice (spec chapter 04 §5). The
 * taxonomy only carries the identifier of the capability that is missing, so it is kept opaque
 * here rather than duplicated.
 */
export type CapabilityId = string;

/**
 * Rate-limit state as reported by the host — spec chapter 05 §6.1.
 *
 * This declaration is the single canonical one for the whole package: the transport slice imports
 * it from here instead of re-declaring it, so the two can never drift apart. (Chapter 05 §6 names
 * the transport module as the owner; the dependency direction of the slices — transport depends on
 * errors — forbids the reverse edge, and a second declaration would be a drift hazard.)
 */
export interface RateLimitState {
  host?: HostId | undefined;
  /** Quota for the current window; undefined when the host did not report one. */
  limit?: number | undefined;
  /** Requests left in the current window. */
  remaining?: number | undefined;
  /** Epoch ms at which the window resets. */
  resetAt?: number | undefined;
  /** Requests used in the current window (GitHub reports this). */
  used?: number | undefined;
  /** Which quota the numbers refer to, e.g. 'core', 'search'. */
  resource?: string | undefined;
  /** True when the host reports the quota is exhausted. */
  exhausted?: boolean | undefined;
  /** When the state was last refreshed (epoch ms). */
  observedAt?: number | undefined;
}

/**
 * The `code` of every class. The union is closed; adding a class is a breaking change to it
 * (spec chapter 09 §2.1).
 */
export type ErrorCode =
  // operation-time
  | 'not_found'
  | 'auth_failed'
  | 'permission_denied'
  | 'rate_limited'
  | 'invalid_input'
  | 'unsupported_capability'
  | 'host_unavailable'
  | 'network_error'
  | 'timeout'
  | 'conflict'
  | 'upstream_error'
  | 'internal_error'
  // addressing / configuration
  | 'config_not_found'
  | 'config_invalid'
  | 'remote_not_found'
  | 'remote_ambiguous'
  | 'credential_not_found'
  | 'credential_host_mismatch'
  | 'repo_ref_invalid'
  | 'repo_host_mismatch';

/**
 * The context a failure happened in — spec chapter 09 §2.2.
 *
 * `D` is the class-specific `details` shape; it defaults to the open shape.
 */
export interface ErrorContext<D extends Record<string, unknown> = Record<string, unknown>> {
  /** The host the failure happened on. Absent for failures raised before a request was made. */
  host?: HostId | undefined;
  /** The remote that was in effect. Absent only for config-level failures. */
  remote?: string | undefined;
  /** Provider operation id, e.g. 'pullRequests.merge'. Absent for config-level failures. */
  operation?: string | undefined;
  /** HTTP status returned by the host. Absent when no response was received. */
  status?: number | undefined;
  /** Host-native error identifier, e.g. GitHub 'Not Found', GitLab 'invalid_request'. */
  hostCode?: string | undefined;
  /** Redacted host error payload. Absent when the host sent no parseable body. */
  raw?: unknown;
  /** Client-safe structured detail (never secrets). */
  details?: D | undefined;
  /**
   * Milliseconds the host asked us to wait. Only meaningful for 'rate_limited'
   * (spec chapter 09 §2.2, §3.4).
   */
  retryAfterMs?: number | undefined;
}

/**
 * The wire shape of a failure — spec chapter 09 §9.1.
 *
 * Optional fields are omitted, never emitted as `null` (W2).
 */
export interface ErrorPayload {
  /** Stable machine-readable code. Always present. */
  code: ErrorCode;
  /** The TypeScript class name, for humans reading logs. Always present. */
  class: string;
  /** Human message, already interpolated. Always present. */
  message: string;
  /** Host the failure happened on. Absent for pre-request failures. */
  host?: HostId | undefined;
  /** Remote name. Absent for config-level failures. */
  remote?: string | undefined;
  /** Provider operation id. Absent for config-level failures. */
  operation?: string | undefined;
  /** HTTP status the host returned. Absent when no response was received. */
  status?: number | undefined;
  /** Host-native error identifier. Absent when the host sent none. */
  hostCode?: string | undefined;
  /** True when retrying the same request could plausibly succeed. Always present. */
  retryable: boolean;
  /** Milliseconds to wait before retrying. Present only on 'rate_limited' when the host said. */
  retryAfterMs?: number | undefined;
  /** Redacted host error payload. Present only when the host sent a body. */
  raw?: unknown;
  /** Client-safe structured detail. Present only when the class has some. */
  details?: Record<string, unknown> | undefined;
  /** The missing capability. Present only on 'unsupported_capability'. */
  capability?: CapabilityId | undefined;
  /** Why the capability is missing. Present only on 'unsupported_capability'. */
  capabilityReason?: CapabilityUnsupportedReason | undefined;
  /** Where the limitation applies. Present only on 'unsupported_capability'. */
  capabilityScope?: CapabilityScope | undefined;
}

/** The wire envelope — spec chapter 09 §9.2. */
export interface ErrorEnvelope {
  error: ErrorPayload;
}

/** Why a capability is missing — spec chapter 09 §3.6. */
export type CapabilityUnsupportedReason = 'unsupported' | 'disabled' | 'field';

/** Where a capability limitation applies — spec chapter 09 §3.6. */
export type CapabilityScope = 'host' | 'repository';

/**
 * The base class of every error the bridge raises — spec chapter 09 §2.2.
 *
 * `D` is the class-specific `details` shape.
 */
export abstract class BridgeError<
  D extends Record<string, unknown> = Record<string, unknown>,
> extends Error {
  /** Stable machine-readable code. */
  abstract readonly code: ErrorCode;
  /** True when retrying the same request could plausibly succeed. Never absent. */
  abstract readonly retryable: boolean;
  /** Milliseconds the host asked us to wait, when it said. Only set on 'rate_limited'. */
  readonly retryAfterMs?: number | undefined;
  readonly host?: HostId | undefined;
  readonly remote?: string | undefined;
  readonly operation?: string | undefined;
  readonly status?: number | undefined;
  readonly hostCode?: string | undefined;
  readonly raw?: unknown;
  readonly details?: D | undefined;
  /** Convenience for CLI/SDK: a human hint line, or undefined. */
  hint?: string | undefined;

  constructor(message: string, context?: ErrorContext<D>) {
    super(message);
    this.name = new.target.name;
    if (context) {
      if (context.host !== undefined) this.host = context.host;
      if (context.remote !== undefined) this.remote = context.remote;
      if (context.operation !== undefined) this.operation = context.operation;
      if (context.status !== undefined) this.status = context.status;
      if (context.hostCode !== undefined) this.hostCode = context.hostCode;
      if (context.raw !== undefined) this.raw = context.raw;
      if (context.details !== undefined) this.details = context.details;
      if (context.retryAfterMs !== undefined) this.retryAfterMs = context.retryAfterMs;
    }
  }

  /** The wire shape (spec chapter 09 §9). */
  toPayload(): ErrorPayload {
    const payload: ErrorPayload = {
      code: this.code,
      class: this.constructor.name,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.host !== undefined) payload.host = this.host;
    if (this.remote !== undefined) payload.remote = this.remote;
    if (this.operation !== undefined) payload.operation = this.operation;
    if (this.status !== undefined) payload.status = this.status;
    if (this.hostCode !== undefined) payload.hostCode = this.hostCode;
    if (this.retryAfterMs !== undefined) payload.retryAfterMs = this.retryAfterMs;
    if (this.raw !== undefined) payload.raw = this.raw;
    if (this.details !== undefined) payload.details = this.details;
    return payload;
  }
}

/** A safe message for a foreign throwable. */
function describeUnknown(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err === null || err === undefined) return '';
  try {
    return JSON.stringify(err) ?? '';
  } catch {
    return '';
  }
}

/** True when `err` is one of the bridge's own errors. */
export function isBridgeError(err: unknown): err is BridgeError {
  return err instanceof BridgeError;
}

/**
 * The envelope for any throwable — spec chapter 09 §9.4.
 *
 * A foreign exception never leaks: it is reported as an `internal_error` payload.
 */
export function toErrorPayload(err: unknown): ErrorEnvelope {
  if (isBridgeError(err)) {
    return { error: err.toPayload() };
  }
  const message = err instanceof Error ? err.message : describeUnknown(err);
  return {
    error: {
      code: 'internal_error',
      class: 'Error',
      message: message,
      retryable: false,
    },
  };
}
