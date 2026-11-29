/**
 * The `label` commands — spec chapter 07 §3.3.
 */

import { type CreateLabelInput, type UpdateLabelInput } from '@git-remote-bridge/core';

import { destructiveError, validationError } from '../errors.js';
import { labelPairs } from '../output/resources.js';
import { repoArgument, resolveRepo, repoString } from './shared.js';
import type { CommandDef } from './types.js';

/**
 * The colour of a label: six hex digits, without the leading '#', upper case.
 */
export function normalizeColor(value: string): string {
  const color = value.startsWith('#') ? value.slice(1) : value;
  if (!/^[0-9a-fA-F]{6}$/.test(color)) {
    throw validationError('--color must be six hex digits', {
      color: '--color must be six hex digits',
    });
  }
  return color.toUpperCase();
}

/**
 * The commands of the `label` group.
 */
export const LABEL_COMMANDS: readonly CommandDef[] = [
  {
    group: 'label',
    name: 'list',
    summary: 'list the labels of a repository',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const page = await ctx.provider().labels.list(repoString(repo));
      if (ctx.json) {
        ctx.printJson({ items: page.items, cursor: page.cursor ?? null });
        return;
      }
      ctx.printTable(
        [
          { key: 'name', label: 'NAME' },
          { key: 'color', label: 'COLOR' },
          { key: 'description', label: 'DESCRIPTION' },
        ],
        page.items.map((label) => ({
          name: label.name,
          color: label.color ?? undefined,
          description: label.description ?? undefined,
        })),
      );
    },
  },
  {
    group: 'label',
    name: 'view',
    summary: 'show one label',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'name', description: 'the name of the label' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const name = ctx.requiredPositional(1, 'name');
      const label = await ctx.provider().labels.get(repoString(repo), name);
      if (ctx.json) {
        ctx.printJson(label);
        return;
      }
      ctx.printKeyValue(labelPairs(label));
    },
  },
  {
    group: 'label',
    name: 'create',
    summary: 'create a label',
    positionals: [{ name: 'repo-ref', description: 'the repository' }],
    flags: [
      { name: 'name', kind: 'string', valueName: 'name', description: 'the name of the label' },
      {
        name: 'color',
        kind: 'string',
        valueName: 'hex',
        description: 'the colour of the label, six hex digits',
      },
      {
        name: 'description',
        kind: 'string',
        valueName: 'text',
        description: 'the description of the label',
      },
      { name: 'default', kind: 'boolean', description: 'make the label the default one' },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const name = ctx.requireFlag('name', 'label create');
      const color = ctx.flag('color');
      const input: CreateLabelInput = { name };
      if (color !== undefined) input.color = normalizeColor(color);
      const description = ctx.flag('description');
      if (description !== undefined) input.description = description;
      if (ctx.bool('default')) {
        ctx.warn('--default is not part of the provider interface and was ignored');
      }
      const label = await ctx.provider().labels.create(repoString(repo), input);
      if (ctx.json) {
        ctx.printJson(label);
        return;
      }
      ctx.out(`created label '${label.name}' on ${repoString(repo)}\n`);
      ctx.printKeyValue([
        ['name', label.name],
        ['color', label.color],
        ['description', label.description],
      ]);
    },
  },
  {
    group: 'label',
    name: 'update',
    summary: 'update a label',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'name', description: 'the name of the label' },
    ],
    flags: [
      {
        name: 'new-name',
        kind: 'string',
        valueName: 'name',
        description: 'the new name of the label',
      },
      {
        name: 'color',
        kind: 'string',
        valueName: 'hex',
        description: 'the new colour of the label, six hex digits',
      },
      {
        name: 'description',
        kind: 'string',
        valueName: 'text',
        description: 'the new description of the label',
      },
      {
        name: 'clear-description',
        kind: 'boolean',
        description: 'remove the description',
      },
    ],
    needsProvider: true,
    run: async (ctx) => {
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const name = ctx.requiredPositional(1, 'name');
      const input: UpdateLabelInput = {};
      const newName = ctx.flag('new-name');
      if (newName !== undefined) input.name = newName;
      const color = ctx.flag('color');
      if (color !== undefined) input.color = normalizeColor(color);
      const description = ctx.flag('description');
      if (description !== undefined) input.description = description;
      if (ctx.bool('clear-description')) input.description = null;
      if (Object.keys(input).length === 0) {
        throw validationError('at least one change is required', {
          update: 'at least one change is required',
        });
      }
      const label = await ctx.provider().labels.update(repoString(repo), name, input);
      if (ctx.json) {
        ctx.printJson(label);
        return;
      }
      ctx.out(`updated label '${label.name}' on ${repoString(repo)}\n`);
      ctx.printKeyValue([
        ['name', label.name],
        ['color', label.color],
        ['description', label.description],
      ]);
    },
  },
  {
    group: 'label',
    name: 'delete',
    summary: 'delete a label (destructive)',
    positionals: [
      { name: 'repo-ref', description: 'the repository' },
      { name: 'name', description: 'the name of the label' },
    ],
    flags: [{ name: 'yes', kind: 'boolean', description: 'confirm the destructive operation' }],
    needsProvider: true,
    run: async (ctx) => {
      if (!ctx.bool('yes')) {
        throw destructiveError('label delete');
      }
      const repo = resolveRepo(ctx, repoArgument(ctx));
      const name = ctx.requiredPositional(1, 'name');
      await ctx.provider().labels.delete(repoString(repo), name);
      if (ctx.json) {
        ctx.printJson({ deleted: { name, host: repo.host } });
        return;
      }
      ctx.out(`deleted label '${name}' on ${repoString(repo)}`);
    },
  },
];
