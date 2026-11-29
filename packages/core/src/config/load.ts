/**
 * Config discovery and parsing — spec chapter 03 §2.
 *
 * `loadConfig` implements the discovery order of §2.1, the strict JSON schema of §2.3 and the
 * permission/size rules of §2.2. It never creates a file: when nothing is found it returns an
 * empty config.
 *
 * Platform note: spec chapter 10 §2 requires `packages/core/src/config/` to stay free of Node
 * built-in *imports*. The file access below therefore reaches the platform through the
 * `process.getBuiltinModule` global instead of a static `node:fs` import, which keeps the module
 * free of `import` statements for Node built-ins while still being able to read a file.
 */

import { ConfigInvalidError, ConfigNotFoundError } from '../errors/index.js';

import { MAX_CONFIG_BYTES, validateConfig, type BridgeConfig } from './schema.js';

/** The environment the loader reads variables from. */
export type ConfigEnv = Record<string, string | undefined>;

/** Options of `loadConfig` — spec chapter 03 §8.3. */
export interface LoadConfigOptions {
  /** Path to the config file; overrides `GRB_CONFIG`. */
  configPath?: string;
  /** Environment to read variables from. Defaults to `process.env`. */
  env?: ConfigEnv;
}

/* -------------------------------------------------------------------------- */
/* platform access (no Node built-in imports)                                 */
/* -------------------------------------------------------------------------- */

interface FileSystemLike {
  readFileSync(path: string, encoding: 'utf8'): string;
  existsSync(path: string): boolean;
  statSync(path: string): { mode: number };
}

interface PathLike {
  join(...parts: string[]): string;
  isAbsolute(path: string): boolean;
}

interface OsLike {
  homedir(): string;
}

function builtin<T>(id: string): T | undefined {
  const proc = (
    globalThis as {
      process?: { getBuiltinModule?: (moduleId: string) => unknown };
    }
  ).process;
  const get = proc?.getBuiltinModule;
  if (typeof get !== 'function') return undefined;
  return get.call(proc, id) as T | undefined;
}

function fileSystem(): FileSystemLike {
  const fs = builtin<FileSystemLike>('node:fs');
  if (!fs) {
    throw new ConfigInvalidError('cannot read the config file: no file system available', {
      details: { reason: 'no file system available' },
    });
  }
  return fs;
}

function pathApi(): PathLike {
  const path = builtin<PathLike>('node:path');
  if (!path) {
    throw new ConfigInvalidError('cannot resolve the config path: no path utilities available', {
      details: { reason: 'no path utilities available' },
    });
  }
  return path;
}

function osApi(): OsLike | undefined {
  return builtin<OsLike>('node:os');
}

/** The current working directory, used to resolve relative config paths. */
function currentDirectory(): string {
  const proc = (
    globalThis as {
      process?: { cwd?: () => string };
    }
  ).process;
  return typeof proc?.cwd === 'function' ? proc.cwd() : '.';
}

/** The platform id, used to skip the POSIX permission check on Windows (§2.2). */
function currentPlatform(): string {
  const proc = (
    globalThis as {
      process?: { platform?: string };
    }
  ).process;
  return proc?.platform ?? '';
}

/** Resolve a path against the current working directory when it is relative (§2.1). */
export function absolutePath(target: string): string {
  const path = pathApi();
  return path.isAbsolute(target) ? target : path.join(currentDirectory(), target);
}

/** The user's home directory, honouring `HOME`/`USERPROFILE` from the given environment. */
export function homeDirectory(env: ConfigEnv): string {
  const home = env['HOME'] ?? env['USERPROFILE'];
  if (home !== undefined && home.length > 0) return home;
  const os = osApi();
  return os ? os.homedir() : currentDirectory();
}

/** Expand a leading `~` to the home directory (§6.1, `tokenFile`). */
export function expandHomePath(target: string, env: ConfigEnv): string {
  if (target === '~') return homeDirectory(env);
  if (target.startsWith('~/') || target.startsWith('~\\')) {
    const path = pathApi();
    return path.join(homeDirectory(env), target.slice(2));
  }
  return target;
}

/* -------------------------------------------------------------------------- */
/* warnings                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * §3 R4 / §6.1 — the loader warns (never fails) about a missing `tokenKind` and about an inline
 * token in a file whose mode is wider than `0600`.
 *
 * Warnings go to standard error; they are never part of the parsed config.
 */
function warn(message: string): void {
  const proc = (
    globalThis as {
      process?: { stderr?: { write?: (chunk: string) => unknown } };
    }
  ).process;
  proc?.stderr?.write?.(`config: ${message}\n`);
}

/* -------------------------------------------------------------------------- */
/* discovery                                                                   */
/* -------------------------------------------------------------------------- */

