/**
 * The transport-level errors — spec chapter 05 §8.
 *
 * The transport produces these errors; the canonical classes of spec chapter 09 are produced by
 * the single mapping function `packages/core/src/errors/from-transport.ts` (spec chapter 05 §8.3).
 */

import { extractHostCode } from '../errors/index.js';
import type { RateLimitState, TransportErrorKind } from '../errors/index.js';
import type { HostId } from '../model/index.js';
import type { HostProfile } from './profile.js';
import { redactBody, redactUrl, truncate } from './redact.js';
import type { HttpRequest, HttpResponse } from './types.js';

/**
 * The transport failure kinds — spec chapter 05 §8.1.
 *
 * The union is owned by the error taxonomy (spec chapter 09 §4.3), which mirrors it structurally
 * so that the taxonomy does not depend on the transport package; the transport re-exports it.
 */
export type { TransportErrorKind } from '../errors/index.js';

/** The initializer of a {@link TransportError}. */
export interface TransportErrorInit {
  kind: TransportErrorKind;
  host: HostId;
  message?: string | undefined;
  /** The HTTP status the host answered with. */
  status?: number | undefined;
  /** The host-native error code, e.g. 'Not Found'. */
  code?: string | undefined;
  /** The socket error code of a transport failure, e.g. 'ECONNRESET'. */
  socketCode?: string | undefined;
  requestId?: string | undefined;
  method?: string | undefined;
  /** The redacted URL of the request. */
  url?: string | undefined;
  /** How many attempts were made. */
  attempts?: number | undefined;
  /** The wait instruction the host gave, in milliseconds. */
  retryAfterMs?: number | undefined;
  /** The rate-limit state observed for the request. */
  rateLimit?: RateLimitState | undefined;
  /** The parsed host error body, already redacted. */
  body?: unknown;
  /** The raw body text, truncated to 2048 characters. */
  raw?: string | undefined;
  /** The per-request timeout, for client-side timeouts. */
  timeoutMs?: number | undefined;
}

/**
 * A transport failure — spec chapter 05 §8.1.
 */
export class TransportError extends Error {
  readonly kind: TransportErrorKind;
  readonly host: HostId;
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly socketCode?: string | undefined;
  readonly requestId?: string | undefined;
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  readonly attempts: number;
  readonly retryAfterMs?: number | undefined;
  readonly rateLimit?: RateLimitState | undefined;
  readonly body?: unknown;
  readonly raw?: string | undefined;
  readonly timeoutMs?: number | undefined;

  constructor(init: TransportErrorInit) {
    super(init.message ?? defaultMessage(init));
    this.name = 'TransportError';
    this.kind = init.kind;
    this.host = init.host;
    this.status = init.status;
    this.code = init.code;
    this.socketCode = init.socketCode;
    this.requestId = init.requestId;
    this.method = init.method;
    this.url = init.url;
    this.attempts = init.attempts ?? 1;
    this.retryAfterMs = init.retryAfterMs;
    this.rateLimit = init.rateLimit;
    this.body = init.body;
    this.raw = init.raw;
    this.timeoutMs = init.timeoutMs;
  }
}

/** The default message of a transport failure. */
function defaultMessage(init: TransportErrorInit): string {
  const where = init.method ? `${init.method} ` : '';
  switch (init.kind) {
    case 'auth':
      return `${where}authentication failed on ${init.host}`;
    case 'forbidden':
      return `${where}forbidden on ${init.host}`;
    case 'not-found':
      return `${where}not found on ${init.host}`;
    case 'conflict':
      return `${where}conflict on ${init.host}`;
    case 'validation':
      return `${where}validation failed on ${init.host}`;
    case 'rate-limit':
      return `${where}rate limited by ${init.host}`;
    case 'server':
      return `${where}${init.host} failed with status ${init.status ?? 'unknown'}`;
    case 'network':
      return `${where}network failure on ${init.host}${
        init.socketCode ? ` (${init.socketCode})` : ''
      }`;
    case 'timeout':
      return `${where}request to ${init.host} timed out`;
    case 'malformed':
      return `${where}malformed response from ${init.host}`;
    case 'unknown':
      return `${where}unexpected failure on ${init.host}`;
  }
}

/** The initializer of {@link createHttpResponse}. */
export interface HttpResponseInit {
  status: number;
  headers: Record<string, string>;
  body?: Uint8Array | string | undefined;
  requestId?: string | undefined;
  attempts?: number | undefined;
  /** The host the response came from; used by `json()` when the body is not JSON. */
  host?: HostId | undefined;
}

/**
 * Build an {@link HttpResponse} — spec chapter 05 §5 and §8.4.
 *
 * `json()` throws `TransportError{kind:'malformed'}` when the body is not JSON.
 */
export function createHttpResponse(init: HttpResponseInit): HttpResponse {
  const body =
    typeof init.body === 'string'
      ? new TextEncoder().encode(init.body)
      : (init.body ?? new Uint8Array());
  const response: HttpResponse = {
    status: init.status,
    headers: init.headers,
    body,
    attempts: init.attempts ?? 1,
    json<T = unknown>(): T {
      const text = new TextDecoder().decode(body);
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new TransportError({
          kind: 'malformed',
          host: init.host ?? 'github',
          status: init.status,
          message: `the response body of ${init.status} is not valid JSON`,
          raw: truncate(text),
        });
      }
    },
  };
  if (init.requestId !== undefined) response.requestId = init.requestId;
  return response;
}

