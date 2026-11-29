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
  limit: string;
  remaining: string;
  reset: string;
  /** ISO-8601 fallback for the reset instant (GitLab only). */
  resetTime?: string;
  /** Requests used in the window (GitHub only). */
  used?: string;
  /** When the host observed the window (GitLab only). */
  observed?: string;
  resource?: string;
  retryAfter?: string;
}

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
  /** One header per value ('flat', both v1 hosts) or one inline list ('inline', unused in v1). */
  rateLimitStrategy: 'flat' | 'inline';
  rateLimitHeaders: RateLimitHeaderNames;
  requestIdHeaders: string[];
  idempotencyHeader: string;
}

/** The GitHub profile — spec chapter 05 §3.1. */
export const GITHUB_PROFILE: HostProfile = {
  id: 'github',
  apiBaseUrl: 'https://api.github.com',
  webBaseUrl: 'https://github.com',
  userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
  acceptHeader: 'application/vnd.github+json',
  apiVersionHeader: { name: 'X-GitHub-Api-Version', value: '2022-11-28' },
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
  userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
  acceptHeader: 'application/json',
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
