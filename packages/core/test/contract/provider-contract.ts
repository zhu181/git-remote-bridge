/**
 * The provider contract — spec chapter 06 §9.2 and chapter 07 §7.5.
 *
 * `runProviderContract` runs the same suite against every host: the scenario ids are identical,
 * the expectations of `contract-expectations.ts` are shared, and the behaviours the contract fixes
 * (the canonical page shape, the opaque cursor, the cross-host cursor rejection, the error
 * normalisation and the retry budget of the transport) are asserted the same way for every host.
 *
 * The capability-aware layer of `capability-contract.ts` then chooses each capability row's
 * assertion from `capabilitiesFor(host)` instead of host names: supported rows get positive
 * fixtures, P·d rows succeed with a documented degradation assertion, and P·e/U rows reject
 * preflight before any HTTP request.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  HOST_IDS,
  REPOSITORY_FEATURE_SPECS,
  capabilitiesFor,
  type HostId,
  type Provider,
} from '../../src/index.js';

import {
  CONTRACT_EXPECTATIONS,
  CONTRACT_REPOSITORY,
  CONTRACT_SCENARIOS,
  expectIssue,
  unsupportedCommentParentForHost,
  type ContractExpectation,
  type HostName,
} from './contract-expectations.js';
import {
  assertDegradeDescriptor,
  expectRawEnvelope,
  expectRepositoryFeatureDetection,
  runCapabilityContract,
  type CapabilityContractCase,
  type CapabilityStep,
} from './capability-contract.js';
import { buildScenarioHarness, REPOSITORY } from '../support/harness.js';
import { issueNumberFor } from '../support/mapping.js';
import {
  scenarioAppliesToHost,
  scenarioInapplicability,
} from '../support/scenario-applicability.js';

export { CONTRACT_EXPECTATIONS, CONTRACT_REPOSITORY, CONTRACT_SCENARIOS };

/** The harness a host of the contract suite runs the suite with. */
export interface ContractHarness {
  /** The host whose adapter the contract runs against. */
  host: HostId;
  /** The provider of a recorded scenario — built from the fixture of the same scenario id. */
  provider(scenario: string): Promise<Provider>;
}

/** Every Host ID runs the contract once its S5–S9 adapter and fixtures land. */
const HOSTS: readonly HostName[] = HOST_IDS;

const otherHostOf = (host: HostName): HostName => (host === 'github' ? 'gitlab' : 'github');

/** The local repository every scenario of the corpus records. */
const REPO = REPOSITORY;

function expectationStep(scenario: string): CapabilityStep {
  const expectation: ContractExpectation | undefined = CONTRACT_EXPECTATIONS[scenario];
  assert.ok(expectation, `an expectation is missing for the scenario ${scenario}`);
  return async ({ host, provider }) => {
    await expectation({ host, provider });
  };
}

const assertIssueCreateDegrade: CapabilityStep = ({ host, descriptor }) => {
  assertDegradeDescriptor(descriptor);
  assert.ok(
    /warn|drop/i.test(descriptor.note ?? ''),
    `${host} must document the dropped inputs and warning in the capability note`,
  );
  assert.ok(
    (descriptor.unrepresentableFields ?? []).length > 0,
    `${host} must document the canonical fields lost by the degraded capability`,
  );
};

/**
 * The capability-aware cases shared by every host.
 *
 * Host slices can pass additional cases to `runCapabilityContract` for operations that are not
 * in the universal scenario set; this table covers the operations the shared contract exercises
 * plus the raw-only and P·d cases.
 */
