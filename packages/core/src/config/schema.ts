/**
 * Config, credential and addressing types — spec chapter 03 §2–§8.
 *
 * This module is pure data plus a strict validator. It never touches the file system;
 * the file access lives in `load.ts` and `resolve.ts`.
 *
 * Every name in this file is fixed by the spec:
 *
 * - `TokenKind`, `Credential` — chapter 05 §4.1,
 * - `RemoteEntry` — chapter 03 §3,
 * - `BridgeConfig` — chapter 03 §2.3 / §8.3,
 * - `RemoteSelector`, `ResolvedRemote` — chapter 03 §8.3,
 * - `ResolvedRepoRef` — chapter 03 §4.3.
 */

import { ConfigInvalidError } from '../errors/index.js';

import type { HostId } from '../model/index.js';

/** §3 / §4.1 — the kind of a token. */
export type TokenKind = 'pat' | 'fine-grained' | 'oauth' | 'job' | 'installation';

/** §4.1 — a credential is one token for exactly one host. */
export interface Credential {
  host: HostId;
  token: string;
  kind: TokenKind;
}

/** §3 — a remote entry as it appears in the config file. */
export interface RemoteEntry {
  /** Host this remote talks to. Required (§3 R1). */
  host: HostId;
  /** Default owning account (user, org, group). */
  account?: string;
  /** Name of an environment variable holding the token. */
  tokenEnv?: string;
  /** Path to a file whose first line is the token. */
  tokenFile?: string;
  /** Inline token. Discouraged. */
  token?: string;
  /** Token kind. */
  tokenKind?: TokenKind;
  /** Override the API base URL (self-hosted GitLab, GitHub Enterprise). */
  apiBaseUrl?: string;
  /** API path prefix version, e.g. 'v4'. */
  apiVersion?: string;
}

/** §2.3 — the parsed config file. */
export interface BridgeConfig {
  /** Config schema version. Always `1` in v1. */
  version: 1;
  /** Remote used when the caller does not name one (§8.1 rule 4). */
  defaultRemote?: string;
  /** Map from remote name to remote entry. Never absent. */
  remotes: Record<string, RemoteEntry>;
}

/** §8.3 — the per-call remote selector. */
export interface RemoteSelector {
  /** Name of a configured remote. */
  remote?: string;
  /** Filter by host; must match exactly one remote. */
  host?: HostId;
  /** Filter by account; combined with host when both are given. */
  account?: string;
}

/** §8.3 — one remote bound to one host, one credential and one account. */
export interface ResolvedRemote {
  name: string;
  host: HostId;
  account?: string;
  credential: Credential;
  apiBaseUrl: string;
  apiVersion: string;
}

/** §4.3 — a repository reference resolved against a remote. */
export interface ResolvedRepoRef {
  host: HostId;
  /** Full owner/namespace path, e.g. 'zhu181' or 'acme/platform'. */
  owner: string;
  /** Repository name, e.g. 'git-remote-bridge'. */
  name: string;
  /** Effective owning account: the owner when the reference names one, else remote.account. */
  account: string;
}

/* -------------------------------------------------------------------------- */
/* fixed constants                                                            */
/* -------------------------------------------------------------------------- */

/** §2.3 — the only config schema version accepted in v1. */
export const CONFIG_VERSION = 1;

/** §3 R6 — remote names are case-sensitive and match this pattern. */
export const REMOTE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/** Host defaults and static addressing metadata — spec chapter 02 §2.1. */
export interface HostDefaults {
  /** Canonical display name. */
  displayName: string;
  apiBaseUrl: string;
  apiVersion: string;
  /** API path below the deployment/API base; empty for hosts with no version path. */
  apiPathTemplate: string;
  /** Public web base, used for building html_url fallbacks. */
  webBaseUrl: string;
  /** Public web hostname without scheme. */
  webHostname: string;
  /** True when `apiBaseUrl` is a dedicated API host rather than the deployment/web host. */
  dedicatedApi: boolean;
}

