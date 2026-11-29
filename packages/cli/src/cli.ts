/**
 * The CLI runner — spec chapter 07 §1–§2.
 *
 * The runner resolves the command, parses the flags, applies the global rules of chapter 07 §2
 * and hands the work to the command. Every error becomes a diagnostic on standard error and an
 * exit code of chapter 09 §7.2.
 */

import { ValidationError } from '@git-remote-bridge/core';

import { parseArgs, resolveCommandPath, type ParsedArgs } from './args.js';
import { GLOBAL_FLAGS, NUMBER_FLAG, PAGINATION_FLAGS } from './flags.js';
import { CliContext, type CliDeps, type CliIo } from './context.js';
import { COMMANDS, GROUP_SUMMARIES, findCommand } from './commands/index.js';
import { renderCommandHelp, renderGroupHelp, renderRootHelp } from './commands/help.js';
import { commandPath, type CommandDef } from './commands/types.js';
import { renderErrorJson, renderErrorText } from './errors.js';
import { exitCodeFor } from './exit-codes.js';
import { collectSecrets, redactSecrets } from './output/redact.js';
import { renderVersion } from './version.js';

const TOP_LEVEL = new Set(['help', 'version', 'capabilities']);

/**
 * True when the command line asks for the machine-readable output.
 */
export function wantsJson(argv: readonly string[]): boolean {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;
    if (token === '--json') return true;
    if (token === '--output=json') return true;
    if (token === '--output' && argv[index + 1] === 'json') return true;
  }
  return false;
}

function defaultIo(): CliIo {
  return {
    stdout: (text: string) => {
      process.stdout.write(`${text}\n`);
    },
    stderr: (text: string) => {
      process.stderr.write(`${text}\n`);
    },
    isTTY: Boolean(process.stdout.isTTY),
    columns: process.stdout.columns,
  };
}

/**
 * The value of the `--token` flag, read straight from the command line.
 *
 * The diagnostic of a failed run must never print the credential — chapter 07 §7 S3.
 */
function tokenFromArgv(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;
    if (token === '--token') return argv[index + 1];
    if (token.startsWith('--token=')) return token.slice('--token='.length);
  }
  return undefined;
}

/**
 * Run the CLI and return the exit code.
 */
export async function runCli(argv: readonly string[], deps: CliDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo();
  try {
    return await execute(argv, deps, io);
  } catch (error) {
    const secrets = collectSecrets({
      token: tokenFromArgv(argv),
      remote: deps.remote,
      config: deps.config,
      env: deps.env,
    });
    const text = wantsJson(argv) ? renderErrorJson(error) : renderErrorText(error);
    io.stderr(redactSecrets(text, secrets));
    return exitCodeFor(error);
  }
}

