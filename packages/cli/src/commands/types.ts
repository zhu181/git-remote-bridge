/**
 * The command framework — spec chapter 07 §3.1.
 *
 * Every command of the tree is described once: its group, its name, its summary, its
 * positional arguments, its flags and the handler that runs it. The help text and the parser
 * are built from these descriptions, so the tree cannot drift away from the help.
 */

import type { FlagDef } from '../args.js';
import type { CliContext } from '../context.js';

/** The definition of one positional argument. */
export interface PositionalDef {
  /** The name of the argument, shown in the usage line. */
  readonly name: string;
  /** The one-line description. */
  readonly description: string;
  /** True when the argument may be left out. */
  readonly optional?: boolean;
}

/** The definition of one command. */
export interface CommandDef {
  /** The group the command belongs to — the first word of the command path. */
  readonly group: string;
  /** The name of the command inside its group. */
  readonly name: string;
  /** The one-line description shown in the help. */
  readonly summary: string;
  /** The positional arguments of the command. */
  readonly positionals?: readonly PositionalDef[];
  /** The flags of the command, on top of the global flags. */
  readonly flags?: readonly FlagDef[];
  /** True when the command needs a resolved remote and a provider. */
  readonly needsProvider?: boolean;
  /** True when the command is a list command and accepts the pagination flags. */
  readonly paginated?: boolean;
  /** The handler of the command. */
  readonly run: (ctx: CliContext) => Promise<void> | void;
}

/** The full path of a command — `repo list`. */
export function commandPath(command: CommandDef): string {
  return command.group === '' ? command.name : `${command.group} ${command.name}`;
}
