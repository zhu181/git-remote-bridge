/**
 * The help text — spec chapter 07 §8.
 */

import { GLOBAL_FLAGS } from '../flags.js';
import { COMMANDS, GROUP_SUMMARIES, ROOT_ORDER, commandsOfGroup } from './index.js';
import { commandPath, type CommandDef } from './types.js';

function flagUsage(flag: {
  name: string;
  short?: string;
  kind: string;
  valueName?: string;
}): string {
  const short = flag.short === undefined ? '    ' : `-${flag.short}, `;
  const value = flag.kind === 'boolean' ? '' : ` <${flag.valueName ?? 'value'}>`;
  return `${short}--${flag.name}${value}`;
}

/**
 * The global flags, as they appear in the help text.
 */
export function globalFlagLines(): string[] {
  const width = flagWidth(GLOBAL_FLAGS);
  return GLOBAL_FLAGS.map((flag) => flagLine(flagUsage(flag), flag.description, width));
}

/**
 * The width of the flag column — the longest flag plus two spaces.
 */
function flagWidth(
  flags: readonly { name: string; short?: string; kind: string; valueName?: string }[],
): number {
  const longest = flags.reduce((width, flag) => Math.max(width, flagUsage(flag).length), 0);
  return Math.max(28, longest + 2);
}

/**
 * One flag line: the usage, padded, and the description.
 */
function flagLine(usage: string, description: string, width: number): string {
  const padded = usage.length >= width ? `${usage}  ` : usage.padEnd(width);
  return padded + description;
}

/**
 * The help text of the root command.
 */
export function renderRootHelp(): string {
  const lines: string[] = [];
  lines.push('grb — a bridge between git hosting services');
  lines.push('');
  lines.push('Usage:');
  lines.push('  grb [global flags] <group> <command> [args] [flags]');
  lines.push('');
  lines.push('Commands:');
  for (const name of ROOT_ORDER) {
    const summary = GROUP_SUMMARIES[name];
    if (summary !== undefined) {
      lines.push(`  ${name.padEnd(16)}${summary}`);
      continue;
    }
    const command = COMMANDS.find((entry) => entry.group === '' && entry.name === name);
    if (command !== undefined) {
      lines.push(`  ${commandPath(command).padEnd(16)}${command.summary}`);
    }
  }
  lines.push('');
  lines.push('Global flags:');
  lines.push(...globalFlagLines());
  return lines.join('\n');
}

/**
 * The help text of one group.
 */
export function renderGroupHelp(group: string): string {
  const lines: string[] = [];
  lines.push(`${group} — ${GROUP_SUMMARIES[group] ?? ''}`);
  lines.push('');
  lines.push('Usage:');
  lines.push(`  grb ${group} <command> [args] [flags]`);
  lines.push('');
  lines.push('Commands:');
  const commands = commandsOfGroup(group);
  const width = flagWidth(commands.flatMap((command) => command.flags ?? []));
  for (const command of commands) {
    lines.push(`  ${command.name.padEnd(16)}${command.summary}`);
    // D4 — the group help carries the full flag list of every command of the group.
    for (const flag of command.flags ?? []) {
      lines.push(`    ${flagLine(flagUsage(flag), flag.description, width)}`);
    }
  }
  lines.push('');
  lines.push('Global flags:');
  lines.push(...globalFlagLines());
  return lines.join('\n');
}

/**
 * The help text of one command.
 */
export function renderCommandHelp(command: CommandDef): string {
  const lines: string[] = [];
  lines.push(`${commandPath(command)} — ${command.summary}`);
  lines.push('');
  lines.push('Usage:');
  const positionals = (command.positionals ?? [])
    .map((positional) => `<${positional.name}>`)
    .join(' ');
  lines.push(`  grb ${commandPath(command)}${positionals === '' ? '' : ` ${positionals}`} [flags]`);
  if (command.flags !== undefined && command.flags.length > 0) {
    lines.push('');
    lines.push('Flags:');
    const width = flagWidth(command.flags);
    for (const flag of command.flags) {
      lines.push(`  ${flagLine(flagUsage(flag), flag.description, width)}`);
    }
  }
  lines.push('');
  lines.push('Global flags:');
  lines.push(...globalFlagLines());
  return lines.join('\n');
}
