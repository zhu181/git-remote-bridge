/**
 * The `remote` commands — spec chapter 07 §3.3.
 *
 * These commands work on the local config file; they never contact a host.
 */

import {
  ConfigInvalidError,
  HOST_DEFAULTS,
  RemoteNotFoundError,
  resolveRemote,
  type RemoteEntry,
} from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import { writeConfigFile } from '../config/discovery.js';
import { validationError } from '../errors.js';
import { renderKeyValue } from '../output/render.js';
import type { CommandDef } from './types.js';

const REMOTE_FLAGS = {
  yes: {
    name: 'yes',
    kind: 'boolean' as const,
    description: 'skip the confirmation prompt',
  },
  name: {
    name: 'name',
    kind: 'string' as const,
    valueName: 'name',
    description: 'the name of the remote',
  },
  host: {
    name: 'host',
    kind: 'string' as const,
    valueName: 'host',
    description: 'the host of the remote: github or gitlab',
  },
  account: {
    name: 'account',
    kind: 'string' as const,
    valueName: 'account',
    description: 'the account of the remote',
  },
  'token-env': {
    name: 'token-env',
    kind: 'string' as const,
    valueName: 'name',
    description: 'the environment variable that holds the credential',
  },
  'token-file': {
    name: 'token-file',
    kind: 'string' as const,
    valueName: 'path',
    description: 'the file that holds the credential',
  },
  token: {
    name: 'token',
    kind: 'string' as const,
    valueName: 'token',
    description: 'the credential itself (discouraged)',
  },
  'token-kind': {
    name: 'token-kind',
    kind: 'string' as const,
    valueName: 'kind',
    description: 'the kind of credential',
  },
  'api-base-url': {
    name: 'api-base-url',
    kind: 'string' as const,
    valueName: 'url',
    description: 'the API base URL of the remote',
  },
  'api-version': {
    name: 'api-version',
    kind: 'string' as const,
    valueName: 'version',
    description: 'the API version of the remote',
  },
  default: {
    name: 'default',
    kind: 'boolean' as const,
    description: 'make the remote the default one',
  },
};

/**
 * The source of the credential of a remote — never the credential itself.
 */
export function credentialSource(entry: RemoteEntry): string {
  if (entry.tokenEnv !== undefined) return `env:${entry.tokenEnv}`;
  if (entry.tokenFile !== undefined) return `file:${entry.tokenFile}`;
  if (entry.token !== undefined) return 'inline';
  return 'none';
}

function remoteEntry(name: string, ctx: CliContext): RemoteEntry {
  const config = ctx.config();
  const entry = config.remotes[name];
  if (entry === undefined) {
    throw new RemoteNotFoundError(`no remote named '${name}'`, {
      remote: name,
      details: { requested: name, configured: Object.keys(config.remotes) },
    });
  }
  return entry;
}

/**
 * The commands of the `remote` group.
 */
