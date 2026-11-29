/**
 * The service routes — spec chapter 08 §7.1.
 */

import { ValidationError } from '@git-remote-bridge/core';

import type { RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The body of `GET /v1/health` — chapter 08 §7.1. */
export interface HealthStatus {
  readonly status: 'ok';
  readonly apiVersion: 1;
  readonly remotes: readonly string[];
  readonly defaultRemote?: string;
}

/**
 * The remotes a caller may select: the configured ones, narrowed by the allow-list of
 * `GRB_SERVER_REMOTES` (chapter 08 §6.4).
 */
function allowedRemotes(ctx: RequestContext): string[] {
  const allowList = ctx.settings.allowedRemotes;
  if (allowList.length === 0) return [...ctx.settings.remoteNames];
  return ctx.settings.remoteNames.filter((name) => allowList.includes(name));
}

/** `GET /v1/health` — chapter 08 §7.1. Needs no remote. */
export const healthRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/health',
  needsRemote: false,
  handler: (ctx): RouteResult => {
    const status: HealthStatus = {
      status: 'ok',
      apiVersion: 1,
      remotes: allowedRemotes(ctx),
    };
    const defaultRemote = ctx.settings.defaultRemote;
    return {
      status: 200,
      body: defaultRemote === undefined ? status : { ...status, defaultRemote },
    };
  },
};

/** `GET /v1/capabilities` — chapter 08 §7.1. */
export const capabilitiesRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/capabilities',
  operation: 'provider.capabilities',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the capabilities route needs a provider');
    const repo = ctx.query.get('repo');
    if (repo === null || repo.length === 0) {
      return { status: 200, body: provider.capabilities() };
    }
    if (repo.split('/').length !== 2) {
      throw new ValidationError(`invalid repo: ${repo}`, {
        details: { fields: { repo: 'must be an owner/repo reference' } },
      });
    }
    return { status: 200, body: await provider.repositoryCapabilities(repo) };
  },
};

/** `GET /v1/rate-limit` — chapter 08 §7.1. */
export const rateLimitRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/rate-limit',
  operation: 'provider.rateLimit',
  handler: (ctx): RouteResult => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the rate-limit route needs a provider');
    return { status: 200, body: provider.rateLimit() };
  },
};

/** The service routes of chapter 08 §7.1. */
export const serviceRoutes: RouteDefinition[] = [healthRoute, capabilitiesRoute, rateLimitRoute];
