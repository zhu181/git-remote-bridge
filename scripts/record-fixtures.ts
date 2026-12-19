// `npm run fixtures:record` — the recorder of spec chapter 06 §5.1.
//
// It is the only supported way to produce or refresh a fixture: manual, credentialed, and never
// part of `npm run check`.
//
//   npm run fixtures:record -- --host=github --scenario=repository.get.ok
//   npm run fixtures:record -- --host=gitlab --scenario=pull-request.list.page1
//   npm run fixtures:record -- --host=github --all
//
// Phases, fixed by chapter 06 §5.1 (the raw capture never touches disk):
//   1. resolve credentials — GITHUB_TOKEN / GITHUB_TOKEN-style fallbacks per host;
//   2. capture — every request/response pair is held in memory as a RecordedExchange;
//   3. drive — the scenario catalogue (`packages/core/test/fixtures/scenarios.ts`) supplies the
//      exact request (method, path, query, host) the adapter would issue;
//   4. sanitize, hash, write — every payload goes through `scripts/sanitize-fixtures.ts`, the
//      directory's manifest is re-pinned with the manifest code below, and the previous file is
//      restored when the write does not verify.
//
// A recording run that produces an unexpected status aborts with a non-zero exit and writes
// nothing (chapter 06 §5.1).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FIXTURES_DIR,
  fixturePath,
  type FixtureFile,
  type FixtureProvenance,
  type FixtureResource,
} from '../packages/core/test/support/fixture-loader.js';
import { SCENARIOS, type ScenarioDefinition } from '../packages/core/test/fixtures/scenarios.js';
import { OWNER } from '../packages/core/test/support/identities.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import core's public entry point
import {
  HOST_IDS,
  HOST_PROFILES,
  buildAuthHeaders,
  type HostId,
  type RecordedExchange,
} from '../packages/core/src/index.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import { findFixtureCredentialViolations } from '../packages/core/test/support/sanitize.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import {
  LIVE_TOKEN_ENVS,
  liveApiBaseUrlEnvName,
  resolveLiveToken,
} from '../packages/core/test/support/live-env.js';
import {
  createSanitizeState,
  findSecretViolations,
  sanitizeFixtureDocument,
  serializeFixture,
  type SanitizeableExchange,
  type SanitizeableFixture,
} from './sanitize-fixtures.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The name the fixture files are written under, chapter 06 §4.1. */
const RECORDED_BY_PREFIX = 'scripts/record-fixtures.ts';

/** The manifest of chapter 06 §4.2. */
export interface ManifestEntry {
  path: string;
  sha256: string;
  host?: string;
  resource?: string;
  scenario?: string;
  recordedAt?: string;
  [key: string]: unknown;
}

/** A fixture directory's manifest — chapter 06 §4.2. */
export interface FixtureManifest {
  version: 1;
  fixtures: ManifestEntry[];
}

/** The SHA-256 of a fixture file's UTF-8 bytes, as the manifest pins it. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function listFixtureFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listFixtureFiles(full)));
    } else if (entry.name.endsWith('.json') && entry.name !== 'manifest.json') {
      found.push(full);
    }
  }
  return found.sort();
}

const RESOURCE_BY_NAME: Record<string, FixtureResource> = {
  comments: 'comment',
  comment: 'comment',
  issues: 'issue',
  issue: 'issue',
  labels: 'label',
  label: 'label',
  pulls: 'pull-request',
  'pull-request': 'pull-request',
  repos: 'repository',
  repository: 'repository',
};

/** Derive the manifest metadata of a fixture file the manifest does not list yet. */
function deriveEntry(
  relative: string,
  parsed: Record<string, unknown>,
  sha256: string,
): ManifestEntry {
  const entry: ManifestEntry = { path: relative, sha256 };
  if (typeof parsed['host'] === 'string') entry.host = parsed['host'];
  else {
    for (const host of HOST_IDS) {
      if (relative.startsWith(`${host}-`) || relative.startsWith(`${host}/`)) {
        entry.host = host;
        break;
      }
    }
  }

  const scenario = typeof parsed['scenario'] === 'string' ? parsed['scenario'] : undefined;
  if (scenario !== undefined) entry.scenario = scenario;

  if (typeof parsed['resource'] === 'string') entry.resource = parsed['resource'];
  else if (scenario !== undefined) {
    const resource = RESOURCE_BY_NAME[scenario.split('.')[0] ?? ''];
    if (resource !== undefined) entry.resource = resource;
  }

  if (typeof parsed['recordedAt'] === 'string') entry.recordedAt = parsed['recordedAt'];
  return entry;
}

