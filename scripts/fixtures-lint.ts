// `npm run fixtures:lint` — the fixture integrity checks of spec chapter 06 §7 and chapter 07 §7.3.
//
// Every fixture directory of the workspace (`packages/*/test/fixtures`) is linted; no
// fixture file escapes the checks. The checks are:
//   1. manifest pinning          — the `fixtures` array of chapter 06 §4.2 is the single index:
//                                   every fixture file on disk is listed in it with its sha256
//                                   (a file that is not listed is an orphan), and every listed
//                                   entry points at a file that exists with that hash;
//   2. per-body checksums        — every exchange carries a `bodySha256` that matches its body;
//   3. secret scan               — no token-shaped or private-key-shaped strings, no real e-mail,
//                                   no credential-bearing auth headers / query / form fields;
//   4. sanitizer idempotency     — re-sanitizing a fixture in memory reproduces it byte-for-byte
//                                   (asserted by the integrity test of the core corpus);
//   5. scenario coverage         — capability-aware coverage for every host directory present:
//                                   all scenarios the host's capabilities support are present;
//   6. orphan detection          — a fixture file no scenario declares, or one for a scenario
//                                   the host cannot perform, fails.
//
// All eight hosts are known (`HOST_IDS`), but a host directory that has not landed yet is not
// required: the tree stays green before S5–S9 while every present host directory is validated.
//
// The command never contacts the network and never writes. When no fixture corpus has been
// committed yet, it reports that and exits 0.
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import { HOST_IDS, type HostId } from '../packages/core/src/index.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import type { FixtureFile } from '../packages/core/test/support/fixture-loader.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import {
  findFixtureCredentialViolations,
  findSecretViolations,
  sanitizeFixtureText,
} from '../packages/core/test/support/sanitize.js';
// oxlint-disable-next-line no-restricted-imports -- scripts may import the fixture support helpers
import {
  requiredScenariosForHost,
  scenarioAppliesToHost,
} from '../packages/core/test/support/scenario-applicability.js';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The fields of the chapter 06 §4.1 fixture schema. */
export const REQUIRED_FIXTURE_FIELDS = [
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

/** The soft size target of a fixture file — a warning, never a CI failure. */
export const SOFT_FIXTURE_BYTES = 8 * 1024 * 1024;

/** The hosts the fixture catalogue is ready for — spec chapter 07 §7.1. */
export const FIXTURE_HOSTS: readonly HostId[] = HOST_IDS;

/** The hosts whose committed fixtures predate the provenance field (chapter 07 §7.1). */
const LEGACY_PROVENANCE_HOSTS: readonly HostId[] = ['github', 'gitlab'];

export interface FixtureLintOptions {
  /** The workspace root containing `packages/*`. Defaults to the repository root. */
  root?: string;
  /** The hosts accepted by the lint. Defaults to all eight hosts. */
  hosts?: readonly HostId[];
}

export interface FixtureLintResult {
  failures: string[];
  warnings: string[];
  fixtureDirs: string[];
}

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

/** Every fixture directory of the workspace — one per package with a `test/fixtures` dir. */
async function listFixtureDirectories(root: string): Promise<string[]> {
  const packagesDir = path.join(root, 'packages');
  if (!(await exists(packagesDir))) return [];
  const found: string[] = [];
  for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(packagesDir, entry.name, 'test', 'fixtures');
    if (await exists(candidate)) found.push(candidate);
  }
  return found;
}

function validateProvenance(
  failures: string[],
  label: string,
  fixture: Record<string, unknown>,
  host: HostId,
): void {
  const provenance = fixture['provenance'];
  if (provenance === undefined) {
    if (!LEGACY_PROVENANCE_HOSTS.includes(host)) {
      failures.push(
        `schema: ${label} is a new-host fixture and must declare provenance ` +
          `{"kind":"recorded"|"transcribed","references":[...]}`,
      );
    }
    return;
  }
  if (provenance === null || typeof provenance !== 'object' || Array.isArray(provenance)) {
    failures.push(`schema: ${label} provenance must be an object`);
    return;
  }
  const value = provenance as { kind?: unknown; references?: unknown };
  if (value.kind !== 'recorded' && value.kind !== 'transcribed') {
    failures.push(`schema: ${label} provenance.kind must be recorded or transcribed`);
  }
  if (
    !Array.isArray(value.references) ||
    value.references.some((reference) => typeof reference !== 'string' || reference === '')
  ) {
    failures.push(`schema: ${label} provenance.references must be a list of non-empty strings`);
    return;
  }
  if (value.kind === 'transcribed' && value.references.length === 0) {
    failures.push(`schema: ${label} is transcribed and must cite at least one reference`);
  }
}

