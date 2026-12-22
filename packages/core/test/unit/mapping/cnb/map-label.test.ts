import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { NotFoundError } from '../../../../src/errors/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../../../src/adapters/cnb/index.js';
import { REPOSITORY } from '../../../support/harness.js';
import { buildMappingHarness, issueNumberFor } from '../../../support/mapping.js';

describe('CNB label anomalies through the adapter', () => {
  it('implements labels.get as a cached list + exact-name match (no single GET)', async () => {
    const harness = buildMappingHarness('cnb', [
      {
        path: `/${REPOSITORY}/-/labels`,
        query: { page: '1', page_size: '100' },
        body: [
          { id: 'label-1', name: 'fixture', color: '#c5def5', description: 'Fixture label' },
          { id: 'label-2', name: 'bug', color: '#d73a4a', description: null },
        ],
      },
    ]);
    const bug = await harness.provider.labels.get(REPOSITORY, 'bug');
    assert.equal(bug.id, 'label-2');
    assert.equal(bug.name, 'bug');
    assert.equal(bug.color, 'd73a4a');
    assert.equal(bug.default, false);

    const fixture = await harness.provider.labels.get(REPOSITORY, 'fixture');
    assert.equal(fixture.id, 'label-1');
    await assert.rejects(
      () => harness.provider.labels.get(REPOSITORY, 'missing'),
      (err: unknown) => {
        assert.ok(err instanceof NotFoundError);
        assert.match(err.message, /CNB label missing was not found/);
        return true;
      },
    );
    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.method, 'GET');
    assert.equal(harness.calls[0]?.path, `/${REPOSITORY}/-/labels`);
  });

  it('drops default on create and strips a leading # from the colour', async () => {
    const harness = buildMappingHarness('cnb', [
      {
        method: 'POST',
        path: `/${REPOSITORY}/-/labels`,
        status: 201,
        body: { id: 'label-3', name: 'fixture-label', color: '1d76db', description: 'New label' },
      },
    ]);
    const label = await harness.provider.labels.create(REPOSITORY, {
      name: 'fixture-label',
      color: '#1D76DB',
      description: 'New label',
      default: true,
    });
    assert.deepEqual(JSON.parse(String(harness.calls[0]?.body)), {
      name: 'fixture-label',
      color: '1D76DB',
      description: 'New label',
    });
    assert.equal(label.default, false);
    assert.equal(label.uid, `${REPOSITORY}#labels/fixture-label`);
    assert.equal(label.color, '1d76db');
  });

  it('renames through new_name and moves the cached entry to the new UID', async () => {
    const harness = buildMappingHarness('cnb', [
      {
        method: 'PATCH',
        path: `/${REPOSITORY}/-/labels/bug`,
        body: { id: 'label-2', name: 'defect', color: '#d73a4a', description: 'Renamed' },
      },
    ]);
    const renamed = await harness.provider.labels.update(REPOSITORY, 'bug', {
      name: 'defect',
      color: '#D73A4A',
      description: 'Renamed',
    });
    assert.deepEqual(JSON.parse(String(harness.calls[0]?.body)), {
      new_name: 'defect',
      color: 'D73A4A',
      description: 'Renamed',
    });
    assert.equal(renamed.name, 'defect');
    assert.equal(renamed.uid, `${REPOSITORY}#labels/defect`);
    assert.equal(harness.calls.length, 1);

    // The renamed label is cached by its new name; no additional GET is issued.
    const byNewName = await harness.provider.labels.get(REPOSITORY, 'defect');
    assert.equal(byNewName.id, 'label-2');
    assert.equal(harness.calls.length, 1);
  });

  it('re-fetches item labels after a singular set-on-item write response', async () => {
    const issue = issueNumberFor('cnb', 42);
    const harness = buildMappingHarness('cnb', [
      {
        method: 'PUT',
        path: `/${REPOSITORY}/-/issues/42/labels`,
        body: { id: 'label-2', name: 'bug', color: '#d73a4a', description: null },
      },
      {
        path: `/${REPOSITORY}/-/issues/42/labels`,
        body: [{ id: 'label-2', name: 'bug', color: '#d73a4a', description: null }],
      },
      {
        path: `/${REPOSITORY}/-/issues/42`,
        body: {
          number: '42',
          title: 'Labeled issue',
          state: 'open',
          labels: [{ id: 'label-2', name: 'bug', color: '#d73a4a' }],
        },
      },
    ]);
    const updated = await harness.provider.issues.setLabels(REPOSITORY, issue, ['bug']);
    assert.deepEqual(
      updated.labels.map((label) => label.name),
      ['bug'],
    );
    assert.equal(updated.labels[0]?.uid, `${REPOSITORY}#labels/bug`);
    assert.deepEqual(JSON.parse(String(harness.calls[0]?.body)), { labels: ['bug'] });
    assert.deepEqual(
      harness.calls.map((call) => `${call.method} ${call.path}`),
      [
        `PUT /${REPOSITORY}/-/issues/42/labels`,
        `GET /${REPOSITORY}/-/issues/42/labels`,
        `GET /${REPOSITORY}/-/issues/42`,
      ],
    );
  });
});
