/**
 * The GitLab label adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { NetworkError, RateLimitError } from '../../../src/index.js';

import { bodyOf, buildScenarioChain, REPOSITORY } from '../../support/harness.js';

const PROJECT_PATH = '/projects/octo-org%2Fdemo-project';
const ITEM = { kind: 'issue', number: 42 } as const;

describe('the GitLab label adapter', () => {
  it('lists the recorded page with its request shape', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['label.list.ok']);
    const page = await provider.labels.list(REPOSITORY);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/labels`);
    assert.deepEqual(calls[0]?.query, { per_page: 100, page: 1 });
    assert.equal(page.items.length, 2);
    assert.deepEqual(
      page.items.map((item) => item.name),
      ['enhancement', 'bug'],
    );
    for (const label of page.items) {
      assert.match(label.color ?? '', /^[0-9a-f]{6}$/);
      assert.ok(typeof label.description === 'string');
    }
  });

  it('maps the recorded labels onto the canonical shape', async () => {
    const { provider } = buildScenarioChain('gitlab', ['label.list.ok']);
    const page = await provider.labels.list(REPOSITORY);
    const [enhancement] = page.items;

    assert.equal(enhancement?.name, 'enhancement');
    assert.equal(enhancement?.color, 'a2eeef');
    assert.equal(enhancement?.description, 'New capability');
    assert.equal(enhancement?.default, false);
  });

  it('creates a label from the recorded exchange', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['label.create.ok']);
    const label = await provider.labels.create(REPOSITORY, {
      name: 'fixture',
      color: 'c5def5',
      description: 'Created from the fixture',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/labels`);
    assert.deepEqual(bodyOf(calls[0]), {
      name: 'fixture',
      color: '#C5DEF5',
      description: 'Created from the fixture',
    });
    assert.equal(label.name, 'fixture');
    assert.equal(label.color, 'c5def5');
  });

  it('observes the rate limit of the recorded exchange', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.403-rate-limit']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof RateLimitError);
        assert.equal(error.status, 429);
        assert.equal(error.hostCode, 'Retry later');
        assert.equal(error.retryable, true);
        return true;
      },
    );
  });

  it('refuses the deletion without the opt-in', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['label.list.ok']);
    await assert.rejects(
      () => provider.labels.delete(REPOSITORY, 'enhancement'),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'unsupported_capability');
        assert.equal((error as { capability?: string }).capability, 'labels.delete');
        assert.equal((error as { reason?: string }).reason, 'disabled');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildScenarioChain('gitlab', []);

    await assert.rejects(
      () => provider.comments.list(REPOSITORY, ITEM),
      (error: unknown) => {
        assert.ok(error instanceof NetworkError);
        assert.equal(error.code, 'network_error');
        assert.equal(error.details?.code, 'ENOMATCH');
        return true;
      },
    );
  });
});
