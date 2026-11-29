/**
 * The error class catalogue — spec chapter 09 §3.
 *
 * Twenty classes in two families: operation-time (§3.1–§3.12) and addressing/configuration
 * (§3.13–§3.20). Every class extends `BridgeError`, carries a stable `code`, a `retryable`
 * flag and a class-specific `details` shape.
 *
 * The CLI exit code and the HTTP status are pure functions of the class
 * (spec chapter 09 §7.3); they are carried as static members so that no surface has to invent
 * its own table.
 */

import {
  BridgeError,
  type CapabilityId,
  type CapabilityScope,
  type CapabilityUnsupportedReason,
  type ErrorCode,
  type ErrorContext,
  type ErrorPayload,
} from './base.js';

import type { HostId } from '../model/index.js';

/* -------------------------------------------------------------------------- */
/* details shapes                                                              */
/* -------------------------------------------------------------------------- */

/** §3.1 — the addressed resource does not exist. */
/**
 * The host's request id, carried in the details of every host failure — spec chapter 08 §8.1
 * (`details.hostRequestId`). It is the id the host put in its response, not one the bridge
 * invented, so it can be quoted in a support request.
 */
export type HostRequestDetails = {
  /** The host's request id, when the host sent one. */
  hostRequestId?: string;
};

export type NotFoundDetails = HostRequestDetails & {
  resource?: 'repository' | 'pull_request' | 'issue' | 'comment' | 'label';
  uid?: string;
};

/** §3.2 — the host rejected the credential. */
export type AuthDetails = HostRequestDetails & {
  credentialSource?: string;
};

/** §3.3 — the credential is valid but lacks the right on this resource. */
export type PermissionDetails = HostRequestDetails & {
  requiredPermission?: string;
};

/** §3.4 — the host refused the request for quota reasons. */
export type RateLimitDetails = HostRequestDetails & {
  limit?: number;
  remaining?: number;
  /** ISO 8601 UTC string. */
  resetAt?: string;
};

/** §3.5 — the request was rejected as malformed, or locally before sending. */
export type ValidationDetails = HostRequestDetails & {
  /** Field path to human message. */
  fields?: Record<string, string>;
};

/** §3.6 — the capability is missing on this host. */
export type CapabilityUnsupportedDetails = {
  /** The canonical field at fault, when reason === 'field'. */
  field?: string | undefined;
  /** The capability descriptor's note, repeated for a human reader. */
  note?: string | undefined;
};

/** §3.7 — the host answered with a server-side failure or was down. */
export type HostUnavailableDetails = HostRequestDetails & {
  /** How many transport attempts were made. */
  attempts: number;
};

/** §3.8 — the request never reached the host. */
export type NetworkDetails = HostRequestDetails & {
  /** The socket code, e.g. 'ECONNRESET'. */
  code?: string;
};

/** §3.9 — the request exceeded the per-request timeout. */
export type TimeoutDetails = HostRequestDetails & {
  timeoutMs: number;
};

/** §3.10 — the request conflicts with the current state of the resource. */
export type ConflictDetails = HostRequestDetails & {
  reason?: string;
};

/** §3.11 — the host answered with something the bridge cannot classify. */
export type UpstreamDetails = Record<string, unknown>;

/** §3.12 — a bug in the bridge. */
export type InternalDetails = {
  /** The message of the underlying exception, never its stack. */
  cause?: string;
};

/** §3.13 — the named config file does not exist. */
export type ConfigNotFoundDetails = {
  path: string;
};

/** §3.14 — the config file is unreadable, not JSON, or invalid. */
export type ConfigInvalidDetails = {
  path?: string;
  field?: string;
  reason: string;
};

/** §3.15 — no configured remote matches the requested name/host/account. */
export type RemoteNotFoundDetails = {
  requested?: string;
  configured: string[];
};

/** §3.16 — more than one candidate remote and no selector. */
export type AmbiguousRemoteDetails = {
  candidates: Array<{ name: string; host: HostId; account?: string }>;
};

