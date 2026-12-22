/**
 * Host profiles — spec chapter 05 §3.
 *
 * A profile is pure data: everything the transport needs to know about a host lives here, so
 * adding a host never means editing transport code (spec chapter 05 §1, invariant I2).
 */

import type { HostId } from '../model/index.js';

/**
 * The physical header names of one host's rate-limit report — spec chapter 05 §3.
 */
export interface RateLimitHeaderNames {
  limit?: string;
  remaining?: string;
  reset?: string;
  /** ISO-8601 fallback for the reset instant (GitLab only). */
  resetTime?: string;
  /** Requests used in the window (GitHub only). */
  used?: string;
  /** When the host observed the window (GitLab only). */
  observed?: string;
  resource?: string;
  retryAfter?: string;
}

/** Token kinds understood by the transport — spec chapter 05 §4.1. */
export type AuthTokenKind = 'pat' | 'fine-grained' | 'oauth' | 'job' | 'installation';

/** How a token is placed on the wire — spec chapter 02 §2.4. */
export type AuthPlacement =
  | {
      type: 'header';
      name: string;
      format: 'raw' | 'token' | 'bearer';
    }
  | {
      /** Token is sent as the `access_token` query/form parameter (Gitee). */
      type: 'access-token';
    };

/** Supported token kind → placement map for one host. */
export type AuthProfile = Partial<Record<AuthTokenKind, AuthPlacement>>;

/**
 * Everything the transport knows about a host — spec chapter 05 §3.
 */
export interface HostProfile {
  id: HostId;
  /** No trailing slash. */
  apiBaseUrl: string;
  /** For building html_url fallbacks. */
  webBaseUrl: string;
  userAgent: string;
  acceptHeader: string;
  apiVersionHeader?: { name: string; value: string };
  /** API path below `apiBaseUrl`; e.g. '/api/{v}'. Template, not a config field. */
  apiPathTemplate: string;
  /** Default API path version for this host; '' when the host has no version path. */
  apiVersion: string;
  /** Header, query/form, or unsupported placement per token kind. */
  auth: AuthProfile;
  /** One header per value ('flat'), one inline list ('inline'), or no rate limiting ('none'). */
  rateLimitStrategy: 'flat' | 'inline' | 'none';
  rateLimitHeaders: RateLimitHeaderNames;
  requestIdHeaders: string[];
  /** Declared only when the host documents one; absent means no idempotency header is sent. */
  idempotencyHeader?: string;
}

const USER_AGENT = 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)';
const GITHUB_AUTH: AuthProfile = {
  pat: { type: 'header', name: 'Authorization', format: 'token' },
  'fine-grained': { type: 'header', name: 'Authorization', format: 'bearer' },
  oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
  installation: { type: 'header', name: 'Authorization', format: 'bearer' },
};
const GITLAB_AUTH: AuthProfile = {
  pat: { type: 'header', name: 'PRIVATE-TOKEN', format: 'raw' },
  oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
  job: { type: 'header', name: 'job-token', format: 'raw' },
};
const TOKEN_OR_BEARER_AUTH: AuthProfile = {
  pat: { type: 'header', name: 'Authorization', format: 'token' },
  oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
};
const BEARER_AUTH: AuthProfile = {
  pat: { type: 'header', name: 'Authorization', format: 'bearer' },
  oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
};
const ACCESS_TOKEN_AUTH: AuthProfile = {
  pat: { type: 'access-token' },
  oauth: { type: 'access-token' },
};

/** The GitHub profile — spec chapter 05 §3.1. */
export const GITHUB_PROFILE: HostProfile = {
  id: 'github',
  apiBaseUrl: 'https://api.github.com',
  webBaseUrl: 'https://github.com',
  userAgent: USER_AGENT,
  acceptHeader: 'application/vnd.github+json',
  apiVersionHeader: { name: 'X-GitHub-Api-Version', value: '2022-11-28' },
  apiPathTemplate: '',
  apiVersion: '',
  auth: GITHUB_AUTH,
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'x-ratelimit-limit',
    remaining: 'x-ratelimit-remaining',
    reset: 'x-ratelimit-reset',
    used: 'x-ratelimit-used',
    resource: 'x-ratelimit-resource',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-github-request-id'],
  idempotencyHeader: 'Idempotency-Key',
};

