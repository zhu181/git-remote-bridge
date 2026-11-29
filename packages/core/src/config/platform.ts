/**
 * The platform seam of the config slice — spec chapter 10 §2.
 *
 * Chapter 10 §2 forbids `packages/core/src/config/` to carry static Node built-in imports, so
 * every file access of the slice reaches the host through the `process.getBuiltinModule`
 * global. The helpers live here, once, instead of being repeated by each module of the slice:
 * a rule implemented twice is a rule that drifts.
 */

import { ConfigInvalidError } from '../errors/index.js';

/** The file system operations the config slice needs. */
export interface FileSystemLike {
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string, encoding: 'utf8'): void;
  existsSync(path: string): boolean;
  statSync(path: string): { mode: number };
  renameSync(oldPath: string, newPath: string): void;
  mkdirSync(path: string, options: { recursive: true }): void;
  unlinkSync(path: string): void;
}

/** The path operations the config slice needs. */
export interface PathLike {
  join(...parts: string[]): string;
  isAbsolute(path: string): boolean;
  dirname(path: string): string;
  basename(path: string): string;
}

/** The operating-system operations the config slice needs. */
export interface OsLike {
  homedir(): string;
}

interface ProcessLike {
  getBuiltinModule?: (moduleId: string) => unknown;
  cwd?: () => string;
  platform?: string;
}

/** The `process` global, or undefined on a host that has none. */
function proc(): ProcessLike | undefined {
  return (
    globalThis as {
      process?: ProcessLike;
    }
  ).process;
}

/** One Node built-in module, or undefined when the host exposes none (chapter 10 §2). */
export function builtin<T>(id: string): T | undefined {
  const get = proc()?.getBuiltinModule;
  if (typeof get !== 'function') return undefined;
  return get.call(proc(), id) as T | undefined;
}

/** The file system, or `ConfigInvalidError` when the host exposes none. */
export function fileSystem(): FileSystemLike {
  const fs = builtin<FileSystemLike>('node:fs');
  if (!fs) {
    throw new ConfigInvalidError('cannot read the config file: no file system available', {
      details: { reason: 'no file system available' },
    });
  }
  return fs;
}

/** The path utilities, or `ConfigInvalidError` when the host exposes none. */
export function pathApi(): PathLike {
  const path = builtin<PathLike>('node:path');
  if (!path) {
    throw new ConfigInvalidError('cannot resolve the config path: no path utilities available', {
      details: { reason: 'no path utilities available' },
    });
  }
  return path;
}

/** The operating system, when the host exposes one. */
export function osApi(): OsLike | undefined {
  return builtin<OsLike>('node:os');
}

/** The current working directory, used to resolve relative config paths. */
export function currentDirectory(): string {
  const cwd = proc()?.cwd;
  return typeof cwd === 'function' ? cwd.call(proc()) : '.';
}

/** The platform id, used to skip the POSIX permission check on Windows (§2.2). */
export function currentPlatform(): string {
  return proc()?.platform ?? '';
}
