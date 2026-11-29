/**
 * The label routes — spec chapter 08 §7.6.
 */

import type { CreateLabelInput, UpdateLabelInput } from '@git-remote-bridge/core';

import { serializePage } from '../serialize.js';
import { bodyOf, cursorOf, limitOf, stringMember } from './params.js';
import { repoRef } from './repos.js';
import type { LabelListOptions, RequestContext, RouteDefinition, RouteResult } from './types.js';

/** The Provider of the request — the routes always need one. */
function providerOf(ctx: RequestContext) {
  const provider = ctx.provider;
  if (provider === undefined) throw new Error('the label routes need a provider');
  return provider;
}

/** The `{label}` path parameter — a label name or a label id (chapter 08 §7.6). */
function labelOf(ctx: RequestContext): string {
  return ctx.params['label'] ?? '';
}

/**
 * The pagination options of a label list — chapter 08 §6.2.
 *
 * The Provider's `labels.list` takes them (amendment 33); when the request carries neither,
 * the options object is omitted entirely and the Provider keeps its own defaults.
 */
function listOptionsOf(ctx: RequestContext): LabelListOptions | undefined {
  const limit = limitOf(ctx.query);
  const cursor = cursorOf(ctx.query);
  if (limit === undefined && cursor === undefined) return undefined;
  return {
    ...(limit === undefined ? {} : { limit }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/** `GET /v1/repos/{owner}/{repo}/labels` — chapter 08 §7.6 row 1. */
export const listLabelsRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/labels',
  operation: 'labels.list',
  handler: async (ctx): Promise<RouteResult> => {
    // `limit` and `cursor` are accepted and validated (chapter 08 §6.2) and forwarded to the
    // Provider (amendment 33).
    const options = listOptionsOf(ctx);
    const provider = providerOf(ctx);
    const page =
      options === undefined
        ? await provider.labels.list(repoRef(ctx))
        : await provider.labels.list(repoRef(ctx), options);
    return { status: 200, body: serializePage(page) };
  },
};

/** `POST /v1/repos/{owner}/{repo}/labels` — chapter 08 §7.6 row 2. */
export const createLabelRoute: RouteDefinition = {
  method: 'POST',
  path: '/v1/repos/{owner}/{repo}/labels',
  operation: 'labels.create',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: CreateLabelInput = {
      name: stringMember(body, 'name', { required: true }) as string,
    };
    const color = stringMember(body, 'color');
    if (color !== undefined) input.color = color;
    const description = stringMember(body, 'description');
    if (description !== undefined) input.description = description;
    const label = await providerOf(ctx).labels.create(repoRef(ctx), input);
    return { status: 201, body: label };
  },
};

/** `GET /v1/repos/{owner}/{repo}/labels/{label}` — chapter 08 §7.6 row 3. */
export const getLabelRoute: RouteDefinition = {
  method: 'GET',
  path: '/v1/repos/{owner}/{repo}/labels/{label}',
  operation: 'labels.get',
  handler: async (ctx): Promise<RouteResult> => {
    const label = await providerOf(ctx).labels.get(repoRef(ctx), labelOf(ctx));
    return { status: 200, body: label };
  },
};

/** `PATCH /v1/repos/{owner}/{repo}/labels/{label}` — chapter 08 §7.6 row 4. */
export const updateLabelRoute: RouteDefinition = {
  method: 'PATCH',
  path: '/v1/repos/{owner}/{repo}/labels/{label}',
  operation: 'labels.update',
  handler: async (ctx): Promise<RouteResult> => {
    const body = bodyOf(ctx);
    const input: UpdateLabelInput = {};
    const name = stringMember(body, 'name');
    if (name !== undefined) input.name = name;
    const color = stringMember(body, 'color');
    if (color !== undefined) input.color = color;
    const description = stringMember(body, 'description');
    if (description !== undefined) input.description = description;
    const label = await providerOf(ctx).labels.update(repoRef(ctx), labelOf(ctx), input);
    return { status: 200, body: label };
  },
};

/** `DELETE /v1/repos/{owner}/{repo}/labels/{label}` — chapter 08 §7.6 row 5. Destructive. */
export const deleteLabelRoute: RouteDefinition = {
  method: 'DELETE',
  path: '/v1/repos/{owner}/{repo}/labels/{label}',
  operation: 'labels.delete',
  destructive: true,
  handler: async (ctx): Promise<RouteResult> => {
    await providerOf(ctx).labels.delete(repoRef(ctx), labelOf(ctx));
    return { status: 204 };
  },
};

/** The label routes of chapter 08 §7.6. */
export const labelRoutes: RouteDefinition[] = [
  listLabelsRoute,
  createLabelRoute,
  getLabelRoute,
  updateLabelRoute,
  deleteLabelRoute,
];
