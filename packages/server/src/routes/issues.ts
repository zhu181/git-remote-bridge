/**
 * The issue routes — spec chapter 08 §7.4.
 */

import type {
  CreateIssueInput,
  IssueListOptions,
  StateReason,
  UpdateIssueInput,
} from '@git-remote-bridge/core';

import { serverErrors } from '../errors.js';
import { serializePage } from '../serialize.js';
import {
  actorArrayMember,
  boolMember,
  bodyOf,
  cursorOf,
  enumOf,
  issueNumberParam,
  limitOf,
  listOf,
  milestoneMember,
  orderOf,
  stringArrayMember,
  stringMember,
} from './params.js';
import { repoRef } from './repos.js';
import type { RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The Provider of the request — the routes always need one. */
function providerOf(ctx: RequestContext) {
  const provider = ctx.provider;
  if (provider === undefined) throw new Error('the issue routes need a provider');
  return provider;
}

/** `GET /v1/repos/{owner}/{repo}/issues` — chapter 08 §7.4 row 1. */
export const listIssuesRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/issues',
  operation: 'issues.list',
  handler: async (ctx): Promise<RouteResult> => {
    const options: IssueListOptions = {};
    const state = enumOf(ctx.query, 'state', ['open', 'closed', 'all'] as const);
    if (state !== undefined) options.state = state;
    const labels = listOf(ctx.query, 'labels');
    if (labels !== undefined) options.labels = labels;
    const assignee = ctx.query.get('assignee');
    if (assignee !== null && assignee.length > 0) options.assignee = { login: assignee };
    const since = ctx.query.get('since');
    if (since !== null && since.length > 0) options.since = since;
    const search = ctx.query.get('search');
    if (search !== null && search.length > 0) options.search = search;
    const order = orderOf(ctx.query);
    if (order !== undefined) options.order = order;
    const limit = limitOf(ctx.query);
    if (limit !== undefined) options.limit = limit;
    const cursor = cursorOf(ctx.query);
    if (cursor !== undefined) options.cursor = cursor;
    const page = await providerOf(ctx).issues.list(repoRef(ctx), options);
    return { status: 200, body: serializePage(page) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/issues` — chapter 08 §7.4 row 2. */
export const createIssueRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/issues',
  operation: 'issues.create',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: CreateIssueInput = {
      title: stringMember(body, 'title', { required: true }) as string,
    };
    const text = stringMember(body, 'body');
    if (text !== undefined) input.body = text;
    const assignees = actorArrayMember(body, 'assignees');
    if (assignees !== undefined) input.assignees = assignees;
    const labels = stringArrayMember(body, 'labels');
    if (labels !== undefined) input.labels = labels;
    const milestone = milestoneMember(body, 'milestone');
    if (milestone !== undefined && milestone !== null) input.milestone = milestone;
    const dueOn = stringMember(body, 'dueOn');
    if (dueOn !== undefined) input.dueOn = dueOn;
    const isInternal = boolMember(body, 'isInternal');
    if (isInternal !== undefined) input.isInternal = isInternal;
    const issue = await providerOf(ctx).issues.create(repoRef(ctx), input);
    return { status: 201, body: issue };
  },
};

/** `GET /v1/repos/{owner}/{repo}/issues/{number}` — chapter 08 §7.4 row 3. */
export const getIssueRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/issues/{number}',
  operation: 'issues.get',
  handler: async (ctx): Promise<RouteResult> => {
    const issue = await providerOf(ctx).issues.get(repoRef(ctx), issueNumberParam(ctx.params));
    return { status: 200, body: issue };
  },
};

/** `PATCH /v1/repos/{owner}/{repo}/issues/{number}` — chapter 08 §7.4 row 4. */
export const updateIssueRoute: RouteDefinition = {
  method: 'PATCH',
  path: '/v1/repos/{owner}/{repo}/issues/{number}',
  operation: 'issues.update',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: UpdateIssueInput = {};
    const title = stringMember(body, 'title');
    if (title !== undefined) input.title = title;
    const text = stringMember(body, 'body');
    if (text !== undefined) input.body = text;
    const assignees = actorArrayMember(body, 'assignees');
    if (assignees !== undefined) input.assignees = assignees;
    const labels = stringArrayMember(body, 'labels');
    if (labels !== undefined) input.labels = labels;
    const milestone = milestoneMember(body, 'milestone');
    if (milestone !== undefined) input.milestone = milestone;
    const state = stringMember(body, 'state');
    if (state !== undefined) {
      if (state !== 'open' && state !== 'closed') throw serverErrors.invalidJsonBody();
      input.state = state;
    }
    const stateReason = stringMember(body, 'stateReason');
    if (stateReason !== undefined) {
      if (
        stateReason !== 'completed' &&
        stateReason !== 'not_planned' &&
        stateReason !== 'reopened'
      ) {
        throw serverErrors.invalidJsonBody();
      }
      input.stateReason = stateReason;
    }
    const dueOn = stringMember(body, 'dueOn');
    if (dueOn !== undefined) input.dueOn = dueOn;
    const isInternal = boolMember(body, 'isInternal');
    if (isInternal !== undefined) input.isInternal = isInternal;
    const issue = await providerOf(ctx).issues.update(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      input,
    );
    return { status: 200, body: issue };
  },
};

/** `POST /v1/repos/{owner}/{repo}/issues/{number}/close` — chapter 08 §7.4 row 5. */
export const closeIssueRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/close',
  operation: 'issues.close',
  handler: async (ctx): Promise<RouteResult> => {
    let reason: StateReason | undefined;
    if (ctx.body !== undefined) {
      const raw = stringMember(ctx.body, 'reason');
      if (raw !== undefined) {
        if (raw !== 'completed' && raw !== 'not_planned' && raw !== 'reopened') {
          throw serverErrors.invalidJsonBody();
        }
        reason = raw;
      }
    }
    const issue = await providerOf(ctx).issues.close(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      reason,
    );
    return { status: 200, body: issue };
  },
};

/** `POST /v1/repos/{owner}/{repo}/issues/{number}/reopen` — chapter 08 §7.4 row 6. */
export const reopenIssueRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/reopen',
  operation: 'issues.reopen',
  handler: async (ctx): Promise<RouteResult> => {
    const issue = await providerOf(ctx).issues.reopen(repoRef(ctx), issueNumberParam(ctx.params));
    return { status: 200, body: issue };
  },
};

/** `POST /v1/repos/{owner}/{repo}/issues/{number}/lock` — chapter 08 §7.4 row 7. */
export const lockIssueRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/lock',
  operation: 'issues.lock',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const locked = boolMember(body, 'locked');
    if (locked === undefined) throw serverErrors.invalidJsonBody();
    const issue = await providerOf(ctx).issues.lock(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      locked,
    );
    return { status: 200, body: issue };
  },
};

/** `POST /v1/repos/{owner}/{repo}/issues/{number}/transfer` — chapter 08 §7.4 row 8. */
export const transferIssueRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/transfer',
  operation: 'issues.transfer',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const toRepo = stringMember(body, 'toRepo', { required: true });
    if (toRepo === undefined) throw serverErrors.invalidJsonBody();
    const issue = await providerOf(ctx).issues.transfer(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      toRepo,
    );
    return { status: 200, body: issue };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/issues/{number}/labels` — chapter 08 §7.4 row 9. */
export const setIssueLabelsRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/labels',
  operation: 'issues.setLabels',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const labels = stringArrayMember(body, 'labels', { required: true }) ?? [];
    const issue = await providerOf(ctx).issues.setLabels(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      labels,
    );
    return { status: 200, body: issue };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/issues/{number}/assignees` — chapter 08 §7.4 row 10. */
export const setIssueAssigneesRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/assignees',
  operation: 'issues.setAssignees',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const assignees = actorArrayMember(body, 'assignees', { required: true }) ?? [];
    const issue = await providerOf(ctx).issues.setAssignees(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      assignees,
    );
    return { status: 200, body: issue };
  },
};

/** `PUT /v1/repos/{owner}/{repo}/issues/{number}/milestone` — chapter 08 §7.4 row 11. */
export const setIssueMilestoneRoute: RouteDefinition = {
  method: 'PUT',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/milestone',
  operation: 'issues.setMilestone',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const milestone = milestoneMember(body, 'milestone');
    const issue = await providerOf(ctx).issues.setMilestone(
      repoRef(ctx),
      issueNumberParam(ctx.params),
      milestone ?? null,
    );
    return { status: 200, body: issue };
  },
};

/** The issue routes of chapter 08 §7.4. */
export const issueRoutes: RouteDefinition[] = [
  listIssuesRoute,
  createIssueRoute,
  getIssueRoute,
  updateIssueRoute,
  closeIssueRoute,
  reopenIssueRoute,
  lockIssueRoute,
  transferIssueRoute,
  setIssueLabelsRoute,
  setIssueAssigneesRoute,
  setIssueMilestoneRoute,
];
