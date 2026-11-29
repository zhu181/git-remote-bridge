/**
 * The public entry point of the CLI package.
 *
 * The module is both the library entry point and the `grb` executable: running it directly
 * runs the CLI and sets the exit code of the process.
 */

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { runCli } from './cli.js';

export { runCli, wantsJson } from './cli.js';
export { CliContext } from './context.js';
export type { CliDeps, CliIo, CliInvocation } from './context.js';
export { parseArgs, resolveCommandPath } from './args.js';
export type { FlagDef, FlagKind, FlagValue, ParsedArgs } from './args.js';
export { GLOBAL_FLAGS, NUMBER_FLAG, PAGINATION_FLAGS } from './flags.js';
export {
  EXIT_CODES,
  ERROR_EXIT_CODES,
  EXIT_CODE_MEANINGS,
  EXIT_SUCCESS,
  exitCodeFor,
} from './exit-codes.js';
export {
  COMMANDS,
  GROUP_SUMMARIES,
  findCommand,
  findCommandByPath,
  groups,
} from './commands/index.js';
export { renderCommandHelp, renderGroupHelp, renderRootHelp } from './commands/help.js';
export type { CommandDef, PositionalDef } from './commands/types.js';
export { renderErrorJson, renderErrorText } from './errors.js';
export { renderVersion } from './version.js';

/**
 * True when this module is the entry point of the process.
 */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exitCode = await runCli(process.argv.slice(2));
}
