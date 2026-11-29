/**
 * The wire — spec chapter 05 §11.2.
 *
 * `FetchTransport` performs exactly one HTTP request per `request()` call: no retries, no auth,
 * no rate-limit parsing. It throws `TransportError{kind:'network'}` (the socket code preserved)
 * or `TransportError{kind:'timeout'}` on failure.
 */

import type { HostId } from '../model/index.js';
import type { RateLimitState } from '../errors/index.js';
import { createHttpResponse, TransportError } from './errors.js';
import type { HttpRequest, HttpResponse } from './types.js';

/** The options of a {@link FetchTransport} — spec chapter 05 §11.2. */
export interface FetchTransportOptions {
  baseUrl: string;
  /** Default per-request timeout in ms. */
  timeoutMs?: number;
  /** The fetch implementation; defaults to the global one. */
  fetchImpl?: typeof fetch;
  /** Extra static headers sent with every request. */
  headers?: Record<string, string>;
  /** The host, used when a failure has to name it. */
  host?: HostId;
}

/**
 * The wire transport — spec chapter 05 §11.2.
 */
export class FetchTransport {
  private readonly baseUrl: string;
  private readonly timeoutMs: number | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly headers: Record<string, string>;
  private readonly host: HostId;

  constructor(options: FetchTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.headers = options.headers ?? {};
    this.host = options.host ?? 'github';
  }

  /** Perform one HTTP request — spec chapter 05 §11.2. */
  async request(req: HttpRequest): Promise<HttpResponse> {
    const url = this.buildUrl(req);
    const headers: Record<string, string> = { ...this.headers };
    for (const [name, value] of Object.entries(req.headers ?? {})) {
      headers[name] = value;
    }
    const timeoutMs = req.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            controller.abort();
          }, timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        method: req.method,
        headers,
        ...(req.body === undefined ? {} : { body: req.body as NonNullable<RequestInit['body']> }),
        signal: controller.signal,
      });
      const body = new Uint8Array(await response.arrayBuffer());
      return createHttpResponse({
        status: response.status,
        headers: lowerCasedHeaders(response.headers),
        body,
        attempts: 1,
        host: this.host,
      });
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        throw new TransportError({
          kind: 'timeout',
          host: this.host,
          message: `the request to ${url} timed out`,
          method: req.method,
          url,
          timeoutMs,
        });
      }
      const code = errorCode(err);
      throw new TransportError({
        kind: 'network',
        host: this.host,
        message: err instanceof Error ? err.message : String(err),
        code,
        socketCode: code,
        method: req.method,
        url,
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /** The rate-limit state of the wire — the tracker lives in the auth layer. */
  rateLimit(): RateLimitState {
    return { host: this.host, exhausted: false, observedAt: Date.now() };
  }

  /** Release the resources of the wire. */
  async close(): Promise<void> {
    return Promise.resolve();
  }

  /** The URL of a request — the path is relative to the base URL. */
  private buildUrl(req: HttpRequest): string {
    const base = `${this.baseUrl}${req.path}`;
    if (req.query === undefined) return base;
    const parts: string[] = [];
    for (const [name, value] of Object.entries(req.query)) {
      if (value === undefined || value === null) continue;
      parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
    }
    return parts.length === 0 ? base : `${base}?${parts.join('&')}`;
  }
}

/** Lower-case the header names and join repeated values — spec chapter 05 §5. */
function lowerCasedHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    const key = name.toLowerCase();
    const existing = out[key];
    out[key] = existing === undefined ? value : `${existing}, ${value}`;
  });
  return out;
}

/** Whether an error is an abort. */
function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { name?: unknown; code?: unknown };
  return record.name === 'AbortError' || record.code === 'ABORT_ERR';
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
