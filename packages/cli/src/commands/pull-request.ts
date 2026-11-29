/**
 * The `pull-request` commands — spec chapter 07 §3.3.
 */

import {
  type CreatePullRequestInput,
  type PullRequest,
  type UpdatePullRequestInput,
} from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import { destructiveError, validationError } from '../errors.js';
import { pullRequestPairs } from '../output/resources.js';
import {
  actorSelectors,
  compact,
  parseMilestone,
  parseOrder,
  readBody,
  repoArgument,
  resolveRepo,
  resourceTarget,
  repoString,
  shortDate,
} from './shared.js';
import { collectPages } from './repo.js';
import type { CommandDef } from './types.js';

const PR_LIST_FLAGS = [
  {
    name: 'state',
    kind: 'string' as const,
    valueName: 'state',
    description: 'the state of the pull requests: open, closed, merged or all',
  },
  {
    name: 'head',
    kind: 'string' as const,
    valueName: 'branch',
    description: 'the source branch',
  },
  {
    name: 'base',
    kind: 'string' as const,
    valueName: 'branch',
    description: 'the target branch',
  },
  {
    name: 'label',
    kind: 'string' as const,
    valueName: 'name',
    repeatable: true,
    description: 'a label the pull request carries',
  },
  {
    name: 'author',
    kind: 'string' as const,
    valueName: 'login',
    description: 'the author of the pull request',
  },
  {
    name: 'draft',
    kind: 'boolean' as const,
    description: 'list only the draft pull requests',
  },
  {
    name: 'order',
    kind: 'string' as const,
    valueName: 'field:dir',
    description: 'the order: created, updated, pushed, number or title',
  },
];

function pullRequestUid(repo: string, number: number): string {
  return `${repo}!${number}`;
}

function labels(ctx: CliContext): string[] {
  return ctx.list('label');
}

/**
 * The commands of the `pull-request` group.
 */
