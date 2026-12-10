/**
 * The remote selection of the HTTP surface — spec chapter 08 §4.1 and §6.4.
 *
 * Shared by the `/v1` routes and the compatibility facade (chapter 11 §3), so that the two
 * surfaces can never drift apart in how a request names its remote and how the allow-list of
 * `GRB_SERVER_REMOTES` is applied.
 */

import {
  AmbiguousRemoteError,
  PermissionError,
  RemoteNotFoundError,
  resolveRemote,
  type HostId,
  type ResolvedRemote,
} from '@git-remote-bridge/core';

import type { ServerSettings } from './routes/types.js';

/** The value of an environment variable, when it is set and not empty. */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name];
  if (value === undefined || value.length === 0) return undefined;
  return value;
}

/**
 * Select the remote of a request — chapter 08 §4.1.
 *
 * The order is: the `remote` query parameter, the `X-GitRemote-Remote` header, `GRB_REMOTE`,
 * the `defaultRemote` of the configuration and finally the single configured remote.
 */
export function selectRemoteName(
  settings: ServerSettings,
  env: Record<string, string | undefined>,
  requested: string | undefined,
): string {
  const names = settings.remoteNames;
  const fromEnv = envValue(env, 'GRB_REMOTE');
  const wanted = requested ?? fromEnv;
  if (wanted !== undefined) {
    if (!names.includes(wanted)) {
      throw new RemoteNotFoundError(`remote not found: ${wanted}`, {
        details: { requested: wanted, configured: [...names] },
      });
    }
    return wanted;
  }
  if (settings.defaultRemote !== undefined) return settings.defaultRemote;
  if (names.length === 1) return names[0] as string;
  throw new AmbiguousRemoteError(
    `ambiguous remote: ${names.length > 0 ? names.join(', ') : 'no remote configured'}`,
    {
      details: {
        candidates: names.map((name) => {
          const entry = settings.config.remotes[name];
          const candidate: { name: string; host: HostId; account?: string } = {
            name,
            host: entry?.host ?? 'github',
          };
          if (entry?.account !== undefined) candidate.account = entry.account;
          return candidate;
        }),
      },
    },
  );
}

/** The remote of a request, with the allow-list of chapter 08 §6.4 applied. */
export function resolveRequestRemote(
  settings: ServerSettings,
  env: Record<string, string | undefined>,
  requested: string | undefined,
): ResolvedRemote {
  const name = selectRemoteName(settings, env, requested);
  const remote = resolveRemote(settings.config, { remote: name }, env);
  const allowList = settings.allowedRemotes;
  if (allowList.length > 0 && !allowList.includes(remote.name)) {
    throw new PermissionError(`remote not allowed: ${remote.name}`, {
      remote: remote.name,
      details: { requiredPermission: 'grb.server.remotes' },
    });
  }
  return remote;
}
