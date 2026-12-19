/**
 * The transport seam — spec chapter 05 §11.
 *
 * The policy stack is three decorators around the wire:
 *
 * ```
 * PolicyTransport  — retry, backoff, error translation, logging
 *   └─ AuthTransport — adds auth + standard headers, holds the RateLimitTracker
 *        └─ FetchTransport — the wire (global fetch / undici)
 * ```
 *
 * Any of the three can be replaced in tests; `RecordedTransport` replaces the wire.
 */

import type { HostId } from '../model/index.js';
import { buildAuthHeaders } from './auth.js';
import type { Credential } from './auth.js';
import { Semaphore } from './concurrency.js';
import { classifyResponse, translateResponse } from './errors.js';
import { TransportError } from './errors.js';
import { FetchTransport } from './fetch-transport.js';
import type { HostProfile } from './profile.js';
import { RateLimitTracker } from './ratelimit.js';
import type { RateLimitState } from '../errors/index.js';
import { redactUrl } from './redact.js';
import {
  computeDelay,
  computeServerWait,
  DEFAULT_RETRY_POLICY,
  isMethodEligible,
  RETRY_BLOCKED_STATUSES,
  isRetriableSocketError,
  isRetriableStatus,
} from './retry.js';
import type { RetryPolicy, ServerWait } from './retry.js';
import type { Clock, HttpRequest, HttpResponse, Logger, QueryValue } from './types.js';
import { systemClock } from './types.js';

/**
 * The transport interface — spec chapter 05 §11.1.
 */
export interface HttpTransport {
  request(req: HttpRequest): Promise<HttpResponse>;
  /** Current rate-limit state for this host. */
  rateLimit(): RateLimitState;
  /** Close the transport and release resources. */
  close(): Promise<void>;
}

/**
 * The options of a transport — spec chapter 05 §5.
 */
export interface TransportOptions {
  profile: HostProfile;
  credential: Credential;
  /** Default per-request timeout; a request may override it. */
  timeoutMs?: number;
  /** In-flight requests per transport instance. */
  maxConcurrency?: number;
  retry?: Partial<RetryPolicy>;
  logger?: Logger;
  clock?: Clock;
  rng?: () => number;
  userAgent?: string;
}

/** The default per-request timeout — spec chapter 05 §10.1. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** The default number of in-flight requests per transport instance — spec chapter 05 §10.2. */
export const DEFAULT_MAX_CONCURRENCY = 4;

/**
 * The retry policy of a transport: the shipped defaults, overridden by `options.retry` —
 * spec chapter 05 §7.1.
 */
export function resolveRetryPolicy(overrides?: Partial<RetryPolicy>): RetryPolicy {
  if (overrides === undefined) return { ...DEFAULT_RETRY_POLICY };
  return { ...DEFAULT_RETRY_POLICY, ...overrides };
}

/**
 * The full URL of a request — spec chapter 05 §5.
 */
export function buildUrl(profile: HostProfile, req: HttpRequest): string {
  const base = `${profile.apiBaseUrl}${req.path}`;
  const query = buildQueryString(req);
  return query === '' ? base : `${base}?${query}`;
}

