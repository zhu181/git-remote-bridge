/**
 * The provider contract tests — spec chapter 06 §9.2 and chapter 07 §7.5.
 *
 * Every Host ID is in the contract host list. A host whose adapter/fixtures have not landed yet
 * (S4 runs before the S5–S9 adapter slices) is skipped explicitly rather than dropped from the
 * list; once its adapter is registered the same suite runs against it and the registration test
 * below turns from skipped to active.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { existsSync } from 'node:fs';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HostId, Provider } from '../../src/index.js';

import {
  CONTRACT_CAPABILITY_SCENARIOS,
  CONTRACT_HOSTS,
  runProviderContract,
  type ContractHarness,
} from './provider-contract.js';
import { CONTRACT_SCENARIOS } from './contract-expectations.js';
import { fixturePath, loadFixtureFile } from '../support/fixture-loader.js';
import { isHostAdapterAvailable, providerFor } from '../support/harness.js';
import { scenarioAppliesToHost } from '../support/scenario-applicability.js';

const harnessFor = (host: HostId): ContractHarness => ({
  host,
  provider: async (scenario: string): Promise<Provider> => providerFor(host, scenario),
});

const pendingReason = (host: HostId): string =>
  `the ${host} adapter/fixtures have not landed yet (S5–S9)`;

describe('the provider contract suite', () => {
  for (const host of CONTRACT_HOSTS) {
    const available = isHostAdapterAvailable(host);
    it(
      `registers an adapter for ${host}`,
      { skip: available ? false : pendingReason(host) },
      () => {
        assert.ok(isHostAdapterAvailable(host), `no adapter is registered for ${host}`);
      },
    );

    it(
      `records every applicable contract scenario for ${host}`,
      { skip: available ? false : pendingReason(host) },
      () => {
        const scenarios = [
          ...new Set([...CONTRACT_SCENARIOS, ...CONTRACT_CAPABILITY_SCENARIOS]),
        ].filter((scenario) => scenarioAppliesToHost(host, scenario));
        for (const scenario of scenarios) {
          const path = fixturePath(host, scenario);
          assert.ok(existsSync(path), `no fixture is recorded for ${scenario} on ${host}`);
          assert.equal(loadFixtureFile(path).host, host);
        }
      },
    );
  }
});

for (const host of CONTRACT_HOSTS) {
  if (isHostAdapterAvailable(host)) {
    runProviderContract(harnessFor(host));
  } else {
    describe(`the provider contract of ${host}`, () => {
      it(`${host} contract awaits adapter registration`, { skip: pendingReason(host) }, () => {});
    });
  }
}