async function execute(argv: readonly string[], deps: CliDeps, io: CliIo): Promise<number> {
  const { group, command } = resolveCommandPath(argv, GLOBAL_FLAGS);

  // R5 — --version prints the version, whatever the command is.
  if (argv.includes('--version') || argv.includes('-V')) {
    io.stdout(renderVersion());
    return 0;
  }

  if (group === undefined) {
    io.stdout(renderRootHelp());
    return 0;
  }

  // A group without a command prints the help of the group.
  if (command === undefined && !TOP_LEVEL.has(group) && GROUP_SUMMARIES[group] !== undefined) {
    io.stdout(renderGroupHelp(group));
    return 0;
  }

  const definition =
    command === undefined
      ? findCommand('', group)
      : TOP_LEVEL.has(group)
        ? findCommand('', group)
        : findCommand(group, command);

  if (definition === undefined) {
    if (GROUP_SUMMARIES[group] !== undefined) {
      const error = new ValidationError(`unknown command '${command ?? ''}'`, {
        details: { fields: { command: `unknown command '${command ?? ''}'` } },
      });
      error.hint = `usage: grb ${group} <command> [args] [flags]`;
      throw error;
    }
    const error = new ValidationError(`unknown command '${group}'`, {
      details: { fields: { command: `unknown command '${group}'` } },
    });
    error.hint = 'usage: grb [global flags] <group> <command> [args] [flags]';
    throw error;
  }

  const takesNumber = (definition.positionals ?? []).some(
    (positional) => positional.name === 'number',
  );
  const flags = [
    ...GLOBAL_FLAGS,
    ...(takesNumber ? [NUMBER_FLAG] : []),
    ...(definition.flags ?? []),
  ];
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv, flags);
  } catch (error) {
    // R3 — an unknown option is followed by one line of the usage of the command.
    if (error instanceof ValidationError) error.hint = usageOf(definition);
    throw error;
  }
  const pathLength = definition.group === '' ? 1 : 2;
  const positionals = parsed.positionals.slice(pathLength);

  // R4 — --help beats everything.
  if (parsed.values['help'] === true) {
    io.stdout(renderCommandHelp(definition));
    return 0;
  }

  // R5 — --version.
  if (parsed.values['version'] === true) {
    io.stdout(renderVersion());
    return 0;
  }

  const values = parsed.values;

  // R1 — mutually exclusive pairs.
  if (values['remote'] !== undefined && values['host'] !== undefined) {
    throw new ValidationError('--remote and --host cannot be used together', {
      details: {
        fields: {
          remote: '--remote cannot be combined with --host',
          host: '--host cannot be combined with --remote',
        },
      },
    });
  }
  if (values['cursor'] !== undefined && values['all'] === true) {
    throw new ValidationError('--cursor and --all cannot be used together', {
      details: {
        fields: {
          cursor: '--cursor cannot be combined with --all',
          all: '--all cannot be combined with --cursor',
        },
      },
    });
  }

  // R6 — the pagination flags apply to the list commands only.
  if (definition.paginated !== true) {
    for (const flag of PAGINATION_FLAGS) {
      if (values[flag] !== undefined) {
        throw new ValidationError(`--${flag} applies to list commands only`, {
          details: { fields: { [flag]: `--${flag} applies to list commands only` } },
        });
      }
    }
  }

  // R7 — --raw is rejected where no host payload is involved.
  if (values['raw'] === true && (definition.group === 'remote' || definition.group === 'config')) {
    throw new ValidationError(`--raw does not apply to ${definition.group} commands`, {
      details: { fields: { raw: `--raw does not apply to ${definition.group} commands` } },
    });
  }

  const output = values['output'];
  if (output !== undefined && output !== 'table' && output !== 'json') {
    throw new ValidationError('--output must be table or json', {
      details: { fields: { output: '--output must be table or json' } },
    });
  }
  const color = values['color'];
  const commandHasColor = (definition.flags ?? []).some((flag) => flag.name === 'color');
  if (
    !commandHasColor &&
    color !== undefined &&
    (typeof color !== 'string' || !['auto', 'always', 'never'].includes(color))
  ) {
    throw new ValidationError('--color must be auto, always or never', {
      details: { fields: { color: '--color must be auto, always or never' } },
    });
  }

  const context = new CliContext(deps, { values, positionals, positions: parsed.positions });

  if (values['token'] !== undefined) {
    context.warn('--token places the credential in your shell history; prefer --token-env');
  }

  if (definition.group === '' && definition.name === 'version') {
    io.stdout(renderVersion());
    return 0;
  }

  if (definition.group === '' && definition.name === 'help') {
    io.stdout(renderHelpFor(positionals));
    return 0;
  }

  await Promise.resolve(definition.run(context));
  return 0;
}

/**
 * The help text of the command a positional names.
 */
function renderHelpFor(positionals: readonly string[]): string {
  const first = positionals[0];
  if (first === undefined) return renderRootHelp();
  if (GROUP_SUMMARIES[first] !== undefined && positionals.length === 1) {
    return renderGroupHelp(first);
  }
  const definition = findCommand(first, positionals[1] ?? '');
  if (definition !== undefined) return renderCommandHelp(definition);
  const topLevel = COMMANDS.find((command) => command.group === '' && command.name === first);
  if (topLevel !== undefined) return renderCommandHelp(topLevel);
  return renderRootHelp();
}

/**
 * The one-line usage of a command — chapter 07 §2 R3.
 */
export function usageOf(definition: CommandDef): string {
  const positionals = (definition.positionals ?? [])
    .map((positional) => `<${positional.name}>`)
    .join(' ');
  const path = commandPath(definition);
  return `usage: grb ${path}${positionals === '' ? '' : ` ${positionals}`} [flags]`;
}

/**
 * The full path of a command, for the diagnostics.
 */
export function pathOf(group: string, name: string): string {
  return commandPath({ group, name, summary: '', run: () => undefined });
}
