/**
 * Gitee label adapter tests — spec chapter 6.3 (unpaginated labels sliced with a local-offset
 * cursor, name-addressed endpoints, required 6-hex colour, dropped description/default fields).
 */

import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodeOffsetCursor } from '../../../src/index.js';
import {
  assertFormToken,
  assertQueryToken,
  giteeHarness,
  giteeHarnessFromExchanges,
  giteeScenario,
  labelDto,
  REPO,
  REPO_PATH,
} from './helpers.js';
import { response } from '../../support/mapping.js';

const LABELS_PATH = `${REPO_PATH}/labels`;

test('labels.list reads the transcribed fixture label list and maps canonical labels', async () => {
  const h = giteeScenario('label.list.ok', { includeRaw: false });
  const page = await h.provider.labels.list(REPO);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, LABELS_PATH);
  assert.equal(h.calls[0]?.query?.['page'], undefined);
  assert.equal(h.calls[0]?.query?.['per_page'], undefined);
  assertQueryToken(h.calls[0]);

  assert.equal(page.items.length, 2);
  const bug = page.items[0]!;
  assert.equal(bug.id, '7001');
  assert.equal(bug.name, 'bug');
  assert.equal(bug.color, 'FF0000');
  assert.equal(bug.description, null);
  assert.equal(bug.default, false);
  assert.equal(bug.uid, 'octo-org/demo-project#labels/bug');
  assert.equal(page.items[1]?.name, 'documentation');
  assert.equal(page.items[1]?.uid, 'octo-org/demo-project#labels/documentation');
});

test('labels.list slices the unpaginated response locally with grb_ offset cursors', async () => {
  const dtos = [
    labelDto({ id: 1, name: 'alpha', color: 'AA0000' }),
    labelDto({ id: 2, name: 'beta', color: '00AA00' }),
    labelDto({ id: 3, name: 'gamma', color: '0000AA' }),
  ];
  const h = giteeHarness([
    response(LABELS_PATH, dtos),
    response(LABELS_PATH, dtos),
    response(LABELS_PATH, dtos),
  ]);
  const first = await h.provider.labels.list(REPO, { limit: 1 });
  assert.deepEqual(
    first.items.map((l) => l.name),
    ['alpha'],
  );
  assert.match(first.cursor ?? '', /^grb_/);
  const decoded = decodeOffsetCursor(first.cursor!, 'gitee');
  assert.equal(decoded.mode, 'local-offset');
  assert.equal(decoded.offset, 1);
  assert.equal(decoded.limit, 1);

  const second = await h.provider.labels.list(REPO, {
    cursor: first.cursor!,
    limit: 1,
  });
  assert.deepEqual(
    second.items.map((l) => l.name),
    ['beta'],
  );
  assert.equal(decodeOffsetCursor(second.cursor!, 'gitee').offset, 2);

  await h.provider.labels.list(REPO, { cursor: second.cursor!, limit: 1 });
  assert.equal(h.calls.length, 3);
  for (const call of h.calls) {
    assert.equal(call.path, LABELS_PATH);
    assert.equal(call.query?.['page'], undefined);
    assert.equal(call.query?.['per_page'], undefined);
  }
});

test('labels.list rejects malformed and foreign-host offset cursors before HTTP', async () => {
  const h = giteeHarness([]);
  await assert.rejects(h.provider.labels.list(REPO, { cursor: 'grb_not-json' }), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'invalid_input');
    return true;
  });
  await assert.rejects(
    h.provider.labels.list(REPO, {
      cursor: 'grb_eyJ2IjoxLCJob3N0IjoiZ2l0bGFiIiwib2Zmc2V0IjowLCJsaW1pdCI6MX0',
    }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test('labels.get addresses the label by its URL-encoded name and strips a leading #', async () => {
  const h = giteeHarness([
    response(`${LABELS_PATH}/bug%20fix`, labelDto({ id: 7002, name: 'bug fix', color: '#00ff00' })),
  ]);
  const label = await h.provider.labels.get(REPO, '#bug fix');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, `${LABELS_PATH}/bug%20fix`);
  assertQueryToken(h.calls[0]);
  assert.equal(label.name, 'bug fix');
  assert.equal(label.color, '00FF00');
  assert.equal(label.uid, 'octo-org/demo-project#labels/bug%20fix');
});

test('labels.create writes the fixture label with a urlencoded form body and normalized colour', async () => {
  const h = giteeScenario('label.create.ok');
  const created = await h.provider.labels.create(REPO, {
    name: '#fixture-label',
    color: '#ff0000',
    description: 'Dropped by Gitee',
    default: true,
  });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, LABELS_PATH);
  assertFormToken(h.calls[0]);
  assert.equal(h.calls[0]?.form?.['name'], 'fixture-label');
  assert.equal(h.calls[0]?.form?.['color'], 'FF0000');
  assert.equal(h.calls[0]?.form?.['description'], undefined);
  assert.equal(h.calls[0]?.form?.['default'], undefined);
  assert.equal(created.name, 'fixture-label');
  assert.equal(created.color, 'FF0000');
  assert.equal(created.description, null);
  assert.equal(created.default, false);
});

