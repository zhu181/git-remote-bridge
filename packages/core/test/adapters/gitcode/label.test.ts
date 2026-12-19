import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  NotFoundError,
  ValidationError,
  type Label,
} from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodeOffsetCursor } from '../../../src/provider/pagination.js';
import {
  assertFormCall,
  assertGitCodeHeaders,
  gitcodeHarness,
  gitcodeScenario,
  labelDto,
  parseFormBody,
  REPO,
  REPO_PATH,
} from './helpers.js';

const LABELS_PATH = `${REPO_PATH}/labels`;

test('labels.list maps the recorded fixture and reads labels without query params', async () => {
  const h = gitcodeScenario('label.list.ok');
  const page = await h.provider.labels.list(REPO);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, LABELS_PATH);
  assert.equal(h.calls[0]?.query?.page, undefined);
  assert.equal(h.calls[0]?.query?.per_page, undefined);
  assertGitCodeHeaders(h.calls[0]);
  assert.equal(page.items.length, 2);
  const bug = page.items[0] as Label;
  assert.equal(bug.id, '7001');
  assert.equal(bug.uid, `${REPO}#labels/bug`);
  assert.equal(bug.name, 'bug');
  assert.equal(bug.color, 'FF0000');
  assert.equal(bug.description, null);
  assert.equal(bug.default, false);
  assert.equal(page.items[1]?.name, 'documentation');
  assert.equal(page.items[1]?.color, '00A86B');
  assert.equal(page.cursor, undefined);
});

test('labels.list slices unpaginated labels locally and caches the list', async () => {
  const h = gitcodeHarness([
    {
      path: LABELS_PATH,
      body: [
        labelDto({ id: 1, name: 'alpha', color: 'AA0000' }),
        labelDto({ id: 2, name: 'beta', color: '00AA00' }),
        labelDto({ id: 3, name: 'gamma', color: '0000AA' }),
      ],
    },
  ]);
  const first = await h.provider.labels.list(REPO, { limit: 1 });
  assert.deepEqual(
    first.items.map((label) => label.name),
    ['alpha'],
  );
  assert.ok(first.cursor?.startsWith('grb_'));
  const decoded = decodeOffsetCursor(first.cursor ?? '', 'gitcode');
  assert.equal(decoded.mode, 'local-offset');
  assert.equal(decoded.offset, 1);
  assert.equal(decoded.limit, 1);

  const second = await h.provider.labels.list(REPO, { cursor: first.cursor!, limit: 1 });
  assert.deepEqual(
    second.items.map((label) => label.name),
    ['beta'],
  );
  assert.equal(decodeOffsetCursor(second.cursor ?? '', 'gitcode').offset, 2);
  assert.equal(h.calls.length, 1);
});

test('labels.list rejects malformed and foreign cursors before HTTP', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.labels.list(REPO, { cursor: 'grb_not-json' }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.labels.list(REPO, {
      cursor: 'grb_eyJ2IjoxLCJob3N0IjoiZ2l0bGFiIiwib2Zmc2V0IjowLCJsaW1pdCI6MX0',
    }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});

test('labels.get matches exact names from the cached list and throws NotFound on misses', async () => {
  const h = gitcodeHarness([
    {
      path: LABELS_PATH,
      body: [
        labelDto({ id: 7002, name: 'bug fix', color: '#00ff00' }),
        labelDto({ id: 7001, name: 'bug', color: '#ff0000' }),
      ],
    },
  ]);
  const label = await h.provider.labels.get(REPO, '#bug fix');
  assert.equal(label.name, 'bug fix');
  assert.equal(label.color, '00FF00');
  assert.equal(label.uid, `${REPO}#labels/bug%20fix`);
  const other = await h.provider.labels.get(REPO, 'bug');
  assert.equal(other.name, 'bug');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.path, LABELS_PATH);
  await assert.rejects(h.provider.labels.get(REPO, 'missing'), (error: unknown) => {
    assert.ok(error instanceof NotFoundError);
    assert.equal(error.code, 'not_found');
    assert.equal(error.details?.resource, 'label');
    return true;
  });
});

