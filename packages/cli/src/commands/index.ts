/**
 * The command registry — spec chapter 07 §3.1.
 */

import { CAPABILITIES_COMMANDS } from './capabilities.js';
import { COMMENT_COMMANDS } from './comment.js';
import { COMPAT_COMMANDS } from './compat.js';
import { CONFIG_COMMANDS } from './config.js';
import { ISSUE_COMMANDS } from './issue.js';
import { LABEL_COMMANDS } from './label.js';
import { PULL_REQUEST_COMMANDS } from './pull-request.js';
import { REMOTE_COMMANDS } from './remote.js';
import { REPO_COMMANDS } from './repo.js';
import type { CommandDef } from './types.js';

/**
 * Every command of the CLI, in the order of the command tree.
 */
export const COMMANDS: readonly CommandDef[] = [
  {
    group: '',
    name: 'help',
    summary: 'print usage',
    positionals: [{ name: 'command', description: 'the command to describe' }],
    run: async () => {
      /* replaced by the runner */
    },
  },
  {
    group: '',
    name: 'version',
    summary: 'print the version (also --version)',
    run: async () => {
      /* replaced by the runner */
    },
  },
  ...CONFIG_COMMANDS,
  ...REMOTE_COMMANDS,
  ...COMPAT_COMMANDS,
  ...CAPABILITIES_COMMANDS,
  ...REPO_COMMANDS,
  ...PULL_REQUEST_COMMANDS,
  ...ISSUE_COMMANDS,
  ...COMMENT_COMMANDS,
  ...LABEL_COMMANDS,
];

/**
 * The one-line description of every group of the command tree.
 */
export const GROUP_SUMMARIES: Readonly<Record<string, string>> = {
  remote: 'the configured remotes',
  compat: 'the gh compatibility facade (chapter 11)',
  repo: 'repositories',
  'pull-request': 'pull requests',
  issue: 'issues',
  comment: 'comments',
  label: 'labels',
  config: 'the configuration file',
};

/**
 * The order of the command tree of chapter 07 §3.1 — the groups and the single commands.
 */
export const ROOT_ORDER: readonly string[] = [
  'help',
  'version',
  'config',
  'remote',
  'compat',
  'capabilities',
  'repo',
  'pull-request',
  'issue',
  'comment',
  'label',
];

/**
 * The commands of one group.
 */
export function commandsOfGroup(group: string): readonly CommandDef[] {
  return COMMANDS.filter((command) => command.group === group);
}

/**
 * The groups of the command tree, in the order of the tree.
 */
export function groups(): readonly string[] {
  return Object.keys(GROUP_SUMMARIES);
}

/**
 * Find one command by its group and its name.
 */
export function findCommand(group: string, name: string): CommandDef | undefined {
  return COMMANDS.find((command) => command.group === group && command.name === name);
}

/**
 * Find one command by its full path — `repo list`.
 */
export function findCommandByPath(path: readonly string[]): CommandDef | undefined {
  if (path.length === 1) {
    return COMMANDS.find((command) => command.group === '' && command.name === path[0]);
  }
  if (path.length === 2) {
    return findCommand(path[0] as string, path[1] as string);
  }
  return undefined;
}