/** §3.17 — no credential source resolved for the selected remote. */
export type CredentialNotFoundDetails = {
  remote: string;
  sources: string[];
};

/** §3.18 — the resolved credential's host differs from the remote's host. */
export type CredentialHostMismatchDetails = {
  remote: string;
  remoteHost: HostId;
  credentialHost: HostId;
};

/** §3.19 — the repository reference is malformed or unsupported. */
export type RepoRefInvalidDetails = {
  ref: string;
  reason: string;
};

/** §3.20 — a URL-form reference names a different host than the selected remote. */
export type RepoHostMismatchDetails = {
  ref: string;
  refHost: string;
  remote: string;
  remoteHost: HostId;
};

/* -------------------------------------------------------------------------- */
/* operation-time classes (§3.1–§3.12)                                        */
/* -------------------------------------------------------------------------- */

/** §3.1 — the addressed resource does not exist, or the host hides it from this credential. */
export class NotFoundError extends BridgeError<NotFoundDetails> {
  override readonly code: ErrorCode = 'not_found';
  override readonly retryable = false;
  static readonly exitCode = 4;
  static readonly httpStatus = 404;

  constructor(message: string, context?: ErrorContext<NotFoundDetails>) {
    super(message, context);
  }
}

/** §3.2 — the host rejected the credential. */
export class AuthError extends BridgeError<AuthDetails> {
  override readonly code: ErrorCode = 'auth_failed';
  override readonly retryable = false;
  static readonly exitCode = 77;
  static readonly httpStatus = 401;

  constructor(message: string, context?: ErrorContext<AuthDetails>) {
    super(message, context);
    const remote = context?.remote;
    const source = context?.details?.credentialSource;
    this.hint =
      remote !== undefined
        ? `check the token for remote "${remote}"${source !== undefined ? ` (${source})` : ''}`
        : 'check the token for this host';
  }
}

/** §3.3 — the credential is valid but lacks the right on this resource. */
export class PermissionError extends BridgeError<PermissionDetails> {
  override readonly code: ErrorCode = 'permission_denied';
  override readonly retryable = false;
  static readonly exitCode = 77;
  static readonly httpStatus = 403;

  constructor(message: string, context?: ErrorContext<PermissionDetails>) {
    super(message, context);
    this.hint = 'the credential lacks write access to this resource';
  }
}

/** §3.4 — the host refused the request for quota reasons. */
export class RateLimitError extends BridgeError<RateLimitDetails> {
  override readonly code: ErrorCode = 'rate_limited';
  override readonly retryable = true;
  static readonly exitCode = 75;
  static readonly httpStatus = 429;

  constructor(message: string, context?: ErrorContext<RateLimitDetails>) {
    super(message, context);
    const retryAfterMs = context?.retryAfterMs;
    if (retryAfterMs !== undefined) {
      this.hint = `retry after ${Math.ceil(retryAfterMs / 1000)}s`;
    }
  }
}

/** §3.5 — the request was rejected as malformed, or by the bridge before sending. */
export class ValidationError extends BridgeError<ValidationDetails> {
  override readonly code: ErrorCode = 'invalid_input';
  override readonly retryable = false;
  static readonly exitCode = 2;
  static readonly httpStatus = 400;

  constructor(message: string, context?: ErrorContext<ValidationDetails>) {
    super(message, context);
  }
}

/**
 * §3.6 — the requested operation, or a required canonical field of it, is not supported by the
 * host behind this remote. Raised before any request is sent.
 */
export class CapabilityUnsupportedError extends BridgeError<CapabilityUnsupportedDetails> {
  override readonly code: ErrorCode = 'unsupported_capability';
  override readonly retryable = false;
  static readonly exitCode = 78;
  static readonly httpStatus = 501;

  /** The capability that is missing. */
  readonly capability: CapabilityId;
  /** Why it is missing. */
  readonly reason: CapabilityUnsupportedReason;
  /** The canonical field at fault, when reason === 'field'. */
  readonly field?: string | undefined;
  /** Where the limitation applies. */
  readonly scope: CapabilityScope;
  /** The descriptor's note, repeated for a human reader. */
  readonly note?: string | undefined;

