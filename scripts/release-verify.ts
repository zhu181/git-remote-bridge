// `npm run release:verify` — the publish gate of spec chapter 10 §8.3 and §8.6.
//
// A dependent package may not be published while its range for a `0.x` dependency is anything
// but the exact version being published:
//
//   sdk 0.x.y     requires core exactly 0.x.y
//   cli 0.x.y     requires sdk exactly 0.x.y
//   server 0.x.y  requires sdk exactly 0.x.y
//
// The release workflow runs it between `npm run check` and `changeset publish`, so a range that
// lags the freshly versioned core fails the run instead of publishing a broken install.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface PackageJson {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/** One published package of the workspace. */
export interface WorkspacePackage {
  dir: string;
  name: string;
  version: string;
  dependencies: Record<string, string>;
}

/** The dependency fields a published package may carry an internal range in. */
const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies'] as const;

/** Read every `packages/*` manifest that has a name and a version. */
export async function readWorkspace(): Promise<WorkspacePackage[]> {
  const packagesDir = path.join(root, 'packages');
  const found: WorkspacePackage[] = [];
  for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let manifest: PackageJson;
    try {
      manifest = JSON.parse(
        await readFile(path.join(packagesDir, entry.name, 'package.json'), 'utf8'),
      ) as PackageJson;
    } catch {
      continue;
    }
    if (manifest.name === undefined || manifest.version === undefined) continue;
    const dependencies: Record<string, string> = {};
    for (const field of DEPENDENCY_FIELDS) {
      Object.assign(dependencies, manifest[field] ?? {});
    }
    found.push({
      dir: entry.name,
      name: manifest.name,
      version: manifest.version,
      dependencies,
    });
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

/** A `0.x` package must pin a `0.x` dependent exactly — chapter 10 §8.6. */
function isExactPin(spec: string, version: string): boolean {
  return spec === version;
}

/** One problem the gate found. */
export interface ReleaseProblem {
  dependent: string;
  dependency: string;
  spec: string;
  expected: string;
  message: string;
}

/** Check every internal `0.x` dependency range of every workspace package. */
export function checkRanges(workspace: readonly WorkspacePackage[]): ReleaseProblem[] {
  const byName = new Map(workspace.map((entry) => [entry.name, entry]));
  const problems: ReleaseProblem[] = [];
  for (const dependent of workspace) {
    for (const [dependencyName, spec] of Object.entries(dependent.dependencies)) {
      const dependency = byName.get(dependencyName);
      if (dependency === undefined) continue;
      if (!dependency.version.startsWith('0.')) continue;
      if (!dependent.version.startsWith('0.')) continue;
      if (isExactPin(spec, dependency.version)) continue;
      problems.push({
        dependent: `${dependent.name}@${dependent.version}`,
        dependency: `${dependency.name}@${dependency.version}`,
        spec,
        expected: dependency.version,
        message:
          `${dependent.name}@${dependent.version} depends on ${dependency.name} "${spec}", ` +
          `but a 0.x dependent must pin exactly ${dependency.version} (chapter 10 §8.6)`,
      });
    }
  }
  return problems;
}

/** The dependency matrix, regenerated at release time — chapter 10 §8.3. */
export function renderMatrix(workspace: readonly WorkspacePackage[]): string {
  const byName = new Map(workspace.map((entry) => [entry.name, entry]));
  const lines = ['| package | version | internal dependency range |', '| --- | --- | --- |'];
  for (const entry of workspace) {
    const internal = Object.entries(entry.dependencies).filter(([name]) => byName.has(name));
    const ranges =
      internal.length === 0 ? '—' : internal.map(([name, spec]) => `${name} ${spec}`).join('<br>');
    lines.push(`| ${entry.name} | ${entry.version} | ${ranges} |`);
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const workspace = await readWorkspace();
  if (workspace.length === 0) {
    console.error('release:verify — no workspace package found under packages/*');
    process.exit(1);
  }
  const problems = checkRanges(workspace);

  console.log('release:verify — dependency matrix');
  console.log(renderMatrix(workspace));
  console.log('');

  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem.message}`);
    console.error(
      `release:verify — ${problems.length} internal range(s) would publish a broken install; ` +
        'run `npm run release:version` after `changeset version` and fix the ranges.',
    );
    process.exit(1);
  }
  console.log(
    `release:verify — ok (${workspace.length} package(s), every 0.x internal range is an exact pin).`,
  );
}

const invokedPath = process.argv[1] === undefined ? undefined : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}
