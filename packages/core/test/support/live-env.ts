/**
 * Live-smoke environment resolution — spec chapter 07 §7.7.
 *
 * Live tests are opt-in: `GRB_LIVE=1` turns them on, and each host runs only when both its
 * token and its canonical target are configured. Everything here is pure environment
 * resolution, so the skip logic stays testable without a socket.
 */
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { HOST_IDS, HOST_PROFILES, type HostId } from '../../src/index.js';

/** The environment bag the helpers read; `process.env` by default at call sites. */
export type LiveEnv = Readonly<Record<string, string | undefined>>;

/** Credential environment candidates of each host, in precedence order. */
export const LIVE_TOKEN_ENVS: Record<HostId, readonly string[]> = {
  github: ['GRB_GITHUB_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'],
  gitlab: ['GRB_GITLAB_TOKEN', 'GITLAB_TOKEN', 'GL_TOKEN'],
  gitea: ['GRB_GITEA_TOKEN', 'GITEA_TOKEN'],
  forgejo: ['GRB_FORGEJO_TOKEN', 'FORGEJO_TOKEN'],
  bitbucket: ['GRB_BITBUCKET_TOKEN', 'BITBUCKET_TOKEN'],
  gitee: ['GRB_GITEE_TOKEN', 'GITEE_TOKEN'],
  gitcode: ['GRB_GITCODE_TOKEN', 'GITCODE_TOKEN'],
  cnb: ['GRB_CNB_TOKEN', 'CNB_TOKEN'],
};

/** Whether the live-smoke suite is enabled at all. */
export function isLiveEnabled(env: LiveEnv = process.env): boolean {
  return env['GRB_LIVE'] === '1';
}

/** Whether the manual write-smoke tests are enabled (never scheduled or required in CI). */
export function liveWritesEnabled(env: LiveEnv = process.env): boolean {
  return env['GRB_LIVE_WRITES'] === '1';
}

/** The canonical `GRB_<HOST>_<SUFFIX>` environment name of one host. */
export function liveEnvName(host: HostId, suffix: string): string {
  return `GRB_${host.toUpperCase()}_${suffix}`;
}

/** The target variable of a host: `owner/repo` or a host path. */
export function liveTargetEnvName(host: HostId): string {
  return liveEnvName(host, 'TARGET');
}

/** The optional per-host API base URL variable. */
export function liveApiBaseUrlEnvName(host: HostId): string {
  return liveEnvName(host, 'API_BASE_URL');
}

/** Resolve a host's live token from the environment, or `undefined` when none is set. */
export function resolveLiveToken(
  host: HostId,
  env: LiveEnv = process.env,
): { name: string; token: string } | undefined {
  for (const name of LIVE_TOKEN_ENVS[host]) {
    const token = env[name];
    if (token !== undefined && token !== '') return { name, token };
  }
  return undefined;
}

/** Resolve a host's canonical target, or `undefined` when it is not configured. */
export function resolveLiveTarget(
  host: HostId,
  env: LiveEnv = process.env,
): { name: string; target: string } | undefined {
  const name = liveTargetEnvName(host);
  const target = env[name];
  if (target === undefined || target.trim() === '') return undefined;
  return { name, target: target.trim() };
}

/** The API base URL of a live host: the per-host override or the profile default. */
export function liveApiBaseUrl(host: HostId, env: LiveEnv = process.env): string {
  const override = env[liveApiBaseUrlEnvName(host)];
  const base =
    override !== undefined && override.trim() !== ''
      ? override.trim()
      : HOST_PROFILES[host].apiBaseUrl;
  return base.replace(/\/+$/, '');
}

/** Parse a `GRB_LIVE_HOSTS` filter; absent or empty selects every host. */
export function parseLiveHosts(value: string | undefined): HostId[] {
  if (value === undefined || value.trim() === '') return [...HOST_IDS];
  const requested = value
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  if (requested.length === 0) return [...HOST_IDS];
  const unknown = requested.filter((entry) => !HOST_IDS.includes(entry as HostId));
  if (unknown.length > 0) {
    throw new Error(
      `GRB_LIVE_HOSTS names unknown host(s): ${unknown.join(', ')}; ` +
        `known hosts: ${HOST_IDS.join(', ')}`,
    );
  }
  return [...new Set(requested as HostId[])];
}

/** The hosts selected for a live run. */
export function selectedLiveHosts(env: LiveEnv = process.env): HostId[] {
  return parseLiveHosts(env['GRB_LIVE_HOSTS']);
}

export interface LiveHostConfig {
  host: HostId;
  token: string;
  tokenEnv: string;
  target: string;
  targetEnv: string;
  apiBaseUrl: string;
}

/** The complete live configuration of a host, or `undefined` when token or target is absent. */
export function liveHostConfig(
  host: HostId,
  env: LiveEnv = process.env,
): LiveHostConfig | undefined {
  const token = resolveLiveToken(host, env);
  const target = resolveLiveTarget(host, env);
  if (token === undefined || target === undefined) return undefined;
  return {
    host,
    token: token.token,
    tokenEnv: token.name,
    target: target.target,
    targetEnv: target.name,
    apiBaseUrl: liveApiBaseUrl(host, env),
  };
}

/**
 * Why a host's live tests skip, or `undefined` when the host is fully configured.
 * The reason never includes a credential value.
 */
export function liveSkipReason(host: HostId, env: LiveEnv = process.env): string | undefined {
  if (!isLiveEnabled(env)) return 'GRB_LIVE is not set to 1';
  if (!parseLiveHosts(env['GRB_LIVE_HOSTS']).includes(host)) {
    return `${host} is excluded by GRB_LIVE_HOSTS`;
  }
  if (resolveLiveToken(host, env) === undefined) {
    return `no ${host} token (set one of ${LIVE_TOKEN_ENVS[host].join(', ')})`;
  }
  if (resolveLiveTarget(host, env) === undefined) {
    return `no ${host} target (set ${liveTargetEnvName(host)})`;
  }
  return undefined;
}

/** Why the write smoke skips, independently of the read-only live gate. */
export function writeSmokeSkipReason(host: HostId, env: LiveEnv = process.env): string | undefined {
  const readOnlyReason = liveSkipReason(host, env);
  if (readOnlyReason !== undefined) return readOnlyReason;
  if (!liveWritesEnabled(env)) {
    return 'GRB_LIVE_WRITES is not set to 1 (the write smoke is manual and opt-in)';
  }
  return undefined;
}

export interface LiveTarget {
  owner: string;
  repo: string;
  fullName: string;
}

/** Parse a canonical `owner/repo` target; throws a clear error before any request. */
export function parseLiveTarget(host: HostId, raw: string): LiveTarget {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  const segments = trimmed.split('/');
  if (
    segments.length !== 2 ||
    segments[0] === undefined ||
    segments[1] === undefined ||
    segments[0] === '' ||
    segments[1] === ''
  ) {
    throw new Error(
      `GRB_${host.toUpperCase()}_TARGET must name an owner/repo target, not ${JSON.stringify(raw)}`,
    );
  }
  const owner = segments[0];
  const repo = segments[1];
  return { owner, repo, fullName: `${owner}/${repo}` };
}
