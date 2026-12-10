/**
 * The provider contract tests — spec chapter 06 §9.2.
 *
 * The suite runs twice: once for the GitHub adapter, once for the GitLab adapter. Both runs use
 * the identical scenario ids and the identical expectations, so the contract is proven per host
 * and the parity of the two hosts is proven by construction.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { existsSync } from 'node:fs';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HostId, Provider } from '../../src/index.js';

import { CONTRACT_HOSTS, runProviderContract, type ContractHarness } from './provider-contract.js';
import { CONTRACT_SCENARIOS } from './contract-expectations.js';
import { fixturePath, loadFixtureFile } from '../support/fixture-loader.js';
import { providerFor } from '../support/harness.js';

const harnessFor = (host: HostId): ContractHarness => ({
  host,
  provider: async (scenario: string): Promise<Provider> => providerFor(host, scenario),
});

describe('the provider contract suite', () => {
  it('records every contract scenario for both hosts', () => {
    for (const scenario of CONTRACT_SCENARIOS) {
      for (const host of CONTRACT_HOSTS) {
        const path = fixturePath(host, scenario);
        assert.ok(existsSync(path), `no fixture is recorded for ${scenario} on ${host}`);
        assert.equal(loadFixtureFile(path).host, host);
      }
    }
  });
});

runProviderContract(harnessFor('github'));
runProviderContract(harnessFor('gitlab'));
