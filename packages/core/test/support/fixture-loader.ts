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
import { HOST_IDS, type HostId, type RecordedExchange } from '../../src/index.js';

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

/** How a fixture was produced — spec chapter 07 §7.1. */
export interface FixtureProvenance {
  kind: 'recorded' | 'transcribed';
  references: string[];
}

/** A readable envelope of a fixture file. */
export interface FixtureFile {
  version: 1;
  host: HostId;
  resource: FixtureResource;
  scenario: string;
  recordedAt: string;
  recordedBy: string;
  /** Missing provenance means `recorded` (spec chapter 07 §7.1). */
  provenance?: FixtureProvenance;
  source: {
    apiBaseUrl: string;
    account: string;
    product?: string;
    productVersion?: string;
  };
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

/** Resolve the provenance of a fixture; a missing provenance means `recorded`. */
export function fixtureProvenance(fixture: Pick<FixtureFile, 'provenance'>): FixtureProvenance {
  return fixture.provenance ?? { kind: 'recorded', references: [] };
}

function validateProvenance(filePath: string, value: unknown): void {
  if (value === undefined) return;
  if (value === null || typeof value !== 'object') {
    throw new Error(`${filePath}: provenance must be an object`);
  }
  const provenance = value as { kind?: unknown; references?: unknown };
  if (provenance.kind !== 'recorded' && provenance.kind !== 'transcribed') {
    throw new Error(`${filePath}: provenance.kind must be recorded or transcribed`);
  }
  if (!Array.isArray(provenance.references)) {
    throw new Error(`${filePath}: provenance.references must be a list of URLs`);
  }
  if (
    provenance.references.some((reference) => typeof reference !== 'string' || reference === '')
  ) {
    throw new Error(`${filePath}: provenance.references entries must be non-empty strings`);
  }
  if (provenance.kind === 'transcribed' && provenance.references.length === 0) {
    throw new Error(`${filePath}: a transcribed fixture must cite at least one reference`);
  }
}

function validateSource(filePath: string, value: unknown): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${filePath}: the fixture must carry a source object`);
  }
  const source = value as {
    apiBaseUrl?: unknown;
    account?: unknown;
    product?: unknown;
    productVersion?: unknown;
  };
  if (typeof source.apiBaseUrl !== 'string' || source.apiBaseUrl === '') {
    throw new Error(`${filePath}: source.apiBaseUrl must be a non-empty string`);
  }
  if (typeof source.account !== 'string') {
    throw new Error(`${filePath}: source.account must be a string`);
  }
  if (source.product !== undefined && typeof source.product !== 'string') {
    throw new Error(`${filePath}: source.product must be a string`);
  }
  if (source.productVersion !== undefined && typeof source.productVersion !== 'string') {
    throw new Error(`${filePath}: source.productVersion must be a string`);
  }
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
  if (typeof parsed.host !== 'string' || !HOST_IDS.includes(parsed.host as HostId)) {
    throw new Error(`${filePath}: the fixture host must be one of ${HOST_IDS.join(', ')}`);
  }
  validateProvenance(filePath, parsed.provenance);
  validateSource(filePath, parsed.source);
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