export const CAPABILITY_CONTRACT_CASES: readonly CapabilityContractCase[] = [
  {
    capability: 'issues.get',
    scenario: 'issue.get.ok',
    positive: expectationStep('issue.get.ok'),
    preflight: async ({ host, provider }) => {
      await provider.issues.get(REPO, issueNumberFor(host, 42));
    },
  },
  {
    capability: 'comments.list',
    scenario: 'comment.list.page1',
    positive: expectationStep('comment.list.page1'),
    preflight: async ({ host, provider }) => {
      await provider.comments.list(REPO, unsupportedCommentParentForHost(host));
    },
    supportedPortion: {
      scenario: 'comment.list.page1',
      positive: expectationStep('comment.list.page1'),
    },
  },
  {
    capability: 'labels.list',
    scenario: 'label.list.ok',
    positive: expectationStep('label.list.ok'),
    preflight: async ({ provider }) => {
      await provider.labels.list(REPO);
    },
  },
  {
    capability: 'issues.create',
    scenario: 'issue.create.ok',
    positive: async ({ host, provider }) => {
      const issue = await provider.issues.create(REPO, {
        title: 'Fixture issue created',
        body: 'Created from the recorded fixture.',
      });
      expectIssue(host, issue);
    },
    degrade: assertIssueCreateDegrade,
    preflight: async ({ provider }) => {
      await provider.issues.create(REPO, {
        title: 'Fixture issue created',
        body: 'Created from the recorded fixture.',
      });
    },
  },
  {
    name: 'pullRequests.mergeQueue (raw-only)',
    capability: 'pullRequests.mergeQueue',
    appliesTo: (host) =>
      capabilitiesFor(host).features['pullRequests.mergeQueue'].support !== 'supported',
    rawOnly: {
      scenario: 'repository.get.ok',
      step: async ({ host, provider }) => {
        const repo = await provider.repos.get(REPO);
        expectRawEnvelope(host, repo.raw);
        assert.equal(
          (provider.pullRequests as unknown as Record<string, unknown>)['mergeQueue'],
          undefined,
          'mergeQueue must not be a canonical Provider operation',
        );
      },
    },
  },
];

/** Unique scenario ids referenced by the capability-aware contract cases. */
export const CONTRACT_CAPABILITY_SCENARIOS: readonly string[] = [
  ...new Set(
    CAPABILITY_CONTRACT_CASES.flatMap((contractCase) => {
      const scenarios: string[] = [];
      if (contractCase.scenario !== undefined) scenarios.push(contractCase.scenario);
      if (contractCase.rawOnly !== undefined) scenarios.push(contractCase.rawOnly.scenario);
      const portions =
        contractCase.supportedPortion === undefined
          ? []
          : Array.isArray(contractCase.supportedPortion)
            ? contractCase.supportedPortion
            : [contractCase.supportedPortion];
      for (const portion of portions) scenarios.push(portion.scenario);
      return scenarios;
    }),
  ),
];

/**
 * Run the provider contract of one host.
 *
 * `packages/core/test/contract/provider-contract.test.ts` registers this suite once per host
 * whose adapter is registered; the capability-aware cases run inside the same describe block.
 */
