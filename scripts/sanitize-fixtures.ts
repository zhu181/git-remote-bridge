// `scripts/sanitize-fixtures.ts` — the fixture sanitizer of spec chapter 06 §6.
//
// The sanitizer is the gate every recorded payload goes through before it is written (the
// recorder imports `sanitizeFixtureDocument`), and it is also a command that applies the same
// rules to a file or a directory:
//
//   npx tsx scripts/sanitize-fixtures.ts <file-or-dir> [<file-or-dir> ...] [--check]
//
// Rules of chapter 06 §6.1:
//   S1  auth headers (`authorization`, `private-token`, …) are removed;
//   S2  secret-ish JSON keys are replaced with `<redacted>`;
//   S3  e-mails become `octo-user@example.invalid`, `octo-user-2@example.invalid`, …;
//   S4  the recorded account and project names become `octo-org` / `demo-project`;
//   S5  host names become `<host>.example.invalid`, the path is preserved;
//   S6  GitHub `node_id` values become `<node-id>`;
//   S7  absolute links follow S5 (the host is rewritten, the path survives);
//   S8  numeric ids are kept;
//   S9  timestamps are kept;
//   S10 rate-limit and request-id headers are kept.
//
// The rules are idempotent: a sanitized fixture sanitizes to itself (chapter 06 §7.4).
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { USER_EMAIL } from '../packages/core/test/support/identities.js';
import {
  AUTH_HEADER_NAMES,
  HOST_REPLACEMENTS,
  NODE_ID,
  REDACTED,
  SECRET_KEYS,
  SECRET_PATTERNS,
  SUBSTITUTIONS,
  findFixtureCredentialViolations,
  findSecretViolations,
  isCredentialField,
  isFormUrlEncodedBody,
  redactTokenShapes,
} from '../packages/core/test/support/sanitize.js';
import type { FixtureFile } from '../packages/core/test/support/fixture-loader.js';

export { SECRET_PATTERNS, findSecretViolations };

/** Where a sanitized string came from — the prefix of its audit label. */
export type SanitizeContext = 'body' | 'header' | 'path' | 'query';

/** The state of one sanitizer run: the distinct e-mails and the rules that fired. */
export interface SanitizeState {
  /** e-mail as recorded → canonical identity, in order of first appearance. */
  readonly emails: Map<string, string>;
  /** The rules that fired, in the `sanitized` vocabulary of chapter 06 §4.1. */
  readonly fired: Set<string>;
}

/** A fresh sanitizer run. */
export function createSanitizeState(): SanitizeState {
  return { emails: new Map(), fired: new Set() };
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const SECRET_KEY_PATTERN = new RegExp(
  `"(${SECRET_KEYS.join('|')})"(\\s*:\\s*)"((?:[^"\\\\]|\\\\.)*)"`,
  'gi',
);

const NODE_ID_PATTERN = /"node_id"(\s*:\s*)"([^"]*)"/gi;

/** The canonical identity of one recorded e-mail — rule S3. */
function emailIdentity(recorded: string, state: SanitizeState): string {
  const known = state.emails.get(recorded);
  if (known !== undefined) return known;
  const index = state.emails.size + 1;
  const identity = index === 1 ? USER_EMAIL : `octo-user-${index}@example.invalid`;
  state.emails.set(recorded, identity);
  return identity;
}

/** Sanitize one string — the textual rules of chapter 06 §6.1. */
export function sanitizeString(
  text: string,
  context: SanitizeContext,
  state: SanitizeState,
): string {
  let result = text;

  const tokenRedacted = redactTokenShapes(result);
  if (tokenRedacted !== result) {
    state.fired.add(`${context}.token`);
    result = tokenRedacted;
  }

  result = result.replace(EMAIL_PATTERN, (match: string, offset: number) => {
    // An SSH remote (`git@host:owner/repo.git`) is not an address.
    if (match.startsWith('git@')) return match;
    if (result[offset + match.length] === ':') return match;
    if (match.endsWith('@example.invalid')) return match;
    state.fired.add(`${context}.email`);
    return emailIdentity(match, state);
  });

  result = result.replace(NODE_ID_PATTERN, (match: string, gap: string, value: string) => {
    if (value === NODE_ID) return match;
    state.fired.add(`${context}.node_id`);
    return `"node_id"${gap}"${NODE_ID}"`;
  });

  result = result.replace(
    SECRET_KEY_PATTERN,
    (match: string, key: string, gap: string, value: string) => {
      if (value === REDACTED) return match;
      state.fired.add(`${context}.token`);
      return `"${key}"${gap}"${REDACTED}"`;
    },
  );

  for (const [from, to] of HOST_REPLACEMENTS) {
    if (!result.includes(from)) continue;
    state.fired.add(`${context}.url`);
    result = result.split(from).join(to);
  }

  for (const [from, to] of Object.entries(SUBSTITUTIONS)) {
    if (!result.includes(from)) continue;
    if (context === 'path') {
      state.fired.add(from === 'zhu181' ? 'path.owner' : 'path.repo');
    } else {
      state.fired.add(`${context}.identity`);
    }
    result = result.split(from).join(to);
  }

  return result;
}