  constructor(message: string, init: CapabilityUnsupportedErrorInit) {
    super(message, {
      host: init.host,
      remote: init.remote,
      operation: init.operation,
      details: { field: init.field, note: init.note },
    });
    this.capability = init.capability;
    this.reason = init.reason;
    this.field = init.field;
    this.scope = init.scope;
    this.note = init.note;
    this.hint = 'see "grb capabilities" for what this host supports';
  }

  override toPayload(): ErrorPayload {
    const payload = super.toPayload();
    payload.capability = this.capability;
    payload.capabilityReason = this.reason;
    payload.capabilityScope = this.scope;
    return payload;
  }
}

/** The fixed shape of `CapabilityUnsupportedError` — spec chapter 09 §3.6. */
export interface CapabilityUnsupportedErrorInit {
  /** The host that lacks the capability. Always present. */
  host: HostId;
  /** The capability that is missing. */
  capability: CapabilityId;
  /** Why it is missing. */
  reason: CapabilityUnsupportedReason;
  /** Where the limitation applies. */
  scope: CapabilityScope;
  /** The remote that was in effect. */
  remote?: string | undefined;
  /** The Provider operation that was refused. */
  operation?: string | undefined;
  /** The canonical field at fault, when reason === 'field'. */
  field?: string | undefined;
  /** The capability descriptor's note. */
  note?: string | undefined;
}

/** §3.7 — the host answered with a server-side failure (5xx) or was otherwise down. */
export class HostUnavailableError extends BridgeError<HostUnavailableDetails> {
  override readonly code: ErrorCode = 'host_unavailable';
  override readonly retryable = true;
  static readonly exitCode = 70;
  static readonly httpStatus = 502;

  constructor(message: string, context?: ErrorContext<HostUnavailableDetails>) {
    super(message, context);
  }
}

/**
 * §3.8 — the request never reached the host: DNS failure, connection refused/reset, TLS failure.
 *
 * `retryable` depends on the socket code (§4.9): the class default is `true`, the constructor
 * narrows it for socket codes outside the transport's retry list.
 */
export class NetworkError extends BridgeError<NetworkDetails> {
  override readonly code: ErrorCode = 'network_error';
  override readonly retryable: boolean;
  static readonly exitCode = 70;
  static readonly httpStatus = 502;

  constructor(message: string, context?: ErrorContext<NetworkDetails>) {
    super(message, context);
    const socketCode = context?.details?.code;
    this.retryable = socketCode === undefined ? true : RETRIABLE_SOCKET_CODES.has(socketCode);
  }
}

/**
 * The socket codes the transport retries — spec chapter 09 §4.9 (same list as
 * `05-transport.md` §7.1 `retryErrorCodes`).
 */
export const RETRIABLE_SOCKET_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** §3.9 — the request exceeded the per-request timeout. */
export class TimeoutError extends BridgeError<TimeoutDetails> {
  override readonly code: ErrorCode = 'timeout';
  override readonly retryable = false;
  static readonly exitCode = 124;
  static readonly httpStatus = 504;

  constructor(message: string, context?: ErrorContext<TimeoutDetails>) {
    super(message, context);
  }
}

/** §3.10 — the request conflicts with the current state of the resource. */
export class ConflictError extends BridgeError<ConflictDetails> {
  override readonly code: ErrorCode = 'conflict';
  override readonly retryable = false;
  static readonly exitCode = 3;
  static readonly httpStatus = 409;

  constructor(message: string, context?: ErrorContext<ConflictDetails>) {
    super(message, context);
  }
}

/**
 * §3.11 — the host answered with something the bridge cannot classify, or with a body that is
 * not valid JSON where JSON was required.
 */
export class UpstreamError extends BridgeError<UpstreamDetails> {
  override readonly code: ErrorCode = 'upstream_error';
  override readonly retryable = false;
  static readonly exitCode = 70;
  static readonly httpStatus = 502;

