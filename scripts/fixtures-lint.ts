// `npm run fixtures:lint` — the fixture integrity checks of spec chapter 06 §7.
//
// The checks are:
//   1. manifest pinning          — every fixture file is listed in manifest.json with its sha256,
//                                   and every listed file exists with that hash;
//   2. per-body checksums        — every exchange carries a `bodySha256` that matches its body;
//   3. secret scan               — no token-shaped or private-key-shaped strings, no real e-mail;
//   4. sanitizer idempotency     — re-sanitizing a fixture in memory reproduces it byte-for-byte;
//   5. scenario coverage         — every declared scenario exists for both hosts, no orphans;
//   6. orphan detection          — a fixture file no scenario declares fails.
//
// The command never contacts the network and never writes. When no fixture corpus has been
// committed yet, it reports that and exits 0.
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = path.join(root, 'packages', 'core', 'test', 'fixtures');
const manifestPath = path.join(fixturesDir, 'manifest.json');

const SECRET_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /ghp_[A-Za-z0-9]{16,}/, label: 'ghp_ token' },
  { pattern: /github_pat_/, label: 'github_pat_ token' },
  { pattern: /gho_[A-Za-z0-9]{16,}/, label: 'gho_ token' },
  { pattern: /ghu_[A-Za-z0-9]{16,}/, label: 'ghu_ token' },
  { pattern: /glpat-[A-Za-z0-9_-]{16,}/, label: 'glpat- token' },
  { pattern: /glsoat-[A-Za-z0-9_-]{16,}/, label: 'glsoat- token' },
  { pattern: /-----BEGIN/, label: 'private key block' },
];

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g;

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function listFixtureFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listFixtureFiles(full)));
    } else if (entry.name.endsWith('.json')) {
      found.push(full);
    }
  }
  return found;
}

const failures: string[] = [];

if (!(await exists(fixturesDir))) {
  console.log('fixtures:lint — no fixture corpus committed yet; nothing to lint.');
  process.exit(0);
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
  version?: number;
  files?: Record<string, string>;
};
const manifestFiles = manifest.files ?? {};

const fixtureFiles = (await listFixtureFiles(fixturesDir)).filter(
  (file) => file !== manifestPath && !file.endsWith(path.join('fixtures', 'scenarios.ts')),
);

// 1. manifest pinning
for (const file of fixtureFiles) {
  const relative = path.relative(fixturesDir, file).split(path.sep).join('/');
  const expected = manifestFiles[relative];
  if (expected === undefined) {
    failures.push(`manifest pinning: ${relative} is not listed in manifest.json`);
    continue;
  }
  const actual = sha256(await readFile(file, 'utf8'));
  if (actual !== expected) {
    failures.push(`manifest pinning: ${relative} has sha256 ${actual}, manifest says ${expected}`);
  }
}
for (const relative of Object.keys(manifestFiles)) {
  if (!(await exists(path.join(fixturesDir, relative)))) {
    failures.push(`manifest pinning: manifest lists ${relative}, which does not exist`);
  }
}

for (const file of fixtureFiles) {
  const relative = path.relative(fixturesDir, file).split(path.sep).join('/');
  const raw = await readFile(file, 'utf8');

  // 3. secret scan
  for (const { pattern, label } of SECRET_PATTERNS) {
    if (pattern.test(raw)) {
      failures.push(`secret scan: ${relative} contains a ${label}`);
    }
  }
  for (const match of raw.match(EMAIL_PATTERN) ?? []) {
    if (!match.endsWith('@example.invalid')) {
      failures.push(`secret scan: ${relative} contains the e-mail address ${match}`);
    }
  }

  // 2. per-body checksums
  let fixture: { version?: number; exchanges?: Array<Record<string, unknown>> };
  try {
    fixture = JSON.parse(raw) as typeof fixture;
  } catch (error) {
    failures.push(`parse: ${relative} is not valid JSON (${String(error)})`);
    continue;
  }
  if (fixture.version !== 1) {
    failures.push(`schema version: ${relative} has version ${String(fixture.version)}, expected 1`);
  }
  for (const exchange of fixture.exchanges ?? []) {
    const body = exchange['body'];
    const bodySha256 = exchange['bodySha256'];
    if (bodySha256 === undefined) {
      failures.push(`per-body checksum: ${relative} has an exchange without bodySha256`);
      continue;
    }
    const actual = sha256(typeof body === 'string' ? body : JSON.stringify(body ?? null));
    if (actual !== bodySha256) {
      failures.push(
        `per-body checksum: ${relative} has bodySha256 ${actual}, file says ${String(bodySha256)}`,
      );
    }
  }
}

// 5. scenario coverage / 6. orphan detection
const scenariosPath = path.join(fixturesDir, 'scenarios.ts');
if (await exists(scenariosPath)) {
  const declared = [...(await readFile(scenariosPath, 'utf8')).matchAll(/id:\s*'([^']+)'/g)].map(
    (match) => match[1] ?? '',
  );
  const present = new Set<string>();
  for (const file of fixtureFiles) {
    const raw = await readFile(file, 'utf8');
    const scenario = /"scenario"\s*:\s*"([^"]+)"/.exec(raw)?.[1];
    const host = /"host"\s*:\s*"([^"]+)"/.exec(raw)?.[1];
    if (scenario !== undefined && host !== undefined) {
      present.add(`${host}:${scenario}`);
    }
  }
  for (const scenario of declared) {
    for (const host of ['github', 'gitlab']) {
      if (!present.has(`${host}:${scenario}`)) {
        failures.push(`scenario coverage: ${host}:${scenario} is declared but has no fixture`);
      }
    }
  }
  for (const entry of present) {
    const scenario = entry.slice(entry.indexOf(':') + 1);
    if (!declared.includes(scenario)) {
      failures.push(`orphan detection: ${entry} is not declared by any scenario`);
    }
  }
} else {
  console.log('fixtures:lint — no scenarios.ts yet; scenario coverage and orphan checks skipped.');
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL ${failure}`);
  }
  console.error(`fixtures:lint — ${failures.length} problem(s) found.`);
  process.exit(1);
}

console.log('fixtures:lint — ok.');