/** Serialize the query of a request; `undefined` and `null` values are dropped. */
export function buildQueryString(req: HttpRequest): string {
  if (req.query === undefined) return '';
  const parts: string[] = [];
  for (const [name, value] of Object.entries(req.query)) {
    if (value === undefined || value === null) continue;
    parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join('&');
}

/**
 * The transport that adds auth and the standard headers — spec chapter 05 §4 and §11.1.
 *
 * It also holds the {@link RateLimitTracker} of the host and stamps the host request id on
 * every response.
 */
export class AuthTransport implements HttpTransport {
  private readonly inner: HttpTransport;
  private readonly options: TransportOptions;
  private readonly tracker: RateLimitTracker;

  constructor(inner: HttpTransport, options: TransportOptions) {
    this.inner = inner;
    this.options = options;
    this.tracker = new RateLimitTracker(options.profile, options.clock ?? systemClock);
  }

  /** The rate-limit tracker of this host — spec chapter 05 §6.1. */
  get rateLimitTracker(): RateLimitTracker {
    return this.tracker;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const response = await this.inner.request(this.buildRequest(req));
    this.tracker.observe(response);
    const requestId = response.requestId ?? this.readRequestId(response);
    if (requestId !== undefined) response.requestId = requestId;
    return response;
  }

  /** The host request id of a response — spec chapter 05 §5. */
  private readRequestId(response: HttpResponse): string | undefined {
    for (const name of this.options.profile.requestIdHeaders) {
      const value = response.headers[name.toLowerCase()];
      if (value !== undefined && value !== '') return value;
    }
    return undefined;
  }

  rateLimit(): RateLimitState {
    return this.tracker.state;
  }

  async close(): Promise<void> {
    await this.inner.close();
  }

  /**
   * Build the outgoing request: the standard headers, the auth header and the idempotency key
   * — spec chapter 05 §4.2 and §4.3.
   */
  private buildRequest(req: HttpRequest): HttpRequest {
    const { profile, credential } = this.options;
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    // The profile's Accept wins over a caller-provided one — spec chapter 05 §4.3.
    headers['accept'] = profile.acceptHeader;
    headers['user-agent'] = this.options.userAgent ?? profile.userAgent;
    if (profile.apiVersionHeader !== undefined) {
      headers[profile.apiVersionHeader.name.toLowerCase()] = profile.apiVersionHeader.value;
    }
    const query: Record<string, QueryValue> = { ...req.query };
    const form: Record<string, QueryValue> = { ...req.form };
    const isForm = req.form !== undefined || req.encoding === 'form';

    const placement = profile.auth[credential.kind];
    if (placement?.type === 'access-token') {
      // Gitee-style query/form placement — spec chapter 05 §4. Do not send an Authorization
      // header, even when a caller tried to supply one.
      delete headers['authorization'];
      if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') {
        query['access_token'] = credential.token;
      } else if (isForm) {
        form['access_token'] = credential.token;
      } else {
        query['access_token'] = credential.token;
      }
    }

    let body = req.body;
    if (isForm) {
      if (req.form !== undefined) {
        body = serializeFormFields(form);
      } else if (placement?.type === 'access-token') {
        // Append to a caller-serialized form body instead of discarding it.
        const tokenField = serializeFormFields({ access_token: credential.token });
        if (body === undefined) {
          body = tokenField;
        } else if (typeof body === 'string') {
          body = body.length > 0 ? `${body}&${tokenField}` : tokenField;
        } else {
          const suffix = new TextEncoder().encode(body.length > 0 ? `&${tokenField}` : tokenField);
          const merged = new Uint8Array(body.length + suffix.length);
          merged.set(body, 0);
          merged.set(suffix, body.length);
          body = merged;
        }
      }
      if (body === undefined) body = '';
      if (headers['content-type'] === undefined) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
      }
      if (body !== undefined) {
        const length =
          typeof body === 'string' ? new TextEncoder().encode(body).length : body.byteLength;
        headers['content-length'] = String(length);
      }
    } else if (req.body !== undefined && headers['content-type'] === undefined) {
      headers['content-type'] = 'application/json';
    }
    if (req.idempotencyKey !== undefined && profile.idempotencyHeader !== undefined) {
      headers[profile.idempotencyHeader.toLowerCase()] = req.idempotencyKey;
    }
    // The credential wins over any caller-provided auth header — one auth header per request.
    for (const [name, value] of Object.entries(buildAuthHeaders(credential, profile))) {
      headers[name.toLowerCase()] = value;
    }
    const next: HttpRequest = { ...req, headers };
    if (body === undefined) delete next.body;
    else next.body = body;
    if (Object.keys(query).length > 0) next.query = query;
    else delete next.query;
    if (req.form !== undefined) next.form = form;
    return next;
  }
}

/** Serialize form fields with `URLSearchParams` — spec chapter 05 §5.2. */
export function serializeFormFields(fields: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    params.append(name, String(value));
  }
  return params.toString();
}

/**
 * The transport that applies the retry policy, the error translation and the logging —
 * spec chapter 05 §7 and §11.1.
 */
export class PolicyTransport implements HttpTransport {
  private readonly inner: HttpTransport;
  private readonly options: TransportOptions;
  private readonly policy: RetryPolicy;
  private readonly clock: Clock;
  private readonly rng: () => number;
  private readonly semaphore: Semaphore;

