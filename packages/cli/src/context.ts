/**
 * The CLI context — everything a command handler needs.
 *
 * The CLI holds no domain logic: it resolves the remote, calls the SDK/provider and renders
 * the result. The context is the seam between the command layer and that plumbing; the tests
 * inject a provider and a config through it.
 */

import {
  CredentialNotFoundError,
  ValidationError,
  discoverConfigPath,
  providerFor,
  type BridgeConfig,
  type ConfigEnv,
  type HostId,
  type LoadConfigOptions,
  type Provider,
  type ProviderOptions,
  type RemoteSelector,
  type ResolvedRemote,
} from '@git-remote-bridge/core';

// The three resolution helpers come from the SDK, which shares them with the CLI (chapter 03
// §8.3). `providerFor` stays a core import: the SDK's `createBridge` cannot carry
// `ProviderOptions`, and chapter 07 §2 fixes `--raw`, `--timeout` and `--yes` as `ProviderOptions`
// of chapter 04 §4.6.
import { loadConfig, resolveRemote } from '@git-remote-bridge/sdk';

import type { FlagValue } from './args.js';
import { ANSI, type ColorMode } from './output/color.js';
import { booleanFlag, listFlag, numberFlag, stringFlag } from './output/format.js';
import { collectSecrets, redactSecrets } from './output/redact.js';
import { renderJson, renderKeyValue, renderTable, type Column } from './output/render.js';

/** The environment the CLI reads its variables from. */
export type CliEnv = ConfigEnv;

/** The I/O the CLI writes to. */
export interface CliIo {
  /** Write one line to standard output. */
  stdout(text: string): void;
  /** Write one line to standard error. */
  stderr(text: string): void;
  /** True when standard output is a terminal. */
  isTTY: boolean;
  /** The width of the terminal, when it is known. */
  columns?: number;
}

/** The seams the tests use. */
export interface CliDeps {
  /** The environment the CLI reads. Defaults to `process.env`. */
  env?: CliEnv;
  /** Where the CLI writes. Defaults to the process streams. */
  io?: CliIo;
  /** A pre-built config, instead of reading one from disk. */
  config?: BridgeConfig;
  /** The path of the config file, for `config path`. */
  configPath?: string;
  /** A pre-built provider, instead of resolving a remote. */
  provider?: Provider;
  /** A pre-resolved remote, instead of resolving one. */
  remote?: ResolvedRemote;
}

/** The parsed command line of one run. */
export interface CliInvocation {
  /** The values of every flag that was given. */
  readonly values: Readonly<Record<string, FlagValue>>;
  /** The positional arguments. */
  readonly positionals: readonly string[];
  /** The position of the last occurrence of every flag. */
  readonly positions?: Readonly<Record<string, number>>;
}

/**
 * Read one line from standard input.
 */
async function readLine(): Promise<string | undefined> {
  const { readStdin } = await import('./commands/shared.js');
  return await readStdin();
}

/**
 * The default page size of a list command — spec chapter 07 §10.2.
 */
const DEFAULT_LIMIT = 30;

/**
 * The context of one CLI run.
 */
export class CliContext {
  /** The environment the CLI reads. */
  readonly env: CliEnv;
  /** Where the CLI writes. */
  readonly io: CliIo;
  /** The flags of the invocation. */
  readonly values: Readonly<Record<string, FlagValue>>;
  /** The positional arguments of the invocation. */
  readonly positionals: readonly string[];
  /** The position of the last occurrence of every flag. */
  readonly positions: Readonly<Record<string, number>>;

  private readonly deps: CliDeps;
  private configCache: BridgeConfig | undefined;
  private remoteCache: ResolvedRemote | undefined;
  private providerCache: Provider | undefined;

  constructor(deps: CliDeps, invocation: CliInvocation) {
    this.deps = deps;
    this.env = deps.env ?? process.env;
    this.io = deps.io ?? {
      stdout: (text: string) => {
        process.stdout.write(`${text}\n`);
      },
      stderr: (text: string) => {
        process.stderr.write(`${text}\n`);
      },
      isTTY: Boolean(process.stdout.isTTY),
      columns: process.stdout.columns,
    };
    this.values = invocation.values;
    this.positionals = invocation.positionals;
    this.positions = invocation.positions ?? {};
  }

  /* ---------------------------------------------------------------------- */
  /* flags                                                                    */
  /* ---------------------------------------------------------------------- */

  /** The value of a string flag. */
  flag(name: string): string | undefined {
    return stringFlag(this.values, name);
  }

  /** The value of a boolean flag. */
  bool(name: string): boolean {
    return booleanFlag(this.values, name);
  }

  /** The value of a number flag. */
  number(name: string): number | undefined {
    return numberFlag(this.values, name);
  }

  /** The values of a repeatable flag. */
  list(name: string): string[] {
    return listFlag(this.values, name);
  }

