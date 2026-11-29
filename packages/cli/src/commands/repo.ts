/**
 * The `repo` commands — spec chapter 07 §3.3.
 */

import {
  type ListOrder,
  type Page,
  type UpdateRepoInput,
  type Visibility,
} from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import { destructiveError, validationError } from '../errors.js';
import { repoPairs } from '../output/resources.js';
import { compact, parseOrder, repoArgument, resolveRepo, repoString, shortDate } from './shared.js';
import type { CommandDef } from './types.js';

const VISIBILITIES: readonly Visibility[] = ['public', 'private', 'internal'];

function visibility(ctx: CliContext, name = 'visibility'): Visibility | undefined {
  const value = ctx.flag(name);
  if (value === undefined) return undefined;
  if (!VISIBILITIES.includes(value as Visibility)) {
    throw validationError(`--${name} must be public, private or internal`, {
      [name]: `--${name} must be public, private or internal`,
    });
  }
  return value as Visibility;
}

/**
 * Collect the pages of a list command — chapter 07 §4.4.
 */
export async function collectPages<T>(
  first: Page<T>,
  all: boolean,
  fetchNext: (cursor: string) => Promise<Page<T>>,
): Promise<{ items: T[]; cursor: string | null }> {
  const items = [...first.items];
  let cursor = first.cursor ?? null;
  while (all && cursor !== null) {
    const next = await fetchNext(cursor);
    items.push(...next.items);
    cursor = next.cursor ?? null;
  }
  return { items, cursor: all ? null : cursor };
}

/**
 * The commands of the `repo` group.
 */
