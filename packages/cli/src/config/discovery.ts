/**
 * Config discovery and writing for the CLI — spec chapter 03 §2.1 and chapter 07 §3.3.
 *
 * The core loader (`loadConfig`) reads and validates a config file but never writes one. The
 * `remote add`, `remote remove` and `remote set-default` commands of chapter 07 §3.3 do write
 * one, so the file handling lives here — the discovery order is the one of chapter 03 §2.1 and
 * the file format is the one of chapter 03 §2.3 (2-space indent, trailing newline).
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';

import { ConfigInvalidError, validateConfig, type BridgeConfig } from '@git-remote-bridge/core';

/** The environment the CLI reads its variables from. */
export type CliEnv = Record<string, string | undefined>;

/**
 * The config file paths that are probed, in order — chapter 03 §2.1.
 */
export function candidateConfigPaths(env: CliEnv, explicit?: string): string[] {
  if (explicit !== undefined && explicit.length > 0) {
    return [absolute(explicit)];
  }
  const grbConfig = env['GRB_CONFIG'];
  if (grbConfig !== undefined && grbConfig.length > 0) {
    return [absolute(grbConfig)];
  }
  const home = homeDirectory(env);
  const xdg = env['XDG_CONFIG_HOME'];
  const candidates: string[] = [];
  if (xdg !== undefined && xdg.length > 0) {
    candidates.push(join(xdg, 'git-remote-bridge', 'config.json'));
  }
  candidates.push(join(home, '.config', 'git-remote-bridge', 'config.json'));
  candidates.push(join(home, '.git-remote-bridge.json'));
  return [...new Set(candidates)];
}

/**
 * The config file the CLI would use: the first candidate that exists, or the explicit path
 * when one was named.
 */
export function discoverConfigPath(env: CliEnv, explicit?: string): string {
  const candidates = candidateConfigPaths(env, explicit);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found !== undefined) return found;
  return candidates[0] as string;
}

/** Resolve a path against the current working directory when it is relative. */
function absolute(target: string): string {
  return isAbsolute(target) ? target : join(process.cwd(), target);
}

/** The user's home directory, honouring `HOME`/`USERPROFILE`. */
function homeDirectory(env: CliEnv): string {
  const home = env['HOME'] ?? env['USERPROFILE'];
  if (home !== undefined && home.length > 0) return home;
  return homedir();
}

/**
 * Write the config file.
 *
 * The document is the canonical config of chapter 03 §2.3: 2-space indent, one trailing
 * newline. The config is validated before it is written, so an invalid document never reaches
 * the disk.
 */
export function writeConfigFile(path: string, config: BridgeConfig): void {
  const document = { ...config };
  validateConfig(document, path);
  const text = `${JSON.stringify(document, null, 2)}\n`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  } catch (cause) {
    throw new ConfigInvalidError(`cannot write the config file: ${path}`, {
      details: {
        path,
        reason: cause instanceof Error ? cause.message : 'the file could not be written',
      },
    });
  }
}
