/**
 * The fixture loader — spec chapter 06 §4.1.
 *
 * A fixture file records one recorded exchange (or a short sequence of them)
 * for one scenario of one host. The loader is the only way the test suite
 * reaches a fixture: it validates the file against the schema of chapter 06
 * §4.1 and it never touches the network.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HostId } from '../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { RecordedExchange } from '../../src/index.js';

/** The resources a fixture may record — spec chapter 06 §4.1. */
export type FixtureResource =
  | 'repository'
  | 'pull-request'
  | 'issue'
  | 'comment'
  | 'label'
  | 'error';

/** One recorded fixture file — spec chapter 06 §4.1. */
/** A recorded exchange as it reads back from a fixture file: the payload is a JSON string. */
export interface FixtureExchange extends RecordedExchange {
  /** The SHA-256 of the UTF-8 bytes of `body` — chapter 06 §4.1. */
  bodySha256?: string;
}

/** A readable envelope of a fixture file. */
export interface FixtureFile {
  version: 1;
  host: HostId;
  resource: FixtureResource;
  scenario: string;
  recordedAt: string;
  recordedBy: string;
  source: { apiBaseUrl: string; account: string };
  substitutions: Record<string, string>;
  sanitized: string[];
  exchanges: FixtureExchange[];
}

/** The directory the fixture corpus lives in. */
export const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
);

/**
 * The path of the fixture file of a scenario — spec chapter 06 §4.2.
 *
 * The scenario id is the file name; the error scenarios live in the shared
 * `errors/` sub-directory (`errors.404` → `errors/404.json`).
 */
export function fixturePath(host: HostId, scenario: string): string {
  const relative = scenario.startsWith('errors.')
    ? path.join('errors', `${scenario.slice('errors.'.length)}.json`)
    : `${scenario}.json`;
  return path.join(FIXTURES_DIR, host, relative);
}

/** The sha256 of a body — spec chapter 06 §4.1. */
export function bodySha256(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

/**
 * Load and validate one fixture file — spec chapter 06 §4.1.
 *
 * A file that does not match the schema is a test failure, never a silent
 * pass (spec chapter 06 §7.6).
 */
export function loadFixtureFile(filePath: string): FixtureFile {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<FixtureFile>;
  if (parsed.version !== 1) {
    throw new Error(`${filePath}: the fixture version must be 1`);
  }
  if (parsed.host !== 'github' && parsed.host !== 'gitlab') {
    throw new Error(`${filePath}: the fixture host must be github or gitlab`);
  }
  if (typeof parsed.scenario !== 'string' || parsed.scenario === '') {
    throw new Error(`${filePath}: the fixture must name its scenario`);
  }
  if (!Array.isArray(parsed.exchanges) || parsed.exchanges.length === 0) {
    throw new Error(`${filePath}: the fixture must record at least one exchange`);
  }
  for (const exchange of parsed.exchanges) {
    if (exchange.body !== undefined && exchange.bodySha256 === undefined) {
      throw new Error(`${filePath}: an exchange with a body must carry its bodySha256`);
    }
    if (exchange.body !== undefined && exchange.bodySha256 !== bodySha256(exchange.body)) {
      throw new Error(`${filePath}: the bodySha256 of an exchange does not match its body`);
    }
  }
  return parsed as FixtureFile;
}

/**
 * The recorded exchanges of a scenario — spec chapter 06 §4.1.
 *
 * This is the entry point the adapters replay: the recorded exchanges become
 * the responses of a `RecordedTransport`.
 */
export function loadExchanges(host: HostId, scenario: string): RecordedExchange[] {
  return loadFixtureFile(fixturePath(host, scenario)).exchanges;
}
