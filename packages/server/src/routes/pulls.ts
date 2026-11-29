/**
 * The pull request routes — spec chapter 08 §7.3.
 */

import type {
  CreatePullRequestInput,
  MergePullRequestInput,
  PullRequestListOptions,
  UpdatePullRequestInput,
} from '@git-remote-bridge/core';

import { serializePage } from '../serialize.js';
import { serverErrors } from '../errors.js';
import {
  actorArrayMember,
  boolMember,
  boolOf,
  bodyOf,
  cursorOf,
  enumOf,
  limitOf,
  listOf,
  milestoneMember,
  numberParam,
  orderOf,
  stringArrayMember,
  stringMember,
} from './params.js';
import { repoRef } from './repos.js';
import type { RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The Provider of the request — the routes always need one. */
function providerOf(ctx: RequestContext) {
  const provider = ctx.provider;
  if (provider === undefined) throw new Error('the pull-request routes need a provider');
  return provider;
}

/** `GET /v1/repos/{owner}/{repo}/pulls` — chapter 08 §7.3 row 1. */
export const listPullsRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/pulls',
  operation: 'pullRequests.list',
  handler: async (ctx): Promise<RouteResult> => {
    const options: PullRequestListOptions = {};
    const state = enumOf(ctx.query, 'state', ['open', 'closed', 'merged', 'all'] as const);
    if (state !== undefined) options.state = state;
    const head = ctx.query.get('head');
    if (head !== null && head.length > 0) options.head = head;
    const base = ctx.query.get('base');
    if (base !== null && base.length > 0) options.base = base;
    const labels = listOf(ctx.query, 'labels');
    if (labels !== undefined) options.labels = labels;
    const author = ctx.query.get('author');
    if (author !== null && author.length > 0) options.author = author;
    const draft = boolOf(ctx.query, 'draft');
    if (draft !== undefined) options.draft = draft;
    const order = orderOf(ctx.query);
    if (order !== undefined) options.order = order;
    const limit = limitOf(ctx.query);
    if (limit !== undefined) options.limit = limit;
    const cursor = cursorOf(ctx.query);
    if (cursor !== undefined) options.cursor = cursor;
    const page = await providerOf(ctx).pullRequests.list(repoRef(ctx), options);
    return { status: 200, body: serializePage(page) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/pulls` — chapter 08 §7.3 row 2. */
export const createPullRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/pulls',
  operation: 'pullRequests.create',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: CreatePullRequestInput = {
      title: stringMember(body, 'title', { required: true }) as string,
      sourceRef: stringMember(body, 'sourceRef', { required: true }) as string,
    };
    const text = stringMember(body, 'body');
    if (text !== undefined) input.body = text;
    const targetRef = stringMember(body, 'targetRef');
    if (targetRef !== undefined) input.targetRef = targetRef;
    const isDraft = boolMember(body, 'isDraft');
    if (isDraft !== undefined) input.isDraft = isDraft;
    const assignees = actorArrayMember(body, 'assignees');
    if (assignees !== undefined) input.assignees = assignees;
    const reviewers = actorArrayMember(body, 'reviewers');
    if (reviewers !== undefined) input.reviewers = reviewers;
    const labels = stringArrayMember(body, 'labels');
    if (labels !== undefined) input.labels = labels;
    const milestone = milestoneMember(body, 'milestone');
    if (milestone !== undefined && milestone !== null) input.milestone = milestone;
    const pull = await providerOf(ctx).pullRequests.create(repoRef(ctx), input);
    return { status: 201, body: pull };
  },
};

/** `GET /v1/repos/{owner}/{repo}/pulls/{number}` — chapter 08 §7.3 row 3. */
export const getPullRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}',
  operation: 'pullRequests.get',
  handler: async (ctx): Promise<RouteResult> => {
    const pull = await providerOf(ctx).pullRequests.get(repoRef(ctx), numberParam(ctx.params));
    return { status: 200, body: pull };
  },
};

/** `PATCH /v1/repos/{owner}/{repo}/pulls/{number}` — chapter 08 §7.3 row 4. */
export const updatePullRoute: RouteDefinition = {
  method: 'PATCH',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}',
  operation: 'pullRequests.update',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: UpdatePullRequestInput = {};
    const title = stringMember(body, 'title');
    if (title !== undefined) input.title = title;
    const text = stringMember(body, 'body');
    if (text !== undefined) input.body = text;
    const targetRef = stringMember(body, 'targetRef');
    if (targetRef !== undefined) input.targetRef = targetRef;
    const isDraft = boolMember(body, 'isDraft');
    if (isDraft !== undefined) input.isDraft = isDraft;
    const assignees = actorArrayMember(body, 'assignees');
    if (assignees !== undefined) input.assignees = assignees;
    const labels = stringArrayMember(body, 'labels');
    if (labels !== undefined) input.labels = labels;
    const milestone = milestoneMember(body, 'milestone');
    if (milestone !== undefined) input.milestone = milestone;
    const pull = await providerOf(ctx).pullRequests.update(
      repoRef(ctx),
      numberParam(ctx.params),
      input,
    );
    return { status: 200, body: pull };
  },
};

/** `POST /v1/repos/{owner}/{repo}/pulls/{number}/merge` — chapter 08 §7.3 row 5. Destructive. */
export const mergePullRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/merge',
  operation: 'pullRequests.merge',
  // `pullRequests.merge` is a destructive operation (chapter 04 §7 W13, amendment 38): the
  // route needs `X-GitRemote-Allow-Destructive: true` like the other destructive routes.
  destructive: true,
  handler: async (ctx): Promise<RouteResult> => {
    const input: MergePullRequestInput = {};
    if (ctx.body !== undefined) {
      const commitMessage = stringMember(ctx.body, 'commitMessage');
      if (commitMessage !== undefined) input.commitMessage = commitMessage;
      const method = stringMember(ctx.body, 'method');
      if (method !== undefined) {
        if (method !== 'merge' && method !== 'squash' && method !== 'rebase') {
          throw serverErrors.invalidJsonBody();
        }
        input.method = method;
      }
      const deleteSourceBranch = boolMember(ctx.body, 'deleteSourceBranch');
      if (deleteSourceBranch !== undefined) input.deleteSourceBranch = deleteSourceBranch;
    }
    const pull = await providerOf(ctx).pullRequests.merge(
      repoRef(ctx),
      numberParam(ctx.params),
      input,
    );
    return { status: 200, body: pull };
  },
};

/** `POST /v1/repos/{owner}/{repo}/pulls/{number}/close` — chapter 08 §7.3 row 6. */
export const closePullRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/close',
  operation: 'pullRequests.close',
  handler: async (ctx): Promise<RouteResult> => {
    const pull = await providerOf(ctx).pullRequests.close(repoRef(ctx), numberParam(ctx.params));
    return { status: 200, body: pull };
  },
};

/** `POST /v1/repos/{owner}/{repo}/pulls/{number}/reopen` — chapter 08 §7.3 row 7. */
export const reopenPullRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/reopen',
  operation: 'pullRequests.reopen',
  handler: async (ctx): Promise<RouteResult> => {
    const pull = await providerOf(ctx).pullRequests.reopen(repoRef(ctx), numberParam(ctx.params));
    return { status: 200, body: pull };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/pulls/{number}/reviewers` — chapter 08 §7.3 row 8. */
export const requestReviewersRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/reviewers',
  operation: 'pullRequests.requestReviewers',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const reviewers = actorArrayMember(body, 'reviewers', { required: true }) ?? [];
    const pull = await providerOf(ctx).pullRequests.requestReviewers(
      repoRef(ctx),
      numberParam(ctx.params),
      reviewers,
    );
    return { status: 200, body: pull };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/pulls/{number}/labels` — chapter 08 §7.3 row 9. */
export const setPullLabelsRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/labels',
  operation: 'pullRequests.setLabels',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const labels = stringArrayMember(body, 'labels', { required: true }) ?? [];
    const pull = await providerOf(ctx).pullRequests.setLabels(
      repoRef(ctx),
      numberParam(ctx.params),
      labels,
    );
    return { status: 200, body: pull };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/pulls/{number}/assignees` — chapter 08 §7.3 row 10. */
export const setPullAssigneesRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/assignees',
  operation: 'pullRequests.setAssignees',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const assignees = actorArrayMember(body, 'assignees', { required: true }) ?? [];
    const pull = await providerOf(ctx).pullRequests.setAssignees(
      repoRef(ctx),
      numberParam(ctx.params),
      assignees,
    );
    return { status: 200, body: pull };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/pulls/{number}/milestone` — chapter 08 §7.3 row 11. */
export const setPullMilestoneRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/pulls/{number}/milestone',
  operation: 'pullRequests.setMilestone',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const milestone = milestoneMember(body, 'milestone');
    const pull = await providerOf(ctx).pullRequests.setMilestone(
      repoRef(ctx),
      numberParam(ctx.params),
      milestone ?? null,
    );
    return { status: 200, body: pull };
  },
};

/** The pull request routes of chapter 08 §7.3. */
export const pullRoutes: RouteDefinition[] = [
  listPullsRoute,
  createPullRoute,
  getPullRoute,
  updatePullRoute,
  mergePullRoute,
  closePullRoute,
  reopenPullRoute,
  requestReviewersRoute,
  setPullLabelsRoute,
  setPullAssigneesRoute,
  setPullMilestoneRoute,
];
