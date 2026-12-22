/**
 * The public entry point of the error taxonomy — spec chapter 09 §2.
 */

export {
  BridgeError,
  isBridgeError,
  toErrorPayload,
  type ErrorCode,
  type ErrorContext,
  type ErrorEnvelope,
  type ErrorPayload,
  type RateLimitState,
} from './base.js';

export {
  AmbiguousRemoteError,
  AuthError,
  CapabilityUnsupportedError,
  ConfigInvalidError,
  ConfigNotFoundError,
  ConflictError,
  CredentialHostMismatchError,
  CredentialNotFoundError,
  ERROR_CLASSES,
  ERROR_EXIT_CODES,
  ERROR_HTTP_STATUSES,
  HostUnavailableError,
  InternalError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
  TimeoutError,
  UpstreamError,
  ValidationError,
  RETRIABLE_SOCKET_CODES,
  type AmbiguousRemoteDetails,
  type AuthDetails,
  type CapabilityUnsupportedDetails,
  type CapabilityUnsupportedErrorInit,
  type ConfigInvalidDetails,
  type ConfigNotFoundDetails,
  type ConflictDetails,
  type CredentialHostMismatchDetails,
  type CredentialNotFoundDetails,
  type HostUnavailableDetails,
  type InternalDetails,
  type NetworkDetails,
  type NotFoundDetails,
  type PermissionDetails,
  type RateLimitDetails,
  type RemoteNotFoundDetails,
  type RepoHostMismatchDetails,
  type RepoRefInvalidDetails,
  type TimeoutDetails,
  type UpstreamDetails,
  type ValidationDetails,
} from './classes.js';

export {
  DEFAULT_TIMEOUT_MS,
  fromTransportError,
  TRANSPORT_KIND_TO_CLASS,
  type TransportErrorContext,
  type TransportErrorKind,
  type TransportErrorLike,
} from './from-transport.js';

export {
  extractHostCode,
  fromHostError,
  validationFields,
  type HostErrorInput,
} from './from-host.js';

export {
  hasHostRateLimitMessage,
  headersShowExhaustedQuota,
  hostErrorCode,
  hostErrorMessage,
  hostErrorProfile,
  hostStatusCategory,
  hostValidationFields,
  type HostErrorCategory,
  type HostErrorProfile,
} from './host-error-profiles.js';

export {
  assertNoLogicalFailure,
  extractHostErrorEnvelope,
  hostErrorCategory,
  hostProfileForErrors,
  logicalFailureError,
  normalizeHostError,
  requestIdFromHeaders,
  requireJsonObject,
  type HostErrorEnvelope,
  type LogicalFailureInput,
  type NormalizeHostErrorInput,
} from './response.js';