/** The input of {@link translateResponse}. */
export interface TranslateResponseInput {
  host: HostId;
  profile: HostProfile;
  request: HttpRequest;
  response: HttpResponse;
  attempts: number;
  rateLimit?: RateLimitState | undefined;
  retryAfterMs?: number | undefined;
  /** The redacted URL of the request. */
  url?: string | undefined;
}

/**
 * Translate a host response into a {@link TransportError} — spec chapter 05 §8.2.
 */
export function translateResponse(input: TranslateResponseInput): TransportError {
  const { host, profile, request, response } = input;
  const { parsed, raw } = parseResponseBody(response);
  const body = parsed === undefined ? undefined : redactBody(parsed);
  const kind = mapStatusToKind(host, response.status, parsed, response.headers);
  const code = parsed === undefined ? undefined : extractHostCode(host, parsed);
  const message = errorMessage(kind, host, response.status, parsed);
  const url = input.url ?? redactUrl(`${profile.apiBaseUrl}${request.path}`);
  return new TransportError({
    kind,
    host,
    message,
    status: response.status,
    code,
    requestId: response.requestId,
    method: request.method,
    url,
    attempts: input.attempts,
    retryAfterMs: input.retryAfterMs,
    rateLimit: input.rateLimit,
    body,
    raw,
  });
}

/**
 * Map a host status to a transport failure kind — spec chapter 05 §8.2 and chapter 09 §5.
 *
 * A 403 is a rate-limit failure when it carries rate-limit signals, and a permission failure
 * otherwise.
 */
export function mapStatusToKind(
  host: HostId,
  status: number,
  body: unknown,
  headers: Record<string, string>,
): TransportErrorKind {
  switch (status) {
    case 400:
      return 'validation';
    case 401:
      return 'auth';
    case 403:
      return isRateLimitResponse(host, body, headers) ? 'rate-limit' : 'forbidden';
    case 404:
      return 'not-found';
    case 409:
      return 'conflict';
    case 422:
      return 'validation';
    case 429:
      return 'rate-limit';
    default:
      break;
  }
  if (status >= 500) return 'server';
  if (status >= 400) return 'unknown';
  return 'unknown';
}

/**
 * Parse the body of a response — spec chapter 05 §8.4.
 *
 * The body is parsed as JSON only when the host sent a JSON content type; the raw text is
 * truncated to 2048 characters.
 */
export function parseResponseBody(response: HttpResponse): { parsed: unknown; raw: string } {
  const text = new TextDecoder().decode(response.body);
  return { parsed: parseJsonBody(response.headers, text), raw: truncate(text) };
}

/**
 * The failure kind of a response, without building the error — spec chapter 05 §8.2.
 */
export function classifyResponse(host: HostId, response: HttpResponse): TransportErrorKind {
  const { parsed } = parseResponseBody(response);
  return mapStatusToKind(host, response.status, parsed, response.headers);
}

/**
 * Whether a response carries rate-limit signals — spec chapter 05 §8.2 and chapter 09 §5.
 *
 * GitHub signals a rate limit with `secondary rate limit` / `rate limit` in the body, or with a
 * `retry-after` header next to a remaining quota of zero. GitLab signals it with `Retry later` or
 * a `429` in the body.
 */
export function isRateLimitResponse(
  host: HostId,
  body: unknown,
  headers: Record<string, string>,
): boolean {
  const message = hostBodyMessage(body);
  if (host === 'github') {
    if (message !== undefined && /rate limit/i.test(message)) return true;
  }
  if (message !== undefined && /retry later|429/i.test(message)) return true;
  const retryAfter = headerValue(headers, 'retry-after');
  if (retryAfter !== undefined && retryAfter !== '') {
    const remaining =
      headerValue(headers, 'x-ratelimit-remaining') ?? headerValue(headers, 'ratelimit-remaining');
    if (remaining !== undefined && Number(remaining) === 0) return true;
  }
  return false;
}

/** The message of a host error body — GitHub `message`, GitLab `message`/`error`. */
function hostBodyMessage(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  for (const key of ['message', 'error_description', 'error']) {
    const value = record[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

/** Parse the body of a response as JSON, when the host sent JSON. */
function parseJsonBody(headers: Record<string, string>, text: string): unknown {
  const contentType = headerValue(headers, 'content-type');
  if (contentType === undefined || !contentType.toLowerCase().includes('json')) return undefined;
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The message of a translated failure. */
function errorMessage(
  kind: TransportErrorKind,
  host: HostId,
  status: number,
  body: unknown,
): string {
  const detail = hostBodyMessage(body);
  switch (kind) {
    case 'rate-limit':
      return detail !== undefined ? `${host}: ${detail}` : `rate limited by ${host}`;
    case 'auth':
      return detail !== undefined ? `${host}: ${detail}` : `authentication failed on ${host}`;
    case 'forbidden':
      return detail !== undefined ? `${host}: ${detail}` : `forbidden on ${host}`;
    default:
      return `${host} answered with status ${status}`;
  }
}

/** Read a header, case-insensitively. */
export function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}
