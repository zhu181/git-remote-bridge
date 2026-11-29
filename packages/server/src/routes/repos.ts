/**
 * The repository routes — spec chapter 08 §7.2.
 */

import type { CreateRepoInput, RepoListOptions, UpdateRepoInput } from '@git-remote-bridge/core';

import { serializePage } from '../serialize.js';
import {
  boolMember,
  bodyOf,
  cursorOf,
  enumOf,
  limitOf,
  orderOf,
  stringArrayMember,
  stringMember,
  visibilityMember,
} from './params.js';
import type { RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The `owner/repo` reference of the path — chapter 08 §4.2. */
export function repoRef(ctx: RequestContext): string {
  const owner = ctx.params['owner'] ?? '';
  const repo = ctx.params['repo'] ?? '';
  return `${owner}/${repo}`;
}

/** `GET /v1/repos` — chapter 08 §7.2 row 1. */
export const listReposRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos',
  operation: 'repos.list',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    const options: RepoListOptions = {};
    const scope = enumOf(ctx.query, 'scope', ['all', 'owned', 'member'] as const);
    if (scope !== undefined) options.scope = scope;
    const account = ctx.query.get('account');
    if (account !== null && account.length > 0) options.account = account;
    const search = ctx.query.get('query');
    if (search !== null && search.length > 0) options.query = search;
    const order = orderOf(ctx.query);
    if (order !== undefined) options.order = order;
    const limit = limitOf(ctx.query);
    if (limit !== undefined) options.limit = limit;
    const cursor = cursorOf(ctx.query);
    if (cursor !== undefined) options.cursor = cursor;
    return { status: 200, body: serializePage(await provider.repos.list(options)) };
  },
};

/** `POST /v1/repos` — chapter 08 §7.2 row 2. */
export const createRepoRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos',
  operation: 'repos.create',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    const body = bodyOf(ctx);
    const input: CreateRepoInput = {
      name: stringMember(body, 'name', { required: true }) as string,
    };
    const owner = stringMember(body, 'owner');
    if (owner !== undefined) input.owner = owner;
    const description = stringMember(body, 'description');
    if (description !== undefined) input.description = description;
    const visibility = visibilityMember(body, 'visibility');
    if (visibility !== undefined) input.visibility = visibility;
    const isTemplate = boolMember(body, 'isTemplate');
    if (isTemplate !== undefined) input.isTemplate = isTemplate;
    const initializeWithReadme = boolMember(body, 'initializeWithReadme');
    if (initializeWithReadme !== undefined) input.initializeWithReadme = initializeWithReadme;
    return { status: 201, body: await provider.repos.create(input) };
  },
};

/** `GET /v1/repos/{owner}/{repo}` — chapter 08 §7.2 row 3. */
export const getRepoRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}',
  operation: 'repos.get',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    return { status: 200, body: await provider.repos.get(repoRef(ctx)) };
  },
};

/** `PATCH /v1/repos/{owner}/{repo}` — chapter 08 §7.2 row 4. */
export const updateRepoRoute: RouteDefinition = {
  method: 'PATCH',
  path: '/v1/repos/{owner}/{repo}',
  operation: 'repos.update',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    const body = bodyOf(ctx);
    const input: UpdateRepoInput = {};
    const description = stringMember(body, 'description');
    if (description !== undefined) input.description = description;
    const visibility = visibilityMember(body, 'visibility');
    if (visibility !== undefined) input.visibility = visibility;
    const defaultBranch = stringMember(body, 'defaultBranch');
    if (defaultBranch !== undefined) input.defaultBranch = defaultBranch;
    const homepage = stringMember(body, 'homepage');
    if (homepage !== undefined) input.homepage = homepage;
    const topics = stringArrayMember(body, 'topics');
    if (topics !== undefined) input.topics = topics;
    return { status: 200, body: await provider.repos.update(repoRef(ctx), input) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/archive` — chapter 08 §7.2 row 5. */
export const archiveRepoRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/archive',
  operation: 'repos.archive',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    return { status: 200, body: await provider.repos.archive(repoRef(ctx)) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/unarchive` — chapter 08 §7.2 row 6. */
export const unarchiveRepoRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/unarchive',
  operation: 'repos.unarchive',
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    return { status: 200, body: await provider.repos.unarchive(repoRef(ctx)) };
  },
};

/** `DELETE /v1/repos/{owner}/{repo}` — chapter 08 §7.2 row 7. Destructive. */
export const deleteRepoRoute: RouteDefinition = {
  method: 'DELETE',
  path: '/v1/repos/{owner}/{repo}',
  operation: 'repos.delete',
  destructive: true,
  handler: async (ctx): Promise<RouteResult> => {
    const provider = ctx.provider;
    if (provider === undefined) throw new Error('the repos route needs a provider');
    await provider.repos.delete(repoRef(ctx));
    return { status: 204 };
  },
};

/** The repository routes of chapter 08 §7.2. */
export const repoRoutes: RouteDefinition[] = [
  listReposRoute,
  createRepoRoute,
  getRepoRoute,
  updateRepoRoute,
  archiveRepoRoute,
  unarchiveRepoRoute,
  deleteRepoRoute,
];
