/**
 * The no-network guarantee — spec chapter 06 §9 (every test replays a recorded exchange).
 *
 * The guard of `support/no-network.ts` is installed for this file: a test that reaches for the
 * network fails instead of hanging, and the recorded transport is the only transport in play.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { GitHubAdapter, GitLabAdapter } from '../../src/index.js';

import { assertNoNetworkGuard, installNoNetworkGuard } from '../support/no-network.js';
import { buildScenarioChain, REPOSITORY } from '../support/harness.js';

describe('the no-network guard', () => {
  let remove: () => void;

  before(() => {
    remove = installNoNetworkGuard();
  });

  after(() => {
    remove();
  });

  it('fails a call that reaches for the network', async () => {
    assertNoNetworkGuard();
    assert.throws(
      () => globalThis.fetch('https://github.example.invalid/octo-org/demo-project'),
      /the test suite must not use the network/,
    );
  });

  it('replays the recorded repository of both hosts without a socket', async () => {
    for (const host of ['github', 'gitlab'] as const) {
      const { provider } = buildScenarioChain(host, ['repository.get.ok']);
      const repo = await provider.repos.get(REPOSITORY);
      assert.equal(repo.host, host);
      assert.equal(repo.fullName, REPOSITORY);
    }
  });

  it('removes the guard again', () => {
    remove();
    try {
      assert.throws(() => assertNoNetworkGuard(), /the no-network guard is not installed/);
    } finally {
      remove = installNoNetworkGuard();
    }
  });

  it('keeps both adapters away from the guard', () => {
    // Neither adapter calls `fetch` itself: the transport does. This test only records that the
    // adapters stay constructible while the guard is in place.
    assert.equal(typeof GitHubAdapter, 'function');
    assert.equal(typeof GitLabAdapter, 'function');
    assertNoNetworkGuard();
  });
});