test('labels.create writes the fixture label with a urlencoded form body', async () => {
  const h = gitcodeScenario('label.create.ok');
  const created = await h.provider.labels.create(REPO, {
    name: '#fixture-label',
    color: '#00a86b',
    description: 'Dropped by GitCode',
    default: true,
  });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, LABELS_PATH);
  assertFormCall(h.calls[0]);
  assert.deepEqual(parseFormBody(h.calls[0]), { name: 'fixture-label', color: '00A86B' });
  assert.equal(created.id, '7003');
  assert.equal(created.name, 'fixture-label');
  assert.equal(created.color, '00A86B');
  assert.equal(created.description, null);
  assert.equal(created.default, false);
});

test('labels.create requires a non-empty name and a valid colour before HTTP', async () => {
  const h = gitcodeHarness([]);
  for (const input of [
    { name: '   ', color: '#FF0000' },
    { name: 'bug' },
    { name: 'bug', color: 'red' },
    { name: 'bug', color: '#12345' },
  ]) {
    await assert.rejects(
      h.provider.labels.create(REPO, input as never),
      (error: unknown) => error instanceof ValidationError,
    );
  }
  assert.equal(h.calls.length, 0);
});

test('labels.update PATCHes the encoded original name with form fields and refreshes the cache', async () => {
  const h = gitcodeHarness([
    {
      path: LABELS_PATH,
      body: [labelDto({ id: 7002, name: 'bug fix', color: 'FF0000' })],
    },
    {
      method: 'PATCH',
      path: `${LABELS_PATH}/bug%20fix`,
      body: labelDto({ id: 7002, name: 'defect', color: '00FF00' }),
    },
    {
      path: LABELS_PATH,
      body: [labelDto({ id: 7002, name: 'defect', color: '00FF00' })],
    },
  ]);
  await h.provider.labels.get(REPO, 'bug fix');
  const updated = await h.provider.labels.update(REPO, '#bug fix', {
    name: '#defect',
    color: '#00ff00',
    description: 'Dropped',
  });
  assert.equal(h.calls[1]?.method, 'PATCH');
  assert.equal(h.calls[1]?.path, `${LABELS_PATH}/bug%20fix`);
  assertFormCall(h.calls[1]);
  assert.deepEqual(parseFormBody(h.calls[1]), { name: 'defect', color: '00FF00' });
  assert.equal(updated.name, 'defect');
  assert.equal(updated.color, '00FF00');
  assert.equal(updated.uid, `${REPO}#labels/defect`);
  const refreshed = await h.provider.labels.get(REPO, 'defect');
  assert.equal(refreshed.name, 'defect');
  assert.equal(h.calls.length, 3);
});

test('labels.update validates the selector, name and colour before HTTP', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.labels.update(REPO, '', { name: 'x' }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.labels.update(REPO, 'bug', { name: '  ' }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.labels.update(REPO, 'bug', { color: 'zz' }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});

test('labels.delete requires the destructive gate and deletes the encoded name', async () => {
  const blocked = gitcodeHarness([]);
  await assert.rejects(blocked.provider.labels.delete(REPO, 'bug fix'), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'labels.delete');
    assert.equal(error.reason, 'disabled');
    return true;
  });
  assert.equal(blocked.calls.length, 0);

  const allowed = gitcodeHarness(
    [
      {
        method: 'DELETE',
        path: `${LABELS_PATH}/bug%20fix`,
        status: 204,
      },
    ],
    { allowDestructive: true },
  );
  await allowed.provider.labels.delete(REPO, '#bug fix');
  assert.equal(allowed.calls.length, 1);
  assert.equal(allowed.calls[0]?.method, 'DELETE');
  assert.equal(allowed.calls[0]?.path, `${LABELS_PATH}/bug%20fix`);
});