  /** A string flag that the command requires. */
  requireFlag(name: string, what?: string): string {
    const value = this.flag(name);
    if (value === undefined || value.length === 0) {
      throw new ValidationError(`${name} is required`, {
        details: {
          fields: {
            [name]: what === undefined ? `${name} is required` : `${name} is required for ${what}`,
          },
        },
      });
    }
    return value;
  }

  /** A positional argument that the command requires. */
  requiredPositional(index: number, name: string): string {
    const value = this.positionals[index];
    if (value === undefined || value.length === 0) {
      throw new ValidationError(`${name} is required`, {
        details: { fields: { [name]: `${name} is required` } },
      });
    }
    return value;
  }

  /**
   * Ask for a confirmation. In a non-terminal the answer is yes — the prompt is skipped — and
   * `--yes` skips it everywhere.
   */
  async confirm(question: string): Promise<void> {
    if (this.bool('yes') || !this.io.isTTY) return;
    this.err(`${question} [y/N] `);
    const answer = await readLine();
    if (
      answer !== undefined &&
      answer.trim().toLowerCase() !== 'y' &&
      answer.trim().toLowerCase() !== 'yes'
    ) {
      throw new ValidationError('the operation was cancelled', {
        details: { fields: { confirm: 'the operation was cancelled' } },
      });
    }
  }

  /** True when at least one of the given flags was given. */
  anyFlag(...names: string[]): boolean {
    return names.some((name) => this.values[name] !== undefined);
  }

  /* ---------------------------------------------------------------------- */
  /* output                                                                   */
  /* ---------------------------------------------------------------------- */

  /** True when the machine-readable output was requested. */
  get json(): boolean {
    const output = this.flag('output');
    // `--output json` and `--json` are the same switch; the last one on the command line wins
    // (chapter 07 §2 R1).
    if (output !== undefined) {
      const outputPosition = this.positions['output'] ?? -1;
      const jsonPosition = this.positions['json'] ?? -1;
      if (outputPosition > jsonPosition) return output === 'json';
    }
    return this.bool('json') || output === 'json';
  }

  /** True when diagnostics are suppressed. */
  get quiet(): boolean {
    return this.bool('quiet');
  }

  /** The verbosity level. */
  get verbose(): number {
    const value = this.values['verbose'];
    if (typeof value === 'number') return value;
    return 0;
  }

  /** True when the CLI may use colour. */
  get color(): boolean {
    const mode = this.flag('color');
    if (this.bool('no-color')) return false;
    // A command may define its own --color flag (label create takes a colour); only the
    // global modes steer the output.
    if (mode !== undefined && !['auto', 'always', 'never'].includes(mode)) return false;
    const resolved = (mode ?? 'auto') as ColorMode;
    return (
      resolved === 'always' ||
      (resolved === 'auto' && this.io.isTTY && this.env['NO_COLOR'] === undefined)
    );
  }

  /** Write one line to standard output. */
  out(text: string): void {
    this.io.stdout(this.redact(text));
  }

  /** Write one line to standard error. */
  err(text: string): void {
    this.io.stderr(this.redact(text));
  }

  /**
   * Replace every credential in a rendered string — spec chapter 07 §7 S3.
   */
  redact(text: string): string {
    return redactSecrets(
      text,
      collectSecrets({
        token: this.flag('token'),
        remote: this.remoteCache,
        config: this.configCache,
        env: this.env,
      }),
    );
  }

  /** Write a warning to standard error, unless `--quiet` was given. */
  warn(text: string): void {
    if (this.quiet) return;
    this.err(`warning: ${text}`);
  }

  /** Write a diagnostic to standard error, unless `--quiet` was given. */
  info(text: string): void {
    if (this.quiet) return;
    if (this.verbose < 1) return;
    this.err(text);
  }

  /** Write the JSON form of a value to standard output. */
  printJson(value: unknown): void {
    this.out(renderJson(value));
  }

  /** Write a table to standard output. */
  printTable(columns: readonly Column[], rows: readonly Readonly<Record<string, unknown>>[]): void {
    const options: { color: boolean; maxWidth?: number } = { color: this.color };
    // A table is never wider than the terminal; without a terminal the full table is printed.
    if (this.io.isTTY && this.io.columns !== undefined) options.maxWidth = this.io.columns;
    this.out(renderTable(columns, rows, options));
  }

  /** Write a key/value block to standard output. */
  printKeyValue(pairs: readonly (readonly [string, unknown])[]): void {
    this.out(renderKeyValue(pairs));
  }

  /**
   * Write the result of a command: the canonical JSON in machine mode, the rendered text
   * otherwise.
   */
  emit(payload: unknown, text: () => string): void {
    if (this.json) {
      this.printJson(payload);
      return;
    }
    this.out(text());
  }

  /** The bold escape, used by the help text. */
  get bold(): string {
    return ANSI.bold;
  }

  /* ---------------------------------------------------------------------- */
  /* configuration and remote                                                */
  /* ---------------------------------------------------------------------- */

