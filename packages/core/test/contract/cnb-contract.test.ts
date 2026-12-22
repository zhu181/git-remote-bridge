/**
 * CNB host conformance — host-expansion slice S9 and spec chapter 07 §7.5.
 *
 * Registers the CNB adapter factory explicitly so this file owns its host focus. The shared
 * provider contract runs unchanged; the host-specific capability cases below exercise the rows
 * whose preflight/degradation wording is CNB-specific.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { capabilitiesFor, registerAdapter, type Provider } from '../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { cnbAdapterFactory } from '../../src/adapters/cnb/index.js';
import {
  assertDegradeDescriptor,
  expectRawEnvelope,
  runCapabilityContract,
  type CapabilityContractCase,
  type CapabilityStep,
} from './capability-contract.js';
import { runProviderContract } from './provider-contract.js';
import { buildScenarioHarness, REPOSITORY } from '../support/harness.js';
import { issueNumberFor } from '../support/mapping.js';

registerAdapter('cnb', cnbAdapterFactory);

const providerForScenario = async (scenario: string): Promise<Provider> =>
  buildScenarioHarness('cnb', scenario).provider;

runProviderContract({ host: 'cnb', provider: providerForScenario });

const ISSUE = issueNumberFor('cnb', 42);

const degradeNote: CapabilityStep = ({ descriptor }) => {
  assertDegradeDescriptor(descriptor);
};

const CNB_CAPABILITY_CASES: readonly CapabilityContractCase[] = [
  {
    capability: 'pullRequests.draft',
    preflight: async ({ provider }) => {
      await provider.pullRequests.create(REPOSITORY, {
        title: 'Draft pull request',
        sourceRef: 'feature/draft',
        isDraft: true,
      });
    },
  },
  {
    capability: 'pullRequests.setTargetBranch',
    preflight: async ({ provider }) => {
      await provider.pullRequests.update(REPOSITORY, 41, { targetRef: 'release' });
    },
  },
  {
    capability: 'issues.lock',
    preflight: async ({ provider }) => {
      await provider.issues.lock(REPOSITORY, ISSUE, true);
    },
  },
  {
    capability: 'issues.transfer',
    preflight: async ({ provider }) => {
      await provider.issues.transfer(REPOSITORY, ISSUE, 'octo-org/other-project');
    },
  },
  {
    capability: 'comments.delete',
    preflight: async ({ provider }) => {
      await provider.comments.delete(REPOSITORY, '7001');
    },
  },
  {
    capability: 'comments.internal',
    preflight: async ({ provider }) => {
      await provider.comments.create(
        REPOSITORY,
        { kind: 'issue', number: ISSUE },
        { body: 'Members only', isInternal: true },
      );
    },
  },
  {
    capability: 'repos.readme',
    preflight: async ({ provider }) => {
      await provider.repos.readme(REPOSITORY);
    },
  },
  {
    capability: 'repos.internalVisibility',
    preflight: async ({ provider }) => {
      await provider.repos.create({ name: 'internal-repo', visibility: 'internal' });
    },
  },
  {
    capability: 'labels.default',
    scenario: 'label.create.ok',
    positive: async ({ provider }) => {
      const label = await provider.labels.create(REPOSITORY, {
        name: 'fixture-label',
        color: '1d76db',
        description: 'Created from fixture',
        default: true,
      });
      assert.equal(label.default, false);
      assert.equal(label.name, 'fixture-label');
    },
    degrade: degradeNote,
  },
  {
    capability: 'comments.replies',
    scenario: 'comment.create.ok',
    positive: async ({ provider }) => {
      const comment = await provider.comments.create(
        REPOSITORY,
        { kind: 'issue', number: ISSUE },
        { body: 'Top-level fallback', inReplyToId: '7001' },
      );
      assert.equal(comment.inReplyToId, null);
    },
    degrade: degradeNote,
  },
  {
    capability: 'issues.priority',
    name: 'issues.priority (raw-only)',
    rawOnly: {
      scenario: 'issue.get.ok',
      step: async ({ provider }) => {
        const issue = await provider.issues.get(REPOSITORY, ISSUE);
        expectRawEnvelope('cnb', issue.raw);
        assert.ok(
          issue.raw !== undefined && 'priority' in (issue.raw.payload as Record<string, unknown>),
          'CNB priority must stay in the raw payload',
        );
      },
    },
  },
];

runCapabilityContract({ host: 'cnb' }, CNB_CAPABILITY_CASES);

describe('the CNB host descriptor', () => {
  it('is registered and exposes the static CNB capability table', () => {
    assert.equal(cnbAdapterFactory.host, 'cnb');
    assert.equal(cnbAdapterFactory.capabilities(), capabilitiesFor('cnb'));
  });
});
