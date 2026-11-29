import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as core from '@git-remote-bridge/core';
import {
  AmbiguousRemoteError,
  ConfigInvalidError,
  createBridge,
  CredentialNotFoundError,
  RemoteNotFoundError,
  type Bridge,
  type Provider,
  type PullRequest,
  type Repo,
  type ResolvedRemote,
} from '@git-remote-bridge/sdk';

import { configPath } from './support/example-env.js';

/** An environment without a config file and without a token. */
const emptyEnv = { HOME: '/nonexistent-home', USERPROFILE: '/nonexistent-home' };

test('the bridge exposes the remote and the provider — nothing else (spec 03 §8.3)', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    env: { GITHUB_TOKEN: 'a-token' },
  });

  assert.deepEqual(Object.keys(bridge).sort(), ['provider', 'remote']);

  const remote: ResolvedRemote = bridge.remote;
  assert.equal(remote.name, 'gh-main');
  assert.equal(remote.host, 'github');
  assert.equal(remote.account, 'zhu181');
  assert.deepEqual(remote.credential, { host: 'github', token: 'a-token', kind: 'pat' });
  assert.equal(remote.apiBaseUrl, 'https://api.github.com');

  const provider: Provider = bridge.provider;
  assert.equal(provider.host, 'github');
  assert.equal(provider.remote, 'gh-main');
  assert.equal(typeof provider.repos.get, 'function');
  assert.equal(typeof provider.pullRequests.list, 'function');
});

test('the bridge is typed as the Bridge of spec 03 §8.3', () => {
  const bridge: Bridge = createBridge({
    configPath,
    remote: 'gh-main',
    env: { GITHUB_TOKEN: 'a-token' },
  });
  assert.equal(typeof bridge.provider.repos.get, 'function');
});

test('without a remote the config default remote is used (spec 03 §8.3)', () => {
  const bridge = createBridge({ configPath, env: { GITHUB_TOKEN: 'a-token' } });
  assert.equal(bridge.remote.name, 'gh-main');
});

test('a remote can be selected by host and account (spec 03 §8.3)', () => {
  const bridge = createBridge({
    configPath,
    host: 'gitlab',
    account: 'acme',
    env: { GITLAB_TOKEN: 'a-token' },
  });
  assert.equal(bridge.remote.name, 'gl-main');
  assert.equal(bridge.remote.host, 'gitlab');
  assert.equal(bridge.remote.apiBaseUrl, 'https://gitlab.com');
});

test('an ad-hoc remote needs no config file at all (spec 03 §8.3)', () => {
  const bridge = createBridge({
    host: 'github',
    account: 'zhu181',
    tokenEnv: 'GITHUB_TOKEN',
    env: { ...emptyEnv, GITHUB_TOKEN: 'a-token' },
  });

  assert.equal(bridge.remote.host, 'github');
  assert.equal(bridge.remote.account, 'zhu181');
  assert.equal(bridge.remote.credential.token, 'a-token');
  assert.equal(bridge.provider.host, 'github');
});

test('a per-call token wins over the environment (spec 03 §7.1)', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    token: 'per-call-token',
    env: { GITHUB_TOKEN: 'env-token' },
  });
  assert.equal(bridge.remote.credential.token, 'per-call-token');
});

test('a per-call token variable wins over the configured one (spec 03 §7.1)', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    tokenEnv: 'OTHER_TOKEN',
    env: { OTHER_TOKEN: 'other-token', GITHUB_TOKEN: 'env-token' },
  });
  assert.equal(bridge.remote.credential.token, 'other-token');
});

test('a per-call token kind wins over the configured one (spec 03 §7.1)', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    tokenKind: 'oauth',
    env: { GITHUB_TOKEN: 'a-token' },
  });
  assert.equal(bridge.remote.credential.kind, 'oauth');
});

test('a per-call base URL wins over the configured one (spec 03 §7.1)', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    apiBaseUrl: 'https://github.example.com/api',
    env: { GITHUB_TOKEN: 'a-token' },
  });
  assert.equal(bridge.remote.apiBaseUrl, 'https://github.example.com/api');
});

test('an unknown remote is a RemoteNotFoundError (spec 09 §3.20)', () => {
  assert.throws(
    () => createBridge({ configPath, remote: 'nope', env: { GITHUB_TOKEN: 'a-token' } }),
    (err: unknown) => {
      assert.ok(err instanceof RemoteNotFoundError);
      return true;
    },
  );
});

test('a remote together with a host is a ConfigInvalidError (spec 03 §8.1)', () => {
  assert.throws(
    () =>
      createBridge({
        configPath,
        remote: 'gh-main',
        host: 'github',
        env: { GITHUB_TOKEN: 'a-token' },
      }),
    (err: unknown) => {
      assert.ok(err instanceof ConfigInvalidError);
      return true;
    },
  );
});

test('an ambiguous selection is an AmbiguousRemoteError (spec 03 §8.1)', () => {
  assert.throws(
    () =>
      createBridge({
        config: {
          version: 1,
          remotes: {
            'gh-main': { host: 'github', account: 'zhu181', tokenEnv: 'GITHUB_TOKEN' },
            'gh-other': { host: 'github', account: 'acme', tokenEnv: 'GITHUB_TOKEN' },
          },
        },
        env: { GITHUB_TOKEN: 'a-token' },
      }),
    (err: unknown) => {
      assert.ok(err instanceof AmbiguousRemoteError);
      return true;
    },
  );
});

test('a missing credential is a CredentialNotFoundError (spec 03 §6.2)', () => {
  assert.throws(
    () =>
      createBridge({
        configPath,
        remote: 'gh-main',
        tokenEnv: 'A_TOKEN_THAT_IS_NOT_SET',
        env: { GITHUB_TOKEN: 'a-token' },
      }),
    (err: unknown) => {
      assert.ok(err instanceof CredentialNotFoundError);
      return true;
    },
  );
});

test('the SDK re-exports the error classes of core (spec 09)', () => {
  assert.equal(RemoteNotFoundError, core.RemoteNotFoundError);
  assert.equal(AmbiguousRemoteError, core.AmbiguousRemoteError);
  assert.equal(ConfigInvalidError, core.ConfigInvalidError);
  assert.equal(CredentialNotFoundError, core.CredentialNotFoundError);
  assert.equal(core.isBridgeError(new RemoteNotFoundError('x')), true);
});

test('the SDK re-exports the canonical types — spec 02 and 04', () => {
  const bridge = createBridge({
    configPath,
    remote: 'gh-main',
    env: { GITHUB_TOKEN: 'a-token' },
  });

  // The canonical types are the SDK's own: a `Repo` and a `PullRequest` of the SDK are the
  // canonical ones of `core`.
  const repo: Repo | undefined = undefined;
  const pr: PullRequest | undefined = undefined;
  assert.equal(repo, undefined);
  assert.equal(pr, undefined);
  assert.equal(bridge.provider.host, 'github');
});
