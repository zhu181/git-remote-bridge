/**
 * The GitHub pull-request adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError } from '../../../src/index.js';

import {
  buildScenarioChain,
  buildScenarioHarness,
  exchangesFor,
  PULL_REQUEST_NUMBER,
  REPOSITORY,
} from '../../support/harness.js';

const PAGE_1_BODY = JSON.parse(
  exchangesFor('github', 'pull-request.list.page1')[0]?.body ?? 'null',
) as Array<{ number: number; title: string }>;

describe('the GitHub pull-request adapter', () => {
  it('lists the recorded page with its request shape', async () => {
    const { provider, calls } = buildScenarioChain('github', ['pull-request.list.page1']);
    const page = await provider.pullRequests.list(REPOSITORY, { state: 'open', limit: 2 });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project/pulls');
    assert.equal(page.items.length, PAGE_1_BODY.length);
    for (const pull of page.items) {
      assert.ok(Number.isInteger(pull.number));
      assert.ok(['open', 'closed', 'merged'].includes(pull.state));
      assert.ok(Array.isArray(pull.labels));
      assert.equal(pull.repo.host, 'github');
      assert.equal(pull.repo.fullName, REPOSITORY);
    }
    assert.deepEqual(
      page.items.map((pull) => pull.number),
      PAGE_1_BODY.map((dto) => dto.number),
    );
    assert.notEqual(page.cursor, undefined);
  });

  it('walks the page 2 recorded for the cursor of page 1', async () => {
    const { provider } = buildScenarioChain('github', [
      'pull-request.list.page1',
      'pull-request.list.page2',
    ]);
    const first = await provider.pullRequests.list(REPOSITORY, { state: 'open', limit: 2 });
    assert.notEqual(first.cursor, undefined);
    const second = await provider.pullRequests.list(REPOSITORY, {
      state: 'open',
      limit: 2,
      ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
    });

    const numbersOnPage1 = new Set(first.items.map((pull) => pull.number));
    for (const pull of second.items) {
      assert.equal(numbersOnPage1.has(pull.number), false, `#${pull.number} is on both pages`);
    }
  });

  it('gets the recorded pull request', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'pull-request.get.ok');
    const pull = await provider.pullRequests.get(REPOSITORY, PULL_REQUEST_NUMBER);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project/pulls/41');
    assert.equal(pull.number, PULL_REQUEST_NUMBER);
    assert.equal(pull.title, 'Add retry policy');
    assert.equal(pull.state, 'open');
    assert.equal(pull.author.login, 'octo-user');
    assert.equal(pull.sourceRef, 'feature/fixtures-41');
    assert.equal(pull.targetRef, 'main');
    assert.equal(pull.commentsCount, 2);
  });

  it('exposes the recorded payload through the raw escape hatch', async () => {
    const { provider } = buildScenarioChain('github', ['pull-request.list.page1'], {
      includeRaw: true,
    });
    const page = await provider.pullRequests.list(REPOSITORY, { state: 'open', limit: 2 });
    assert.deepEqual(page.items[0]?.raw?.payload, PAGE_1_BODY[0]);
  });

  it('merges the recorded pull request in two requests', async () => {
    const { provider, calls } = buildScenarioChain('github', ['pull-request.merge.ok'], {
      allowDestructive: true,
    });
    const pull = await provider.pullRequests.merge(REPOSITORY, PULL_REQUEST_NUMBER);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project/pulls/41/merge');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, '/repos/octo-org/demo-project/pulls/41');
    assert.equal(pull.number, PULL_REQUEST_NUMBER);
    assert.equal(pull.state, 'merged');
    assert.ok(pull.mergedAt !== null);
    assert.equal(pull.mergeCommitSha, 'c'.repeat(40));
  });

  it('refuses to merge a pull request without the destructive opt-in', async () => {
    const { provider } = buildScenarioChain('github', ['pull-request.merge.ok']);
    await assert.rejects(
      () => provider.pullRequests.merge(REPOSITORY, PULL_REQUEST_NUMBER),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'pullRequests.merge');
        assert.equal(error.reason, 'disabled');
        assert.equal(error.scope, 'host');
        return true;
      },
    );
  });
});