export const PULL_REQUEST_COMMANDS: readonly CommandDef[] = [
  {
    group: 'pull-request',
    name: 'list',
    summary: 'list the pull requests of a repository',
    paginated: true,
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: PR_LIST_FLAGS,
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const pagination = ctx.pagination();
      const order = parseOrder(ctx.flag('order'), [
        'created',
        'updated',
        'pushed',
        'number',
        'title',
      ]);
      const provider = ctx.provider();
      const name = repoString(repo);
      const options = compact({
        state: ctx.flag('state') as 'open' | 'closed' | 'merged' | 'all' | undefined,
        head: ctx.flag('head'),
        base: ctx.flag('base'),
        labels: labels(ctx),
        author: ctx.flag('author'),
        draft: ctx.bool('draft') ? true : undefined,
        order: order as
          | {
              field: 'created' | 'updated' | 'pushed' | 'number' | 'title';
              direction: 'asc' | 'desc';
            }
          | undefined,
        limit: pagination.limit,
        cursor: pagination.cursor,
      });
      const first = await provider.pullRequests.list(name, options);
      const page = await collectPages(first, pagination.all === true, async (cursor) =>
        provider.pullRequests.list(name, { ...options, cursor }),
      );
      if (ctx.json) {
        ctx.printJson({ items: page.items, cursor: page.cursor });
        return;
      }
      ctx.printTable(
        [
          { key: 'number', label: 'NUMBER' },
          { key: 'state', label: 'STATE', state: true },
          { key: 'title', label: 'TITLE' },
          { key: 'author', label: 'AUTHOR' },
          { key: 'source', label: 'SOURCE' },
          { key: 'target', label: 'TARGET' },
          { key: 'labels', label: 'LABELS' },
          { key: 'updatedAt', label: 'UPDATED' },
        ],
        page.items.map((pr) => ({
          number: pr.number,
          state: pr.state,
          title: pr.title,
          author: pr.author?.login,
          source: pr.sourceRef,
          target: pr.targetRef,
          labels: pr.labels.map((label) => label.name).join(', '),
          updatedAt: shortDate(pr.updatedAt),
        })),
      );
    },
  },
  {
    group: 'pull-request',
    name: 'view',
    summary: 'show one pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number');
      const pr = await ctx.provider().pullRequests.get(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(pr);
        return;
      }
      ctx.printKeyValue(pullRequestPairs(pr));
    },
  },
  {
    group: 'pull-request',
    name: 'create',
    summary: 'create a pull request',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: [
      { name: 'title', kind: 'string', valueName: 'text', description: 'the title' },
      { name: 'body', kind: 'string', valueName: 'text', description: 'the body' },
      {
        name: 'body-file',
        kind: 'string',
        valueName: 'path',
        description: 'the file that holds the body; - reads standard input',
      },
      { name: 'head', kind: 'string', valueName: 'branch', description: 'the source branch' },
      { name: 'base', kind: 'string', valueName: 'branch', description: 'the target branch' },
      { name: 'draft', kind: 'boolean', description: 'create the pull request as a draft' },
      {
        name: 'assignee',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'an assignee of the pull request',
      },
      {
        name: 'reviewer',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'a reviewer of the pull request',
      },
      {
        name: 'label',
        kind: 'string',
        valueName: 'name',
        repeatable: true,
        description: 'a label of the pull request',
      },
      {
        name: 'milestone',
        kind: 'string',
        valueName: 'number',
        description: 'the number of the milestone',
      },
      {
        name: 'milestone-title',
        kind: 'string',
        valueName: 'title',
        description: 'the title of the milestone',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const title = ctx.requireFlag('title', 'pull-request create');
      const head = ctx.requireFlag('head', 'pull-request create');
      const body = await readBody(ctx);
      const input: CreatePullRequestInput = {
        title,
        sourceRef: head,
        ...compact({
          targetRef: ctx.flag('base'),
          body,
          isDraft: ctx.bool('draft') ? true : undefined,
          assignees: actorSelectors(ctx.list('assignee')),
          reviewers: actorSelectors(ctx.list('reviewer')),
          labels: labels(ctx),
          milestone: parseMilestone(ctx),
        }),
      };
      const created = await ctx.provider().pullRequests.create(repoString(repo), input);
      if (ctx.json) {
        ctx.printJson(created);
        return;
      }
      ctx.out(
        `created pull request #${created.number} ${pullRequestUid(created.repo.fullName, created.number)}\n`,
      );
      ctx.printKeyValue(pullRequestPairs(created));
    },
  },
  {
    group: 'pull-request',
    name: 'update',
    summary: 'update a pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    flags: [
      { name: 'title', kind: 'string', valueName: 'text', description: 'the new title' },
      { name: 'body', kind: 'string', valueName: 'text', description: 'the new body' },
      {
        name: 'body-file',
        kind: 'string',
        valueName: 'path',
        description: 'the file that holds the body; - reads standard input',
      },
      { name: 'base', kind: 'string', valueName: 'branch', description: 'the new target branch' },
      {
        name: 'draft',
        kind: 'boolean',
        negatable: true,
        description: 'make the pull request a draft',
      },
      {
        name: 'assignee',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'the assignees of the pull request; replaces the set',
      },
      {
        name: 'label',
        kind: 'string',
        valueName: 'name',
        repeatable: true,
        description: 'the labels of the pull request; replaces the set',
      },
      {
        name: 'milestone',
        kind: 'string',
        valueName: 'number',
        description: 'the number of the milestone',
      },
      {
        name: 'milestone-title',
        kind: 'string',
        valueName: 'title',
        description: 'the title of the milestone',
      },
      {
        name: 'clear-milestone',
        kind: 'boolean',
        description: 'remove the milestone',
      },
      {
        name: 'state',
        kind: 'string',
        valueName: 'state',
        description: 'the new state: open or closed',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number');
      const body = await readBody(ctx);
      const input: UpdatePullRequestInput = {};
      const title = ctx.flag('title');
      if (title !== undefined) input.title = title;
      if (body !== undefined) input.body = body;
      const base = ctx.flag('base');
      if (base !== undefined) input.targetRef = base;
      if (ctx.values['draft'] !== undefined) input.isDraft = ctx.bool('draft');
      if (ctx.list('assignee').length > 0) input.assignees = actorSelectors(ctx.list('assignee'));
      if (ctx.list('label').length > 0) input.labels = ctx.list('label');
      const milestone = parseMilestone(ctx);
      if (milestone !== undefined) input.milestone = milestone;
      if (ctx.bool('clear-milestone')) input.milestone = null;
      const state = ctx.flag('state');
      if (state !== undefined) {
        if (state !== 'open' && state !== 'closed') {
          throw validationError('--state must be open or closed', {
            state: '--state must be open or closed',
          });
        }
        input.state = state;
      }
      if (Object.keys(input).length === 0) {
        throw validationError('at least one change is required', {
          update: 'at least one change is required',
        });
      }
      const provider = ctx.provider();
      await provider.pullRequests.update(target.repoString, target.number, input);
      const updated = await provider.pullRequests.get(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(updated);
        return;
      }
      ctx.out(
        `updated pull request #${updated.number} ${pullRequestUid(updated.repo.fullName, updated.number)}\n`,
      );
      ctx.printKeyValue(pullRequestPairs(updated));
    },
  },
  {
    group: 'pull-request',
    name: 'close',
    summary: 'close a pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number');
      const pr = await ctx.provider().pullRequests.close(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(pr);
        return;
      }
      ctx.out(`closed pull request #${pr.number} ${pullRequestUid(pr.repo.fullName, pr.number)}\n`);
      ctx.printKeyValue(pullRequestPairs(pr));
    },
  },
  {
    group: 'pull-request',
    name: 'reopen',
    summary: 'reopen a closed pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number');
      const pr = await ctx.provider().pullRequests.reopen(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(pr);
        return;
      }
      ctx.out(
        `reopened pull request #${pr.number} ${pullRequestUid(pr.repo.fullName, pr.number)}\n`,
      );
      ctx.printKeyValue(pullRequestPairs(pr));
    },
  },
  {
    group: 'pull-request',
    name: 'merge',
    summary: 'merge a pull request (destructive)',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    flags: [
      {
        name: 'method',
        kind: 'string',
        valueName: 'method',
        description: 'the merge method: merge, squash or rebase',
      },
      {
        name: 'delete-branch',
        kind: 'boolean',
        description: 'delete the source branch after the merge',
      },
      {
        name: 'commit-message',
        kind: 'string',
        valueName: 'text',
        description: 'the message of the merge commit',
      },
      { name: 'yes', kind: 'boolean', description: 'confirm the destructive operation' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      if (!ctx.bool('yes')) {
        throw destructiveError('pull-request merge');
      }
      const target = resourceTarget(ctx, 'number');
      const method = ctx.flag('method');
      if (method !== undefined && !['merge', 'squash', 'rebase'].includes(method)) {
        throw validationError('--method must be merge, squash or rebase', {
          method: '--method must be merge, squash or rebase',
        });
      }
      const provider = ctx.provider();
      await provider.pullRequests.merge(
        target.repoString,
        target.number,
        compact({
          method: method as 'merge' | 'squash' | 'rebase' | undefined,
          deleteSourceBranch: ctx.bool('delete-branch') ? true : undefined,
          commitMessage: ctx.flag('commit-message'),
        }),
      );
      const merged = await provider.pullRequests.get(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(merged);
        return;
      }
      const parts = [method ?? 'merge'];
      if (merged.mergeCommitSha !== null && merged.mergeCommitSha !== undefined) {
        parts.push(`merge commit ${merged.mergeCommitSha}`);
      }
      ctx.out(`merged pull request #${merged.number} (${parts.join(', ')})\n`);
      ctx.printKeyValue(pullRequestPairs(merged));
    },
  },
  {
    group: 'pull-request',
    name: 'reviewers',
    summary: 'request reviewers for a pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the pull request' },
    ],
    flags: [
      {
        name: 'reviewer',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'a reviewer; replaces the current set',
      },
      {
        name: 'clear-reviewers',
        kind: 'boolean',
        description: 'remove every reviewer',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number');
      const reviewers = ctx.list('reviewer');
      if (reviewers.length === 0 && !ctx.bool('clear-reviewers')) {
        throw validationError('--reviewer is required', {
          reviewer: '--reviewer is required',
        });
      }
      const provider = ctx.provider();
      const pr = await provider.pullRequests.requestReviewers(
        target.repoString,
        target.number,
        actorSelectors(reviewers),
      );
      if (ctx.json) {
        ctx.printJson(pr);
        return;
      }
      ctx.out(
        `requested reviewers on pull request #${pr.number} ${pullRequestUid(pr.repo.fullName, pr.number)}`,
      );
    },
  },
];

/**
 * The type of the pull request of the tests.
 */
export type PullRequestLike = PullRequest;
