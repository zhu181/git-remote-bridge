/**
 * The provider contract — spec chapter 06 §9.2.
 *
 * `runProviderContract` runs the same suite against every host: the scenario ids are identical,
 * the expectations of `contract-expectations.ts` are shared, and the behaviours the contract fixes
 * (the canonical page shape, the opaque cursor, the cross-host cursor rejection, the error
 * normalisation and the retry budget of the transport) are asserted the same way for both.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HostId, Provider } from '../../src/index.js';

import {
  CONTRACT_EXPECTATIONS,
  CONTRACT_REPOSITORY,
  CONTRACT_SCENARIOS,
  type HostName,
} from './contract-expectations.js';
import { buildScenarioHarness, REPOSITORY } from '../support/harness.js';

export { CONTRACT_EXPECTATIONS, CONTRACT_REPOSITORY, CONTRACT_SCENARIOS };

/** The harness a host of the contract suite runs the suite with. */
export interface ContractHarness {
  /** The host whose adapter the contract runs against. */
  host: HostId;
  /** The provider of a recorded scenario — built from the fixture of the same scenario id. */
  provider(scenario: string): Promise<Provider>;
}

const HOSTS: readonly HostName[] = ['github', 'gitlab'];

const otherHostOf = (host: HostName): HostName => (host === 'github' ? 'gitlab' : 'github');

/** The local repository every scenario of the corpus records. */
const REPO = REPOSITORY;

/**
 * Run the provider contract of one host.
 *
 * The suite is what `packages/core/test/contract/provider-contract.test.ts` executes twice: once
 * for the GitHub adapter, once for the GitLab adapter.
 */
export function runProviderContract(h: ContractHarness): void {
  // Type-level assertion: the harness must carry a Provider (kept as an expression for the type).
  h.provider;

  describe(`the provider contract of ${h.host}`, () => {
    for (const scenario of CONTRACT_SCENARIOS) {
      it(`fulfils the canonical expectations of ${scenario}`, async () => {
        const expectation = CONTRACT_EXPECTATIONS[scenario];
        assert.ok(expectation, `an expectation is missing for the scenario ${scenario}`);

        // The scenario's provider comes from the fixture, so the assertion covers exactly the
        // recorded exchange of that scenario on that host.
        const { provider } = buildScenarioHarness(h.host, scenario);
        await expectation({ host: h.host, provider });
      });
    }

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

/** The hosts the contract suite runs against. */
export const CONTRACT_HOSTS = HOSTS;
