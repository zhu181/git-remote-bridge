// `npm run fixtures:lint` — the fixture integrity checks of spec chapter 06 §7.
//
// Every fixture directory of the workspace (`packages/*/test/fixtures`) is linted; no
// fixture file escapes the checks. The checks are:
//   1. manifest pinning          — the `fixtures` array of chapter 06 §4.2 is the single index:
//                                   every fixture file on disk is listed in it with its sha256
//                                   (a file that is not listed is an orphan), and every listed
//                                   entry points at a file that exists with that hash;
//   2. per-body checksums        — every exchange carries a `bodySha256` that matches its body;
//   3. secret scan               — no token-shaped or private-key-shaped strings, no real e-mail;
//   4. sanitizer idempotency     — re-sanitizing a fixture in memory reproduces it byte-for-byte
//                                   (asserted by the integrity test of the core corpus);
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
const packagesDir = path.join(root, 'packages');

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

/** The fields of the chapter 06 §4.1 fixture schema. */
const REQUIRED_FIXTURE_FIELDS = [
  'version',
  'host',
  'resource',
  'scenario',
  'recordedAt',
  'recordedBy',
  'source',
  'substitutions',
  'sanitized',
  'exchanges',
];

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

/** Every fixture directory of the workspace — one per package that has a `test/fixtures` dir. */
async function listFixtureDirectories(): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(packagesDir, entry.name, 'test', 'fixtures');
    if (await exists(candidate)) found.push(candidate);
  }
  return found;
}

const failures: string[] = [];

const fixtureDirs = await listFixtureDirectories();
if (fixtureDirs.length === 0) {
  console.log('fixtures:lint — no fixture corpus committed yet; nothing to lint.');
  process.exit(0);
}

for (const fixturesDir of fixtureDirs) {
  const relativeDir = path.relative(root, fixturesDir).split(path.sep).join('/');
  const manifestPath = path.join(fixturesDir, 'manifest.json');
  const scenariosPath = path.join(fixturesDir, 'scenarios.ts');
  // A directory that declares its scenarios carries the chapter 06 §4.1 corpus format.
  const isCorpus = await exists(scenariosPath);

  if (!(await exists(manifestPath))) {
    failures.push(
      `manifest pinning: ${relativeDir} has no manifest.json — add one with ` +
        '{"version":1,"fixtures":[{"path","host","resource","scenario","sha256","recordedAt"}]} ' +
        'listing every .json file of the directory with its sha256; ' +
        '`npm run fixtures:record` generates it (chapter 06 §4.2)',
    );
    continue;
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    version?: number;
    fixtures?: Array<{ path?: string; sha256?: string } & Record<string, unknown>>;
  };

  const fixtureFiles = (await listFixtureFiles(fixturesDir)).filter(
    (file) => file !== manifestPath,
  );

  // 1. manifest pinning — the `fixtures` array is the index, so there is one source of truth.
  const pins = new Map<string, string>();
  for (const entry of Array.isArray(manifest.fixtures) ? manifest.fixtures : []) {
    const relative = entry.path === undefined ? undefined : String(entry.path);
    const digest = entry.sha256 === undefined ? undefined : String(entry.sha256);
    if (relative === undefined || digest === undefined) {
      failures.push(
        `manifest pinning: ${relativeDir}/manifest.json has a fixture entry without a path and a sha256`,
      );
      continue;
    }
    if (pins.has(relative)) {
      failures.push(`manifest pinning: ${relativeDir}/manifest.json lists ${relative} twice`);
      continue;
    }
    pins.set(relative, digest);
  }
  for (const file of fixtureFiles) {
    const relative = path.relative(fixturesDir, file).split(path.sep).join('/');
    const expected = pins.get(relative);
    if (expected === undefined) {
      failures.push(
        `manifest pinning: ${relativeDir}/${relative} is not listed in the fixtures array of manifest.json`,
      );
      continue;
    }
    const actual = sha256(await readFile(file, 'utf8'));
    if (actual !== expected) {
      failures.push(
        `manifest pinning: ${relativeDir}/${relative} has sha256 ${actual}, manifest says ${expected}`,
      );
    }
  }
  for (const [relative] of pins) {
    if (!(await exists(path.join(fixturesDir, relative)))) {
      failures.push(
        `manifest pinning: ${relativeDir}/manifest.json lists ${relative}, which does not exist`,
      );
    }
  }

  for (const file of fixtureFiles) {
    const relative = path.relative(fixturesDir, file).split(path.sep).join('/');
    const raw = await readFile(file, 'utf8');

    // 3. secret scan
    for (const { pattern, label } of SECRET_PATTERNS) {
      if (pattern.test(raw)) {
        failures.push(`secret scan: ${relativeDir}/${relative} contains a ${label}`);
      }
    }
    for (const match of raw.match(EMAIL_PATTERN) ?? []) {
      // `git@host` is an SSH url, not an address, and a numeric last label (`0.1.0`) is a
      // version, not a domain.
      const [local, domain] = match.split('@');
      if (local === 'git') continue;
      if (domain === undefined || !/^[A-Za-z]{2,}$/.test(domain.split('.').pop() ?? '')) continue;
      if (!match.endsWith('@example.invalid')) {
        failures.push(
          `secret scan: ${relativeDir}/${relative} contains the e-mail address ${match}`,
        );
      }
    }

    let fixture: {
      version?: number;
      exchanges?: Array<Record<string, unknown>>;
      [key: string]: unknown;
    };
    try {
      fixture = JSON.parse(raw) as typeof fixture;
    } catch (error) {
      failures.push(`parse: ${relativeDir}/${relative} is not valid JSON (${String(error)})`);
      continue;
    }
    if (fixture.version !== 1) {
      failures.push(
        `schema version: ${relativeDir}/${relative} has version ${String(fixture.version)}, expected 1`,
      );
    }
    if (isCorpus) {
      for (const field of REQUIRED_FIXTURE_FIELDS) {
        if (fixture[field] === undefined) {
          failures.push(`schema: ${relativeDir}/${relative} has no ${field}`);
        }
      }
    }
    // 2. per-body checksum
    for (const exchange of fixture.exchanges ?? []) {
      const body = exchange['body'];
      const bodySha256 = exchange['bodySha256'];
      if (bodySha256 === undefined) {
        failures.push(
          `per-body checksum: ${relativeDir}/${relative} has an exchange without bodySha256`,
        );
        continue;
      }
      const actual = sha256(typeof body === 'string' ? body : JSON.stringify(body ?? null));
      if (actual !== bodySha256) {
        failures.push(
          `per-body checksum: ${relativeDir}/${relative} has bodySha256 ${actual}, file says ${String(bodySha256)}`,
        );
      }
    }
  }

  // 5. scenario coverage / 6. orphan detection
  if (isCorpus) {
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
  }
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL ${failure}`);
  }
  console.error(`fixtures:lint — ${failures.length} problem(s) found.`);
  process.exit(1);
}

console.log(`fixtures:lint — ok (${fixtureDirs.length} fixture directory/ies).`);