/**
 * Recompute the `fixtures` array of a directory's manifest — the pinning code of chapter 06 §4.2.
 *
 * The array is the single index: every `.json` file is listed with the sha256 of its bytes,
 * entries for files that disappeared are dropped, and the metadata of an existing entry is kept.
 * `overrides` replaces metadata for the fixtures a recording run just wrote.
 */
export async function buildManifest(
  dir: string,
  overrides: ReadonlyMap<string, Partial<ManifestEntry>> = new Map(),
): Promise<{ manifest: FixtureManifest; changed: boolean; text: string }> {
  const manifestPath = path.join(dir, 'manifest.json');
  const previousText = existsSync(manifestPath) ? await readFile(manifestPath, 'utf8') : undefined;
  const previous =
    previousText === undefined
      ? { version: 1 as const, fixtures: [] as ManifestEntry[] }
      : (JSON.parse(previousText) as FixtureManifest);
  const previousByPath = new Map(previous.fixtures.map((entry) => [entry.path, entry]));

  const entries: ManifestEntry[] = [];
  for (const file of await listFixtureFiles(dir)) {
    const relative = path.relative(dir, file).split(path.sep).join('/');
    const raw = await readFile(file, 'utf8');
    const sha256 = sha256Text(raw);
    const prior = previousByPath.get(relative);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const entry: ManifestEntry =
      prior === undefined ? deriveEntry(relative, parsed, sha256) : { ...prior, sha256 };
    const override = overrides.get(relative);
    if (override !== undefined) Object.assign(entry, override, { path: relative, sha256 });
    entries.push(entry);
  }
  entries.sort((left, right) => left.path.localeCompare(right.path));

  const manifest: FixtureManifest = { version: 1, fixtures: entries };
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, changed: previousText !== text, text };
}

/**
 * Pin a fixture directory's manifest in place — the recorder calls it after a write, and a
 * re-pin of an untouched corpus is a no-op.
 */
export async function pinFixtureDirectory(
  dir: string,
  overrides: ReadonlyMap<string, Partial<ManifestEntry>> = new Map(),
): Promise<boolean> {
  const { changed, text } = await buildManifest(dir, overrides);
  if (changed) await writeFile(path.join(dir, 'manifest.json'), text, 'utf8');
  return changed;
}

/** The credential candidates of a host, in precedence order (chapter 06 §5.1 / chapter 03 §6.2). */
export const TOKEN_ENV: Record<HostId, readonly string[]> = LIVE_TOKEN_ENVS;

/** Resolve the recording token of a host from the environment, or `undefined`. */
export function resolveToken(host: HostId): { name: string; token: string } | undefined {
  return resolveLiveToken(host);
}

/** The recording base URL of a host: per-host override, legacy override, or profile default. */
export function resolveApiBaseUrl(host: HostId): string {
  const perHost = process.env[liveApiBaseUrlEnvName(host)];
  if (perHost !== undefined && perHost.trim() !== '') return perHost.trim().replace(/\/+$/, '');
  const generic = process.env['GRB_API_BASE_URL'];
  if (generic !== undefined && generic.trim() !== '') return generic.trim().replace(/\/+$/, '');
  return HOST_PROFILES[host].apiBaseUrl.replace(/\/+$/, '');
}

/** The write scenarios whose request body the scenario catalogue does not declare. */
function isRecordable(scenario: ScenarioDefinition): { ok: true } | { ok: false; reason: string } {
  if (scenario.request.method !== 'GET') {
    return {
      ok: false,
      reason:
        'the scenario catalogue declares no request body, so the recorder cannot issue the write',
    };
  }
  if (scenario.id === 'errors.network' || scenario.id === 'errors.timeout') {
    return { ok: false, reason: 'a synthetic transport failure has no live host counterpart' };
  }
  return { ok: true };
}

