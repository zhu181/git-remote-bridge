/**
 * A fetch stub that replays recorded exchanges — the SDK's half of the fixture machinery of
 * spec chapter 06 §4.
 *
 * The SDK builds its provider over `core`'s HTTP transport, which reads `globalThis.fetch` when
 * the transport is created. The stub is therefore installed before a bridge is created and
 * removed afterwards.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One recorded request/response pair. */
export interface RecordedExchange {
  method: string;
  path: string;
  status: number;
  headers?: Record<string, string>;
  body: string;
  bodySha256?: string;
}

/** A recorded fixture — spec chapter 06 §4.2. */
export interface RecordedFixture {
  version: number;
  host: string;
  scenario: string;
  recordedBy: string;
  exchanges: RecordedExchange[];
}

/** A request the stub has seen. */
export interface RecordedRequest {
  method: string;
  url: string;
  pathname: string;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The directory of the SDK's fixtures. */
export const fixturesDir = join(here, '..', 'fixtures');

/**
 * Load a recorded fixture and check its body digests — spec chapter 06 §7.
 */
export function loadFixture(name: string): RecordedFixture {
  const path = join(fixturesDir, name);
  const fixture = JSON.parse(readFileSync(path, 'utf8')) as RecordedFixture;
  for (const exchange of fixture.exchanges) {
    const digest = createHash('sha256').update(exchange.body).digest('hex');
    if (exchange.bodySha256 !== undefined && exchange.bodySha256 !== digest) {
      throw new Error(
        `fixture ${name}: the digest of ${exchange.method} ${exchange.path} does not match`,
      );
    }
  }
  return fixture;
}

/** The installed stub. */
export interface RecordedFetch {
  /** The requests the stub has seen, in order. */
  readonly requests: RecordedRequest[];
  /** Remove the stub and restore the original `fetch`. */
  restore(): void;
}

/**
 * Install a fetch stub that answers with the recorded exchanges.
 *
 * An exchange matches when the method matches and the request path ends with the recorded path
 * (the recorded path is relative to the host's API base URL).
 */
export function installRecordedFetch(fixtures: readonly RecordedFixture[]): RecordedFetch {
  const requests: RecordedRequest[] = [];
  const original = globalThis.fetch;

  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();
    requests.push({ method, url: url.toString(), pathname: url.pathname });

    for (const fixture of fixtures) {
      for (const exchange of fixture.exchanges) {
        if (exchange.method.toUpperCase() !== method) continue;
        if (url.pathname !== exchange.path && !url.pathname.endsWith(exchange.path)) continue;
        return new Response(exchange.body, {
          status: exchange.status,
          headers: exchange.headers ?? { 'content-type': 'application/json' },
        });
      }
    }
    throw new Error(`no recorded exchange for ${method} ${url.pathname}`);
  };

  globalThis.fetch = stub as unknown as typeof fetch;

  return {
    requests,
    restore(): void {
      globalThis.fetch = original;
    },
  };
}