export const REMOTE_COMMANDS: readonly CommandDef[] = [
  {
    group: 'remote',
    name: 'list',
    summary: 'list the configured remotes',
    run: (ctx) => {
      const config = ctx.config();
      const names = Object.keys(config.remotes).sort();
      const remotes = names.map((name) => {
        const entry = config.remotes[name] as RemoteEntry;
        return {
          name,
          host: entry.host,
          account: entry.account ?? null,
          credentialSource: credentialSource(entry),
        };
      });
      if (ctx.json) {
        ctx.printJson({ remotes, defaultRemote: config.defaultRemote ?? null });
        return;
      }
      const rows = remotes.map((remote) => ({
        name: config.defaultRemote === remote.name ? `${remote.name}*` : remote.name,
        host: remote.host,
        account: remote.account ?? undefined,
        credential: remote.credentialSource,
      }));
      ctx.printTable(
        [
          { key: 'name', label: 'NAME' },
          { key: 'host', label: 'HOST' },
          { key: 'account', label: 'ACCOUNT' },
          { key: 'credential', label: 'CREDENTIAL' },
        ],
        rows,
      );
    },
  },
  {
    group: 'remote',
    name: 'show',
    summary: 'show one remote (never its secret)',
    positionals: [{ name: 'name', description: 'the name of the remote' }],
    run: (ctx) => {
      const name = ctx.requiredPositional(0, 'name');
      const entry = remoteEntry(name, ctx);
      const config = ctx.config();
      const apiBaseUrl = entry.apiBaseUrl ?? HOST_DEFAULTS[entry.host].apiBaseUrl;
      if (ctx.json) {
        ctx.printJson({
          remote: {
            name,
            host: entry.host,
            account: entry.account ?? null,
            credentialSource: credentialSource(entry),
            tokenKind: entry.tokenKind ?? null,
            apiBaseUrl,
            apiVersion: entry.apiVersion ?? null,
            default: config.defaultRemote === name,
          },
        });
        return;
      }
      ctx.printKeyValue([
        ['name', name],
        ['host', entry.host],
        ['account', entry.account],
        ['credential', credentialSource(entry)],
        ['tokenKind', entry.tokenKind],
        ['apiBaseUrl', apiBaseUrl],
        ['apiVersion', entry.apiVersion],
        ['default', config.defaultRemote === name ? 'yes' : 'no'],
      ]);
    },
  },
  {
    group: 'remote',
    name: 'add',
    summary: 'create or replace a remote in the config file',
    flags: Object.values(REMOTE_FLAGS),
    run: async (ctx) => {
      const name = ctx.requireFlag('name');
      const host = ctx.requireFlag('host');
      if (host !== 'github' && host !== 'gitlab') {
        throw validationError('--host must be github or gitlab', {
          host: '--host must be github or gitlab',
        });
      }
      const tokenEnv = ctx.flag('token-env');
      const tokenFile = ctx.flag('token-file');
      const token = ctx.flag('token');
      const sources = [tokenEnv, tokenFile, token].filter((value) => value !== undefined);
      if (sources.length > 1) {
        throw new ConfigInvalidError(
          'at most one of --token-env, --token-file and --token may be given',
          { details: { field: 'token', reason: 'at most one credential source may be given' } },
        );
      }
      const config = ctx.config();
      const existing = config.remotes[name];
      if (existing !== undefined) {
        await ctx.confirm(`replace the remote '${name}'?`);
      }
      const entry: RemoteEntry = { host };
      const account = ctx.flag('account');
      if (account !== undefined) entry.account = account;
      if (tokenEnv !== undefined) entry.tokenEnv = tokenEnv;
      if (tokenFile !== undefined) entry.tokenFile = tokenFile;
      if (token !== undefined) entry.token = token;
      const tokenKind = ctx.flag('token-kind');
      if (tokenKind !== undefined) {
        entry.tokenKind = tokenKind as NonNullable<RemoteEntry['tokenKind']>;
      }
      const apiBaseUrl = ctx.flag('api-base-url');
      if (apiBaseUrl !== undefined) entry.apiBaseUrl = apiBaseUrl;
      const apiVersion = ctx.flag('api-version');
      if (apiVersion !== undefined) entry.apiVersion = apiVersion;

      const next: typeof config = {
        ...config,
        remotes: { ...config.remotes, [name]: entry },
      };
      if (ctx.bool('default')) next.defaultRemote = name;
      writeConfigFile(ctx.configPath(), next);
      if (ctx.json) {
        ctx.printJson({
          added: {
            name,
            host,
            account: account ?? null,
            credentialSource: credentialSource(entry),
          },
        });
        return;
      }
      ctx.out(`added remote '${name}' (${host}, account ${account ?? '-'})`);
    },
  },
  {
    group: 'remote',
    name: 'remove',
    summary: 'delete a remote from the config file',
    positionals: [{ name: 'name', description: 'the name of the remote' }],
    flags: [REMOTE_FLAGS.yes],
    run: async (ctx) => {
      const name = ctx.requiredPositional(0, 'name');
      const entry = remoteEntry(name, ctx);
      const config = ctx.config();
      await ctx.confirm(`remove the remote '${name}'?`);
      const remotes = { ...config.remotes };
      delete remotes[name];
      const next: typeof config = { ...config, remotes };
      if (config.defaultRemote === name) delete next.defaultRemote;
      writeConfigFile(ctx.configPath(), next);
      if (ctx.json) {
        ctx.printJson({
          removed: { name, host: entry.host, account: entry.account ?? null },
        });
        return;
      }
      ctx.out(`removed remote '${name}'`);
    },
  },
  {
    group: 'remote',
    name: 'set-default',
    summary: 'set the default remote',
    positionals: [{ name: 'name', description: 'the name of the remote' }],
    run: (ctx) => {
      const name = ctx.requiredPositional(0, 'name');
      remoteEntry(name, ctx);
      const config = ctx.config();
      const next: typeof config = { ...config, defaultRemote: name };
      writeConfigFile(ctx.configPath(), next);
      if (ctx.json) {
        ctx.printJson({ defaultRemote: name });
        return;
      }
      ctx.out(`default remote is now '${name}'`);
    },
  },
  {
    group: 'remote',
    name: 'check',
    summary: 'validate a remote without contacting the host',
    positionals: [{ name: 'name', description: 'the name of the remote' }],
    run: (ctx) => {
      const name = ctx.requiredPositional(0, 'name');
      const entry = remoteEntry(name, ctx);
      const env = ctx.effectiveEnv();
      const apiBaseUrl = entry.apiBaseUrl ?? HOST_DEFAULTS[entry.host].apiBaseUrl;

      let credentialOk = false;
      let credentialHostOk = false;
      let credentialDetail: string | undefined;
      let resolvedHost: string | undefined;
      try {
        const resolved = resolveRemote(ctx.config(), { remote: name }, env);
        credentialOk = true;
        credentialDetail = credentialSource(entry);
        resolvedHost = resolved.credential.host;
        credentialHostOk = resolved.credential.host === entry.host;
      } catch {
        credentialOk = false;
        credentialDetail = 'no credential found';
      }

      const apiBaseUrlOk =
        apiBaseUrl.startsWith('https://') ||
        apiBaseUrl.startsWith('http://localhost') ||
        apiBaseUrl.startsWith('http://127.0.0.1') ||
        apiBaseUrl.endsWith('.local');

      const checks = [
        { name: 'config', ok: true },
        { name: 'credential', ok: credentialOk, detail: credentialDetail },
        { name: 'credentialHost', ok: credentialHostOk, detail: resolvedHost },
        { name: 'apiBaseUrl', ok: apiBaseUrlOk, detail: apiBaseUrl },
      ];
      if (ctx.json) {
        ctx.printJson({
          remote: {
            name,
            host: entry.host,
            account: entry.account ?? null,
            credentialSource: credentialSource(entry),
            tokenKind: entry.tokenKind ?? null,
          },
          checks,
        });
        return;
      }
      ctx.printKeyValue([
        ['name', name],
        ['host', entry.host],
        ['config', checks[0]?.ok === true ? 'ok' : 'failed'],
        [
          'credential',
          credentialOk ? `ok (${credentialDetail})` : `failed (${credentialDetail ?? ''})`.trim(),
        ],
        ['host match', credentialHostOk ? 'ok' : 'failed'],
        ['api base url', apiBaseUrlOk ? 'ok' : 'failed'],
      ]);
    },
  },
  {
    group: 'remote',
    name: 'rate-limit',
    summary: 'show the rate-limit state observed in this process',
    positionals: [{ name: 'name', description: 'the name of the remote' }],
    needsProvider: true,
    run: (ctx) => {
      const name = ctx.requiredPositional(0, 'name');
      remoteEntry(name, ctx);
      const resolved = resolveRemote(ctx.config(), { remote: name }, ctx.effectiveEnv());
      const state = ctx.providerForRemote(resolved).rateLimit();
      if (ctx.json) {
        ctx.printJson(state);
        return;
      }
      const rows: [string, unknown][] = [
        ['host', state.host],
        ['limit', state.limit],
        ['remaining', state.remaining],
        ['used', state.used],
        ['resource', state.resource],
        ['resetAt', state.resetAt],
        ['exhausted', state.exhausted],
        ['observedAt', state.observedAt],
      ];
      ctx.printKeyValue(rows);
    },
  },
];

/**
 * The key/value block of the `remote` group — used by the tests.
 */
export function remoteKeyValue(pairs: readonly (readonly [string, unknown])[]): string {
  return renderKeyValue(pairs);
}