export const REPO_COMMANDS: readonly CommandDef[] = [
  {
    group: 'repo',
    name: 'list',
    summary: 'list the repositories of the account',
    paginated: true,
    flags: [
      {
        name: 'scope',
        kind: 'string',
        valueName: 'scope',
        description: 'the scope of the listing: all, owned or member',
      },
      {
        name: 'account',
        kind: 'string',
        valueName: 'account',
        description: 'the account whose repositories are listed',
      },
      {
        name: 'query',
        kind: 'string',
        valueName: 'text',
        description: 'a search query',
      },
      {
        name: 'order',
        kind: 'string',
        valueName: 'field:dir',
        description: 'the order of the listing: created, updated or pushed',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const pagination = ctx.pagination();
      const scope = ctx.flag('scope');
      if (scope !== undefined && !['all', 'owned', 'member'].includes(scope)) {
        throw validationError('--scope must be all, owned or member', {
          scope: '--scope must be all, owned or member',
        });
      }
      const order = parseOrder(ctx.flag('order'), ['created', 'updated', 'pushed']);
      const listOrder: ListOrder | undefined =
        order === undefined
          ? undefined
          : { field: order.field as ListOrder['field'], direction: order.direction };
      const provider = ctx.provider();
      const listOptions = (cursor: string | undefined) =>
        compact({
          scope: scope as 'all' | 'owned' | 'member' | undefined,
          account: ctx.flag('account'),
          query: ctx.flag('query'),
          order: listOrder,
          limit: pagination.limit,
          cursor,
        });
      const first = await provider.repos.list(listOptions(pagination.cursor));
      const page = await collectPages(first, pagination.all === true, async (cursor) =>
        provider.repos.list(listOptions(cursor)),
      );
      if (ctx.json) {
        ctx.printJson({ items: page.items, cursor: page.cursor });
        return;
      }
      ctx.printTable(
        [
          { key: 'fullName', label: 'FULL NAME' },
          { key: 'visibility', label: 'VISIBILITY' },
          { key: 'defaultBranch', label: 'DEFAULT BRANCH' },
          { key: 'language', label: 'LANGUAGE' },
          { key: 'stars', label: 'STARS' },
          { key: 'updatedAt', label: 'UPDATED' },
        ],
        page.items.map((repo) => ({
          fullName: repo.fullName,
          visibility: repo.visibility,
          defaultBranch: repo.defaultBranch,
          language: repo.language,
          stars: repo.stars,
          updatedAt: shortDate(repo.updatedAt),
        })),
      );
    },
  },
  {
    group: 'repo',
    name: 'view',
    summary: 'show one repository',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const result = await ctx.provider().repos.get(repoString(repo));
      if (ctx.json) {
        ctx.printJson(result);
        return;
      }
      ctx.printKeyValue(repoPairs(result));
    },
  },
  {
    group: 'repo',
    name: 'create',
    summary: 'create a repository',
    flags: [
      {
        name: 'name',
        kind: 'string',
        valueName: 'slug',
        description: 'the name of the repository',
      },
      {
        name: 'owner',
        kind: 'string',
        valueName: 'account',
        description: 'the owning account',
      },
      {
        name: 'description',
        kind: 'string',
        valueName: 'text',
        description: 'the description of the repository',
      },
      {
        name: 'visibility',
        kind: 'string',
        valueName: 'visibility',
        description: 'the visibility: public, private or internal',
      },
      {
        name: 'template',
        kind: 'boolean',
        description: 'create the repository as a template',
      },
      {
        name: 'readme',
        kind: 'boolean',
        description: 'initialize the repository with a README',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const name = ctx.requireFlag('name', 'repo create');
      const created = await ctx.provider().repos.create({
        name,
        ...compact({
          owner: ctx.flag('owner'),
          description: ctx.flag('description'),
          visibility: visibility(ctx),
          isTemplate: ctx.bool('template') ? true : undefined,
          initializeWithReadme: ctx.bool('readme') ? true : undefined,
        }),
      });
      if (ctx.json) {
        ctx.printJson(created);
        return;
      }
      ctx.out(`created repository ${created.fullName}\n`);
      ctx.printKeyValue(repoPairs(created));
    },
  },
  {
    group: 'repo',
    name: 'update',
    summary: 'update the metadata of a repository',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: [
      {
        name: 'description',
        kind: 'string',
        valueName: 'text',
        description: 'the new description',
      },
      {
        name: 'visibility',
        kind: 'string',
        valueName: 'visibility',
        description: 'the new visibility: public, private or internal',
      },
      {
        name: 'default-branch',
        kind: 'string',
        valueName: 'branch',
        description: 'the new default branch',
      },
      {
        name: 'homepage',
        kind: 'string',
        valueName: 'url',
        description: 'the new homepage',
      },
      {
        name: 'topic',
        kind: 'string',
        valueName: 'topic',
        repeatable: true,
        description: 'a topic of the repository; replaces the whole set',
      },
      {
        name: 'clear-description',
        kind: 'boolean',
        description: 'remove the description',
      },
      {
        name: 'clear-homepage',
        kind: 'boolean',
        description: 'remove the homepage',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const input: UpdateRepoInput = {};
      const description = ctx.flag('description');
      if (description !== undefined) input['description'] = description;
      if (ctx.bool('clear-description')) input['description'] = null;
      const homepage = ctx.flag('homepage');
      if (homepage !== undefined) input['homepage'] = homepage;
      if (ctx.bool('clear-homepage')) input['homepage'] = null;
      const newVisibility = visibility(ctx);
      if (newVisibility !== undefined) input['visibility'] = newVisibility;
      const defaultBranch = ctx.flag('default-branch');
      if (defaultBranch !== undefined) input['defaultBranch'] = defaultBranch;
      if (ctx.list('topic').length > 0) input['topics'] = ctx.list('topic');
      if (Object.keys(input).length === 0) {
        throw validationError('at least one change is required', {
          update: 'at least one change is required',
        });
      }
      const provider = ctx.provider();
      const name = repoString(repo);
      await provider.repos.update(name, input);
      const updated = await provider.repos.get(name);
      if (ctx.json) {
        ctx.printJson(updated);
        return;
      }
      ctx.out(`updated repository ${updated.fullName}\n`);
      ctx.printKeyValue(repoPairs(updated));
    },
  },
  {
    group: 'repo',
    name: 'archive',
    summary: 'archive a repository',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const archived = await ctx.provider().repos.archive(repoString(repo));
      if (ctx.json) {
        ctx.printJson(archived);
        return;
      }
      ctx.out(`archived repository ${archived.fullName}\n`);
      ctx.printKeyValue(repoPairs(archived));
    },
  },
  {
    group: 'repo',
    name: 'unarchive',
    summary: 'unarchive a repository',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const unarchived = await ctx.provider().repos.unarchive(repoString(repo));
      if (ctx.json) {
        ctx.printJson(unarchived);
        return;
      }
      ctx.out(`unarchived repository ${unarchived.fullName}\n`);
      ctx.printKeyValue(repoPairs(unarchived));
    },
  },
  {
    group: 'repo',
    name: 'delete',
    summary: 'delete a repository (destructive)',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: [{ name: 'yes', kind: 'boolean', description: 'confirm the destructive operation' }],
    needsProvider: true,
    run: async (ctx) => {
      if (!ctx.bool('yes')) {
        throw destructiveError('repo delete');
      }
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const name = repoString(repo);
      await ctx.provider().repos.delete(name);
      if (ctx.json) {
        ctx.printJson({ deleted: { repo: name, host: repo.host } });
        return;
      }
      ctx.out(`deleted repository ${name}`);
    },
  },
];
