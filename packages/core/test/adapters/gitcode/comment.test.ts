import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, ValidationError, type Comment } from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import {
  assertGitCodeHeaders,
  assertJsonCall,
  commentDto,
  gitcodeHarness,
  gitcodeScenario,
  parseJsonBody,
  REPO,
  REPO_PATH,
} from './helpers.js';

const ISSUE_COMMENTS_PATH = `${REPO_PATH}/issues/42/comments`;
const COMMENT_ITEM_PATH = `${REPO_PATH}/issues/comments/9001`;

test('comments.list maps the recorded issue comment fixture and raw payload', async () => {
  const h = gitcodeScenario('comment.list.page1', { includeRaw: true });
  const page = await h.provider.comments.list(REPO, { kind: 'issue', number: 42 });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, ISSUE_COMMENTS_PATH);
  assert.deepEqual(h.calls[0]?.query, { page: '1', per_page: '30' });
  assertGitCodeHeaders(h.calls[0]);
  assert.equal(page.items.length, 2);
  const first = page.items[0] as Comment;
  assert.equal(first.id, '9001');
  assert.equal(first.host, 'gitcode');
  assert.equal(first.uid, `${REPO}#42/comments/9001`);
  assert.deepEqual(first.parent, {
    kind: 'issue',
    number: '42',
    uid: `${REPO}#42`,
  });
  assert.equal(first.author.login, 'octo-user');
  assert.equal(first.body, 'Recorded issue comment');
  assert.equal(first.url, null);
  assert.equal(first.isSystem, false);
  assert.equal(first.isInternal, false);
  assert.equal(first.inReplyToId, null);
  assert.equal(first.createdAt, '2026-11-03T01:00:00.000Z');
  assert.equal(first.raw?.host, 'gitcode');
  assert.equal(first.raw?.source, 'gitcode.rest');
  const second = page.items[1] as Comment;
  assert.equal(second.id, '9002');
  assert.equal(second.author.login, 'octo-reviewer');
  assert.equal(second.body, 'Second recorded issue comment');
});

test('comments.list rejects PR parents and invalid identifiers before any HTTP request', async () => {
  const h = gitcodeHarness([]);
  for (const capability of ['comments.list', 'comments.create'] as const) {
    const invoke =
      capability === 'comments.list'
        ? h.provider.comments.list(REPO, { kind: 'pull_request', number: 41 })
        : h.provider.comments.create(
            REPO,
            { kind: 'pull_request', number: 41 },
            { body: 'host-only thread comment' },
          );
    await assert.rejects(invoke, (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.code, 'unsupported_capability');
      assert.equal(error.capability, capability);
      assert.equal(error.reason, 'field');
      assert.equal(error.field, 'Comment.parent');
      return true;
    });
  }
  await assert.rejects(
    h.provider.comments.list(REPO, { kind: 'unknown', number: 1 } as never),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.comments.list(REPO, { kind: 'issue', number: '#42' }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.comments.get(REPO, 'bad/id'),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.comments.list('../escape', { kind: 'issue', number: 42 }),
    (error: unknown) => error instanceof Error,
  );
  assert.equal(h.calls.length, 0);
});

test('comments.list paginates numerically with a grb_ cursor', async () => {
  const h = gitcodeHarness([
    {
      path: ISSUE_COMMENTS_PATH,
      body: [commentDto()],
    },
    {
      path: ISSUE_COMMENTS_PATH,
      body: [commentDto({ id: 9004 })],
    },
  ]);
  const first = await h.provider.comments.list(REPO, { kind: 'issue', number: 42 }, { limit: 1 });
  assert.equal(first.items.length, 1);
  assert.ok(first.cursor?.startsWith('grb_'));
  const decoded = decodePageCursor(first.cursor ?? '', 'gitcode');
  assert.equal(decoded.page, 2);
  assert.equal(decoded.perPage, 1);
  const second = await h.provider.comments.list(
    REPO,
    { kind: 'issue', number: 42 },
    { cursor: first.cursor!, limit: 1 },
  );
  assert.equal(h.calls[1]?.query?.page, '2');
  assert.equal(h.calls[1]?.query?.per_page, '1');
  assert.equal(second.items[0]?.id, '9004');
});