  constructor(inner: HttpTransport, options: TransportOptions) {
    this.inner = inner;
    this.options = options;
    this.policy = resolveRetryPolicy(options.retry);
    this.clock = options.clock ?? systemClock;
    this.rng = options.rng ?? Math.random;
    this.semaphore = new Semaphore(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  }

  /** The retry policy in force — spec chapter 05 §7.1. */
  get retryPolicy(): RetryPolicy {
    return this.policy;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const startedAt = this.clock.now();
    let attempt = 0;
    let totalDelay = 0;

    for (;;) {
      attempt += 1;
      this.log('debug', 'request', {
        ...this.logFields(req, attempt),
        durationMs: this.clock.now() - startedAt,
      });

      let response: HttpResponse;
      try {
        response = await this.send(req);
      } catch (err) {
        const failure = this.asTransportError(err, req, attempt);
        // A timeout means the server may have processed the request — it is never retried.
        if (failure.kind === 'timeout') {
          this.logFailure('error', req, failure, startedAt);
          throw failure;
        }
        const socketCode = failure.socketCode ?? failure.code;
        const eligible = isMethodEligible(req, this.policy, this.options.profile);
        if (
          !eligible ||
          !isRetriableSocketError(socketCode, this.policy) ||
          attempt >= this.policy.maxAttempts
        ) {
          this.logFailure('error', req, failure, startedAt);
          throw failure;
        }
        const delay = computeDelay(this.policy, attempt, this.rng);
        if (totalDelay + delay > this.policy.maxTotalDelayMs) {
          this.logFailure('error', req, failure, startedAt);
          throw failure;
        }
        totalDelay += delay;
        this.log('warn', 'retrying after a retryable failure', {
          ...this.logFields(req, attempt),
          status: failure.status,
          durationMs: this.clock.now() - startedAt,
          delayMs: delay,
          kind: failure.kind,
        });
        await this.clock.sleep(delay);
        continue;
      }

      this.log('debug', 'response', {
        ...this.logFields(req, attempt),
        status: response.status,
        requestId: response.requestId,
        durationMs: this.clock.now() - startedAt,
      });

      if (response.status >= 200 && response.status < 300) {
        return response;
      }

      const requestId = response.requestId ?? this.readRequestId(response);
      if (requestId !== undefined) response.requestId = requestId;

      const rateLimited = classifyResponse(this.options.profile.id, response) === 'rate-limit';
      const wait = this.computeWait(response, rateLimited);
      const failure = this.translate(req, response, attempt, wait?.instructionMs);

      const eligible = isMethodEligible(req, this.policy, this.options.profile);
      const retriableStatus = isRetriableStatus(response.status, this.policy);
      const blocked = RETRY_BLOCKED_STATUSES.includes(response.status);
      // An eligible 429 without a server wait uses bounded exponential backoff. Other rate-limit
      // failures are not auto-retried unless the host supplied a wait, except hard-blocked statuses.
      const mayRetry =
        eligible &&
        !blocked &&
        (rateLimited ? wait !== undefined || retriableStatus : retriableStatus);

      if (!mayRetry || attempt >= this.policy.maxAttempts) {
        this.logFailure('error', req, failure, startedAt);
        throw failure;
      }

      const delay = wait?.waitMs ?? computeDelay(this.policy, attempt, this.rng);
      if (totalDelay + delay > this.policy.maxTotalDelayMs) {
        this.logFailure('error', req, failure, startedAt);
        throw failure;
      }
      totalDelay += delay;
      this.log(rateLimited ? 'info' : 'warn', 'retrying after a retryable response', {
        ...this.logFields(req, attempt),
        status: response.status,
        requestId: response.requestId,
        durationMs: this.clock.now() - startedAt,
        delayMs: delay,
      });
      if (rateLimited && delay > 1000) {
        this.log('warn', 'the host asked for a long wait', {
          ...this.logFields(req, attempt),
          status: response.status,
          durationMs: this.clock.now() - startedAt,
          delayMs: delay,
        });
      }
      await this.clock.sleep(delay);
    }
  }

  rateLimit(): RateLimitState {
    return this.inner.rateLimit();
  }

  async close(): Promise<void> {
    await this.inner.close();
  }

  /** Send one attempt, holding a concurrency slot — spec chapter 05 §10.2. */
  private async send(req: HttpRequest): Promise<HttpResponse> {
    await this.semaphore.acquire();
    try {
      return await this.inner.request(req);
    } finally {
      this.semaphore.release();
    }
  }

  /**
   * The wait the host asked for — spec chapter 05 §7.4.
   *
   * The `Retry-After` header is honoured for every retriable response; the host's reset header
   * is only honoured for a rate-limit failure, because a `reset` header is present on nearly
   * every response of a well-behaved host.
   */
  private computeWait(response: HttpResponse, rateLimited: boolean): ServerWait | undefined {
    return computeServerWait(
      response,
      this.options.profile,
      this.clock.now(),
      this.policy,
      rateLimited,
    );
  }

  /** The host request id of a response — spec chapter 05 §5. */
  private readRequestId(response: HttpResponse): string | undefined {
    for (const name of this.options.profile.requestIdHeaders) {
      const value = response.headers[name.toLowerCase()];
      if (value !== undefined && value !== '') return value;
    }
    return undefined;
  }

  /** Translate a failed response — spec chapter 05 §8. */
  private translate(
    req: HttpRequest,
    response: HttpResponse,
    attempts: number,
    retryAfterMs: number | undefined,
  ): TransportError {
    return translateResponse({
      host: this.options.profile.id,
      profile: this.options.profile,
      request: req,
      response,
      attempts,
      rateLimit: this.inner.rateLimit(),
      retryAfterMs,
      url: redactUrl(buildUrl(this.options.profile, req)),
    });
  }

  /** Turn an arbitrary thrown value into a transport failure. */
  private asTransportError(err: unknown, req: HttpRequest, attempts: number): TransportError {
    if (err instanceof TransportError) {
      if (err.attempts === attempts) return err;
      return new TransportError({
        kind: err.kind,
        host: err.host,
        message: err.message,
        status: err.status,
        code: err.code,
        socketCode: err.socketCode,
        requestId: err.requestId,
        method: req.method,
        url: err.url ?? redactUrl(buildUrl(this.options.profile, req)),
        attempts,
        retryAfterMs: err.retryAfterMs,
        rateLimit: err.rateLimit,
        body: err.body,
        raw: err.raw,
        timeoutMs: err.timeoutMs,
      });
    }
    const code = errorCode(err);
    return new TransportError({
      kind: 'network',
      host: this.options.profile.id,
      message: err instanceof Error ? err.message : String(err),
      code,
      socketCode: code,
      method: req.method,
      url: redactUrl(buildUrl(this.options.profile, req)),
      attempts,
    });
  }

  /** The log fields of a request — spec chapter 05 §9.2. */
  private logFields(req: HttpRequest, attempts: number): Record<string, unknown> {
    const fields: Record<string, unknown> = {
      host: this.options.profile.id,
      method: req.method,
      path: req.path,
      attempts,
    };
    if (req.operation !== undefined) fields['operation'] = req.operation;
    return fields;
  }

  /** Write one log line, when a logger was given — spec chapter 05 §9. */
  private log(
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    fields: Record<string, unknown>,
  ): void {
    const logger = this.options.logger;
    if (logger === undefined) return;
    logger[level](message, fields);
  }

  /** Log the final failure of a request — spec chapter 05 §9.1. */
  private logFailure(
    level: 'error',
    req: HttpRequest,
    failure: TransportError,
    startedAt: number,
  ): void {
    this.log(level, 'request failed', {
      ...this.logFields(req, failure.attempts),
      status: failure.status,
      kind: failure.kind,
      code: failure.code,
      requestId: failure.requestId,
      durationMs: this.clock.now() - startedAt,
    });
  }
}

/**
 * Build the full transport stack — spec chapter 05 §11.1.
 *
 * The wire is a {@link FetchTransport}; tests replace it with a `RecordedTransport`.
 */
export function createHttpTransport(options: TransportOptions): HttpTransport {
  const wire = new FetchTransport({
    baseUrl: options.profile.apiBaseUrl,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    host: options.profile.id,
  });
  return new PolicyTransport(new AuthTransport(wire, options), options);
}

/** The socket error code of an unknown thrown value. */
function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof record.code === 'string') return record.code;
  const cause = record.cause;
  if (cause !== undefined && typeof cause === 'object' && cause !== null) {
    if (typeof cause.code === 'string') return cause.code;
  }
  return undefined;
}

/** The host of a transport, for callers that need it. */
export function transportHost(options: TransportOptions): HostId {
  return options.profile.id;
}