function validateSource(failures: string[], label: string, fixture: Record<string, unknown>): void {
  const source = fixture['source'];
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    failures.push(`schema: ${label} source must be an object`);
    return;
  }
  const value = source as {
    apiBaseUrl?: unknown;
    account?: unknown;
    product?: unknown;
    productVersion?: unknown;
  };
  if (typeof value.apiBaseUrl !== 'string' || value.apiBaseUrl === '') {
    failures.push(`schema: ${label} source.apiBaseUrl must be a non-empty string`);
  }
  if (typeof value.account !== 'string') {
    failures.push(`schema: ${label} source.account must be a string`);
  }
  if (value.product !== undefined && typeof value.product !== 'string') {
    failures.push(`schema: ${label} source.product must be a string`);
  }
  if (value.productVersion !== undefined && typeof value.productVersion !== 'string') {
    failures.push(`schema: ${label} source.productVersion must be a string`);
  }
}

/**
 * Lint every fixture directory of a workspace — the checks of spec chapter 06 §7 / chapter 07 §7.3.
 */
export async function lintFixtures(options: FixtureLintOptions = {}): Promise<FixtureLintResult> {
  const root = options.root ?? scriptRoot;
  const hosts = options.hosts ?? FIXTURE_HOSTS;
  const failures: string[] = [];
  const warnings: string[] = [];
  const fixtureDirs = await listFixtureDirectories(root);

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

    // Present host directories — absent host directories are not required before S5–S9.
    const presentHostDirs = new Set<string>();
    if (isCorpus) {
      for (const entry of await readdir(fixturesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (hosts.includes(entry.name as HostId)) {
          presentHostDirs.add(entry.name);
        } else {
          failures.push(
            `host directory: ${relativeDir}/${entry.name} is not one of ${hosts.join(', ')}`,
          );
        }
      }
    }

    // 1. manifest pinning — the `fixtures` array is the index, so there is one source of truth.
    const pins = new Map<string, { sha256: string; entry: Record<string, unknown> }>();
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
      pins.set(relative, { sha256: digest, entry });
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
      if (actual !== expected.sha256) {
        failures.push(
          `manifest pinning: ${relativeDir}/${relative} has sha256 ${actual}, manifest says ${expected.sha256}`,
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

    const parsedFixtures = new Map<
      string,
      { fixture: Record<string, unknown>; raw: string; file: string }
    >();
    for (const file of fixtureFiles) {
      const relative = path.relative(fixturesDir, file).split(path.sep).join('/');
      const label = `${relativeDir}/${relative}`;
      const raw = await readFile(file, 'utf8');
      parsedFixtures.set(relative, { fixture: {}, raw, file });

      if (Buffer.byteLength(raw, 'utf8') > SOFT_FIXTURE_BYTES) {
        warnings.push(
          `soft size target: ${label} is ${Buffer.byteLength(raw, 'utf8')} bytes ` +
            `(soft target ${SOFT_FIXTURE_BYTES} bytes)`,
        );
      }

      // 3. secret scan — token-shaped values, private keys and real e-mail addresses.
      for (const violation of findSecretViolations(raw)) {
        failures.push(`secret scan: ${label} contains ${violation}`);
      }
      if (isCorpus) {
        // 4. sanitizer idempotency — re-sanitizing reproduces the committed bytes.
        try {
          if (sanitizeFixtureText(raw) !== raw) {
            failures.push(
              `sanitizer idempotency: ${label} is not sanitized — run scripts/sanitize-fixtures.ts`,
            );
          }
        } catch (error) {
          failures.push(
            `sanitizer idempotency: ${label} could not be sanitized (${String(error)})`,
          );
        }
      }

      let fixture: Record<string, unknown>;
      try {
        fixture = JSON.parse(raw) as Record<string, unknown>;
      } catch (error) {
        failures.push(`parse: ${label} is not valid JSON (${String(error)})`);
        continue;
      }
      parsedFixtures.set(relative, { fixture, raw, file });

      if (fixture['version'] !== 1) {
        failures.push(
          `schema version: ${label} has version ${String(fixture['version'])}, expected 1`,
        );
      }
      if (isCorpus) {
        for (const field of REQUIRED_FIXTURE_FIELDS) {
          if (fixture[field] === undefined) {
            failures.push(`schema: ${label} has no ${field}`);
          }
        }
      }
      const hostValue = fixture['host'];
      if (isCorpus) {
        if (typeof hostValue !== 'string' || !hosts.includes(hostValue as HostId)) {
          failures.push(
            `schema: ${label} host must be one of ${hosts.join(', ')} (found ${String(hostValue)})`,
          );
        } else {
          const host = hostValue as HostId;
          const pathHost = relative.split('/')[0] ?? '';
          if (pathHost !== host) {
            failures.push(`path: ${label} lives outside the ${host} host directory`);
          }
          const scenario = fixture['scenario'];
          if (typeof scenario === 'string' && scenario !== '') {
            const expectedRelative = scenario.startsWith('errors.')
              ? path.join(host, 'errors', `${scenario.slice('errors.'.length)}.json`)
              : path.join(host, `${scenario}.json`);
            if (relative !== expectedRelative.split(path.sep).join('/')) {
              failures.push(
                `path: ${label} must be ${relativeDir}/${expectedRelative.split(path.sep).join('/')}`,
              );
            }
          }
          validateProvenance(failures, label, fixture, host);
        }
        validateSource(failures, label, fixture);
      }

      // Structured credential gates: auth headers, query/form fields and JSON secret keys.
      if (isCorpus && Array.isArray(fixture['exchanges'])) {
        for (const violation of findFixtureCredentialViolations(
          fixture as unknown as FixtureFile,
        )) {
          failures.push(`secret scan: ${label} ${violation}`);
        }
      }

      // 2. per-body checksum
      const exchanges = Array.isArray(fixture['exchanges'])
        ? (fixture['exchanges'] as Array<Record<string, unknown>>)
        : [];
      for (const exchange of exchanges) {
        const body = exchange['body'];
        const bodySha256 = exchange['bodySha256'];
        if (typeof bodySha256 !== 'string') {
          failures.push(`per-body checksum: ${label} has an exchange without bodySha256`);
          continue;
        }
        const actual = sha256(typeof body === 'string' ? body : JSON.stringify(body ?? null));
        if (actual !== bodySha256) {
          failures.push(
            `per-body checksum: ${label} has bodySha256 ${actual}, file says ${bodySha256}`,
          );
        }
      }
    }

    if (isCorpus) {
      // Manifest metadata must agree with the fixture envelope and enumerate known hosts.
      for (const [relative, { entry }] of pins) {
        const parsed = parsedFixtures.get(relative);
        if (parsed === undefined || Object.keys(parsed.fixture).length === 0) continue;
        const manifestHost = entry['host'];
        if (typeof manifestHost === 'string' && manifestHost !== parsed.fixture['host']) {
          failures.push(
            `manifest pinning: ${relativeDir}/${relative} manifest host ${manifestHost} does not match ${String(parsed.fixture['host'])}`,
          );
        }
        const manifestScenario = entry['scenario'];
        if (
          typeof manifestScenario === 'string' &&
          manifestScenario !== parsed.fixture['scenario']
        ) {
          failures.push(
            `manifest pinning: ${relativeDir}/${relative} manifest scenario ${manifestScenario} does not match ${String(parsed.fixture['scenario'])}`,
          );
        }
      }
    }

    // 5. scenario coverage / 6. orphan detection (capability-aware, present hosts only)
    if (isCorpus) {
      const declared = [
        ...(await readFile(scenariosPath, 'utf8')).matchAll(/id:\s*'([^']+)'/g),
      ].map((match) => match[1] ?? '');
      const present = new Map<string, Set<string>>();
      for (const { fixture } of parsedFixtures.values()) {
        if (Object.keys(fixture).length === 0) continue;
        const scenario = fixture['scenario'];
        const host = fixture['host'];
        if (typeof scenario !== 'string' || typeof host !== 'string') continue;
        const set = present.get(host) ?? new Set<string>();
        set.add(scenario);
        present.set(host, set);
      }
      for (const hostName of presentHostDirs) {
        const host = hostName as HostId;
        const scenarios = present.get(host) ?? new Set<string>();
        for (const scenario of requiredScenariosForHost(host, declared)) {
          if (!scenarios.has(scenario)) {
            failures.push(
              `scenario coverage: ${host}:${scenario} is required by the host capabilities but has no fixture`,
            );
          }
        }
      }
      for (const [hostName, scenarios] of present) {
        const host = hostName as HostId;
        for (const scenario of scenarios) {
          if (!declared.includes(scenario)) {
            failures.push(`orphan detection: ${host}:${scenario} is not declared by any scenario`);
          } else if (!scenarioAppliesToHost(host, scenario)) {
            failures.push(
              `orphan detection: ${host}:${scenario} is not applicable to the host capabilities`,
            );
          }
        }
      }
    }
  }

  return { failures, warnings, fixtureDirs };
}

async function main(): Promise<void> {
  const { failures, warnings, fixtureDirs } = await lintFixtures();
  for (const warning of warnings) {
    console.warn(`WARN ${warning}`);
  }
  if (fixtureDirs.length === 0) {
    console.log('fixtures:lint — no fixture corpus committed yet; nothing to lint.');
    return;
  }
  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`FAIL ${failure}`);
    }
    console.error(`fixtures:lint — ${failures.length} problem(s) found.`);
    process.exit(1);
  }
  console.log(`fixtures:lint — ok (${fixtureDirs.length} fixture directory/ies).`);
}

const invokedPath = process.argv[1] === undefined ? undefined : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}