/** Sanitize a parsed JSON value recursively — rules S2, S3, S4, S5, S6, S7. */
export function sanitizeJson(
  value: unknown,
  context: SanitizeContext,
  state: SanitizeState,
): unknown {
  if (typeof value === 'string') return sanitizeString(value, context, state);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJson(item, context, state));
  }
  if (value !== null && typeof value === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const normalized = key.toLowerCase();
      if (isCredentialField(normalized) || SECRET_KEYS.includes(normalized)) {
        if (item !== REDACTED) state.fired.add(`${context}.token`);
        sanitized[key] = REDACTED;
        continue;
      }
      if (normalized === 'node_id') {
        if (item !== NODE_ID) state.fired.add(`${context}.node_id`);
        sanitized[key] = NODE_ID;
        continue;
      }
      sanitized[key] = sanitizeJson(item, context, state);
    }
    return sanitized;
  }
  return value;
}

/** Sanitize exchange headers — rule S1, then S3–S7 on the remaining values. */
export function sanitizeHeaders(
  headers: Record<string, string>,
  state: SanitizeState,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const normalized = name.toLowerCase();
    if (AUTH_HEADER_NAMES.includes(normalized)) {
      state.fired.add(`headers.${normalized}`);
      continue;
    }
    sanitized[name] = sanitizeString(value, 'header', state);
  }
  return sanitized;
}

function decodeFormComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** Strip credentials and token-shaped values from a form-urlencoded body. */
function sanitizeFormBody(body: string, state: SanitizeState): string {
  const kept: string[] = [];
  for (const pair of body.split('&')) {
    if (pair === '') continue;
    const separator = pair.indexOf('=');
    const rawKey = separator === -1 ? pair : pair.slice(0, separator);
    const key = decodeFormComponent(rawKey);
    if (isCredentialField(key)) {
      state.fired.add('body.token');
      continue;
    }
    if (separator === -1) {
      kept.push(pair);
      continue;
    }
    const decoded = decodeFormComponent(pair.slice(separator + 1));
    const sanitized = sanitizeString(decoded, 'body', state);
    kept.push(sanitized === decoded ? pair : `${rawKey}=${encodeURIComponent(sanitized)}`);
  }
  return kept.join('&');
}

/** A structure the sanitizer understands: a recorded exchange of chapter 06 §4.1. */
export interface SanitizeableExchange {
  method?: string;
  path?: string;
  query?: Record<string, string>;
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  [key: string]: unknown;
}

/** Sanitize one recorded exchange. */
export function sanitizeExchange<T extends SanitizeableExchange>(
  exchange: T,
  state: SanitizeState,
): T {
  const sanitized: T = { ...exchange };
  if (typeof exchange.path === 'string') {
    sanitized.path = sanitizeString(exchange.path, 'path', state);
  }
  if (exchange.query !== undefined) {
    const query: Record<string, string> = {};
    let removed = false;
    for (const [key, value] of Object.entries(exchange.query)) {
      if (isCredentialField(key)) {
        state.fired.add('query.token');
        removed = true;
        continue;
      }
      query[key] = sanitizeString(value, 'query', state);
    }
    if (removed && Object.keys(query).length === 0) {
      delete sanitized.query;
    } else {
      sanitized.query = query;
    }
  }
  if (exchange.headers !== undefined) {
    sanitized.headers = sanitizeHeaders(exchange.headers, state);
  }
  if (typeof exchange.body === 'string') {
    const contentType = Object.entries(exchange.headers ?? {}).find(
      ([name]) => name.toLowerCase() === 'content-type',
    )?.[1];
    sanitized.body = isFormUrlEncodedBody(exchange.body, contentType)
      ? sanitizeFormBody(exchange.body, state)
      : sanitizeString(exchange.body, 'body', state);
  } else if (exchange.body !== undefined) {
    sanitized.body = sanitizeJson(exchange.body, 'body', state);
  }
  return sanitized;
}

/** A fixture document the sanitizer can process. */
export interface SanitizeableFixture {
  exchanges?: SanitizeableExchange[];
  sanitized?: string[];
  substitutions?: Record<string, string>;
  [key: string]: unknown;
}

/** The result of sanitizing one fixture document. */
export interface SanitizeFixtureResult<T extends SanitizeableFixture> {
  fixture: T;
  /** Every rule that fired, in the `sanitized` vocabulary of chapter 06 §4.1. */
  fired: string[];
  /** The recorded e-mail → canonical identity map, for the `substitutions` field. */
  emails: Record<string, string>;
}