test('labels.create requires a non-empty name and a 6-hex colour before HTTP', async () => {
  const h = giteeHarness([]);
  for (const input of [
    { name: '   ', color: 'FF0000' },
    { name: 'bug' },
    { name: 'bug', color: 'red' },
    { name: 'bug', color: '#12345' },
  ]) {
    await assert.rejects(h.provider.labels.create(REPO, input as never), (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    });
  }
  assert.equal(h.calls.length, 0);
});

test('labels.create rejects an empty creation response body', async () => {
  const h = giteeHarnessFromExchanges([
    {
      method: 'POST',
      path: LABELS_PATH,
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: '',
    },
  ]);
  await assert.rejects(
    h.provider.labels.create(REPO, { name: 'empty', color: '123456' }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    },
  );
  assert.equal(h.calls.length, 1);
});

test('labels.update PATCHes the original-name endpoint with optional renamed fields', async () => {
  const h = giteeHarness([
    response(`${LABELS_PATH}/bug%20fix`, labelDto({ id: 7002, name: 'defect', color: '00FF00' }), {
      method: 'PATCH',
    }),
  ]);
  const updated = await h.provider.labels.update(REPO, '#bug fix', {
    name: '#defect',
    color: '#00ff00',
    description: 'Dropped',
  });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'PATCH');
  assert.equal(h.calls[0]?.path, `${LABELS_PATH}/bug%20fix`);
  assertFormToken(h.calls[0]);
  assert.equal(h.calls[0]?.form?.['name'], 'defect');
  assert.equal(h.calls[0]?.form?.['color'], '00FF00');
  assert.equal(h.calls[0]?.form?.['description'], undefined);
  assert.equal(updated.name, 'defect');
  assert.equal(updated.color, '00FF00');
});

test('labels.update validates the colour and empty selector before HTTP', async () => {
  const h = giteeHarness([]);
  await assert.rejects(h.provider.labels.update(REPO, 'bug', { color: 'bad' }), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'invalid_input');
    return true;
  });
  await assert.rejects(h.provider.labels.update(REPO, '', { name: 'x' }), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'invalid_input');
    return true;
  });
  assert.equal(h.calls.length, 0);
});

test('labels.delete requires the destructive gate and deletes the encoded label name', async () => {
  const blocked = giteeHarness([]);
  await assert.rejects(blocked.provider.labels.delete(REPO, 'bug fix'), (err: unknown) => {
    const e = err as { code?: string; capability?: string; reason?: string };
    assert.equal(e.code, 'unsupported_capability');
    assert.equal(e.capability, 'labels.delete');
    assert.equal(e.reason, 'disabled');
    return true;
  });
  assert.equal(blocked.calls.length, 0);

  const allowed = giteeHarness(
    [response(`${LABELS_PATH}/bug%20fix`, undefined, { method: 'DELETE', status: 204 })],
    { allowDestructive: true },
  );
  await allowed.provider.labels.delete(REPO, '#bug fix');
  assert.equal(allowed.calls.length, 1);
  assert.equal(allowed.calls[0]?.method, 'DELETE');
  assert.equal(allowed.calls[0]?.path, `${LABELS_PATH}/bug%20fix`);
  assertQueryToken(allowed.calls[0]);
});

test('label operations reject relative/invalid repository references before HTTP', async () => {
  const h = giteeHarness([]);
  await assert.rejects(h.provider.labels.list('octo-org/demo/extra'), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'repo_ref_invalid');
    return true;
  });
  await assert.rejects(h.provider.labels.get(REPO, '   '), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'invalid_input');
    return true;
  });
  assert.equal(h.calls.length, 0);
});