export function runProviderContract(h: ContractHarness): void {
  describe(`the provider contract of ${h.host}`, () => {
    for (const scenario of CONTRACT_SCENARIOS) {
      if (!scenarioAppliesToHost(h.host, scenario)) {
        const reason = scenarioInapplicability(h.host, scenario) ?? 'unsupported-capability';
        it(`skips the canonical expectations of ${scenario}`, { skip: reason }, () => {});
        continue;
      }
      it(`fulfils the canonical expectations of ${scenario}`, async () => {
        const expectation = CONTRACT_EXPECTATIONS[scenario];
        assert.ok(expectation, `an expectation is missing for the scenario ${scenario}`);

        // The scenario's provider comes from the fixture, so the assertion covers exactly the
        // recorded exchange of that scenario on that host.
        const { provider } = buildScenarioHarness(h.host, scenario);
        await expectation({ host: h.host, provider });
      });
    }

    runCapabilityContract(h, CAPABILITY_CONTRACT_CASES);

    it('exposes the recorded payload through the raw escape hatch', async () => {
      const { provider } = buildScenarioHarness(h.host, 'repository.get.ok', { includeRaw: true });
      const repo = await provider.repos.get(REPO);
      expectRawEnvelope(h.host, repo.raw);
    });

    it('resolves repository feature flags from the repository GET fixtures', async () => {
      const rule = REPOSITORY_FEATURE_SPECS[h.host].features.issues;
      if (rule.kind === 'flag') {
        await expectRepositoryFeatureDetection(h.host, 'repository.get.ok', true);
        await expectRepositoryFeatureDetection(h.host, 'repository.get.issues-disabled', false);
      } else {
        await expectRepositoryFeatureDetection(h.host, 'repository.get.ok', rule.value);
      }
    });

    it('returns the next page from the cursor of the first page', async () => {
      const first = buildScenarioHarness(h.host, 'pull-request.list.page1');
      const page1 = await first.provider.pullRequests.list(REPO, { state: 'open', limit: 2 });

      assert.ok(
        page1.cursor !== undefined && page1.cursor !== null,
        'a first page must carry a cursor',
      );
      // The cursor is opaque: it is not a page number and it does not leak its own query.
      assert.notEqual(page1.cursor, '2');
      assert.ok(!page1.cursor.includes('page='), 'the cursor must not leak the page query');

      const second = buildScenarioHarness(h.host, 'pull-request.list.page2');
      const page2 = await second.provider.pullRequests.list(REPO, {
        state: 'open',
        limit: 2,
        ...(page1.cursor === undefined ? {} : { cursor: page1.cursor }),
      });

      assert.equal(second.calls.length, 1, 'the second page must be one recorded request');
      assert.ok(page2.items.length > 0, 'the recorded page 2 must carry items');

      const firstNumbers = new Set(page1.items.map((item) => item.number));
      for (const item of page2.items) {
        assert.ok(
          !firstNumbers.has(item.number),
          'a pull request may not appear on both pages of the cursor',
        );
      }
    });

    it('formats the cursor as grb_<base64url-json>', async () => {
      const { provider } = buildScenarioHarness(h.host, 'pull-request.list.page1');
      const page = await provider.pullRequests.list(REPO, { state: 'open', limit: 2 });
      const cursor = page.cursor ?? '';

      assert.ok(cursor.startsWith('grb_'), 'a cursor starts with the grb_ prefix');
      const payload = cursor.slice('grb_'.length);
      assert.ok(!payload.includes('=') && !payload.includes('+') && !payload.includes('/'));
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
      assert.equal(typeof decoded, 'object', 'the cursor payload is a JSON object');
    });

    it('rejects a cursor recorded on the other host', async () => {
      const own = buildScenarioHarness(h.host, 'pull-request.list.page1');
      const page = await own.provider.pullRequests.list(REPO, { state: 'open', limit: 2 });
      assert.ok(
        page.cursor !== undefined && page.cursor !== null,
        'the first page must carry a cursor',
      );

      // The cursor of one host is never valid for another — chapter 06 §9.3.
      const other = buildScenarioHarness(otherHostOf(h.host), 'pull-request.list.page1');
      await assert.rejects(
        () =>
          other.provider.pullRequests.list(REPO, {
            state: 'open',
            limit: 2,
            ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
          }),
        (error: unknown) => {
          const invalid = error as { code?: string; message?: string };
          assert.equal(invalid.code, 'invalid_input');
          assert.match(invalid.message ?? '', /cursor/i);
          return true;
        },
      );
      assert.equal(other.calls.length, 0, 'a foreign cursor must never reach the host');
    });

    it('does not retry an auth failure', async () => {
      const { provider, calls } = buildScenarioHarness(h.host, 'errors.401');
      await assert.rejects(
        () => provider.repos.get(REPO),
        (error: unknown) => {
          assert.equal((error as { code?: string }).code, 'auth_failed');
          return true;
        },
      );
      assert.equal(calls.length, 1, 'a 401 is attempted exactly once');
    });

    it('fails a server error after the retry budget of the transport is exhausted', async () => {
      const { provider, calls } = buildScenarioHarness(h.host, 'errors.500');
      await assert.rejects(
        () => provider.repos.get(REPO),
        (error: unknown) => {
          assert.equal((error as { code?: string }).code, 'host_unavailable');
          return true;
        },
      );
      assert.ok(calls.length > 1, 'a 500 is retried until the budget is exhausted');
    });
  });
}

/** The hosts the contract suite runs against — all eight Host IDs. */
export const CONTRACT_HOSTS = HOSTS;
