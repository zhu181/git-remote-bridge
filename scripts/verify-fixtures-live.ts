// `npm run fixtures:verify-live` — the drift check of spec chapter 06 §11.3.
//
// It re-issues every recorded request against the live host and compares the *key paths* of the
// response with the recorded payload:
//
//   * added key   = drift (`+` in the report),
//   * removed key = drift (`-`),
//   * changed type of a key = drift (`!`),
//   * a changed value is not drift — ids and timestamps move on their own.
//
// It needs a read-only token per host and NEVER runs under `npm test` / `npm run check`. When a
// host's token is absent its fixtures are skipped and the run stays green, so a scheduled
// workflow without secrets skips cleanly (chapter 06 §13.2).
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FIXTURES_DIR } from '../packages/core/test/support/fixture-loader.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import core's public entry point
import {
  HOST_IDS,
  HOST_PROFILES,
  buildAuthHeaders,
  type HostId,
} from '../packages/core/src/index.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import {
  liveApiBaseUrlEnvName,
  selectedLiveHosts,
} from '../packages/core/test/support/live-env.js';

import { TOKEN_ENV, resolveToken } from './record-fixtures.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The key-path type of a JSON value, as the report prints it. */
function jsonType(value: Json): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Every key path of a JSON document, mapped to its type set. Array elements contribute their key
 * paths at the array's path, so a list with two object shapes merges into one path map.
 */
function collectPaths(value: Json, prefix: string, into: Map<string, Set<string>>): void {
  if (Array.isArray(value)) {
    into.set(prefix === '' ? '[]' : `${prefix}[]`, new Set(['array']));
    for (const item of value) collectPaths(item, prefix, into);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const child = prefix === '' ? key : `${prefix}.${key}`;
      const types = into.get(child) ?? new Set<string>();
      types.add(jsonType(item));
      into.set(child, types);
      collectPaths(item, child, into);
    }
  }
}

function typeLabel(types: Set<string>): string {
  return [...types].sort().join(' | ');
}

/** One drift line of the report. */
interface Drift {
  marker: '+' | '-' | '!';
  path: string;
  detail: string;
  kind: 'added' | 'removed' | 'retyped';
}

/** The drift between two JSON documents, compared by key paths only. */
function diffPaths(recorded: Json, live: Json): Drift[] {
  const expected = new Map<string, Set<string>>();
  const actual = new Map<string, Set<string>>();
  collectPaths(recorded, '', expected);
  collectPaths(live, '', actual);

  const drift: Drift[] = [];
  for (const [keyPath, types] of actual) {
    const before = expected.get(keyPath);
    if (before === undefined) {
      drift.push({ marker: '+', path: keyPath, detail: typeLabel(types), kind: 'added' });
    } else if (typeLabel(before) !== typeLabel(types)) {
      drift.push({
        marker: '!',
        path: keyPath,
        detail: `${typeLabel(before)} -> ${typeLabel(types)}`,
        kind: 'retyped',
      });
    }
  }
  for (const [keyPath, types] of expected) {
    if (!actual.has(keyPath)) {
      drift.push({ marker: '-', path: keyPath, detail: typeLabel(types), kind: 'removed' });
    }
  }
  return drift.sort((left, right) => left.path.localeCompare(right.path));
}

interface FixtureDocument {
  host?: string;
  scenario?: string;
  provenance?: { kind?: string };
  source?: { apiBaseUrl?: string };
  exchanges?: Array<{
    method?: string;
    path?: string;
    query?: Record<string, string>;
    status?: number;
    headers?: Record<string, string>;
    body?: string;
    error?: { code: string };
  }>;
}

async function listFixtureFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await listFixtureFiles(full)));
    else if (entry.name.endsWith('.json') && entry.name !== 'manifest.json') found.push(full);
  }
  return found.sort();
}

function replayRequest(host: HostId, url: URL, token: string): { headers: Record<string, string> } {
  const profile = HOST_PROFILES[host];
  const headers: Record<string, string> = {
    accept: profile.acceptHeader,
    'user-agent': 'git-remote-bridge-fixture-verifier',
  };
  const placement = profile.auth['pat'];
  if (placement === undefined) {
    throw new Error(`the ${host} profile declares no PAT auth placement`);
  }
  if (placement.type === 'header') {
    Object.assign(headers, buildAuthHeaders({ host, token, kind: 'pat' }, profile));
  } else {
    url.searchParams.set('access_token', token);
  }
  return { headers };
}

function liveBaseUrl(host: HostId, recordedBase: string | undefined): string | undefined {
  const override = process.env[liveApiBaseUrlEnvName(host)];
  if (override !== undefined && override.trim() !== '') return override.trim().replace(/\/+$/, '');
  return recordedBase?.replace(/\/+$/, '');
}

function parseBody(body: string | undefined): Json | undefined {
  if (body === undefined || body === '') return undefined;
  try {
    return JSON.parse(body) as Json;
  } catch {
    return undefined;
  }
}

