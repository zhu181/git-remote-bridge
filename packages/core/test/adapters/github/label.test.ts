/**
 * The GitHub label adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bodyOf, buildScenarioChain, REPOSITORY } from '../../support/harness.js';

describe('the GitHub label adapter', () => {
  it('lists the recorded labels with the canonical 6-hex colors', async () => {
    const { provider, calls } = buildScenarioChain('github', ['label.list.ok']);
    const page = await provider.labels.list(REPOSITORY);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project/labels');
    assert.deepEqual(calls[0]?.query, { per_page: '30', page: '1' });

    assert.equal(page.items.length, 2);
    assert.deepEqual(
      page.items.map((label) => label.color),
      ['a2eeef', 'd73a4a'],
    );
    for (const label of page.items) {
      assert.match(label.color ?? '', /^[0-9a-f]{6}$/);
      assert.equal(label.color?.startsWith('#'), false);
      assert.equal(label.name.startsWith('#'), false);
    }
    assert.equal(page.items[0]?.name, 'enhancement');
    assert.equal(page.items[0]?.description, 'New capability');
    assert.equal(page.items[0]?.default, true);
  });

  it('creates the recorded label', async () => {
    const { provider, calls } = buildScenarioChain('github', ['label.create.ok']);
    const label = await provider.labels.create(REPOSITORY, {
      name: 'fixture',
      color: 'C5DEF5',
      description: 'Created from the fixture',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project/labels');
    assert.deepEqual(bodyOf(calls[0]), {
      name: 'fixture',
      color: 'C5DEF5',
      description: 'Created from the fixture',
    });

    assert.equal(label.name, 'fixture');
    assert.equal(label.color, 'c5def5');
    assert.equal(label.default, false);
  });
});