  /** The config of the run. */
  config(): BridgeConfig {
    if (this.configCache === undefined) {
      const explicit = this.flag('config') ?? this.deps.configPath;
      const options: LoadConfigOptions = { env: this.env };
      if (explicit !== undefined) options.configPath = explicit;
      this.configCache = this.deps.config ?? loadConfig(options);
    }
    return this.configCache;
  }

  /** The path of the config file, when one is known. */
  configPath(): string {
    if (this.deps.configPath !== undefined) return this.deps.configPath;
    return discoverConfigPath(this.env, this.flag('config'));
  }

  /** The environment with the per-call overrides applied — chapter 03 §7.1. */
  effectiveEnv(): CliEnv {
    const env: CliEnv = { ...this.env };

    const token = this.flag('token');
    const tokenEnv = this.flag('token-env');
    if (token !== undefined) {
      env['GRB_TOKEN'] = token;
    } else if (tokenEnv !== undefined) {
      const value = this.env[tokenEnv];
      if (value === undefined || value.length === 0) {
        throw new CredentialNotFoundError(`environment variable ${tokenEnv} is not set`, {
          details: { remote: this.flag('remote') ?? '', sources: [tokenEnv] },
        });
      }
      env['GRB_TOKEN'] = value;
    }

    const apiBaseUrl = this.flag('api-base-url');
    if (apiBaseUrl !== undefined) env['GRB_API_BASE_URL'] = apiBaseUrl;
    const apiVersion = this.flag('api-version');
    if (apiVersion !== undefined) env['GRB_API_VERSION'] = apiVersion;
    const tokenKind = this.flag('token-kind');
    if (tokenKind !== undefined) env['GRB_TOKEN_KIND'] = tokenKind;

    return env;
  }

  /** The remote selector of the run — chapter 07 §2. */
  selector(): RemoteSelector {
    const remote = this.flag('remote');
    const host = this.flag('host');
    if (remote !== undefined && host !== undefined) {
      throw new ValidationError('--remote and --host cannot be used together', {
        details: {
          fields: {
            remote: '--remote cannot be combined with --host',
            host: '--host cannot be combined with --remote',
          },
        },
      });
    }
    const selector: RemoteSelector = {};
    if (remote !== undefined) selector.remote = remote;
    if (host !== undefined) selector.host = host as HostId;
    const account = this.flag('account');
    if (account !== undefined) selector.account = account;
    return selector;
  }

  /** The provider of a resolved remote — used by the commands that name a remote. */
  providerForRemote(remote: ResolvedRemote): Provider {
    if (this.deps.provider !== undefined) return this.deps.provider;
    return providerFor(remote, this.providerOptions());
  }

  /** The resolved remote of the run. */
  remote(): ResolvedRemote {
    if (this.remoteCache !== undefined) return this.remoteCache;
    if (this.deps.remote !== undefined) {
      this.remoteCache = this.deps.remote;
      return this.remoteCache;
    }
    this.remoteCache = resolveRemote(this.config(), this.selector(), this.effectiveEnv());
    return this.remoteCache;
  }

  /** The provider of the run. */
  provider(): Provider {
    if (this.providerCache !== undefined) return this.providerCache;
    if (this.deps.provider !== undefined) {
      this.providerCache = this.deps.provider;
      return this.providerCache;
    }
    const remote = this.remote();
    this.providerCache = providerFor(remote, this.providerOptions());
    return this.providerCache;
  }

  /** The provider options of the run — chapter 07 §2. */
  providerOptions(): ProviderOptions {
    const options: ProviderOptions = {};
    if (this.bool('raw')) options.includeRaw = true;
    if (this.bool('yes')) options.allowDestructive = true;
    const timeout = this.number('timeout') ?? this.envNumber('GRB_TIMEOUT_MS');
    if (timeout !== undefined) options.timeoutMs = timeout;
    return options;
  }

  /** The pagination options of a list command — chapter 07 §2. */
  pagination(): { limit?: number; cursor?: string; all?: boolean } {
    const options: { limit?: number; cursor?: string; all?: boolean } = {};
    const limit = this.number('limit') ?? this.envNumber('GRB_LIMIT') ?? DEFAULT_LIMIT;
    if (limit < 1) {
      throw new ValidationError('--limit must be at least 1', {
        details: { fields: { limit: '--limit must be at least 1' } },
      });
    }
    options.limit = limit;
    const cursor = this.flag('cursor') ?? this.env['GRB_CURSOR'];
    if (cursor !== undefined) options.cursor = cursor;
    if (this.bool('all')) options.all = true;
    return options;
  }

  /**
   * An integer of the environment — chapter 07 §2.
   */
  private envNumber(name: string): number | undefined {
    const raw = this.env[name];
    if (raw === undefined || raw.length === 0) return undefined;
    const value = Number(raw);
    if (!Number.isInteger(value)) {
      throw new ValidationError(`environment variable ${name} must be an integer`, {
        details: { fields: { [name]: `${name} must be an integer` } },
      });
    }
    return value;
  }
}
