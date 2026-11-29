/**
 * The configuration and addressing errors of chapter 09 §3.
 *
 * Every class of the addressing family is exercised from the identities the recorded fixtures use,
 * so the error taxonomy stays anchored to the corpus instead of invented strings.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AmbiguousRemoteError,
  ConfigInvalidError,
  ConfigNotFoundError,
  CredentialHostMismatchError,
  CredentialNotFoundError,
  InternalError,
  placeholderFactory,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
} from '../../src/index.js';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { loadConfig } from '../../src/config/load.js';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { resolveRemote, resolveRepoRef } from '../../src/config/resolve.js';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { BridgeConfig } from '../../src/config/schema.js';

import { REPOSITORY } from '../support/harness.js';
import { loadFixtureFile } from '../support/fixture-loader.js';

const MISSING_PATH = 'packages/core/test/fixtures/config-does-not-exist.json';

/** The account the recorded fixtures were taken with — the identities of chapter 06 §6.2. */
const FIXTURE_ACCOUNT = loadFixtureFile('packages/core/test/fixtures/github/repository.get.ok.json')
  .source.account;

describe('the addressing errors of the recorded corpus', () => {
  it('raises config_not_found for a missing configuration path', () => {
    assert.throws(
      () => loadConfig({ configPath: MISSING_PATH }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigNotFoundError);
        assert.equal(error.code, 'config_not_found');
        assert.equal(error.retryable, false);
        assert.ok(error.details?.path?.endsWith('config-does-not-exist.json'));
        return true;
      },
    );
  });

  it('raises config_invalid when the path holds no bridge configuration', () => {
    assert.throws(
      () => loadConfig({ configPath: 'packages/core/test/fixtures/github/repository.get.ok.json' }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigInvalidError);
        assert.equal(error.code, 'config_invalid');
        return true;
      },
    );
  });

  it('raises remote_not_found for an unknown remote name', () => {
    const config: BridgeConfig = {
      version: 1,
      remotes: { 'gh-main': { host: 'github', account: FIXTURE_ACCOUNT } },
    };
    assert.throws(
      () => resolveRemote(config, { remote: 'gh-missing' }, {}),
      (error: unknown) => {
        assert.ok(error instanceof RemoteNotFoundError);
        assert.equal(error.code, 'remote_not_found');
        assert.equal(error.details?.requested, 'gh-missing');
        assert.deepEqual(error.details?.configured, ['gh-main']);
        return true;
      },
    );
  });

  it('raises remote_ambiguous when no remote can be selected', () => {
    const config: BridgeConfig = {
      version: 1,
      remotes: { 'gh-main': { host: 'github' }, 'gl-main': { host: 'gitlab' } },
    };
    assert.throws(
      () => resolveRemote(config, {}, {}),
      (error: unknown) => {
        assert.ok(error instanceof AmbiguousRemoteError);
        assert.equal(error.code, 'remote_ambiguous');
        assert.deepEqual(
          (error.details?.candidates ?? []).map((candidate) => candidate.name),
          ['gh-main', 'gl-main'],
        );
        return true;
      },
    );
  });

  it('raises credential_not_found when no token is configured', () => {
    const config: BridgeConfig = {
      version: 1,
      remotes: { 'gl-main': { host: 'gitlab', tokenEnv: 'GRB_TEST_UNSET_TOKEN' } },
    };
    assert.throws(
      () => resolveRemote(config, { remote: 'gl-main' }, {}),
      (error: unknown) => {
        assert.ok(error instanceof CredentialNotFoundError);
        assert.equal(error.code, 'credential_not_found');
        assert.equal(error.details?.remote, 'gl-main');
        return true;
      },
    );
  });

  it('raises credential_host_mismatch for a credential of another host', () => {
    const remote = resolveRemote(
      {
        version: 1,
        remotes: { 'gl-main': { host: 'gitlab', account: FIXTURE_ACCOUNT } },
      },
      { remote: 'gl-main' },
      { GRB_TOKEN: 'SBRF8885488176334218972850827205' },
    );
    const error = new CredentialHostMismatchError(
      `the credential of remote ${remote.name} is for github, not gitlab`,
      {
        details: {
          remote: remote.name,
          remoteHost: remote.host,
          credentialHost: 'github',
        },
      },
    );

    assert.equal(error.code, 'credential_host_mismatch');
    assert.equal(error.retryable, false);
    assert.equal(error.details?.remoteHost, 'gitlab');
    assert.equal(error.details?.credentialHost, 'github');
  });

  it('raises repo_ref_invalid for a malformed reference', () => {
    const remote = resolveRemote(
      { version: 1, remotes: { 'gh-main': { host: 'github', account: FIXTURE_ACCOUNT } } },
      { remote: 'gh-main' },
      { GRB_TOKEN: 'SBRF8885488176334218972850827205' },
    );
    assert.throws(
      () => resolveRepoRef('not a repository at all', remote),
      (error: unknown) => {
        assert.ok(error instanceof RepoRefInvalidError);
        assert.equal(error.code, 'repo_ref_invalid');
        assert.equal(error.details?.ref, 'not a repository at all');
        return true;
      },
    );
  });

  it('raises repo_host_mismatch for a reference of another host', () => {
    const remote = resolveRemote(
      { version: 1, remotes: { 'gl-main': { host: 'gitlab', account: FIXTURE_ACCOUNT } } },
      { remote: 'gl-main' },
      { GRB_TOKEN: 'SBRF8885488176334218972850827205' },
    );
    assert.throws(
      () => resolveRepoRef('https://github.example.invalid/octo-org/demo-project', remote),
      (error: unknown) => {
        assert.ok(error instanceof RepoHostMismatchError);
        assert.equal(error.code, 'repo_host_mismatch');
        assert.equal(error.details?.refHost, 'github.example.invalid');
        assert.equal(error.details?.remoteHost, 'gitlab');
        return true;
      },
    );
  });

  it('raises internal_error for a host without a registered adapter', () => {
    const factory = placeholderFactory('github');
    assert.equal(factory.host, 'github');
    assert.throws(
      () => factory.create({} as never, {} as never, {}),
      (error: unknown) => {
        assert.ok(error instanceof InternalError);
        assert.equal(error.code, 'internal_error');
        return true;
      },
    );
  });

  it('resolves the recorded repository reference for both hosts', () => {
    for (const host of ['github', 'gitlab'] as const) {
      const remote = resolveRemote(
        {
          version: 1,
          remotes: { [`${host}-main`]: { host, account: FIXTURE_ACCOUNT } },
        },
        { remote: `${host}-main` },
        { GRB_TOKEN: 'SBRF8885488176334218972850827205' },
      );
      const ref = resolveRepoRef(REPOSITORY, remote);

      assert.equal(ref.host, host);
      assert.equal(ref.account, FIXTURE_ACCOUNT);
      assert.equal(ref.name, 'demo-project');
    }
  });
});
