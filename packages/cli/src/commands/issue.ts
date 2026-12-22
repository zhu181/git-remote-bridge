/**
 * The `issue` commands — spec chapter 07 §3.3.
 */

import {
  type CreateIssueInput,
  type StateReason,
  type UpdateIssueInput,
} from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import { validationError } from '../errors.js';
import { issuePairs } from '../output/resources.js';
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

function issueUid(repo: string, number: number | string): string {
  return `${repo}#${number}`;
}

function stateReason(ctx: CliContext): StateReason | undefined {
  const value = ctx.flag('reason');
  if (value === undefined) return undefined;
  if (!['completed', 'not_planned', 'reopened'].includes(value)) {
    throw validationError('--reason must be completed, not_planned or reopened', {
      reason: '--reason must be completed, not_planned or reopened',
    });
  }
  return value as StateReason;
}

/**
 * The commands of the `issue` group.
 */
export const ISSUE_COMMANDS: readonly CommandDef[] = [
  {
    group: 'issue',
    name: 'list',
    summary: 'list the issues of a repository',
    paginated: true,
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: [
      {
        name: 'state',
        kind: 'string',
        valueName: 'state',
        description: 'the state of the issues: open, closed or all',
      },
      {
        name: 'label',
        kind: 'string',
        valueName: 'name',
        repeatable: true,
        description: 'a label the issue carries',
      },
      {
        name: 'assignee',
        kind: 'string',
        valueName: 'login',
        description: 'an assignee of the issue',
      },
      {
        name: 'since',
        kind: 'string',
        valueName: 'datetime',
        description: 'only the issues updated after this moment',
      },
      {
        name: 'search',
        kind: 'string',
        valueName: 'text',
        description: 'a search query',
      },
      {
        name: 'order',
        kind: 'string',
        valueName: 'field:dir',
        description: 'the order: created, updated, pushed, number or title',
      },
    ],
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
      const assignee = ctx.flag('assignee');
      const options = compact({
        state: ctx.flag('state') as 'open' | 'closed' | 'all' | undefined,
        labels: ctx.list('label'),
        assignee: assignee === undefined ? undefined : { login: assignee },
        since: ctx.flag('since'),
        search: ctx.flag('search'),
        order: order as
          | {
              field: 'created' | 'updated' | 'pushed' | 'number' | 'title';
              direction: 'asc' | 'desc';
            }
          | undefined,
        limit: pagination.limit,
        cursor: pagination.cursor,
      });
      const first = await provider.issues.list(name, options);
      const page = await collectPages(first, pagination.all === true, async (cursor) =>
        provider.issues.list(name, { ...options, cursor }),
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
          { key: 'assignees', label: 'ASSIGNEES' },
          { key: 'labels', label: 'LABELS' },
          { key: 'updatedAt', label: 'UPDATED' },
        ],
        page.items.map((issue) => ({
          number: issue.number,
          state: issue.state,
          title: issue.title,
          author: issue.author?.login,
          assignees: issue.assignees.map((actor) => actor.login).join(', '),
          labels: issue.labels.map((label) => label.name).join(', '),
          updatedAt: shortDate(issue.updatedAt),
        })),
      );
    },
  },
  {
    group: 'issue',
    name: 'view',
    summary: 'show one issue',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const issue = await ctx.provider().issues.get(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(issue);
        return;
      }
      ctx.printKeyValue(issuePairs(issue));
    },
  },
  {
    group: 'issue',
    name: 'create',
    summary: 'create an issue',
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
      {
        name: 'assignee',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'an assignee of the issue',
      },
      {
        name: 'label',
        kind: 'string',
        valueName: 'name',
        repeatable: true,
        description: 'a label of the issue',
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
        name: 'due',
        kind: 'string',
        valueName: 'date',
        description: 'the due date, YYYY-MM-DD',
      },
      { name: 'internal', kind: 'boolean', description: 'create an internal issue' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const title = ctx.requireFlag('title', 'issue create');
      const body = await readBody(ctx);
      const input: CreateIssueInput = {
        title,
        ...compact({
          body,
          assignees: actorSelectors(ctx.list('assignee')),
          labels: ctx.list('label'),
          milestone: parseMilestone(ctx),
          dueOn: ctx.flag('due'),
          isInternal: ctx.bool('internal') ? true : undefined,
        }),
      };
      const created = await ctx.provider().issues.create(repoString(repo), input);
      if (ctx.json) {
        ctx.printJson(created);
        return;
      }
      ctx.out(
        `created issue #${created.number} ${issueUid(created.repo.fullName, created.number)}\n`,
      );
      ctx.printKeyValue(issuePairs(created));
    },
  },
  {
    group: 'issue',
    name: 'update',
    summary: 'update an issue',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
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
      {
        name: 'state',
        kind: 'string',
        valueName: 'state',
        description: 'the new state: open or closed',
      },
      {
        name: 'reason',
        kind: 'string',
        valueName: 'reason',
        description: 'why the issue was closed: completed, not_planned or reopened',
      },
      {
        name: 'assignee',
        kind: 'string',
        valueName: 'login',
        repeatable: true,
        description: 'the assignees of the issue; replaces the set',
      },
      {
        name: 'label',
        kind: 'string',
        valueName: 'name',
        repeatable: true,
        description: 'the labels of the issue; replaces the set',
      },
      {
        name: 'clear-assignees',
        kind: 'boolean',
        description: 'remove every assignee',
      },
      { name: 'clear-labels', kind: 'boolean', description: 'remove every label' },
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
      { name: 'clear-milestone', kind: 'boolean', description: 'remove the milestone' },
      {
        name: 'due',
        kind: 'string',
        valueName: 'date',
        description: 'the due date, YYYY-MM-DD',
      },
      { name: 'internal', kind: 'boolean', negatable: true, description: 'an internal issue' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const body = await readBody(ctx);
      const input: UpdateIssueInput = {};
      const title = ctx.flag('title');
      if (title !== undefined) input.title = title;
      if (body !== undefined) input.body = body;
      const state = ctx.flag('state');
      if (state !== undefined) {
        if (state !== 'open' && state !== 'closed') {
          throw validationError('--state must be open or closed', {
            state: '--state must be open or closed',
          });
        }
        input.state = state;
      }
      const reason = stateReason(ctx);
      if (reason !== undefined) input.stateReason = reason;
      if (ctx.list('assignee').length > 0) input.assignees = actorSelectors(ctx.list('assignee'));
      if (ctx.bool('clear-assignees')) input.assignees = [];
      if (ctx.list('label').length > 0) input.labels = ctx.list('label');
      if (ctx.bool('clear-labels')) input.labels = [];
      const milestone = parseMilestone(ctx);
      if (milestone !== undefined) input.milestone = milestone;
      if (ctx.bool('clear-milestone')) input.milestone = null;
      const due = ctx.flag('due');
      if (due !== undefined) input.dueOn = due;
      if (ctx.values['internal'] !== undefined) input.isInternal = ctx.bool('internal');
      if (Object.keys(input).length === 0) {
        throw validationError('at least one change is required', {
          update: 'at least one change is required',
        });
      }
      const provider = ctx.provider();
      await provider.issues.update(target.repoString, target.number, input);
      const updated = await provider.issues.get(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(updated);
        return;
      }
      ctx.out(
        `updated issue #${updated.number} ${issueUid(updated.repo.fullName, updated.number)}\n`,
      );
      ctx.printKeyValue(issuePairs(updated));
    },
  },
  {
    group: 'issue',
    name: 'close',
    summary: 'close an issue',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
    ],
    flags: [
      {
        name: 'reason',
        kind: 'string',
        valueName: 'reason',
        description: 'why the issue is closed: completed, not_planned or reopened',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const reason = stateReason(ctx);
      const issue = await ctx.provider().issues.close(target.repoString, target.number, reason);
      if (ctx.json) {
        ctx.printJson(issue);
        return;
      }
      ctx.out(`closed issue #${issue.number} ${issueUid(issue.repo.fullName, issue.number)}\n`);
      ctx.printKeyValue(issuePairs(issue));
    },
  },
  {
    group: 'issue',
    name: 'reopen',
    summary: 'reopen a closed issue',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const issue = await ctx.provider().issues.reopen(target.repoString, target.number);
      if (ctx.json) {
        ctx.printJson(issue);
        return;
      }
      ctx.out(`reopened issue #${issue.number} ${issueUid(issue.repo.fullName, issue.number)}\n`);
      ctx.printKeyValue(issuePairs(issue));
    },
  },
  {
    group: 'issue',
    name: 'lock',
    summary: 'lock or unlock an issue',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
    ],
    flags: [{ name: 'unlock', kind: 'boolean', description: 'unlock the issue instead' }],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const locked = !ctx.bool('unlock');
      const issue = await ctx.provider().issues.lock(target.repoString, target.number, locked);
      if (ctx.json) {
        ctx.printJson(issue);
        return;
      }
      ctx.out(
        `${locked ? 'locked' : 'unlocked'} issue #${issue.number} ${issueUid(issue.repo.fullName, issue.number)}\n`,
      );
      ctx.printKeyValue(issuePairs(issue));
    },
  },
  {
    group: 'issue',
    name: 'transfer',
    summary: 'transfer an issue to another repository',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the issue' },
    ],
    flags: [
      {
        name: 'to',
        kind: 'string',
        valueName: 'repo-ref',
        description: 'the repository the issue moves to',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const target = resourceTarget(ctx, 'number', 'issue');
      const to = ctx.requireFlag('to', 'issue transfer');
      const toRepo = resolveRepo(ctx, to);
      const issue = await ctx
        .provider()
        .issues.transfer(target.repoString, target.number, repoString(toRepo));
      if (ctx.json) {
        ctx.printJson(issue);
        return;
      }
      ctx.out(`transferred issue #${issue.number} to ${repoString(toRepo)}`);
    },
  },
];