/** The GitLab profile — spec chapter 05 §3.2. */
export const GITLAB_PROFILE: HostProfile = {
  id: 'gitlab',
  apiBaseUrl: 'https://gitlab.com/api/v4',
  webBaseUrl: 'https://gitlab.com',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/api/{v}',
  apiVersion: 'v4',
  auth: GITLAB_AUTH,
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'ratelimit-limit',
    remaining: 'ratelimit-remaining',
    reset: 'ratelimit-reset',
    resetTime: 'ratelimit-reset-time',
    observed: 'ratelimit-observed',
    resource: 'ratelimit-resource',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-request-id'],
  idempotencyHeader: 'Idempotency-Key',
};

/** The Gitea profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.1. */
export const GITEA_PROFILE: HostProfile = {
  id: 'gitea',
  apiBaseUrl: 'https://gitea.com/api/v1',
  webBaseUrl: 'https://gitea.com',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/api/{v}',
  apiVersion: 'v1',
  auth: TOKEN_OR_BEARER_AUTH,
  rateLimitStrategy: 'none',
  rateLimitHeaders: { retryAfter: 'retry-after' },
  requestIdHeaders: ['x-request-id'],
};

/** The Forgejo profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.1. */
export const FORGEJO_PROFILE: HostProfile = {
  id: 'forgejo',
  apiBaseUrl: 'https://codeberg.org/api/v1',
  webBaseUrl: 'https://codeberg.org',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/api/{v}',
  apiVersion: 'v1',
  auth: TOKEN_OR_BEARER_AUTH,
  rateLimitStrategy: 'none',
  rateLimitHeaders: { retryAfter: 'retry-after' },
  requestIdHeaders: ['x-request-id'],
};

/** The Bitbucket Cloud profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.3. */
export const BITBUCKET_PROFILE: HostProfile = {
  id: 'bitbucket',
  apiBaseUrl: 'https://api.bitbucket.org/2.0',
  webBaseUrl: 'https://bitbucket.org',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/{v}',
  apiVersion: '2.0',
  auth: BEARER_AUTH,
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'x-ratelimit-limit',
    resource: 'x-ratelimit-resource',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-request-id'],
};

/** The Gitee profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.4. */
export const GITEE_PROFILE: HostProfile = {
  id: 'gitee',
  apiBaseUrl: 'https://gitee.com/api/v5',
  webBaseUrl: 'https://gitee.com',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/api/{v}',
  apiVersion: 'v5',
  auth: ACCESS_TOKEN_AUTH,
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'x-ratelimit-limit',
    remaining: 'x-ratelimit-remaining',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-request-id'],
};

/** The GitCode profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.5. */
export const GITCODE_PROFILE: HostProfile = {
  id: 'gitcode',
  apiBaseUrl: 'https://api.gitcode.com/api/v5',
  webBaseUrl: 'https://gitcode.com',
  userAgent: USER_AGENT,
  acceptHeader: 'application/json',
  apiPathTemplate: '/api/{v}',
  apiVersion: 'v5',
  auth: BEARER_AUTH,
  rateLimitStrategy: 'none',
  rateLimitHeaders: { retryAfter: 'retry-after' },
  requestIdHeaders: ['x-request-id'],
};

/** The CNB profile — spec chapter 02 §2.1 / §2.4, chapter 06 §6.6. */
export const CNB_PROFILE: HostProfile = {
  id: 'cnb',
  apiBaseUrl: 'https://api.cnb.cool',
  webBaseUrl: 'https://cnb.cool',
  userAgent: USER_AGENT,
  acceptHeader: 'application/vnd.cnb.api+json',
  apiPathTemplate: '',
  apiVersion: '',
  auth: BEARER_AUTH,
  rateLimitStrategy: 'none',
  rateLimitHeaders: { retryAfter: 'retry-after' },
  requestIdHeaders: ['x-request-id'],
};

/** All host profiles keyed by HostId. */
export const HOST_PROFILES: Readonly<Record<HostId, HostProfile>> = {
  github: GITHUB_PROFILE,
  gitlab: GITLAB_PROFILE,
  gitea: GITEA_PROFILE,
  forgejo: FORGEJO_PROFILE,
  bitbucket: BITBUCKET_PROFILE,
  gitee: GITEE_PROFILE,
  gitcode: GITCODE_PROFILE,
  cnb: CNB_PROFILE,
};
