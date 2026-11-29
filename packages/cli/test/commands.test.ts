/**
 * The golden-file tests of the CLI — spec chapter 06 §12 and chapter 07 §4.
 *
 * Every command is run twice: once for humans and once with `--json`. The exact standard output
 * is compared with the golden file of the command.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import type { BridgeConfig, ResolvedRemote } from '@git-remote-bridge/core';

import { assertGolden, fakeProvider, run } from './support/harness.js';

const workDir = mkdtempSync(join(tmpdir(), 'grb-cli-'));
const configPath = join(workDir, 'config.json');
/** A portable path, so that the golden files do not depend on the machine. */
const defaultConfigPath = '/home/u/.config/git-remote-bridge/config.json';

after(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** The configuration of the tests. */
const config: BridgeConfig = {
  version: 1,
  defaultRemote: 'gh-main',
  remotes: {
    'gh-main': {
      host: 'github',
      account: 'zhu181',
      tokenEnv: 'GITHUB_TOKEN',
      tokenKind: 'pat',
    },
    'gl-main': {
      host: 'gitlab',
      account: 'zhu181',
      tokenEnv: 'GITLAB_TOKEN',
    },
  },
};

/** The remote of the tests. */
const remote: ResolvedRemote = {
  name: 'gh-main',
  host: 'github',
  account: 'zhu181',
  credential: { host: 'github', token: 'the-secret-token', kind: 'pat' },
  apiBaseUrl: 'https://api.github.com',
  apiVersion: '',
};

/** The environment of the tests. */
const env = {
  GITHUB_TOKEN: 'the-secret-token',
  GITLAB_TOKEN: 'the-gitlab-token',
};

/** One command of the tree. */
interface Case {
  /** The name of the golden file. */
  readonly name: string;
  /** The command line. */
  readonly argv: readonly string[];
  /** Whether the command writes the configuration file. */
  readonly writesConfig?: boolean;
}

/** Every command of the tree of chapter 07 §3.1. */
const cases: readonly Case[] = [
  { name: 'help', argv: ['help'] },
  { name: 'help-repo', argv: ['help', 'repo'] },
  { name: 'help-repo-list', argv: ['help', 'repo', 'list'] },
  { name: 'version', argv: ['--version'] },
  { name: 'config-path', argv: ['config', 'path'] },
  { name: 'remote-list', argv: ['remote', 'list'] },
  { name: 'remote-show', argv: ['remote', 'show', 'gh-main'] },
  {
    name: 'remote-add',
    argv: [
      'remote',
      'add',
      '--name',
      'gh-new',
      '--host',
      'github',
      '--account',
      'zhu181',
      '--token-env',
      'GITHUB_TOKEN',
      '--default',
    ],
    writesConfig: true,
  },
  { name: 'remote-remove', argv: ['remote', 'remove', 'gl-main'], writesConfig: true },
  { name: 'remote-set-default', argv: ['remote', 'set-default', 'gh-main'], writesConfig: true },
  { name: 'remote-check', argv: ['remote', 'check', 'gh-main'] },
  { name: 'remote-rate-limit', argv: ['remote', 'rate-limit', 'gh-main'] },
  { name: 'capabilities', argv: ['capabilities'] },
  { name: 'capabilities-repo', argv: ['capabilities', '--repo', 'zhu181/git-remote-bridge'] },
  { name: 'repo-list', argv: ['repo', 'list'] },
  { name: 'repo-view', argv: ['repo', 'view', 'zhu181/git-remote-bridge'] },
  {
    name: 'repo-create',
    argv: [
      'repo',
      'create',
      '--name',
      'demo',
      '--owner',
      'zhu181',
      '--description',
      'A demo repository',
    ],
  },
  {
    name: 'repo-update',
    argv: ['repo', 'update', 'zhu181/git-remote-bridge', '--description', 'A new description'],
  },
  { name: 'repo-archive', argv: ['repo', 'archive', 'zhu181/git-remote-bridge'] },
  { name: 'repo-unarchive', argv: ['repo', 'unarchive', 'zhu181/git-remote-bridge'] },
  { name: 'repo-delete', argv: ['repo', 'delete', 'zhu181/git-remote-bridge', '--yes'] },
  { name: 'pull-request-list', argv: ['pull-request', 'list', 'zhu181/git-remote-bridge'] },
  { name: 'pull-request-view', argv: ['pull-request', 'view', 'zhu181/git-remote-bridge', '12'] },
  {
    name: 'pull-request-create',
    argv: [
      'pull-request',
      'create',
      'zhu181/git-remote-bridge',
      '--title',
      'Add the CLI',
      '--head',
      'feature/cli',
      '--base',
      'main',
    ],
  },
  {
    name: 'pull-request-update',
    argv: ['pull-request', 'update', 'zhu181/git-remote-bridge', '12', '--title', 'A new title'],
  },
  { name: 'pull-request-close', argv: ['pull-request', 'close', 'zhu181/git-remote-bridge', '12'] },
  {
    name: 'pull-request-reopen',
    argv: ['pull-request', 'reopen', 'zhu181/git-remote-bridge', '12'],
  },
  {
    name: 'pull-request-merge',
    argv: [
      'pull-request',
      'merge',
      'zhu181/git-remote-bridge',
      '12',
      '--method',
      'squash',
      '--yes',
    ],
  },
  {
    name: 'pull-request-reviewers',
    argv: ['pull-request', 'reviewers', 'zhu181/git-remote-bridge', '12', '--reviewer', 'zhu181'],
  },
  { name: 'issue-list', argv: ['issue', 'list', 'zhu181/git-remote-bridge'] },
  { name: 'issue-view', argv: ['issue', 'view', 'zhu181/git-remote-bridge', '7'] },
  {
    name: 'issue-create',
    argv: ['issue', 'create', 'zhu181/git-remote-bridge', '--title', 'A bug'],
  },
  {
    name: 'issue-update',
    argv: ['issue', 'update', 'zhu181/git-remote-bridge', '7', '--title', 'Another title'],
  },
  { name: 'issue-close', argv: ['issue', 'close', 'zhu181/git-remote-bridge', '7'] },
  { name: 'issue-reopen', argv: ['issue', 'reopen', 'zhu181/git-remote-bridge', '7'] },
  { name: 'issue-lock', argv: ['issue', 'lock', 'zhu181/git-remote-bridge', '7'] },
  {
    name: 'issue-transfer',
    argv: ['issue', 'transfer', 'zhu181/git-remote-bridge', '7', '--to', 'zhu181/other-repo'],
  },
  { name: 'comment-list', argv: ['comment', 'list', 'zhu181/git-remote-bridge', '7'] },
  { name: 'comment-view', argv: ['comment', 'view', 'zhu181/git-remote-bridge', 'C_1'] },
  {
    name: 'comment-create',
    argv: ['comment', 'create', 'zhu181/git-remote-bridge', '7', '--body', 'A comment'],
  },
  {
    name: 'comment-update',
    argv: ['comment', 'update', 'zhu181/git-remote-bridge', 'C_1', '--body', 'A new comment'],
  },
  {
    name: 'comment-delete',
    argv: ['comment', 'delete', 'zhu181/git-remote-bridge', 'C_1', '--yes'],
  },
  { name: 'label-list', argv: ['label', 'list', 'zhu181/git-remote-bridge'] },
  { name: 'label-view', argv: ['label', 'view', 'zhu181/git-remote-bridge', 'bug'] },
  {
    name: 'label-create',
    argv: ['label', 'create', 'zhu181/git-remote-bridge', '--name', 'bug', '--color', '#d73a4a'],
  },
  {
    // amendment 42 — --default reaches the provider, GitHub's labels.create sends it
    name: 'label-create-default',
    argv: [
      'label',
      'create',
      'zhu181/git-remote-bridge',
      '--name',
      'bug',
      '--color',
      '#d73a4a',
      '--default',
    ],
  },
  {
    name: 'label-update',
    argv: ['label', 'update', 'zhu181/git-remote-bridge', 'bug', '--description', 'A new text'],
  },
  { name: 'label-delete', argv: ['label', 'delete', 'zhu181/git-remote-bridge', 'bug', '--yes'] },
];

for (const testCase of cases) {
  test(`grb ${testCase.argv.join(' ')}`, async () => {
    const deps = {
      config,
      remote,
      provider: fakeProvider(),
      env,
      configPath: testCase.writesConfig === true ? configPath : defaultConfigPath,
    };

    const human = await run(testCase.argv, deps);
    assert.equal(human.code, 0, human.stderr);
    assertGolden(testCase.name, human.stdout);

    const json = await run([...testCase.argv, '--json'], deps);
    assert.equal(json.code, 0, json.stderr);
    assertGolden(`${testCase.name}-json`, json.stdout);
  });
}
