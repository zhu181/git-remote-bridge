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
} from './types.js';
export { createFakeClock, createSeededRng, systemClock } from './types.js';

export type { HostProfile, RateLimitHeaderNames } from './profile.js';
export { GITHUB_PROFILE, GITLAB_PROFILE } from './profile.js';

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
} from './transport.js';

export type { FetchTransportOptions } from './fetch-transport.js';
export { FetchTransport } from './fetch-transport.js';

export type { RecordedExchange, RecordedTransportOptions } from './recorded-transport.js';
export { loadRecordedExchanges, RecordedTransport } from './recorded-transport.js';

export { Semaphore } from './concurrency.js';
