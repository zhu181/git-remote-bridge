/**
 * The GitLab pull-request adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError } from '../../../src/index.js';

import { buildScenarioChain, REPOSITORY } from '../../support/harness.js';

const PROJECT_PATH = '/projects/octo-org%2Fdemo-project';

describe('the GitLab pull-request adapter', () => {
  it('lists the recorded page with its request shape', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['pull-request.list.page1']);
    const page = await provider.pullRequests.list(REPOSITORY, { limit: 2 });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/merge_requests`);
    assert.deepEqual(calls[0]?.query, {
      per_page: 2,
      page: 1,
      state: 'all',
    });
    assert.equal(page.items.length, 2);
    assert.deepEqual(
      page.items.map((item) => item.number),
      [41, 42],
    );
    for (const item of page.items) {
      assert.equal(item.state, 'open');
      assert.equal(item.host, 'gitlab');
      assert.ok(Array.isArray(item.labels));
    }
    // The labels of a merge request are the project labels the host inlined.
    assert.equal(page.items[0]?.labels[0]?.color ?? null, null);
  });

  it('walks the recorded second page with the cursor of the first', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', [
      'pull-request.list.page1',
      'pull-request.list.page2',
    ]);
    const first = await provider.pullRequests.list(REPOSITORY, { limit: 2 });
    assert.ok(first.cursor !== undefined && first.cursor !== null);

    const second = await provider.pullRequests.list(REPOSITORY, {
      limit: 2,
      ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.path, `${PROJECT_PATH}/merge_requests`);
    assert.equal(second.items.length, 2);
    const firstNumbers = new Set(first.items.map((item) => item.number));
    for (const item of second.items) assert.ok(!firstNumbers.has(item.number));
  });

  it('maps the recorded merge request onto the canonical shape', async () => {
    const { provider } = buildScenarioChain('gitlab', ['pull-request.get.ok']);
    const pull = await provider.pullRequests.get(REPOSITORY, 41);

    assert.equal(pull.number, 41);
    assert.equal(pull.title, 'Add retry policy');
    assert.equal(pull.state, 'open');
    assert.equal(pull.sourceRef, 'feature/fixtures-41');
    assert.equal(pull.targetRef, 'main');
    assert.match(pull.sourceSha ?? '', /^[0-9a-f]{40,80}$/);
    assert.equal(pull.author.login, 'octo-user');
    assert.equal(pull.isDraft, false);
    assert.equal(
      pull.url,
      'https://gitlab.example.invalid/octo-org/demo-project/-/merge_requests/41',
    );
  });

  it('merges the recorded merge request in two requests', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['pull-request.merge.ok'], {
      allowDestructive: true,
    });
    const pull = await provider.pullRequests.merge(REPOSITORY, 41);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/merge_requests/41/merge`);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, `${PROJECT_PATH}/merge_requests/41`);
    assert.equal(pull.state, 'merged');
    assert.equal(pull.mergeCommitSha, 'c'.repeat(40));
  });

  it('refuses the merge without the opt-in', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['pull-request.merge.ok']);
    await assert.rejects(
      () => provider.pullRequests.merge(REPOSITORY, 41),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'pullRequests.merge');
        assert.equal(error.reason, 'disabled');
        assert.equal(error.scope, 'host');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildScenarioChain('gitlab', []);
    await assert.rejects(
      () => provider.pullRequests.list(REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'network_error');
        assert.equal((error as { details?: { code?: string } }).details?.code, 'ENOMATCH');
        return true;
      },
    );
  });
});