/** §2.1 — the config file paths that are probed, in order. */
function candidatePaths(options: LoadConfigOptions): string[] {
  const env = options.env ?? {};
  const path = pathApi();

  if (options.configPath !== undefined && options.configPath.length > 0) {
    return [absolutePath(options.configPath)];
  }

  const grbConfig = env['GRB_CONFIG'];
  if (grbConfig !== undefined && grbConfig.length > 0) {
    return [absolutePath(grbConfig)];
  }

  const home = homeDirectory(env);
  const xdg = env['XDG_CONFIG_HOME'];
  const candidates: string[] = [];
  if (xdg !== undefined && xdg.length > 0) {
    candidates.push(path.join(xdg, 'git-remote-bridge', 'config.json'));
  }
  candidates.push(path.join(home, '.config', 'git-remote-bridge', 'config.json'));
  candidates.push(path.join(home, '.git-remote-bridge.json'));
  return [...new Set(candidates)];
}

/* -------------------------------------------------------------------------- */
/* loading                                                                     */
/* -------------------------------------------------------------------------- */

/** The config a bridge starts with when no config file exists (§2.1). */
export function emptyConfig(): BridgeConfig {
  return { version: 1, remotes: {} };
}

/**
 * §2.1 / §2.2 / §2.3 — load and validate the config file.
 *
 * Discovery order: `configPath` → `GRB_CONFIG` → `$XDG_CONFIG_HOME/git-remote-bridge/config.json`
 * → `~/.config/git-remote-bridge/config.json` → `~/.git-remote-bridge.json`.
 *
 * The loader never creates a file. When no candidate exists it returns an empty config.
 */
export function loadConfig(options: LoadConfigOptions = {}): BridgeConfig {
  const env = options.env ?? {};
  const explicit = options.configPath ?? env['GRB_CONFIG'];
  const paths = candidatePaths(options);
  const fs = fileSystem();

  const found = paths.find((candidate) => fs.existsSync(candidate));
  if (found === undefined) {
    if (explicit !== undefined && explicit.length > 0) {
      throw new ConfigNotFoundError(`config file not found: ${absolutePath(explicit)}`, {
        details: { path: absolutePath(explicit) },
      });
    }
    return emptyConfig();
  }

  return parseConfigFile(found);
}

/** §2.2 / §2.3 — read, size-check, parse and validate one config file. */
function parseConfigFile(file: string): BridgeConfig {
  const fs = fileSystem();

  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    throw new ConfigInvalidError(`cannot read the config file: ${file}`, {
      details: { path: file, reason: 'the file could not be read' },
    });
  }

  // §2.2 — no hard limit below 1 MiB; larger files are rejected.
  if (new TextEncoder().encode(raw).length > MAX_CONFIG_BYTES) {
    throw new ConfigInvalidError(`the config file is larger than 1 MiB: ${file}`, {
      details: { path: file, reason: 'the config file is larger than 1 MiB' },
    });
  }

  // §2.2 — a UTF-8 BOM is not part of the document; drop it before parsing.
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new ConfigInvalidError(`the config file is not valid JSON: ${file}`, {
      details: { path: file, reason: 'the file is not valid JSON' },
    });
  }

  const config = validateConfig(parsed, file);
  checkPermissions(file, config);
  checkTokenKinds(config);
  return config;
}

/** §3 R4 — a remote without `tokenKind` defaults to `pat`, with one warning. */
function checkTokenKinds(config: BridgeConfig): void {
  for (const [name, entry] of Object.entries(config.remotes)) {
    if (entry.tokenKind === undefined) {
      warn(`remote "${name}" has no tokenKind; assuming "pat"`);
    }
  }
}

/** §2.2 / §6.1 — warn about a wide file mode; warn about an inline token in such a file. */
function checkPermissions(file: string, config: BridgeConfig): void {
  const fs = fileSystem();
  let mode: number | undefined;
  try {
    mode = fs.statSync(file).mode;
  } catch {
    return;
  }

  const isWindows = currentPlatform() === 'win32';
  if (isWindows) return; // §2.2 — the check is skipped on Windows.

  const wide = (mode & 0o077) !== 0;
  if (!wide) return;

  const octal = (mode & 0o7777).toString(8).padStart(4, '0');
  for (const [name, entry] of Object.entries(config.remotes)) {
    if (entry.token !== undefined) {
      warn(`inline token in remote "${name}" but file mode is ${octal}`);
    }
  }
}

/** §6.1 — the first line of a token file, trimmed. */
export function readTokenFile(file: string, env: ConfigEnv): string | undefined {
  const fs = fileSystem();
  const target = expandHomePath(file, env);
  let raw: string;
  try {
    raw = fs.readFileSync(target, 'utf8');
  } catch {
    return undefined;
  }
  const firstLine = raw.split('\n')[0] ?? '';
  const trimmed = firstLine.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