/** The status a scenario declares, or `undefined` when it declares only success. */
function expectedStatus(scenario: ScenarioDefinition): number | '2xx' {
  const coded = /^errors\.(\d{3})(?:-|$)/.exec(scenario.id);
  if (coded !== null) return Number(coded[1]);
  if (scenario.id.endsWith('.not-found')) return 404;
  return '2xx';
}

function statusMatches(expected: number | '2xx', status: number): boolean {
  return expected === '2xx' ? status >= 200 && status < 300 : status === expected;
}

/** A recorded exchange plus the pin the manifest and the fixture both carry. */
type PinnedExchange = SanitizeableExchange & RecordedExchange & { bodySha256: string };

/** One request/response pair captured in memory — chapter 06 §5.3. */
interface Captured {
  scenario: ScenarioDefinition;
  exchange: RecordedExchange;
  apiBaseUrl: string;
}

/** Drive one scenario against the host and capture the exchange. */
async function capture(
  scenario: ScenarioDefinition,
  token: string,
  baseUrl: string,
): Promise<Captured> {
  const profile = HOST_PROFILES[scenario.host];
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${scenario.request.path}`);
  for (const [key, value] of Object.entries(scenario.request.query ?? {})) {
    url.searchParams.set(key, value);
  }
  const headers: Record<string, string> = {
    accept: profile.acceptHeader,
    'user-agent': 'git-remote-bridge-fixture-recorder',
  };
  const placement = profile.auth['pat'];
  if (placement === undefined) {
    throw new Error(`the ${scenario.host} profile declares no PAT auth placement`);
  }
  if (placement.type === 'header') {
    const authHeaders = buildAuthHeaders({ host: scenario.host, token, kind: 'pat' }, profile);
    for (const [name, value] of Object.entries(authHeaders)) headers[name.toLowerCase()] = value;
  } else {
    url.searchParams.set('access_token', token);
  }
  const response = await fetch(url, { method: scenario.request.method, headers });
  const body = await response.text();
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    responseHeaders[name.toLowerCase()] = value;
  });
  const exchange: RecordedExchange = {
    method: scenario.request.method,
    path: scenario.request.path,
    ...(scenario.request.query === undefined ? {} : { query: scenario.request.query }),
    status: response.status,
    headers: responseHeaders,
    body,
  };
  return { scenario, exchange, apiBaseUrl: baseUrl };
}

/** The fixture document the recording run writes — chapter 06 §4.1. */
interface RecordedFixtureDocument extends SanitizeableFixture {
  version: 1;
  host: ScenarioDefinition['host'];
  resource: FixtureResource;
  scenario: string;
  recordedAt: string;
  recordedBy: string;
  source: { apiBaseUrl: string; account: string; product?: string; productVersion?: string };
  provenance: FixtureProvenance;
  substitutions: Record<string, string>;
  sanitized: string[];
  exchanges: PinnedExchange[];
}

async function recordedBy(): Promise<string> {
  const manifest = JSON.parse(
    await readFile(path.join(root, 'packages', 'core', 'package.json'), 'utf8'),
  ) as { version?: string };
  return `${RECORDED_BY_PREFIX}@${manifest.version ?? '0.0.0'}`;
}

interface PriorFixtureMetadata {
  references: string[];
  product?: string;
  productVersion?: string;
}

async function readPriorMetadata(file: string): Promise<PriorFixtureMetadata> {
  const metadata: PriorFixtureMetadata = { references: [] };
  if (!existsSync(file)) return metadata;
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    const provenance = parsed['provenance'];
    if (provenance !== null && typeof provenance === 'object' && !Array.isArray(provenance)) {
      const references = (provenance as { references?: unknown }).references;
      if (Array.isArray(references)) {
        metadata.references = references.filter(
          (reference): reference is string => typeof reference === 'string' && reference !== '',
        );
      }
    }
    const source = parsed['source'];
    if (source !== null && typeof source === 'object' && !Array.isArray(source)) {
      const value = source as { product?: unknown; productVersion?: unknown };
      if (typeof value.product === 'string' && value.product !== '') {
        metadata.product = value.product;
      }
      if (typeof value.productVersion === 'string' && value.productVersion !== '') {
        metadata.productVersion = value.productVersion;
      }
    }
  } catch {
    return metadata;
  }
  return metadata;
}

/** The sanitized, hashed fixture file of one captured exchange. */
async function buildFixture(
  captured: Captured,
): Promise<{ document: RecordedFixtureDocument; text: string; relative: string }> {
  const { scenario, exchange, apiBaseUrl } = captured;
  const relative = path
    .relative(FIXTURES_DIR, fixturePath(scenario.host, scenario.id))
    .split(path.sep)
    .join('/');
  const file = path.join(FIXTURES_DIR, relative.split('/').join(path.sep));
  const prior = await readPriorMetadata(file);
  const sourceMetadata: RecordedFixtureDocument['source'] = { apiBaseUrl, account: OWNER };
  if (prior.product !== undefined) sourceMetadata.product = prior.product;
  if (prior.productVersion !== undefined) sourceMetadata.productVersion = prior.productVersion;
  const state = createSanitizeState();
  const source: RecordedFixtureDocument = {
    version: 1,
    host: scenario.host,
    resource: scenario.resource,
    scenario: scenario.id,
    recordedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    recordedBy: await recordedBy(),
    source: sourceMetadata,
    provenance: { kind: 'recorded', references: prior.references },
    substitutions: {},
    sanitized: [],
    exchanges: [{ ...exchange, bodySha256: sha256Text(exchange.body ?? '') } as PinnedExchange],
  };
  const { fixture } = sanitizeFixtureDocument(source, state);
  const text = serializeFixture(fixture);
  const violations = [
    ...new Set([
      ...findSecretViolations(text),
      ...findFixtureCredentialViolations(JSON.parse(text) as unknown as FixtureFile),
    ]),
  ];
  if (violations.length > 0) {
    throw new Error(
      `the sanitizer left ${violations.join(', ')} in ${scenario.host}/${scenario.id}; refusing to write`,
    );
  }
  return { document: fixture, text, relative };
}

/** Write one fixture atomically (verify, roll back on failure) — chapter 06 §5.1. */
async function writeVerified(file: string, text: string): Promise<void> {
  const previous = existsSync(file) ? await readFile(file, 'utf8') : undefined;
  await writeFile(file, text, 'utf8');
  try {
    const written = await readFile(file, 'utf8');
    if (written !== text) throw new Error('the written file does not read back byte-identically');
    if (sha256Text(written) !== sha256Text(text)) throw new Error('the written file changed');
    const { fixture } = sanitizeFixtureDocument(JSON.parse(written) as Record<string, unknown>);
    if (serializeFixture(fixture) !== written) {
      throw new Error('the written fixture is not idempotent under the sanitizer');
    }
  } catch (error) {
    if (previous === undefined) await unlink(file);
    else await writeFile(file, previous, 'utf8');
    throw error;
  }
}

interface ParsedArgs {
  host?: HostId | 'all';
  scenario?: string;
  all: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = { all: false };
  for (const arg of argv) {
    if (arg === '--all') {
      parsed.all = true;
      continue;
    }
    if (arg.startsWith('--host=')) {
      const value = arg.slice('--host='.length);
      if (value !== 'all' && !HOST_IDS.includes(value as HostId)) {
        throw new Error(`--host must be one of ${[...HOST_IDS, 'all'].join(', ')}, not ${value}`);
      }
      parsed.host = value as HostId | 'all';
      continue;
    }
    if (arg.startsWith('--scenario=')) {
      parsed.scenario = arg.slice('--scenario='.length);
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return parsed;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.length === 0) {
    console.log(
      `usage: npm run fixtures:record -- --host=<${[...HOST_IDS, 'all'].join('|')}> (--scenario=<id> | --all)`,
    );
    process.exit(argv.length === 0 ? 2 : 0);
  }

  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`fixtures:record — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (args.host === undefined) {
    console.error(
      `fixtures:record — --host=<${[...HOST_IDS, 'all'].join('|')}> is required (chapter 06 §5.1)`,
    );
    process.exit(2);
  }
  if (!args.all && args.scenario === undefined) {
    console.error('fixtures:record — --scenario=<id> or --all is required (chapter 06 §5.1)');
    process.exit(2);
  }
  const targetHosts: HostId[] = args.host === 'all' ? [...HOST_IDS] : [args.host];
  const allHosts = args.host === 'all';
  const tasks: Array<{
    host: HostId;
    token: string;
    apiBaseUrl: string;
    scenarios: ScenarioDefinition[];
  }> = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const host of targetHosts) {
    const token = resolveToken(host);
    if (token === undefined) {
      if (allHosts) {
        console.warn(
          `fixtures:record — skipped ${host}: no credential ` +
            `(set one of ${TOKEN_ENV[host].join(', ')})`,
        );
        continue;
      }
      console.error(
        `fixtures:record — no ${host} credential; set one of ${TOKEN_ENV[host].join(', ')} ` +
          '(a read-only token scoped to the fixture account)',
      );
      process.exit(2);
    }
    const available = SCENARIOS.filter((scenario) => scenario.host === host);
    const selected =
      args.scenario === undefined
        ? available
        : available.filter((scenario) => scenario.id === args.scenario);
    if (selected.length === 0) {
      if (allHosts) {
        console.warn(
          `fixtures:record — skipped ${host}: ` +
            (args.scenario === undefined
              ? 'no scenarios are declared for this host yet'
              : `no scenario named ${args.scenario} is declared for this host`),
        );
        continue;
      }
      console.error(
        `fixtures:record — no ${host} scenario named ${String(args.scenario)}; known ids: ` +
          [...new Set(available.map((scenario) => scenario.id))].join(', '),
      );
      process.exit(2);
    }
    const recordable: ScenarioDefinition[] = [];
    for (const scenario of selected) {
      const check = isRecordable(scenario);
      if (check.ok) recordable.push(scenario);
      else skipped.push({ id: `${host}/${scenario.id}`, reason: check.reason });
    }
    if (recordable.length === 0) {
      if (allHosts) continue;
      for (const skip of skipped)
        console.error(`fixtures:record — cannot record ${skip.id}: ${skip.reason}`);
      process.exit(1);
    }
    tasks.push({
      host,
      token: token.token,
      apiBaseUrl: resolveApiBaseUrl(host),
      scenarios: recordable,
    });
  }

  if (tasks.length === 0) {
    for (const skip of skipped) {
      console.warn(`fixtures:record — skipped ${skip.id}: ${skip.reason}`);
    }
    console.log('fixtures:record — nothing to record; no configured host had scenarios.');
    return;
  }

  // Phase 2/3: capture every exchange in memory; nothing touches disk yet.
  const captured: Captured[] = [];
  for (const task of tasks) {
    for (const scenario of task.scenarios) {
      const result = await capture(scenario, task.token, task.apiBaseUrl);
      const expected = expectedStatus(scenario);
      if (!statusMatches(expected, result.exchange.status)) {
        console.error(
          `fixtures:record — ${task.host}/${scenario.id} answered ${result.exchange.status}, ` +
            `expected ${String(expected)}; nothing was written (chapter 06 §5.1)`,
        );
        process.exit(1);
      }
      captured.push(result);
    }
  }

  // Phase 4: sanitize, hash, write, then re-pin the directory's manifest.
  const overrides = new Map<string, Partial<ManifestEntry>>();
  for (const item of captured) {
    const built = await buildFixture(item);
    const file = path.join(FIXTURES_DIR, built.relative.split('/').join(path.sep));
    await writeVerified(file, built.text);
    overrides.set(built.relative, {
      host: built.document.host,
      resource: built.document.resource,
      scenario: built.document.scenario,
      recordedAt: built.document.recordedAt,
    });
    console.log(`recorded: ${built.relative}`);
  }
  const repinned = await pinFixtureDirectory(FIXTURES_DIR, overrides);
  console.log(
    repinned
      ? 'fixtures:record — manifest.json re-pinned'
      : 'fixtures:record — manifest.json unchanged',
  );
  for (const skip of skipped) {
    console.warn(`fixtures:record — skipped ${skip.id}: ${skip.reason}`);
  }
}

const invokedPath = process.argv[1] === undefined ? undefined : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}
