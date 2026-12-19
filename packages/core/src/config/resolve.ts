/**
 * Remote selection, credential resolution and repository-reference parsing —
 * spec chapter 03 §4, §6, §7 and §8.
 *
 * Resolution is deterministic and performs no network I/O (chapter 03 §1, invariant I3).
 */

import {
  AmbiguousRemoteError,
  ConfigInvalidError,
  CredentialNotFoundError,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
} from '../errors/index.js';

import type { HostId } from '../model/index.js';

import { readTokenFile, type ConfigEnv } from './load.js';
import {
  HOST_DEFAULTS,
  TOKEN_KINDS,
  isAllowedApiBaseUrl,
  normalizeApiBaseUrl,
  type BridgeConfig,
  type Credential,
  type RemoteEntry,
  type RemoteSelector,
  type ResolvedRemote,
  type ResolvedRepoRef,
  type TokenKind,
} from './schema.js';

/* -------------------------------------------------------------------------- */
/* environment                                                                 */
/* -------------------------------------------------------------------------- */

/** The process environment, used when the caller does not pass one. */
function defaultEnv(): ConfigEnv {
  const proc = (
    globalThis as {
      process?: { env?: ConfigEnv };
    }
  ).process;
  return proc?.env ?? {};
}

/** §7.2 — the per-host token fallback variables, in order. */
const HOST_TOKEN_ENV: Readonly<Record<HostId, readonly string[]>> = {
  github: ['GITHUB_TOKEN', 'GH_TOKEN'],
  gitlab: ['GITLAB_TOKEN', 'GL_TOKEN'],
  gitea: ['GITEA_TOKEN'],
  forgejo: ['FORGEJO_TOKEN'],
  bitbucket: ['BITBUCKET_TOKEN'],
  gitee: ['GITEE_TOKEN'],
  gitcode: ['GITCODE_TOKEN'],
  cnb: ['CNB_TOKEN'],
};

/* -------------------------------------------------------------------------- */
/* remote selection (§8.1)                                                    */
/* -------------------------------------------------------------------------- */

interface Selected {
  name: string;
  entry: RemoteEntry;
}

function remoteNotFound(requested: string, configured: string[]): never {
  throw new RemoteNotFoundError(`remote not found: ${requested}`, {
    details: { requested, configured },
  });
}

