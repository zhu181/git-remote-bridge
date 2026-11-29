/**
 * Argument parsing — spec chapter 07 §2.
 *
 * The CLI has no dependency on an argument-parsing library: the grammar of chapter 07 §2 is
 * small (long flags, one short alias per flag, `--flag=value`, `--no-flag`, repeatable flags)
 * and every rejection is a `ValidationError` (exit 2).
 */

import { ValidationError } from '@git-remote-bridge/core';

/** The kind of value a flag carries. */
export type FlagKind = 'string' | 'number' | 'boolean' | 'list';

/** The definition of one flag. */
export interface FlagDef {
  /** The long name, without the dashes. */
  readonly name: string;
  /** The kind of value the flag carries. */
  readonly kind: FlagKind;
  /** A single-character alias, without the dash. */
  readonly short?: string;
  /** True when the flag may be repeated; the values accumulate in order. */
  readonly repeatable?: boolean;
  /** True when `--no-<name>` is accepted and sets the flag to false. */
  readonly negatable?: boolean;
  /** The placeholder shown in the help text. */
  readonly valueName?: string;
  /** The one-line description shown in the help text. */
  readonly description: string;
}

/** The value of a flag after parsing. */
export type FlagValue = string | number | boolean | string[] | undefined;

/** The result of parsing one command line. */
export interface ParsedArgs {
  /** The value of every flag that was given, by flag name. */
  readonly values: Readonly<Record<string, FlagValue>>;
  /** The positional arguments, in order. */
  readonly positionals: readonly string[];
  /** The position of the last occurrence of every flag, by flag name. */
  readonly positions: Readonly<Record<string, number>>;
}

/**
 * Parse a command line against a set of flag definitions.
 *
 * Unknown flags are a `ValidationError` (chapter 07 §2 R3). A flag that needs a value but has
 * none is a `ValidationError` as well.
 */
export function parseArgs(argv: readonly string[], flags: readonly FlagDef[]): ParsedArgs {
  const byName = new Map<string, FlagDef>();
  const byShort = new Map<string, FlagDef>();
  for (const flag of flags) {
    byName.set(flag.name, flag);
    if (flag.short !== undefined) byShort.set(flag.short, flag);
  }

  const values: Record<string, FlagValue> = {};
  const positions: Record<string, number> = {};
  const positionals: string[] = [];
  let onlyPositionals = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;

    if (onlyPositionals) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      onlyPositionals = true;
      continue;
    }

    if (token.startsWith('--')) {
      const body = token.slice(2);
      const equals = body.indexOf('=');
      const name = equals === -1 ? body : body.slice(0, equals);
      const inline = equals === -1 ? undefined : body.slice(equals + 1);

      if (inline === undefined && !byName.has(name) && name.startsWith('no-')) {
        const negated = byName.get(name.slice(3));
        if (negated !== undefined && negated.negatable === true) {
          values[negated.name] = false;
          positions[negated.name] = index;
          continue;
        }
      }

      const flag = byName.get(name);
      if (flag === undefined) {
        throw new ValidationError(`unknown option '--${name}'`);
      }
      if (flag.kind === 'boolean') {
        if (inline !== undefined) {
          values[flag.name] = inline !== 'false';
        } else if (flag.repeatable === true) {
          const previous = values[flag.name];
          values[flag.name] = (typeof previous === 'number' ? previous : 0) + 1;
        } else {
          values[flag.name] = true;
        }
        positions[flag.name] = index;
        continue;
      }

      let raw = inline;
      if (raw === undefined) {
        const next = argv[index + 1];
        if (next === undefined) {
          throw new ValidationError(`option '--${flag.name}' requires a value`);
        }
        raw = next;
        index += 1;
      }
      assign(values, flag, raw);
      positions[flag.name] = index;
      continue;
    }

    if (token.startsWith('-') && token.length > 1) {
      const short = token.slice(1);
      const flag = byShort.get(short);
      if (flag === undefined) {
        throw new ValidationError(`unknown option '-${short}'`);
      }
      if (flag.kind === 'boolean') {
        if (flag.repeatable === true) {
          const previous = values[flag.name];
          values[flag.name] = (typeof previous === 'number' ? previous : 0) + 1;
        } else {
          values[flag.name] = true;
        }
        positions[flag.name] = index;
        continue;
      }
      const next = argv[index + 1];
      if (next === undefined) {
        throw new ValidationError(`option '-${short}' requires a value`);
      }
      assign(values, flag, next);
      positions[flag.name] = index;
      index += 1;
      continue;
    }

    positionals.push(token);
  }

  return { values, positionals, positions };
}

/** Store one flag value, honouring the repeatability and the kind of the flag. */
function assign(values: Record<string, FlagValue>, flag: FlagDef, raw: string): void {
  if (flag.kind === 'number') {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed)) {
      throw new ValidationError(`option '--${flag.name}' expects an integer`);
    }
    values[flag.name] = parsed;
    return;
  }
  if (flag.kind === 'list') {
    const previous = values[flag.name];
    const list = Array.isArray(previous) ? previous : [];
    list.push(raw);
    values[flag.name] = list;
    return;
  }
  if (flag.repeatable === true) {
    const previous = values[flag.name];
    const list = Array.isArray(previous) ? previous : [];
    list.push(raw);
    values[flag.name] = list;
    return;
  }
  values[flag.name] = raw;
}

/**
 * Find the group and the command in a command line.
 *
 * The first two bare tokens are the group and the command; flags may appear before, between and
 * after them (chapter 07 §2). Only the global flags are known at this point, so a flag of the
 * command is assumed to be a boolean while the group and the command are being looked for —
 * the full parse happens afterwards.
 */
export function resolveCommandPath(
  argv: readonly string[],
  globalFlags: readonly FlagDef[],
): { group: string | undefined; command: string | undefined; tokens: string[] } {
  const takesValue = new Set(
    globalFlags.filter((flag) => flag.kind !== 'boolean').map((flag) => flag.name),
  );
  const shorts = new Set(globalFlags.map((flag) => flag.short).filter((s) => s !== undefined));

  let group: string | undefined;
  let command: string | undefined;
  const tokens: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;
    if (token === '--') break;

    if (token.startsWith('--')) {
      const name = token.slice(2).split('=')[0] as string;
      tokens.push(token);
      if (takesValue.has(name) && !token.includes('=')) index += 1;
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      const short = token.slice(1);
      tokens.push(token);
      if (shorts.has(short) && globalFlags.find((f) => f.short === short)?.kind !== 'boolean') {
        index += 1;
      }
      continue;
    }

    if (group === undefined) {
      group = token;
    } else if (command === undefined) {
      command = token;
    }
  }

  return { group, command, tokens };
}
