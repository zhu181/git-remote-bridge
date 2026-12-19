/**
 * The replay seam — spec chapter 05 §11.3.
 *
 * `RecordedTransport` replaces the wire in tests: it records what was asked for and replays
 * recorded responses, so that the real auth, retry and error-translation code runs against
 * recorded bytes.
 */

import type { HostId } from '../model/index.js';
import type { RateLimitState } from '../errors/index.js';
import { createHttpResponse, TransportError } from './errors.js';
import { isRedactedQueryParam } from './redact.js';
import type { Clock, HttpRequest, HttpResponse } from './types.js';
import { systemClock } from './types.js';

/**
 * One recorded exchange — spec chapter 05 §11.3.
 */
export interface RecordedExchange {
  /** Method + path (path only, no host) used to match the request. */
  method: string;
  path: string;
  /** Optional query subset that must match. */
  query?: Record<string, string>;
  status: number;
  headers?: Record<string, string>;
  /** The raw body text. */
  body?: string;
  /** Simulate a transport-level failure instead of a response. */
  error?: { code: string; message?: string };
  /** Simulated latency in ms. */
  delayMs?: number;
}

/** The options of a {@link RecordedTransport}. */
export interface RecordedTransportOptions {
  /** The host the recorded exchanges belong to. */
  host?: HostId;
  /** The clock used to honour `delayMs`. */
  clock?: Clock;
}

/**
 * The replaying transport — spec chapter 05 §11.3.
 */
export class RecordedTransport {
  /** Every request that was made, in order, for assertions. */
  readonly calls: HttpRequest[] = [];

  private readonly exchanges: RecordedExchange[];
  private readonly used: boolean[];
  private readonly matches = new Map<string, number>();
  private readonly host: HostId;
  private readonly clock: Clock;

  constructor(exchanges: RecordedExchange[], options: RecordedTransportOptions = {}) {
    this.exchanges = exchanges;
    this.used = exchanges.map(() => false);
    this.host = options.host ?? 'github';
    this.clock = options.clock ?? systemClock;
  }

  /** How often a path was matched — spec chapter 05 §11.3. */
  matchCount(path: string): number {
    return this.matches.get(path) ?? 0;
  }

  /** Replay one exchange — spec chapter 05 §11.3. */
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push({
      ...req,
      ...(req.query === undefined ? {} : { query: { ...req.query } }),
      ...(req.form === undefined ? {} : { form: { ...req.form } }),
    });

    const found = this.findMatch(req);
    if (found === undefined) {
      throw new TransportError({
        kind: 'network',
        host: this.host,
        message: `no recorded exchange for ${req.method} ${req.path}`,
        code: 'ENOMATCH',
        socketCode: 'ENOMATCH',
        method: req.method,
      });
    }

    const exchange = found.exchange;
    this.matches.set(exchange.path, (this.matches.get(exchange.path) ?? 0) + 1);

    if (exchange.delayMs !== undefined && exchange.delayMs > 0) {
      await this.clock.sleep(exchange.delayMs);
    }

    if (exchange.error !== undefined) {
      throw new TransportError({
        kind: 'network',
        host: this.host,
        message:
          exchange.error.message ?? `the recorded exchange failed with ${exchange.error.code}`,
        code: exchange.error.code,
        socketCode: exchange.error.code,
        method: req.method,
      });
    }

    return createHttpResponse({
      status: exchange.status,
      headers: lowerCasedHeaders(exchange.headers ?? {}),
      body: exchange.body ?? '',
      attempts: 1,
      host: this.host,
    });
  }

  /** The rate-limit state of the wire — the tracker lives in the auth layer. */
  rateLimit(): RateLimitState {
    return { host: this.host, exhausted: false, observedAt: this.clock.now() };
  }

  /** Release the resources of the wire. */
  async close(): Promise<void> {
    return Promise.resolve();
  }

  /**
   * Find the exchange that answers a request — spec chapter 05 §11.3.
   *
   * Matching is first-match, in order. An exchange is consumed once unless its path ends with
   * the literal `*`, which makes it reusable.
   */
  private findMatch(req: HttpRequest): { exchange: RecordedExchange; index: number } | undefined {
    for (let index = 0; index < this.exchanges.length; index += 1) {
      const exchange = this.exchanges[index];
      if (exchange === undefined) continue;
      // A consumed exchange is only reusable when its path is a wildcard.
      if (this.used[index] === true && !exchange.path.endsWith('*')) continue;
      if (!matchesMethod(exchange.method, req.method)) continue;
      if (!matchesPath(exchange.path, req.path)) continue;
      if (!matchesQuery(exchange.query, req)) continue;
      if (!exchange.path.endsWith('*')) this.used[index] = true;
      return { exchange, index };
    }
    return undefined;
  }
}

/**
 * Load recorded exchanges from the JSON shape of spec chapter 05 §11.4.
 *
 * Throws an `Error` on a malformed file.
 */
export function loadRecordedExchanges(json: unknown): RecordedExchange[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new Error('a recorded-exchange file must hold an object');
  }
  const record = json as { version?: unknown; exchanges?: unknown };
  if (typeof record.version !== 'number') {
    throw new Error('a recorded-exchange file must carry a version');
  }
  if (!Array.isArray(record.exchanges)) {
    throw new Error('a recorded-exchange file must carry an exchanges array');
  }
  return record.exchanges.map((exchange, index) => {
    if (typeof exchange !== 'object' || exchange === null) {
      throw new Error(`exchange ${index} is not an object`);
    }
    const item = exchange as Partial<RecordedExchange>;
    if (typeof item.method !== 'string' || typeof item.path !== 'string') {
      throw new Error(`exchange ${index} must carry a method and a path`);
    }
    if (typeof item.status !== 'number') {
      throw new Error(`exchange ${index} must carry a status`);
    }
    return {
      method: item.method,
      path: item.path,
      ...(item.query === undefined ? {} : { query: item.query }),
      status: item.status,
      ...(item.headers === undefined ? {} : { headers: item.headers }),
      ...(item.body === undefined ? {} : { body: item.body }),
      ...(item.error === undefined ? {} : { error: item.error }),
      ...(item.delayMs === undefined ? {} : { delayMs: item.delayMs }),
    };
  });
}

/** Whether the method of an exchange matches the method of a request. */
function matchesMethod(exchangeMethod: string, requestMethod: string): boolean {
  return exchangeMethod.toUpperCase() === requestMethod.toUpperCase();
}

/** Whether the path of an exchange matches the path of a request. */
function matchesPath(exchangePath: string, requestPath: string): boolean {
  if (exchangePath.endsWith('*')) {
    const prefix = exchangePath.slice(0, -1);
    return requestPath.startsWith(prefix);
  }
  return exchangePath === requestPath;
}

/** Whether every query key of an exchange matches the query of a request. */
function matchesQuery(
  exchangeQuery: Record<string, string> | undefined,
  req: HttpRequest,
): boolean {
  if (exchangeQuery === undefined) return true;
  for (const [name, value] of Object.entries(exchangeQuery)) {
    // Credential-bearing fields never have to match: replay is credential-blind so a
    // synthetic token in the adapter request works against a sanitized fixture.
    if (isRedactedQueryParam(name)) continue;
    const actual = req.query?.[name];
    if (actual === undefined || actual === null) return false;
    if (String(actual) !== value) return false;
  }
  return true;
}

/** Lower-case the header names — spec chapter 05 §5. */
function lowerCasedHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name.toLowerCase()] = value;
  }
  return out;
}