  constructor(message: string, context?: ErrorContext<UpstreamDetails>) {
    super(message, context);
  }
}

/** §3.12 — a bug in the bridge: an unexpected exception or an invariant violation. */
export class InternalError extends BridgeError<InternalDetails> {
  override readonly code: ErrorCode = 'internal_error';
  override readonly retryable = false;
  static readonly exitCode = 1;
  static readonly httpStatus = 500;

  constructor(message: string, context?: ErrorContext<InternalDetails>) {
    super(message, context);
  }
}

/* -------------------------------------------------------------------------- */
/* addressing / configuration classes (§3.13–§3.20)                           */
/* -------------------------------------------------------------------------- */

/** §3.13 — `--config`/`GRB_CONFIG` named a file that does not exist. */
export class ConfigNotFoundError extends BridgeError<ConfigNotFoundDetails> {
  override readonly code: ErrorCode = 'config_not_found';
  override readonly retryable = false;
  static readonly exitCode = 69;
  static readonly httpStatus = 500;

  constructor(message: string, context?: ErrorContext<ConfigNotFoundDetails>) {
    super(message, context);
  }
}

/** §3.14 — the config file is unreadable, not JSON, or invalid. */
export class ConfigInvalidError extends BridgeError<ConfigInvalidDetails> {
  override readonly code: ErrorCode = 'config_invalid';
  override readonly retryable = false;
  static readonly exitCode = 69;
  static readonly httpStatus = 500;

  constructor(message: string, context?: ErrorContext<ConfigInvalidDetails>) {
    super(message, context);
  }
}

/** §3.15 — no configured remote matches the requested name/host/account. */
export class RemoteNotFoundError extends BridgeError<RemoteNotFoundDetails> {
  override readonly code: ErrorCode = 'remote_not_found';
  override readonly retryable = false;
  static readonly exitCode = 64;
  static readonly httpStatus = 404;

  constructor(message: string, context?: ErrorContext<RemoteNotFoundDetails>) {
    super(message, context);
    this.hint = 'run "grb remote list"';
  }
}

/** §3.16 — more than one candidate remote and no selector. */
export class AmbiguousRemoteError extends BridgeError<AmbiguousRemoteDetails> {
  override readonly code: ErrorCode = 'remote_ambiguous';
  override readonly retryable = false;
  static readonly exitCode = 64;
  static readonly httpStatus = 400;

  constructor(message: string, context?: ErrorContext<AmbiguousRemoteDetails>) {
    super(message, context);
    this.hint = 'run "grb remote list"';
  }
}

/** §3.17 — no credential source resolved for the selected remote. */
export class CredentialNotFoundError extends BridgeError<CredentialNotFoundDetails> {
  override readonly code: ErrorCode = 'credential_not_found';
  override readonly retryable = false;
  static readonly exitCode = 69;
  static readonly httpStatus = 401;

  constructor(message: string, context?: ErrorContext<CredentialNotFoundDetails>) {
    super(message, context);
  }
}

/** §3.18 — the resolved credential's host differs from the remote's host. */
export class CredentialHostMismatchError extends BridgeError<CredentialHostMismatchDetails> {
  override readonly code: ErrorCode = 'credential_host_mismatch';
  override readonly retryable = false;
  static readonly exitCode = 69;
  static readonly httpStatus = 500;

  constructor(message: string, context?: ErrorContext<CredentialHostMismatchDetails>) {
    super(message, context);
  }
}

/** §3.19 — the repository reference is malformed or unsupported. */
export class RepoRefInvalidError extends BridgeError<RepoRefInvalidDetails> {
  override readonly code: ErrorCode = 'repo_ref_invalid';
  override readonly retryable = false;
  static readonly exitCode = 2;
  static readonly httpStatus = 400;

  constructor(message: string, context?: ErrorContext<RepoRefInvalidDetails>) {
    super(message, context);
  }
}

