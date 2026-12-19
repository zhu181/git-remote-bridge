/**
 * The public surface of the transport — spec chapter 05 §2.
 */

export type {
  Clock,
  FakeClock,
  HttpMethod,
  HttpRequest,
  HttpResponse,
  Logger,
  QueryValue,
  RequestEncoding,
} from './types.js';
export { createFakeClock, createSeededRng, systemClock } from './types.js';

export type {
  AuthPlacement,
  AuthProfile,
  AuthTokenKind,
  HostProfile,
  RateLimitHeaderNames,
} from './profile.js';
export {
  BITBUCKET_PROFILE,
  CNB_PROFILE,
  FORGEJO_PROFILE,
  GITHUB_PROFILE,
  GITEA_PROFILE,
  GITEE_PROFILE,
  GITLAB_PROFILE,
  GITCODE_PROFILE,
  HOST_PROFILES,
} from './profile.js';

export type { Credential, TokenKind } from './auth.js';
export { buildAuthHeaders } from './auth.js';

export type { RetryPolicy, ServerWait, ServerWaitSource } from './retry.js';
export {
  computeDelay,
  computeServerWait,
  DEFAULT_RETRY_POLICY,
  isMethodEligible,
  isRetriableSocketError,
  isRetriableStatus,
  parseRetryAfter,
  RETRY_BLOCKED_STATUSES,
} from './retry.js';

export type { ParsedRateLimit, RateLimitState } from './ratelimit.js';
export { parseRateLimit, RateLimitTracker } from './ratelimit.js';

export type { HttpResponseInit, TransportErrorInit } from './errors.js';
export {
  classifyResponse,
  createHttpResponse,
  isRateLimitResponse,
  mapStatusToKind,
  parseResponseBody,
  TransportError,
} from './errors.js';
export type { TransportErrorKind } from './errors.js';

export {
  MAX_BODY_CHARS,
  REDACTED,
  REDACTED_BODY_FIELDS,
  REDACTED_HEADER_NAMES,
  REDACTED_QUERY_PARAMS,
  isRedactedBodyField,
  isRedactedHeader,
  isRedactedQueryParam,
  redactBody,
  redactFormString,
  redactHeaders,
  redactQueryString,
  redactUrl,
  truncate,
} from './redact.js';

export type { HttpTransport, TransportOptions } from './transport.js';
export {
  AuthTransport,
  buildQueryString,
  buildUrl,
  createHttpTransport,
  DEFAULT_MAX_CONCURRENCY,
  PolicyTransport,
  resolveRetryPolicy,
  serializeFormFields,
} from './transport.js';

export type { FetchTransportOptions } from './fetch-transport.js';
export { FetchTransport } from './fetch-transport.js';

export type { RecordedExchange, RecordedTransportOptions } from './recorded-transport.js';
export { loadRecordedExchanges, RecordedTransport } from './recorded-transport.js';

export { Semaphore } from './concurrency.js';
