/**
 * The comment routes — spec chapter 08 §7.5.
 */

import type { CreateCommentInput, ItemRef, UpdateCommentInput } from '@git-remote-bridge/core';

import { serverErrors } from '../errors.js';
import { serializePage } from '../serialize.js';
import {
  bodyOf,
  commentIdParam,
  cursorOf,
  enumOf,
  issueNumberParam,
  limitOf,
  requireParam,
  stringMember,
} from './params.js';
import { repoRef } from './repos.js';
import type { CommentListOptions, RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The Provider of the request — the routes always need one. */
function providerOf(ctx: RequestContext) {
  const provider = ctx.provider;
  if (provider === undefined) throw new Error('the comment routes need a provider');
  return provider;
}

/** The parent of a comment — chapter 08 §7.5 (`kind` and `number` are required). */
function parentOf(ctx: RequestContext): ItemRef {
  const kind = enumOf(ctx.query, 'kind', ['issue', 'pull_request'] as const);
  if (kind === undefined) {
    throw serverErrors.invalidJsonBody();
  }
  const raw = requireParam(ctx.query, 'number');
  if (kind === 'pull_request') {
    const number = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number) || number < 1) {
      throw serverErrors.invalidJsonBody();
    }
    return { kind, number };
  }
  if (/^\d+$/.test(raw)) {
    const number = Number(raw);
    if (!Number.isSafeInteger(number) || number < 1) throw serverErrors.invalidJsonBody();
    return { kind, number };
  }
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(raw)) throw serverErrors.invalidJsonBody();
  return { kind, number: raw };
}

/**
 * The pagination options of a comment list — chapter 08 §6.2.
 *
 * The Provider's `comments.list` takes them (amendment 33); when the request carries neither,
 * the options object is omitted entirely and the Provider keeps its own defaults.
 */
function listOptionsOf(ctx: RequestContext): CommentListOptions | undefined {
  const limit = limitOf(ctx.query);
  const cursor = cursorOf(ctx.query);
  if (limit === undefined && cursor === undefined) return undefined;
  return {
    ...(limit === undefined ? {} : { limit }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/** `GET /v1/repos/{owner}/{repo}/comments` — chapter 08 §7.5 row 1. */
export const listCommentsRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/comments',
  operation: 'comments.list',
  handler: async (ctx): Promise<RouteResult> => {
    const parent = parentOf(ctx);
    // `limit` and `cursor` are accepted and validated (chapter 08 §6.2) and forwarded to the
    // Provider (amendment 33).
    const options = listOptionsOf(ctx);
    const provider = providerOf(ctx);
    const page =
      options === undefined
        ? await provider.comments.list(repoRef(ctx), parent)
        : await provider.comments.list(repoRef(ctx), parent, options);
    return { status: 200, body: serializePage(page) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/comments` — chapter 08 §7.5 row 2. */
export const createCommentRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/comments',
  operation: 'comments.create',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const kind = stringMember(body, 'kind');
    if (kind !== 'issue' && kind !== 'pull_request') throw serverErrors.invalidJsonBody();
    const rawNumber = body['number'];
    let parentNumber: number | string;
    if (typeof rawNumber === 'number') {
      if (!Number.isSafeInteger(rawNumber) || rawNumber < 1) throw serverErrors.invalidJsonBody();
      parentNumber = rawNumber;
    } else if (
      kind === 'issue' &&
      typeof rawNumber === 'string' &&
      /^[A-Za-z][A-Za-z0-9_-]*$/.test(rawNumber)
    ) {
      parentNumber = rawNumber;
    } else {
      throw serverErrors.invalidJsonBody();
    }
    const parent: ItemRef = { kind, number: parentNumber };
    const input: CreateCommentInput = {
      body: stringMember(body, 'body', { required: true }) as string,
    };
    const inReplyToId = stringMember(body, 'inReplyToId');
    if (inReplyToId !== undefined) input.inReplyToId = inReplyToId;
    const isInternal = body['isInternal'];
    if (isInternal !== undefined && isInternal !== null) {
      if (typeof isInternal !== 'boolean') throw serverErrors.invalidJsonBody();
      input.isInternal = isInternal;
    }
    const comment = await providerOf(ctx).comments.create(repoRef(ctx), parent, input);
    return { status: 201, body: comment };
  },
};

/** `GET /v1/repos/{owner}/{repo}/comments/{commentId}` — chapter 08 §7.5 row 3. */
export const getCommentRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/comments/{commentId}',
  operation: 'comments.get',
  handler: async (ctx): Promise<RouteResult> => {
    const comment = await providerOf(ctx).comments.get(repoRef(ctx), commentIdParam(ctx.params));
    return { status: 200, body: comment };
  },
};

/** `PATCH /v1/repos/{owner}/{repo}/comments/{commentId}` — chapter 08 §7.5 row 4. */
export const updateCommentRoute: RouteDefinition = {
  method: 'PATCH',
  path: '/v1/repos/{owner}/{repo}/comments/{commentId}',
  operation: 'comments.update',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: UpdateCommentInput = {
      body: stringMember(body, 'body', { required: true }) as string,
    };
    const comment = await providerOf(ctx).comments.update(
      repoRef(ctx),
      commentIdParam(ctx.params),
      input,
    );
    return { status: 200, body: comment };
  },
};

/** `DELETE /v1/repos/{owner}/{repo}/comments/{commentId}` — chapter 08 §7.5 row 5. Destructive. */
export const deleteCommentRoute: RouteDefinition = {
  method: 'DELETE',
  path: '/v1/repos/{owner}/{repo}/comments/{commentId}',
  operation: 'comments.delete',
  destructive: true,
  handler: async (ctx): Promise<RouteResult> => {
    await providerOf(ctx).comments.delete(repoRef(ctx), commentIdParam(ctx.params));
    return { status: 204 };
  },
};

/**
 * `GET /v1/repos/{owner}/{repo}/issues/{number}/comments` — the read-only alias of
 * chapter 08 §7.5: exactly `GET /v1/repos/{owner}/{repo}/comments?kind=issue&number={number}`.
 */
export const listIssueCommentsRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/issues/{number}/comments',
  operation: 'comments.list',
  handler: async (ctx): Promise<RouteResult> => {
    const parent: ItemRef = { kind: 'issue', number: issueNumberParam(ctx.params) };
    const options = listOptionsOf(ctx);
    const provider = providerOf(ctx);
    const page =
      options === undefined
        ? await provider.comments.list(repoRef(ctx), parent)
        : await provider.comments.list(repoRef(ctx), parent, options);
    return { status: 200, body: serializePage(page) };
  },
};

/** The comment routes of chapter 08 §7.5. */
export const commentRoutes: RouteDefinition[] = [
  listCommentsRoute,
  createCommentRoute,
  getCommentRoute,
  updateCommentRoute,
  deleteCommentRoute,
  listIssueCommentsRoute,
];