/** §3.20 — a URL-form reference names a different host than the selected remote. */
export class RepoHostMismatchError extends BridgeError<RepoHostMismatchDetails> {
  override readonly code: ErrorCode = 'repo_host_mismatch';
  override readonly retryable = false;
  static readonly exitCode = 2;
  static readonly httpStatus = 400;

  constructor(message: string, context?: ErrorContext<RepoHostMismatchDetails>) {
    super(message, context);
    const remoteHost = context?.details?.remoteHost;
    this.hint = remoteHost !== undefined ? `run with --remote ${remoteHost}` : undefined;
  }
}

/* -------------------------------------------------------------------------- */
/* the class → code → exit code / HTTP status tables (§3, §7.3)                */
/* -------------------------------------------------------------------------- */

/** Every class of the catalogue, keyed by its class name. */
export const ERROR_CLASSES = {
  NotFoundError,
  AuthError,
  PermissionError,
  RateLimitError,
  ValidationError,
  CapabilityUnsupportedError,
  HostUnavailableError,
  NetworkError,
  TimeoutError,
  ConflictError,
  UpstreamError,
  InternalError,
  ConfigNotFoundError,
  ConfigInvalidError,
  RemoteNotFoundError,
  AmbiguousRemoteError,
  CredentialNotFoundError,
  CredentialHostMismatchError,
  RepoRefInvalidError,
  RepoHostMismatchError,
} as const;

/** The CLI exit code of every class — spec chapter 09 §7.2 / §7.3. */
export const ERROR_EXIT_CODES: Readonly<Record<ErrorCode, number>> = {
  not_found: NotFoundError.exitCode,
  auth_failed: AuthError.exitCode,
  permission_denied: PermissionError.exitCode,
  rate_limited: RateLimitError.exitCode,
  invalid_input: ValidationError.exitCode,
  unsupported_capability: CapabilityUnsupportedError.exitCode,
  host_unavailable: HostUnavailableError.exitCode,
  network_error: NetworkError.exitCode,
  timeout: TimeoutError.exitCode,
  conflict: ConflictError.exitCode,
  upstream_error: UpstreamError.exitCode,
  internal_error: InternalError.exitCode,
  config_not_found: ConfigNotFoundError.exitCode,
  config_invalid: ConfigInvalidError.exitCode,
  remote_not_found: RemoteNotFoundError.exitCode,
  remote_ambiguous: AmbiguousRemoteError.exitCode,
  credential_not_found: CredentialNotFoundError.exitCode,
  credential_host_mismatch: CredentialHostMismatchError.exitCode,
  repo_ref_invalid: RepoRefInvalidError.exitCode,
  repo_host_mismatch: RepoHostMismatchError.exitCode,
};

/** The HTTP status of every class — spec chapter 09 §8.1 / §7.3. */
export const ERROR_HTTP_STATUSES: Readonly<Record<ErrorCode, number>> = {
  not_found: NotFoundError.httpStatus,
  auth_failed: AuthError.httpStatus,
  permission_denied: PermissionError.httpStatus,
  rate_limited: RateLimitError.httpStatus,
  invalid_input: ValidationError.httpStatus,
  unsupported_capability: CapabilityUnsupportedError.httpStatus,
  host_unavailable: HostUnavailableError.httpStatus,
  network_error: NetworkError.httpStatus,
  timeout: TimeoutError.httpStatus,
  conflict: ConflictError.httpStatus,
  upstream_error: UpstreamError.httpStatus,
  internal_error: InternalError.httpStatus,
  config_not_found: ConfigNotFoundError.httpStatus,
  config_invalid: ConfigInvalidError.httpStatus,
  remote_not_found: RemoteNotFoundError.httpStatus,
  remote_ambiguous: AmbiguousRemoteError.httpStatus,
  credential_not_found: CredentialNotFoundError.httpStatus,
  credential_host_mismatch: CredentialHostMismatchError.httpStatus,
  repo_ref_invalid: RepoRefInvalidError.httpStatus,
  repo_host_mismatch: RepoHostMismatchError.httpStatus,
};