/** §3.1 — host defaults for the API base URL and the API path prefix version. */
export const HOST_DEFAULTS: Readonly<Record<HostId, HostDefaults>> = {
  github: {
    displayName: 'GitHub',
    apiBaseUrl: 'https://api.github.com',
    apiVersion: '',
    apiPathTemplate: '',
    webBaseUrl: 'https://github.com',
    webHostname: 'github.com',
    dedicatedApi: true,
  },
  gitlab: {
    displayName: 'GitLab',
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
    apiPathTemplate: '/api/{v}',
    webBaseUrl: 'https://gitlab.com',
    webHostname: 'gitlab.com',
    dedicatedApi: false,
  },
  gitea: {
    displayName: 'Gitea',
    apiBaseUrl: 'https://gitea.com',
    apiVersion: 'v1',
    apiPathTemplate: '/api/{v}',
    webBaseUrl: 'https://gitea.com',
    webHostname: 'gitea.com',
    dedicatedApi: false,
  },
  forgejo: {
    displayName: 'Forgejo',
    apiBaseUrl: 'https://codeberg.org',
    apiVersion: 'v1',
    apiPathTemplate: '/api/{v}',
    webBaseUrl: 'https://codeberg.org',
    webHostname: 'codeberg.org',
    dedicatedApi: false,
  },
  bitbucket: {
    displayName: 'Bitbucket Cloud',
    apiBaseUrl: 'https://api.bitbucket.org',
    apiVersion: '2.0',
    apiPathTemplate: '/{v}',
    webBaseUrl: 'https://bitbucket.org',
    webHostname: 'bitbucket.org',
    dedicatedApi: true,
  },
  gitee: {
    displayName: 'Gitee',
    apiBaseUrl: 'https://gitee.com',
    apiVersion: 'v5',
    apiPathTemplate: '/api/{v}',
    webBaseUrl: 'https://gitee.com',
    webHostname: 'gitee.com',
    dedicatedApi: false,
  },
  gitcode: {
    displayName: 'GitCode',
    apiBaseUrl: 'https://api.gitcode.com',
    apiVersion: 'v5',
    apiPathTemplate: '/api/{v}',
    webBaseUrl: 'https://gitcode.com',
    webHostname: 'gitcode.com',
    dedicatedApi: true,
  },
  cnb: {
    displayName: 'CNB',
    apiBaseUrl: 'https://api.cnb.cool',
    apiVersion: '',
    apiPathTemplate: '',
    webBaseUrl: 'https://cnb.cool',
    webHostname: 'cnb.cool',
    dedicatedApi: true,
  },
};

/** §3 — the hosts supported in v1. */
export const HOST_IDS: readonly HostId[] = [
  'github',
  'gitlab',
  'gitea',
  'forgejo',
  'bitbucket',
  'gitee',
  'gitcode',
  'cnb',
];

/** §3 / §4.1 — the token kinds. */
export const TOKEN_KINDS: readonly TokenKind[] = [
  'pat',
  'fine-grained',
  'oauth',
  'job',
  'installation',
];

/** §2.2 — files above this size are rejected. */
export const MAX_CONFIG_BYTES = 1024 * 1024;

/* -------------------------------------------------------------------------- */
/* validation                                                                 */
/* -------------------------------------------------------------------------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(path: string | undefined, field: string | undefined, reason: string): never {
  const details: { path?: string; field?: string; reason: string } = { reason };
  if (path !== undefined) details.path = path;
  if (field !== undefined) details.field = field;
  throw new ConfigInvalidError(`invalid config${field ? ` field "${field}"` : ''}: ${reason}`, {
    details,
  });
}

function checkKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
  path: string | undefined,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      invalid(path, field ? `${field}.${key}` : key, `unknown key "${key}"`);
    }
  }
}

/** Reasons an `apiBaseUrl` is rejected — spec chapter 02 §2.2. */
function apiBaseUrlProblem(url: string): string | undefined {
  if (url.length === 0) return 'must not be empty';
  if (/\s/.test(url)) return 'must not contain whitespace';
  if (url.includes('?') || url.includes('#')) return 'must not contain a query or fragment';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) return 'must be an absolute URL';
  const schemeEnd = url.indexOf('://') + 3;
  const pathStart = url.indexOf('/', schemeEnd);
  const authority = pathStart === -1 ? url.slice(schemeEnd) : url.slice(schemeEnd, pathStart);
  if (authority.includes('@')) return 'must not contain userinfo';

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'must be a valid absolute URL';
  }
  if (parsed.username !== '' || parsed.password !== '') return 'must not contain userinfo';
  if (parsed.search !== '' || parsed.hash !== '') return 'must not contain a query or fragment';
  if (parsed.protocol === 'https:') return undefined;
  if (parsed.protocol !== 'http:') return 'must use https';
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return undefined;
  return 'must use https (http is allowed for localhost, 127.0.0.1 and *.local)';
}

/** §3 R5 — `apiBaseUrl` must be an absolute https URL (http only for local hosts). */
export function isAllowedApiBaseUrl(url: string): boolean {
  return apiBaseUrlProblem(url) === undefined;
}

/**
 * Normalize an `apiBaseUrl` for a host — spec chapter 02 §2.2.
 *
 * Strips trailing slashes and, leniently, an expected full API-root suffix such as
 * `/api/v1` or `/2.0` so that the host profile can re-append it idempotently.
 * Returns `undefined` when the URL is not allowed.
 */
export function normalizeApiBaseUrl(
  url: string,
  host: HostId,
  apiVersion: string = HOST_DEFAULTS[host].apiVersion,
): string | undefined {
  if (!isAllowedApiBaseUrl(url)) return undefined;
  const parsed = new URL(url);
  let base = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  const defaults = HOST_DEFAULTS[host];
  if (defaults.apiPathTemplate !== '') {
    const version = apiVersion.trim();
    if (version !== '') {
      const suffix = defaults.apiPathTemplate.replace('{v}', version);
      if (base.toLowerCase().endsWith(suffix.toLowerCase())) {
        base = base.slice(0, base.length - suffix.length).replace(/\/+$/, '');
      }
    }
  }
  return base;
}