function ambiguous(candidates: string[], config: BridgeConfig): never {
  throw new AmbiguousRemoteError(
    `ambiguous remote: ${candidates.length > 0 ? candidates.join(', ') : 'no remote configured'}`,
    {
      details: {
        candidates: candidates.map((name) => {
          const entry = config.remotes[name];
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

/**
 * §8.1 — select the remote.
 *
 * Order: per-call name → per-call host/account → `GRB_REMOTE` → `GRB_HOST`/`GRB_ACCOUNT` →
 * config `defaultRemote` → single-remote fallback → `AmbiguousRemoteError`.
 */
function selectRemote(
  config: BridgeConfig,
  selector: RemoteSelector,
  env: ConfigEnv = defaultEnv(),
): Selected {
  const names = Object.keys(config.remotes);

  const byName = (name: string): Selected => {
    const entry = config.remotes[name];
    if (entry === undefined) remoteNotFound(name, names);
    return { name, entry };
  };

  const byFilter = (host: HostId | undefined, account: string | undefined): Selected => {
    const matches = names.filter((name) => {
      const entry = config.remotes[name];
      if (entry === undefined) return false;
      if (host !== undefined && entry.host !== host) return false;
      if (account !== undefined && entry.account !== account) return false;
      return true;
    });
    if (matches.length === 0) {
      remoteNotFound([host, account].filter((part) => part !== undefined).join('/'), names);
    }
    if (matches.length > 1) ambiguous(matches, config);
    return byName(matches[0] as string);
  };

  if (selector.remote !== undefined && selector.host !== undefined) {
    throw new ConfigInvalidError('--host and --remote are mutually exclusive', {
      details: { reason: '--host and --remote are mutually exclusive' },
    });
  }

  // 1 — per-call remote name.
  if (selector.remote !== undefined && selector.remote.length > 0) return byName(selector.remote);

  // 2 — per-call host (+ optional account).
  if (selector.host !== undefined || selector.account !== undefined) {
    return byFilter(selector.host, selector.account);
  }

  // 3 — GRB_REMOTE.
  const envRemote = env['GRB_REMOTE'];
  if (envRemote !== undefined && envRemote.length > 0) return byName(envRemote);

  // 4 — GRB_HOST / GRB_ACCOUNT.
  const envHost = env['GRB_HOST'];
  const envAccount = env['GRB_ACCOUNT'];
  if (
    (envHost !== undefined && envHost.length > 0) ||
    (envAccount !== undefined && envAccount.length > 0)
  ) {
    return byFilter(
      envHost !== undefined && envHost.length > 0 ? (envHost as HostId) : undefined,
      envAccount !== undefined && envAccount.length > 0 ? envAccount : undefined,
    );
  }

  // 5 — config defaultRemote.
  if (config.defaultRemote !== undefined) return byName(config.defaultRemote);

  // 6 — single-remote fallback.
  if (names.length === 1) return byName(names[0] as string);

  // 7 — no rule matched.
  ambiguous(names, config);
}

/* -------------------------------------------------------------------------- */
/* credentials (§6, §7.1)                                                     */
/* -------------------------------------------------------------------------- */

/** §6.1 — a token value is trimmed; an empty value is no token. */
function tokenValue(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** §6.3 — the effective token kind. */
function resolveKind(entry: RemoteEntry, env: ConfigEnv, fromHostFallback: boolean): TokenKind {
  const envKind = env['GRB_TOKEN_KIND'];
  if (envKind !== undefined && envKind.length > 0) {
    if (!TOKEN_KINDS.includes(envKind as TokenKind)) {
      throw new ConfigInvalidError(`invalid token kind: ${envKind}`, {
        details: { field: 'GRB_TOKEN_KIND', reason: `must be one of ${TOKEN_KINDS.join(', ')}` },
      });
    }
    return envKind as TokenKind;
  }
  if (entry.tokenKind !== undefined) return entry.tokenKind;
  // §6.3 — a token taken from a per-host fallback variable is inferred to be a PAT.
  if (fromHostFallback) return 'pat';
  return 'pat';
}

/**
 * §6.2 — resolve the credential of the selected remote.
 *
 * Order: `tokenEnv` → `GRB_TOKEN` (only when the remote defines no `tokenEnv`) → the per-host
 * fallback variables → `tokenFile` → inline `token` → `CredentialNotFoundError`.
 */
function resolveCredential(
  remoteName: string,
  entry: RemoteEntry,
  env: ConfigEnv = defaultEnv(),
): Credential {
  const sources: string[] = [];
  let token: string | undefined;
  let fromHostFallback = false;

  if (entry.tokenEnv !== undefined) {
    sources.push(`env:${entry.tokenEnv}`);
    token = tokenValue(env[entry.tokenEnv]);
  } else {
    const grbToken = tokenValue(env['GRB_TOKEN']);
    if (grbToken !== undefined) {
      sources.push('env:GRB_TOKEN');
      token = grbToken;
    } else {
      for (const variable of HOST_TOKEN_ENV[entry.host]) {
        const candidate = tokenValue(env[variable]);
        if (candidate !== undefined) {
          sources.push(`env:${variable}`);
          token = candidate;
          fromHostFallback = true;
          break;
        }
      }
    }
  }

  if (token === undefined && entry.tokenFile !== undefined) {
    sources.push(`file:${entry.tokenFile}`);
    token = readTokenFile(entry.tokenFile, env);
  }

  if (token === undefined && entry.token !== undefined) {
    sources.push('inline');
    token = tokenValue(entry.token);
  }

  if (token === undefined) {
    throw new CredentialNotFoundError(
      `no credential for remote '${remoteName}': set ${suggestions(entry)} or add tokenEnv/tokenFile/token to the config`,
      { remote: remoteName, details: { remote: remoteName, sources } },
    );
  }

  return { host: entry.host, token, kind: resolveKind(entry, env, fromHostFallback) };
}

/** §6.2 — the environment variables that would satisfy this remote. */
function suggestions(entry: RemoteEntry): string {
  const variables =
    entry.tokenEnv !== undefined ? [entry.tokenEnv] : [...HOST_TOKEN_ENV[entry.host]];
  return variables.join(' or ');
}

/* -------------------------------------------------------------------------- */
/* resolved remote (§8.3)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * §8.3 — select a remote, resolve its credential and its API coordinates.
 *
 * Field precedence (§7.1): per-call override > environment variable > config file > default.
 */
export function resolveRemote(
  config: BridgeConfig,
  selector: RemoteSelector,
  env: ConfigEnv = defaultEnv(),
): ResolvedRemote {
  const selected = selectRemote(config, selector, env);
  const { name, entry } = selected;

  const credential = resolveCredential(name, entry, env);

  const account = selector.account ?? env['GRB_ACCOUNT'] ?? entry.account;

  const defaults = HOST_DEFAULTS[entry.host];
  const requestedVersion = env['GRB_API_VERSION'] ?? entry.apiVersion ?? defaults.apiVersion;
  // Hosts with no version path accept but ignore a configured version.
  const apiVersion = defaults.apiPathTemplate === '' ? '' : requestedVersion;
  const apiBaseUrl = resolveApiBaseUrl(entry, env, apiVersion);

  const resolved: ResolvedRemote = {
    name,
    host: entry.host,
    credential,
    apiBaseUrl,
    apiVersion,
  };
  if (account !== undefined) resolved.account = account;
  return resolved;
}

/** §3 R5 / §7.1 — the API base URL of the remote. */
function resolveApiBaseUrl(entry: RemoteEntry, env: ConfigEnv, apiVersion: string): string {
  const candidate =
    env['GRB_API_BASE_URL'] ?? entry.apiBaseUrl ?? HOST_DEFAULTS[entry.host].apiBaseUrl;
  const normalized = normalizeApiBaseUrl(candidate, entry.host, apiVersion);
  if (!isAllowedApiBaseUrl(candidate) || normalized === undefined) {
    throw new ConfigInvalidError(`invalid API base URL: ${candidate}`, {
      details: {
        reason:
          'must be an absolute https URL (http is allowed for localhost, 127.0.0.1 and *.local)',
      },
    });
  }
  return normalized;
}

/* -------------------------------------------------------------------------- */
/* repository references (§4)                                                 */
/* -------------------------------------------------------------------------- */

interface ParsedReference {
  /** The host named by the reference, when it is a URL form. */
  hostname?: string;
  /** The owner path, when the reference names one. */
  owner?: string;
  /** The repository name. */
  name: string;
}

function invalidRef(ref: string, reason: string): never {
  throw new RepoRefInvalidError(`invalid repository reference: ${reason}`, {
    details: { ref, reason },
  });
}

function stripGitSuffix(segment: string): string {
  return segment.endsWith('.git') ? segment.slice(0, -'.git'.length) : segment;
}

/** §2.6 — well-known web hostnames mapped to their canonical Host ID. */
const KNOWN_WEB_HOSTS: Readonly<Record<string, HostId>> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'gitea.com': 'gitea',
  'codeberg.org': 'forgejo',
  'bitbucket.org': 'bitbucket',
  'gitee.com': 'gitee',
  'gitcode.com': 'gitcode',
  'cnb.cool': 'cnb',
};

/** §2.6 — API hosts that are never repository-reference hosts. */
const KNOWN_API_HOSTS: ReadonlySet<string> = new Set([
  'api.github.com',
  'api.bitbucket.org',
  'api.gitcode.com',
  'api.cnb.cool',
]);

/** §2.6 — reject pasted API URLs instead of misparsing them as repository references. */
function rejectApiUrlShape(ref: string, hostname: string, path: string): void {
  const host = hostname.toLowerCase();
  if (KNOWN_API_HOSTS.has(host)) {
    invalidRef(ref, 'API URLs are not repository references');
  }
  const normalized = `/${path.replace(/^\/+/, '')}`;
  if (
    /^\/api\/v\d+(?:\.\d+)*\/repos(?:\/|$)/i.test(normalized) ||
    /^\/\d+(?:\.\d+)*\/repositories(?:\/|$)/i.test(normalized)
  ) {
    invalidRef(ref, 'API URLs are not repository references');
  }
}

/** §4.2 P5 — strip a trailing `/` and a trailing `.git`. */
function splitPath(ref: string, rawPath: string, isUrl: boolean): { owner?: string; name: string } {
  let path = rawPath;
  while (path.endsWith('/')) path = path.slice(0, -1);
  while (path.startsWith('/')) path = path.slice(1);
  if (path.length === 0) invalidRef(ref, 'the reference names no repository');

  const segments = path.split('/');
  const last = segments[segments.length - 1] as string;
  const name = stripGitSuffix(last);
  if (name.length === 0) invalidRef(ref, 'the reference names no repository');

  const ownerSegments = segments.slice(0, -1);
  if (ownerSegments.length === 0) {
    if (isUrl) invalidRef(ref, 'a URL reference must name an owner and a repository');
    return { name };
  }
  if (ownerSegments.some((segment) => segment.length === 0)) {
    invalidRef(ref, 'the owner path contains an empty segment');
  }
  const owner = ownerSegments.join('/');
  if (owner.endsWith('.git')) invalidRef(ref, 'the owner path must not end with ".git"');
  return { owner, name };
}

/** §4.1 / §4.2 — parse a repository reference into its parts. */
function parseRepoRef(ref: string): ParsedReference {
  const raw = typeof ref === 'string' ? ref.trim() : '';
  if (raw.length === 0) invalidRef(ref, 'the reference is empty');
  if (/\s/.test(raw)) invalidRef(ref, 'the reference must not contain whitespace');

  // SCP-like form: git@host:owner/repo(.git)
  const scp = /^([^@/\s]+)@([^:/\s]+):(.+)$/.exec(raw);
  if (scp !== null) {
    const hostname = scp[2] as string;
    rejectApiUrlShape(raw, hostname, scp[3] as string);
    const parts = splitPath(raw, scp[3] as string, true);
    return { hostname, ...parts };
  }

  // URL form: scheme://[user@]host[:port]/owner/repo(.git)
  const url = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/.exec(raw);
  if (url !== null) {
    const scheme = (url[1] as string).toLowerCase();
    if (!['http', 'https', 'ssh', 'git'].includes(scheme)) {
      invalidRef(raw, `unsupported scheme "${scheme}"`);
    }
    const rest = url[2] as string;
    const slash = rest.indexOf('/');
    const authority = slash === -1 ? rest : rest.slice(0, slash);
    const path = slash === -1 ? '' : rest.slice(slash + 1);

    const at = authority.lastIndexOf('@');
    let hostPart = authority;
    if (at !== -1) {
      const userInfo = authority.slice(0, at);
      hostPart = authority.slice(at + 1);
      if (userInfo.includes(':')) {
        invalidRef(raw, 'credentials in the URL are not supported');
      }
    }
    const hostname = hostPart.split(':')[0] as string;
    if (hostname.length === 0) invalidRef(raw, 'the reference names no host');
    if (scheme === 'http' && !isLocalHostname(hostname)) {
      invalidRef(raw, 'http is only allowed for localhost and private hosts');
    }
    rejectApiUrlShape(raw, hostname, path);
    const parts = splitPath(raw, path, true);
    return { hostname, ...parts };
  }

  // Path form: owner/repo or repo
  const parts = splitPath(raw, raw, false);
  return parts;
}

/** §3 R5 — localhost and private hosts may use plain http. */
function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local');
}

/** §4.2 P3 — the host named by a URL reference. */
function hostIdFor(hostname: string, remote: ResolvedRemote): HostId | undefined {
  const host = hostname.toLowerCase();
  const known = KNOWN_WEB_HOSTS[host];
  if (known !== undefined) return known;
  let baseHost: string;
  try {
    baseHost = new URL(remote.apiBaseUrl).hostname.toLowerCase();
  } catch {
    /* the base URL is validated on resolution; an unparsable one simply matches nothing */
    return undefined;
  }
  if (!HOST_DEFAULTS[remote.host].dedicatedApi) {
    // Same-host APIs (GitLab/Gitea/Forgejo/Gitee) use their deployment hostname.
    return baseHost === host ? remote.host : undefined;
  }
  // Dedicated-API hosts derive the web host by stripping a leading `api.`.
  const webHost = baseHost.startsWith('api.') ? baseHost.slice('api.'.length) : baseHost;
  return webHost === host ? remote.host : undefined;
}

/**
 * §4.1–§4.3 — resolve a repository reference against a remote.
 *
 * Every form of §4.1 is accepted, including GitLab nested namespaces
 * (`acme/platform/web` → owner `acme/platform`, name `web`).
 */
export function resolveRepoRef(ref: string, remote: ResolvedRemote): ResolvedRepoRef {
  const parsed = parseRepoRef(ref);

  if (parsed.hostname !== undefined) {
    const parsedHost = parsed.hostname.toLowerCase();
    if (HOST_DEFAULTS[remote.host].dedicatedApi) {
      try {
        if (new URL(remote.apiBaseUrl).hostname.toLowerCase() === parsedHost) {
          invalidRef(ref, 'API URLs are not repository references');
        }
      } catch {
        /* the base URL is validated on resolution */
      }
    }
    const refHost = hostIdFor(parsed.hostname, remote);
    if (refHost === undefined || refHost !== remote.host) {
      throw new RepoHostMismatchError(
        `reference host ${refHost ?? parsed.hostname} does not match remote host ${remote.host}`,
        {
          details: {
            ref,
            refHost: refHost ?? parsed.hostname,
            remote: remote.name,
            remoteHost: remote.host,
          },
        },
      );
    }
  }

  let owner = parsed.owner;
  if (owner === undefined) {
    // §3 R2 / §4.1 — a bare repository name needs the remote's account.
    if (remote.account === undefined) {
      invalidRef(ref, 'the remote has no account; name the owner explicitly');
    }
    owner = remote.account;
  }

  return {
    host: remote.host,
    owner,
    name: parsed.name,
    account: parsed.owner === undefined ? (remote.account as string) : owner,
  };
}