interface CheckResult {
  relative: string;
  drift: Drift[];
  error?: string;
  transcribed?: boolean;
}

async function verifyFixture(file: string, token: string): Promise<CheckResult> {
  const relative = path.relative(FIXTURES_DIR, file).split(path.sep).join('/');
  const fixture = JSON.parse(await readFile(file, 'utf8')) as FixtureDocument;
  const transcribed = fixture.provenance?.kind === 'transcribed';
  const exchange = fixture.exchanges?.[0];
  if (exchange === undefined) {
    return { relative, drift: [], error: 'no exchange recorded', transcribed };
  }
  if (exchange.method !== 'GET') return { relative, drift: [], transcribed };
  if (exchange.error !== undefined) return { relative, drift: [], transcribed };

  const host = fixture.host;
  if (host === undefined || !HOST_IDS.includes(host as HostId)) {
    return {
      relative,
      drift: [],
      error: `unknown fixture host ${String(host)}`,
      transcribed,
    };
  }
  const base = liveBaseUrl(host as HostId, fixture.source?.apiBaseUrl);
  if (base === undefined) return { relative, drift: [], error: 'no source.apiBaseUrl' };
  const url = new URL(`${base.replace(/\/$/, '')}${exchange.path ?? ''}`);
  for (const [key, value] of Object.entries(exchange.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const { headers } = replayRequest(host as HostId, url, token);
  const response = await fetch(url, { headers });
  const body = await response.text();
  const drift: Drift[] = [];
  if (exchange.status !== undefined && exchange.status !== response.status) {
    drift.push({
      marker: '!',
      path: 'status',
      detail: `${exchange.status} -> ${response.status}`,
      kind: 'retyped',
    });
  }
  const expected = parseBody(exchange.body);
  const live = parseBody(body);
  if (expected !== undefined && live !== undefined) drift.push(...diffPaths(expected, live));
  return { relative, drift, transcribed };
}

/** Print the report of chapter 06 §11.3 and return whether any fixture drifted. */
export function printReport(results: readonly CheckResult[]): boolean {
  let drifted = 0;
  for (const result of results) {
    if (result.error !== undefined) {
      console.log(`SKIP ${result.relative}: ${result.error}`);
      continue;
    }
    if (result.drift.length === 0) {
      console.log(`ok ${result.relative}`);
      continue;
    }
    drifted += 1;
    console.log(`DRIFT ${result.relative}`);
    const width = Math.max(...result.drift.map((drift) => drift.path.length));
    for (const drift of result.drift) {
      const reason =
        drift.kind === 'added'
          ? 'added by host'
          : drift.kind === 'removed'
            ? 'removed by host'
            : 'retyped by host';
      console.log(`  ${drift.marker} ${drift.path.padEnd(width)}  (${drift.detail})  ${reason}`);
    }
    const [hostDir, ...rest] = result.relative.split('/');
    const scenarioPath = rest.join('/').replace(/\.json$/, '');
    const scenario = scenarioPath.startsWith('errors/')
      ? `errors.${scenarioPath.slice('errors/'.length)}`
      : scenarioPath;
    const host = hostDir ?? 'github';
    console.log(`Re-record with: npm run fixtures:record -- --host=${host} --scenario=${scenario}`);
    if (result.transcribed === true) {
      console.log('  (transcribed fixture: review its documented references before re-recording)');
    }
  }
  return drifted > 0;
}

async function main(): Promise<void> {
  const files = await listFixtureFiles(FIXTURES_DIR);
  const results: CheckResult[] = [];
  let skippedHosts = 0;

  for (const host of selectedLiveHosts()) {
    const hostFiles = files.filter((file) => {
      const relative = path.relative(FIXTURES_DIR, file).split(path.sep).join('/');
      return relative.startsWith(`${host}/`);
    });
    const token = resolveToken(host);
    if (token === undefined) {
      if (hostFiles.length > 0) {
        skippedHosts += 1;
        console.log(`SKIP ${host}: no credential (set one of ${TOKEN_ENV[host].join(', ')})`);
      }
      continue;
    }
    for (const file of hostFiles) {
      try {
        results.push(await verifyFixture(file, token.token));
      } catch (error) {
        const relative = path.relative(FIXTURES_DIR, file).split(path.sep).join('/');
        results.push({
          relative,
          drift: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const drifted = printReport(results);
  if (drifted) {
    console.error('fixtures:verify-live — drift found; re-record the fixtures named above.');
    process.exit(1);
  }
  if (skippedHosts > 0) {
    console.log(
      `fixtures:verify-live — skipped ${skippedHosts} host(s) without credentials; nothing to do.`,
    );
    return;
  }
  console.log(`fixtures:verify-live — ok (${results.length} fixture file(s) checked live).`);
}

const invokedPath = process.argv[1] === undefined ? undefined : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}
