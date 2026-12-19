import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BridgeConfig, ResolvedRemote } from '@git-remote-bridge/core';

import { fakeProvider, run } from './support/harness.js';

const githubConfig: BridgeConfig = {
  version: 1,
  defaultRemote: 'gh-main',
  remotes: {
    'gh-main': { host: 'github', account: 'zhu181', tokenEnv: 'GITHUB_TOKEN' },
  },
};

const githubRemote: ResolvedRemote = {
  name: 'gh-main',
  host: 'github',
  account: 'zhu181',
  credential: { host: 'github', token: 'token', kind: 'pat' },
  apiBaseUrl: 'https://api.github.com',
  apiVersion: '',
};

const giteeConfig: BridgeConfig = {
  version: 1,
  defaultRemote: 'gt-main',
  remotes: {
    'gt-main': { host: 'gitee', account: 'acme', tokenEnv: 'GITEE_TOKEN' },
  },
};

const giteeRemote: ResolvedRemote = {
  name: 'gt-main',
  host: 'gitee',
  account: 'acme',
  credential: { host: 'gitee', token: 'token', kind: 'pat' },
  apiBaseUrl: 'https://gitee.com/api/v5',
  apiVersion: '',
};

test('the CLI prints a host-native string issue number from JSON output', async () => {
  const log = { calls: [] as string[] };
  const result = await run(['issue', 'view', 'zhu181/git-remote-bridge', 'I8ABC', '--json'], {
    config: giteeConfig,
    remote: giteeRemote,
    provider: fakeProvider({ host: 'gitee', log, issueNumber: 'I8ABC' }),
    env: { GITEE_TOKEN: 'token' },
  });

  assert.equal(result.code, 0, result.stderr);
  const body = JSON.parse(result.stdout) as { number: string; dueOn: unknown; isInternal: unknown };
  assert.equal(body.number, 'I8ABC');
  assert.equal(body.dueOn, null);
  assert.equal(body.isInternal, false);
  assert.deepEqual(log.calls, ['issues.get:zhu181/git-remote-bridge:I8ABC']);
});

test('the CLI canonicalizes numeric string issue selectors on numeric hosts', async () => {
  const log = { calls: [] as string[] };
  const result = await run(['issue', 'view', 'zhu181/git-remote-bridge', '42', '--json'], {
    config: githubConfig,
    remote: githubRemote,
    provider: fakeProvider({ log }),
    env: { GITHUB_TOKEN: 'token' },
  });

  assert.equal(result.code, 0, result.stderr);
  assert.ok(log.calls.includes('issues.get:zhu181/git-remote-bridge:42'));
  assert.ok(!log.calls.some((call) => call.endsWith(':"42"')));
});

test('the CLI rejects a non-numeric issue selector on GitHub before calling the provider', async () => {
  const log = { calls: [] as string[] };
  const result = await run(['issue', 'view', 'zhu181/git-remote-bridge', 'I8ABC'], {
    config: githubConfig,
    remote: githubRemote,
    provider: fakeProvider({ log }),
    env: { GITHUB_TOKEN: 'token' },
  });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /invalid issue number "I8ABC" for github/);
  assert.deepEqual(log.calls, []);
});

test('pull-request selectors remain numeric on every host', async () => {
  const log = { calls: [] as string[] };
  const result = await run(['pull-request', 'view', 'zhu181/git-remote-bridge', 'I8ABC'], {
    config: githubConfig,
    remote: githubRemote,
    provider: fakeProvider({ log }),
    env: { GITHUB_TOKEN: 'token' },
  });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /number must be a positive integer/);
  assert.deepEqual(log.calls, []);
});
