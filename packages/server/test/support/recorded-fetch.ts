/**
 * The recorded-fixture transport of the server tests.
 *
 * The tests never touch the network: `installRecordedFetch` replaces `globalThis.fetch` with a
 * stub that answers from the recorded exchanges of a fixture. The original `fetch` is kept so
 * that the test client can still talk to the loopback server.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One recorded exchange. */
export interface RecordedExchange {
  /** The HTTP method. */
  readonly method: string;
  /** The path, without the query. */
  readonly path: string;
  /** The status; `200` when the fixture does not say. */
  readonly status?: number;
  /** Query parameters that must match for the exchange to answer. */
  readonly query?: Readonly<Record<string, string>>;
  /** The response body. */
  readonly body?: unknown;
  /** The response headers. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** One recorded fixture. */
export interface RecordedFixture {
  readonly version: number;
  readonly host: string;
  readonly scenario: string;
  readonly exchanges: readonly RecordedExchange[];
}

/** One request the stub saw. */
export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Record<string, string>;
  readonly body: string | undefined;
}

/** The stub and the requests it saw. */
export interface RecordedFetch {
  readonly requests: RecordedRequest[];
  restore(): void;
}

/** The directory of the fixtures. */
const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/** Load a fixture of the test corpus. */
export function loadFixture(name: string): RecordedFixture {
  const path = join(FIXTURE_DIR, `${name}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as RecordedFixture;
}

/** Load several fixtures of the test corpus. */
export function loadFixtures(...names: string[]): RecordedFixture[] {
  return names.map(loadFixture);
}

/**
 * Replace `globalThis.fetch` with a stub that answers from the fixtures.
 *
 * The first exchange whose method and path match — and whose query matchers all hold — answers
 * the request. An unmatched request fails loudly, so a test never passes against a wrong host
 * call.
 */
export function installRecordedFetch(fixtures: readonly RecordedFixture[]): RecordedFetch {
  const original = globalThis.fetch;
  const requests: RecordedRequest[] = [];
  const counters = new Map<string, number>();
  const exchanges = fixtures.flatMap((fixture) => fixture.exchanges);
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = (init?.method ?? 'GET').toUpperCase();
    const query: Record<string, string> = {};
    url.searchParams.forEach((value, name) => {
      query[name] = value;
    });
    requests.push({
      method,
      path: url.pathname,
      query,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const candidates = exchanges.filter(
      (candidate) =>
        candidate.method.toUpperCase() === method &&
        candidate.path === url.pathname &&
        (candidate.query === undefined ||
          Object.entries(candidate.query).every(([name, value]) => query[name] === value)),
    );
    if (candidates.length === 0) {
      throw new Error(`no recorded exchange for ${method} ${url.pathname}`);
    }
    // Repeated calls to the same endpoint answer in the recorded order, so a mutation that the
    // host echoes back with a second read is recorded as two exchanges.
    const signature = Object.keys(query)
      .sort()
      .map((name) => `${name}=${query[name]}`)
      .join('&');
    const key = `${method} ${url.pathname}?${signature}`;
    const seen = counters.get(key) ?? 0;
    counters.set(key, seen + 1);
    const exchange = candidates[Math.min(seen, candidates.length - 1)];
    if (exchange === undefined) {
      throw new Error(`no recorded exchange for ${method} ${url.pathname}`);
    }
    const status = exchange.status ?? 200;
    const headers = new Headers(exchange.headers ?? {});
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    const body = exchange.body === undefined ? '' : JSON.stringify(exchange.body);
    // A 204 (and the other null-body statuses) must not carry a body.
    if (status === 204 || status === 205 || status === 304) {
      return new Response(null, { status, headers });
    }
    return new Response(body, { status, headers });
  }) as typeof fetch;
  return {
    requests,
    restore(): void {
      globalThis.fetch = original;
    },
  };
}
