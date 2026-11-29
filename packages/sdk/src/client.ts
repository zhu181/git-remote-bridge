/**
 * The SDK's entry point — spec chapter 03 §8.3.
 *
 * `createBridge` resolves one remote (config file, environment or ad-hoc) and binds it to the
 * provider of that remote's host. It is a facade: every decision about selection, credentials
 * and API coordinates belongs to `core` (`packages/core/src/config/`) and is delegated there.
 * The only thing this module adds is the per-call override layer of §7.1 — a per-call token,
 * token kind or base URL wins over the environment, which wins over the config file.
 */

import {
  CONFIG_VERSION,
  CredentialNotFoundError,
  loadConfig,
  providerFor,
  resolveRemote,
  type BridgeConfig,
  type HostId,
  type RemoteEntry,
  type RemoteSelector,
  type ResolvedRemote,
  type TokenKind,
} from '@git-remote-bridge/core';

import type { Bridge } from '@git-remote-bridge/core';

/**
 * The options of `createBridge` — spec chapter 03 §8.3.
 */
export interface BridgeOptions {
  /** Path to the config file; overrides `GRB_CONFIG`. */
  configPath?: string;
  /** An inline config; when given, the config file is not read at all. */
  config?: BridgeConfig;
  /** Remote selection (per-call overrides). */
  remote?: string;
  host?: HostId;
  account?: string;
  /** Per-call credential overrides. */
  token?: string;
  tokenEnv?: string;
  tokenKind?: TokenKind;
  /** Transport overrides. */
  apiBaseUrl?: string;
  apiVersion?: string;
  /** Environment to read variables from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
}

/**
 * The environment the bridge reads variables from when the caller does not pass one.
 */
function defaultEnv(): Record<string, string | undefined> {
  return typeof process === 'undefined' ? {} : process.env;
}

/**
 * The config the bridge starts from — §8.3.
 *
 * An inline config wins over the config file. When neither a config nor a config file names a
 * remote, a per-call `host` describes an ad-hoc remote (the "no config file at all" usage of
 * §8.3): its name is its host id.
 */
function resolveConfig(
  options: BridgeOptions,
  env: Record<string, string | undefined>,
): BridgeConfig {
  if (options.config !== undefined) return options.config;

  const loaded = loadConfig({
    ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
    env,
  });
  if (Object.keys(loaded.remotes).length > 0) return loaded;
  if (options.host === undefined) return loaded;

  const entry: RemoteEntry = { host: options.host };
  if (options.account !== undefined) entry.account = options.account;
  if (options.token !== undefined) entry.token = options.token;
  if (options.tokenEnv !== undefined) entry.tokenEnv = options.tokenEnv;
  if (options.tokenKind !== undefined) entry.tokenKind = options.tokenKind;
  if (options.apiBaseUrl !== undefined) entry.apiBaseUrl = options.apiBaseUrl;
  if (options.apiVersion !== undefined) entry.apiVersion = options.apiVersion;

  return {
    version: CONFIG_VERSION,
    remotes: { [options.host]: entry },
    defaultRemote: options.host,
  };
}

/**
 * The per-call token — §7.1 ("per-call override > environment variable > config file").
 *
 * A per-call `token` wins over a per-call `tokenEnv`. A `tokenEnv` that names no (or an empty)
 * variable yields no token; the caller learns about it from the missing credential it gets.
 */
function overrideToken(
  options: BridgeOptions,
  env: Record<string, string | undefined>,
): string | undefined {
  const literal = options.token?.trim();
  if (literal !== undefined && literal.length > 0) return literal;

  if (options.tokenEnv === undefined) return undefined;

  const value = env[options.tokenEnv]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/**
 * The environment the remote is resolved against — the caller's environment plus the per-call
 * overrides of §7.1.
 *
 * The overrides travel through the environment variables `core` already understands
 * (`GRB_API_BASE_URL`, `GRB_API_VERSION`, `GRB_TOKEN_KIND`, `GRB_TOKEN`), so that `core` keeps
 * owning the validation of a base URL and of a token kind.
 */
function resolutionEnv(
  options: BridgeOptions,
  env: Record<string, string | undefined>,
  config: BridgeConfig,
): Record<string, string | undefined> {
  const effective: Record<string, string | undefined> = { ...env };

  if (options.apiBaseUrl !== undefined) effective['GRB_API_BASE_URL'] = options.apiBaseUrl;
  if (options.apiVersion !== undefined) effective['GRB_API_VERSION'] = options.apiVersion;
  if (options.tokenKind !== undefined) effective['GRB_TOKEN_KIND'] = options.tokenKind;

  const token = overrideToken(options, env);
  if (token !== undefined) {
    // `GRB_TOKEN` covers a remote without a `tokenEnv`; the variable of every remote that
    // names one covers the rest. Both are read by `core` as the remote's own credential.
    effective['GRB_TOKEN'] = token;
    for (const entry of Object.values(config.remotes)) {
      if (entry.tokenEnv !== undefined) effective[entry.tokenEnv] = token;
    }
  }

  return effective;
}

/**
 * Create a bridge — spec chapter 03 §8.3.
 *
 * The bridge is bound to exactly one resolved remote and to the provider of that remote's
 * host. It issues no request: resolution is local (chapter 03 §1, invariant I3).
 */
export function createBridge(options: BridgeOptions = {}): Bridge {
  const env = options.env ?? defaultEnv();
  const config = resolveConfig(options, env);

  const selector: RemoteSelector = {};
  if (options.remote !== undefined) selector.remote = options.remote;
  if (options.host !== undefined) selector.host = options.host;
  if (options.account !== undefined) selector.account = options.account;

  const remote: ResolvedRemote = resolveRemote(
    config,
    selector,
    resolutionEnv(options, env, config),
  );

  // A per-call `tokenEnv` that names no variable is a missing credential (§6.2).
  if (options.tokenEnv !== undefined && overrideToken(options, env) === undefined) {
    throw new CredentialNotFoundError(
      `no credential in the environment variable ${options.tokenEnv}`,
      {
        remote: remote.name,
        details: { remote: remote.name, sources: [`env:${options.tokenEnv}`] },
      },
    );
  }

  const provider = providerFor(remote);

  return { remote, provider };
}
