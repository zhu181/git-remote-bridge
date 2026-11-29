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
import { readFile, readdir, writeFile } from 'node:fs/promises';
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

/** The published packages of the compatibility matrix, in the order chapter 10 §8.6 lists them. */
const MATRIX_PACKAGES = [
  '@git-remote-bridge/core',
  '@git-remote-bridge/sdk',
  '@git-remote-bridge/cli',
  '@git-remote-bridge/server',
] as const;

/** The markers that bracket the README's compatibility matrix — chapter 10 §8.6. */
const MATRIX_BEGIN = '<!-- compatibility-matrix:begin -->';
const MATRIX_END = '<!-- compatibility-matrix:end -->';

/**
 * The compatibility matrix of chapter 10 §8.6, regenerated at release time.
 *
 * One column per published package, one row of `major.minor.x` ranges; a package that is not in
 * the workspace yet shows an em dash rather than a made-up range.
 */
export function renderCompatibilityMatrix(workspace: readonly WorkspacePackage[]): string {
  const byName = new Map(workspace.map((entry) => [entry.name, entry]));
  const header = `| ${MATRIX_PACKAGES.map((name) => name.replace('@git-remote-bridge/', '')).join(' | ')} |`;
  const rule = `| ${MATRIX_PACKAGES.map(() => '---').join(' | ')} |`;
  const cells = MATRIX_PACKAGES.map((name) => {
    const entry = byName.get(name);
    if (entry === undefined) return '—';
    const [major, minor] = entry.version.split('.');
    return `\`${major ?? '0'}.${minor ?? '0'}.x\``;
  });
  return [header, rule, `| ${cells.join(' | ')} |`].join('\n');
}

/** Replace the README's compatibility matrix block, or report that the block is missing. */
export function replaceMatrixBlock(readme: string, matrix: string): string | undefined {
  const begin = readme.indexOf(MATRIX_BEGIN);
  const end = readme.indexOf(MATRIX_END);
  if (begin === -1 || end === -1 || end < begin) return undefined;
  const before = readme.slice(0, begin + MATRIX_BEGIN.length);
  const after = readme.slice(end);
  return `${before}\n${matrix}\n${after}`;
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

/** Read the README, or `undefined` when the repository has none. */
async function readReadme(): Promise<string | undefined> {
  try {
    return await readFile(path.join(root, 'README.md'), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Check — or with `write`, refresh — the README's compatibility matrix (chapter 10 §8.6).
 *
 * Returns a problem description on drift, `undefined` when the README agrees or has no block.
 */
async function checkCompatibilityMatrix(
  workspace: readonly WorkspacePackage[],
  write: boolean,
): Promise<string | undefined> {
  const matrix = renderCompatibilityMatrix(workspace);
  const readme = await readReadme();
  if (readme === undefined) return undefined;
  const expected = replaceMatrixBlock(readme, matrix);
  if (expected === undefined) {
    return `README.md has no compatibility matrix block (${MATRIX_BEGIN} … ${MATRIX_END})`;
  }
  if (readme === expected) return undefined;
  if (write) {
    await writeFile(path.join(root, 'README.md'), expected, 'utf8');
    console.log('release:verify — README compatibility matrix rewritten (chapter 10 §8.6)');
    return undefined;
  }
  return 'README.md compatibility matrix does not match the workspace versions (chapter 10 §8.6) — run `npm run release:verify -- --write`';
}

async function main(): Promise<void> {
  const workspace = await readWorkspace();
  if (workspace.length === 0) {
    console.error('release:verify — no workspace package found under packages/*');
    process.exit(1);
  }
  const problems = checkRanges(workspace);
  const matrixProblem = await checkCompatibilityMatrix(workspace, process.argv.includes('--write'));

  console.log('release:verify — dependency matrix');
  console.log(renderMatrix(workspace));
  console.log('');
  console.log('release:verify — compatibility matrix (chapter 10 §8.6)');
  console.log(renderCompatibilityMatrix(workspace));
  console.log('');

  if (matrixProblem !== undefined) {
    console.error(`FAIL ${matrixProblem}`);
    process.exit(1);
  }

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