/**
 * Sanitize one fixture document — the gate the recorder runs every payload through.
 *
 * The fixture's own `substitutions` map is the identity table of chapter 06 §6.2; the audit
 * `sanitized` array is merged (never truncated) with the rules that fired in this run.
 */
export function sanitizeFixtureDocument<T extends SanitizeableFixture>(
  fixture: T,
  state: SanitizeState = createSanitizeState(),
): SanitizeFixtureResult<T> {
  const exchanges = Array.isArray(fixture.exchanges)
    ? fixture.exchanges.map((exchange) => sanitizeExchange(exchange, state))
    : undefined;
  const fired = [...state.fired];
  const emails = Object.fromEntries(state.emails);
  const previous = Array.isArray(fixture.sanitized) ? fixture.sanitized : [];
  const sanitizedField = [...new Set([...previous, ...fired])];
  // The identity table records recorded owner/project names, never a recorded address: the
  // addresses themselves must not survive anywhere in the committed bytes.
  const substitutions = { ...SUBSTITUTIONS, ...fixture.substitutions };
  const sanitized: T = {
    ...fixture,
    ...(exchanges === undefined ? {} : { exchanges }),
    ...(sanitizedField.length === 0 ? {} : { sanitized: sanitizedField }),
    ...(Object.keys(substitutions).length === 0 ? {} : { substitutions }),
  };
  return { fixture: sanitized, fired, emails };
}

/** The fixture JSON is written the way chapter 06 §4.1 fixes: 2 spaces, LF, trailing newline. */
export function serializeFixture(fixture: unknown): string {
  return `${JSON.stringify(fixture, null, 2)}\n`;
}

const MANIFEST_NAME = 'manifest.json';

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

async function listJsonFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listJsonFiles(full)));
    } else if (entry.name.endsWith('.json') && entry.name !== MANIFEST_NAME) {
      found.push(full);
    }
  }
  return found.sort();
}

/** Every fixture file a target names — a directory is walked, a file is used as it is. */
export async function collectFixtureFiles(target: string): Promise<string[]> {
  if (await isDirectory(target)) return listJsonFiles(target);
  return [target];
}

interface SanitizeFileOutcome {
  file: string;
  changed: boolean;
  fired: string[];
  violations: string[];
}

/** Sanitize one file in memory; the caller decides whether to write it. */
export async function sanitizeFile(
  file: string,
  options: { write: boolean },
): Promise<SanitizeFileOutcome> {
  const raw = await readFile(file, 'utf8');
  const parsed = JSON.parse(raw) as SanitizeableFixture;
  const { fixture, fired } = sanitizeFixtureDocument(parsed);
  const next = serializeFixture(fixture);
  const changed = next !== raw;
  const violations = [
    ...new Set([
      ...findSecretViolations(next),
      ...findFixtureCredentialViolations(JSON.parse(next) as FixtureFile),
    ]),
  ];
  if (options.write && changed) await writeFile(file, next, 'utf8');
  return { file, changed, fired, violations };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const check = argv.includes('--check');
  const targets = argv.filter((arg) => !arg.startsWith('--'));
  if (targets.length === 0) {
    console.error(
      'usage: tsx scripts/sanitize-fixtures.ts <file-or-dir> [<file-or-dir> ...] [--check]',
    );
    process.exit(2);
  }

  let changedCount = 0;
  let violationCount = 0;
  for (const target of targets) {
    const files = await collectFixtureFiles(target);
    if (files.length === 0) {
      console.error(`sanitize-fixtures: ${target} contains no .json fixture`);
      process.exit(2);
    }
    for (const file of files) {
      const outcome = await sanitizeFile(file, { write: !check });
      const relative = path.relative(process.cwd(), outcome.file).split(path.sep).join('/');
      if (outcome.changed) changedCount += 1;
      if (outcome.violations.length > 0) violationCount += 1;
      const state = outcome.changed ? (check ? 'needs sanitization' : 'sanitized') : 'clean';
      const rules = outcome.fired.length === 0 ? '' : ` (${outcome.fired.join(', ')})`;
      console.log(`${state}: ${relative}${rules}`);
      for (const violation of outcome.violations) {
        console.error(`FAIL secret scan: ${relative} still contains ${violation}`);
      }
    }
  }

  if (violationCount > 0) {
    console.error(`sanitize-fixtures — ${violationCount} file(s) still carry a secret.`);
    process.exit(1);
  }
  if (check && changedCount > 0) {
    console.error(
      `sanitize-fixtures — ${changedCount} file(s) are not sanitized; run without --check to rewrite them.`,
    );
    process.exit(1);
  }
  console.log(
    check
      ? `sanitize-fixtures — ok (${changedCount === 0 ? 'all files sanitized' : 'checked'}).`
      : `sanitize-fixtures — ok (${changedCount} file(s) rewritten).`,
  );
}

const invokedPath = process.argv[1] === undefined ? undefined : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}