test('comments.create posts JSON to the recorded fixture endpoint', async () => {
  const h = gitcodeScenario('comment.create.ok');
  const created = await h.provider.comments.create(
    REPO,
    { kind: 'issue', number: 42 },
    { body: 'Recorded comment creation' },
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, ISSUE_COMMENTS_PATH);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), { body: 'Recorded comment creation' });
  assert.equal(created.id, '9003');
  assert.equal(created.body, 'Recorded comment creation');
  assert.equal(created.parent.kind, 'issue');
  assert.equal(created.parent.number, '42');
  assert.equal(created.inReplyToId, null);
});

test('comments.create degrades reply linkage to a top-level comment', async () => {
  const h = gitcodeHarness([
    {
      method: 'POST',
      path: ISSUE_COMMENTS_PATH,
      status: 201,
      body: commentDto({ id: 9005, in_reply_to_id: 9001 }),
    },
  ]);
  const created = await h.provider.comments.create(
    REPO,
    { kind: 'issue', number: 42 },
    { body: 'Reply attempt', inReplyToId: '9001' },
  );
  assert.equal(h.calls.length, 1);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), { body: 'Reply attempt' });
  assert.equal(created.inReplyToId, null);
  assert.equal(created.parent.number, '42');
});

test('comments.create rejects internal comments before HTTP', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.comments.create(
      REPO,
      { kind: 'issue', number: 42 },
      { body: 'secret', isInternal: true },
    ),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'comments.internal');
      assert.equal(error.reason, 'field');
      assert.equal(error.field, 'Comment.isInternal');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test('comments.get and update map the parent from the response and update uses the item endpoint', async () => {
  const h = gitcodeHarness([
    {
      path: COMMENT_ITEM_PATH,
      body: commentDto({ id: 9001, body: 'Read comment' }),
    },
    {
      method: 'PATCH',
      path: COMMENT_ITEM_PATH,
      body: commentDto({ id: 9001, body: 'Updated comment' }),
    },
  ]);
  const read = await h.provider.comments.get(REPO, '9001');
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, COMMENT_ITEM_PATH);
  assert.equal(read.parent.number, 42);
  assert.equal(read.body, 'Read comment');
  const updated = await h.provider.comments.update(REPO, '9001', { body: 'Updated comment' });
  assert.equal(h.calls[1]?.method, 'PATCH');
  assert.equal(h.calls[1]?.path, COMMENT_ITEM_PATH);
  assertJsonCall(h.calls[1]);
  assert.deepEqual(parseJsonBody(h.calls[1]), { body: 'Updated comment' });
  assert.equal(updated.body, 'Updated comment');
  assert.equal(updated.parent.number, 42);
});

test('comments.get recovers a parent number from an issue URL when the DTO has no target', async () => {
  const h = gitcodeHarness([
    {
      path: COMMENT_ITEM_PATH,
      body: commentDto({
        id: 9001,
        target: undefined,
        html_url: 'https://gitcode.example.invalid/octo-org/demo-project/issues/77#note_9001',
      }),
    },
  ]);
  const comment = await h.provider.comments.get(REPO, '9001');
  assert.equal(comment.parent.number, '77');
  assert.equal(comment.parent.uid, `${REPO}#77`);
});

test('comments.delete requires the destructive gate and deletes the encoded id', async () => {
  const blocked = gitcodeHarness([]);
  await assert.rejects(blocked.provider.comments.delete(REPO, '9001'), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'comments.delete');
    assert.equal(error.reason, 'disabled');
    return true;
  });
  assert.equal(blocked.calls.length, 0);

  const allowed = gitcodeHarness([{ method: 'DELETE', path: COMMENT_ITEM_PATH, status: 204 }], {
    allowDestructive: true,
  });
  await allowed.provider.comments.delete(REPO, '9001');
  assert.equal(allowed.calls.length, 1);
  assert.equal(allowed.calls[0]?.method, 'DELETE');
  assert.equal(allowed.calls[0]?.path, COMMENT_ITEM_PATH);
});
