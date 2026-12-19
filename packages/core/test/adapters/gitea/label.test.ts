/**
 * The shared Gitea/Forgejo label adapter — host-expansion spec chapter 6.1.
 *
 * Both products identify labels by a numeric id, while the canonical model identifies them by name
 * (`LabelSelector = string`), so every named write resolves through the cached label map first.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, NotFoundError, ValidationError } from '../../../src/index.js';

import { buildScenarioHarness, REPOSITORY } from '../../support/harness.js';
import { GITEA_HOSTS, empty, harnessFor, json, labelPayloads, withAdapter } from './helpers.js';

const LABELS_PATH = '/repos/octo-org/demo-project/labels';
const LABEL_MAP_PATH = LABELS_PATH;
const LABEL_PATH = `${LABELS_PATH}/101`;

describe('the Gitea label adapter', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      it('maps the recorded labels onto the canonical shape', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'label.list.ok', withAdapter(host));

        const page = await provider.labels.list(REPOSITORY);

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'GET');
        assert.equal(calls[0]?.path, LABELS_PATH);
        assert.equal(calls[0]?.query?.page, '1');
        assert.equal(calls[0]?.query?.limit, '30');

        assert.equal(page.items.length, 2);
        const first = page.items[0];
        assert.equal(first?.id, '101');
        assert.equal(first?.uid, `${REPOSITORY}#labels/bug`);
        assert.equal(first?.name, 'bug');
        // Chapter 6.1: the leading `#` is stripped and the hex is upper-cased.
        assert.equal(first?.color, 'D73A4A');
        // Chapter 6.1: the host has no default-label concept.
        assert.equal(first?.default, false);
        assert.equal(page.cursor, undefined);
      });

      it('reads a label by name through the label map', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', LABEL_MAP_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
          json('GET', LABEL_PATH, labelPayloads()[0]),
        ]);

        const label = await provider.labels.get(REPOSITORY, 'bug');

        assert.equal(label.name, 'bug');
        assert.equal(label.color, 'D73A4A');
        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`GET ${LABEL_MAP_PATH}`, `GET ${LABEL_PATH}`],
        );
      });

      it('reports a label name the repository does not have', async () => {
        const { provider } = harnessFor(host, [
          json('GET', LABEL_MAP_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
        ]);

        await assert.rejects(
          () => provider.labels.get(REPOSITORY, 'nope'),
          (error: unknown) => {
            assert.ok(error instanceof NotFoundError);
            assert.equal(error.details?.resource, 'label');
            assert.equal(error.details?.uid, `${REPOSITORY}#labels/nope`);
            return true;
          },
        );
      });

      it('creates the recorded label', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'label.create.ok',
          withAdapter(host),
        );

        const label = await provider.labels.create(REPOSITORY, {
          name: 'good first issue',
          color: '7057FF',
        });

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'POST');
        assert.equal(calls[0]?.path, LABELS_PATH);
        assert.equal(label.id, '103');
        assert.equal(label.name, 'good first issue');
        assert.equal(label.color, '7057FF');
      });

      it('sends the colour with the leading hash the host expects', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', LABELS_PATH, { id: 110, name: 'triage', color: '#00FF00' }, { status: 201 }),
        ]);

        const label = await provider.labels.create(REPOSITORY, {
          name: 'triage',
          color: '#00ff00',
        });

        assert.equal(label.color, '00FF00');
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { name: 'triage', color: '#00FF00' });
      });

      it('rejects a label without a colour before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.labels.create(REPOSITORY, { name: 'triage' }),
          (error: unknown) => {
            assert.ok(error instanceof ValidationError);
            assert.ok(error.details?.fields?.color !== undefined);
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('rejects a colour that is not six hex digits', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.labels.create(REPOSITORY, { name: 'triage', color: 'green' }),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('rejects an empty label name', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.labels.create(REPOSITORY, { name: '', color: '00FF00' }),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('drops the default flag the host cannot represent', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', LABELS_PATH, { id: 111, name: 'triage', color: '#00FF00' }, { status: 201 }),
        ]);

        const label = await provider.labels.create(REPOSITORY, {
          name: 'triage',
          color: '00FF00',
          default: true,
        });

        assert.equal(label.default, false);
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { name: 'triage', color: '#00FF00' });
      });

      it('updates a label by name', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', LABEL_MAP_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
          json('PATCH', LABEL_PATH, { id: 101, name: 'bug', color: '#111111' }, { status: 200 }),
        ]);

        const label = await provider.labels.update(REPOSITORY, 'bug', {
          name: 'bug',
          color: '111111',
        });

        assert.equal(label.color, '111111');
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { name: 'bug', color: '#111111' });
      });

      it('refuses to delete a label without allowDestructive', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.labels.delete(REPOSITORY, 'bug'),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'labels.delete');
            assert.equal(error.reason, 'disabled');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('deletes a label by its numeric id', async () => {
        const { provider, calls } = harnessFor(
          host,
          [
            json('GET', LABEL_MAP_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
            empty('DELETE', LABEL_PATH, 204),
          ],
          { allowDestructive: true },
        );

        await provider.labels.delete(REPOSITORY, 'bug');

        assert.equal(calls[1]?.method, 'DELETE');
        assert.equal(calls[1]?.path, LABEL_PATH);
      });
    });
  }
});
