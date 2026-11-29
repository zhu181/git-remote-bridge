/**
 * The `comment` commands — spec chapter 07 §3.3.
 */

import type { CliContext } from '../context.js';
import { destructiveError, validationError } from '../errors.js';
import { commentPairs } from '../output/resources.js';
import {
  commentParent,
  compact,
  readBody,
  repoArgument,
  resolveRepo,
  repoString,
} from './shared.js';
import type { CommandDef } from './types.js';

function commentId(ctx: CliContext): string {
  return ctx.requiredPositional(1, 'comment-id');
}

/**
 * The commands of the `comment` group.
 */
export const COMMENT_COMMANDS: readonly CommandDef[] = [
  {
    group: 'comment',
    name: 'list',
    summary: 'list the comments of an issue or pull request',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the parent' },
    ],
    flags: [
      {
        name: 'kind',
        kind: 'string',
        valueName: 'kind',
        description: 'the kind of the parent: issue or pull-request',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const { parent, kind } = commentParent(ctx);
      const page = await ctx.provider().comments.list(parent.repoString, {
        kind,
        number: parent.number,
      });
      if (ctx.json) {
        ctx.printJson({ items: page.items, cursor: page.cursor ?? null });
        return;
      }
      ctx.printTable(
        [
          { key: 'id', label: 'ID' },
          { key: 'author', label: 'AUTHOR' },
          { key: 'createdAt', label: 'CREATED' },
          { key: 'body', label: 'BODY' },
        ],
        page.items.map((comment) => ({
          id: comment.id,
          author: comment.author?.login,
          createdAt: comment.createdAt,
          body: comment.body.split('\n')[0]?.replace(/\r/g, ' ').slice(0, 60) ?? '',
        })),
      );
    },
  },
  {
    group: 'comment',
    name: 'view',
    summary: 'show one comment',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'comment-id', description: 'the id of the comment' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const comment = await ctx.provider().comments.get(repoString(repo), commentId(ctx));
      if (ctx.json) {
        ctx.printJson(comment);
        return;
      }
      ctx.printKeyValue(commentPairs(comment));
    },
  },
  {
    group: 'comment',
    name: 'create',
    summary: 'create a comment',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'number', description: 'the number of the parent' },
    ],
    flags: [
      {
        name: 'kind',
        kind: 'string',
        valueName: 'kind',
        description: 'the kind of the parent: issue or pull-request',
      },
      { name: 'body', kind: 'string', valueName: 'text', description: 'the body' },
      {
        name: 'body-file',
        kind: 'string',
        valueName: 'path',
        description: 'the file that holds the body; - reads standard input',
      },
      {
        name: 'reply-to',
        kind: 'string',
        valueName: 'comment-id',
        description: 'the comment this one replies to',
      },
      { name: 'internal', kind: 'boolean', description: 'create an internal comment' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const { parent, kind } = commentParent(ctx);
      const body = await readBody(ctx);
      if (body === undefined || body.length === 0) {
        throw validationError('a comment body is required', {
          body: 'a comment body is required',
        });
      }
      const comment = await ctx.provider().comments.create(
        parent.repoString,
        { kind, number: parent.number },
        {
          body,
          ...compact({
            inReplyToId: ctx.flag('reply-to'),
            isInternal: ctx.bool('internal') ? true : undefined,
          }),
        },
      );
      if (ctx.json) {
        ctx.printJson(comment);
        return;
      }
      const marker = kind === 'issue' ? '#' : '!';
      ctx.out(`created comment ${comment.id} on ${parent.repoString}${marker}${parent.number}\n`);
      ctx.printKeyValue([
        ['id', comment.id],
        ['author', comment.author?.login],
        ['createdAt', comment.createdAt],
      ]);
    },
  },
  {
    group: 'comment',
    name: 'update',
    summary: 'update a comment',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'comment-id', description: 'the id of the comment' },
    ],
    flags: [
      { name: 'body', kind: 'string', valueName: 'text', description: 'the new body' },
      {
        name: 'body-file',
        kind: 'string',
        valueName: 'path',
        description: 'the file that holds the body; - reads standard input',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const id = commentId(ctx);
      const body = await readBody(ctx);
      if (body === undefined) {
        throw validationError('a comment body is required', {
          body: 'a comment body is required',
        });
      }
      const comment = await ctx.provider().comments.update(repoString(repo), id, { body });
      if (ctx.json) {
        ctx.printJson(comment);
        return;
      }
      ctx.out(`updated comment ${comment.id} on ${repoString(repo)}`);
    },
  },
  {
    group: 'comment',
    name: 'delete',
    summary: 'delete a comment (destructive)',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'comment-id', description: 'the id of the comment' },
    ],
    flags: [{ name: 'yes', kind: 'boolean', description: 'confirm the destructive operation' }],
    needsProvider: true,
    run: async (ctx) => {
      if (!ctx.bool('yes')) {
        throw destructiveError('comment delete');
      }
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const id = commentId(ctx);
      await ctx.provider().comments.delete(repoString(repo), id);
      if (ctx.json) {
        ctx.printJson({ deleted: { id, host: repo.host } });
        return;
      }
      ctx.out(`deleted comment ${id} on ${repoString(repo)}`);
    },
  },
];
