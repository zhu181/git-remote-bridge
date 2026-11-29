/**
 * The version of the CLI and of the core package — spec chapter 07 §2 R5.
 */

import { readFileSync } from 'node:fs';

interface PackageManifest {
  readonly name?: string;
  readonly version?: string;
}

function readManifest(url: string | URL): PackageManifest {
  try {
    return JSON.parse(readFileSync(new URL(url), 'utf8')) as PackageManifest;
  } catch {
    return {};
  }
}

/**
 * The version of the CLI package.
 */
export function cliVersion(): string {
  return readManifest(new URL('../package.json', import.meta.url)).version ?? '0.0.0';
}

/**
 * The version of the core package.
 */
export function coreVersion(): string {
  return readManifest(new URL('../../core/package.json', import.meta.url)).version ?? '0.0.0';
}

/**
 * The text of `grb --version`.
 */
export function renderVersion(): string {
  const cli = cliVersion();
  const core = coreVersion();
  if (cli === core) return `grb ${cli}`;
  return `grb ${cli}\ncore ${core}`;
}