/**
 * §2.3, §3 — validate a parsed JSON document against the config schema.
 *
 * Strictness is deliberate (§2.3): unknown keys, a wrong `version`, a bad remote entry
 * and a duplicate credential source are all `ConfigInvalidError`s.
 */
export function validateConfig(raw: unknown, path?: string): BridgeConfig {
  if (!isPlainObject(raw)) {
    invalid(path, undefined, 'the config file must contain a JSON object');
  }

  checkKnownKeys(raw, ['$schema', 'version', 'defaultRemote', 'remotes'], '', path);

  const version = raw['version'];
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    invalid(path, 'version', 'must be an integer');
  }
  if (version !== CONFIG_VERSION) {
    invalid(path, 'version', `unsupported config version ${version}; expected ${CONFIG_VERSION}`);
  }

  const defaultRemote = raw['defaultRemote'];
  if (defaultRemote !== undefined && typeof defaultRemote !== 'string') {
    invalid(path, 'defaultRemote', 'must be a string');
  }

  const remotesRaw = raw['remotes'];
  if (remotesRaw === undefined) {
    invalid(path, 'remotes', 'is required (use {} for no remotes)');
  }
  if (!isPlainObject(remotesRaw)) {
    invalid(path, 'remotes', 'must be an object');
  }

  const remotes: Record<string, RemoteEntry> = {};
  for (const [name, entryRaw] of Object.entries(remotesRaw)) {
    const field = `remotes.${name}`;
    if (!REMOTE_NAME_PATTERN.test(name)) {
      invalid(path, field, `remote name must match ${REMOTE_NAME_PATTERN.source}`);
    }
    if (!isPlainObject(entryRaw)) {
      invalid(path, field, 'must be an object');
    }

    checkKnownKeys(
      entryRaw,
      [
        'host',
        'account',
        'tokenEnv',
        'tokenFile',
        'token',
        'tokenKind',
        'apiBaseUrl',
        'apiVersion',
      ],
      field,
      path,
    );

    const host = entryRaw['host'];
    if (typeof host !== 'string' || !HOST_IDS.includes(host as HostId)) {
      invalid(path, `${field}.host`, `must be one of ${HOST_IDS.join(', ')}`);
    }

    const entry: RemoteEntry = { host: host as HostId };

    const account = entryRaw['account'];
    if (account !== undefined) {
      if (typeof account !== 'string' || account.length === 0) {
        invalid(path, `${field}.account`, 'must be a non-empty string');
      }
      entry.account = account;
    }

    // §3 R3 — at most one credential source.
    const sources = (['tokenEnv', 'tokenFile', 'token'] as const).filter(
      (key) => entryRaw[key] !== undefined,
    );
    if (sources.length > 1) {
      invalid(
        path,
        field,
        `at most one of tokenEnv, tokenFile, token may be set (found ${sources.join(', ')})`,
      );
    }

    for (const key of ['tokenEnv', 'tokenFile', 'token'] as const) {
      const value = entryRaw[key];
      if (value === undefined) continue;
      if (typeof value !== 'string') {
        invalid(path, `${field}.${key}`, 'must be a string');
      }
      if (key !== 'token' && value.length === 0) {
        invalid(path, `${field}.${key}`, 'must be a non-empty string');
      }
      if (key === 'tokenEnv') entry.tokenEnv = value;
      else if (key === 'tokenFile') entry.tokenFile = value;
      else entry.token = value;
    }

    const tokenKind = entryRaw['tokenKind'];
    if (tokenKind !== undefined) {
      if (typeof tokenKind !== 'string' || !TOKEN_KINDS.includes(tokenKind as TokenKind)) {
        invalid(path, `${field}.tokenKind`, `must be one of ${TOKEN_KINDS.join(', ')}`);
      }
      entry.tokenKind = tokenKind as TokenKind;
    }

    const apiBaseUrl = entryRaw['apiBaseUrl'];
    if (apiBaseUrl !== undefined) {
      if (typeof apiBaseUrl !== 'string' || !isAllowedApiBaseUrl(apiBaseUrl)) {
        invalid(
          path,
          `${field}.apiBaseUrl`,
          'must be an absolute https URL (http is allowed for localhost, 127.0.0.1 and *.local)',
        );
      }
      entry.apiBaseUrl = apiBaseUrl;
    }

    const apiVersion = entryRaw['apiVersion'];
    if (apiVersion !== undefined) {
      if (typeof apiVersion !== 'string' || apiVersion.length === 0) {
        invalid(path, `${field}.apiVersion`, 'must be a non-empty string');
      }
      entry.apiVersion = apiVersion;
    }

    remotes[name] = entry;
  }

  const config: BridgeConfig = { version: CONFIG_VERSION, remotes };
  if (defaultRemote !== undefined) config.defaultRemote = defaultRemote;
  return config;
}
