/**
 * Gitee comment adapter tests — spec chapter 6.3 (issue Note vs PR comments, filtered
 * PR comment_type, top-level reply degrade, remembered parent routing, destructive gate).
 */

import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { Comment } from '../../../src/index.js';
import {
  assertFormToken,
  assertGiteeHeaders,
  assertQueryToken,
  commentDto,
  giteeHarness,
  giteeScenario,
  REPO,
  REPO_PATH,
} from './helpers.js';
import { response } from '../../support/mapping.js';

const PR_COMMENT_PATH = `${REPO_PATH}/pulls/7/comments`;
const ISSUE_COMMENTS_PATH = `${REPO_PATH}/issues/42/comments`;

test('comments.list maps the transcribed issue comment fixture with string parent number', async () => {
  const h = giteeScenario('comment.list.page1', { includeRaw: true });
  const page = await h.provider.comments.list(REPO, { kind: 'issue', number: '42' });

  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, ISSUE_COMMENTS_PATH);
  assert.equal(h.calls[0]?.query?.['page'], '1');
  assert.equal(h.calls[0]?.query?.['per_page'], '30');
  assertQueryToken(h.calls[0]);

  assert.equal(page.items.length, 2);
  const first = page.items[0] as Comment;
  assert.equal(first.id, '9001');
  assert.equal(first.host, 'gitee');
  assert.equal(first.uid, 'octo-org/demo-project#42/comments/9001');
  assert.deepEqual(first.parent, {
    kind: 'issue',
    number: '42',
    uid: 'octo-org/demo-project#42',
  });
  assert.equal(typeof first.parent.number, 'string');
  assert.equal(first.author.login, 'octo-user');
  assert.equal(first.body, 'First comment on the recorded issue');
  assert.equal(first.url, null);
  assert.equal(first.isSystem, false);
  assert.equal(first.isInternal, false);
  assert.equal(first.inReplyToId, null);
  assert.equal(first.createdAt, '2026-11-03T01:00:00.000Z');
  assert.equal(first.raw?.source, 'gitee.rest');

  const second = page.items[1] as Comment;
  assert.equal(second.inReplyToId, '9001');
  assert.equal(second.parent.uid, 'octo-org/demo-project#42');
});

test('comments.list on a PR sends comment_type=pr_comment and filters diff comments', async () => {
  const prComment = commentDto({
    id: 9102,
    body: 'PR review comment',
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7#note_9102',
    pull_request_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7',
    comment_type: 'pr_comment',
  });
  const diffComment = commentDto({
    id: 9103,
    body: 'Diff comment',
    comment_type: 'diff_comment',
  });
  const h = giteeHarness([response(PR_COMMENT_PATH, [prComment, diffComment])]);

  const page = await h.provider.comments.list(REPO, { kind: 'pull_request', number: 7 });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.path, PR_COMMENT_PATH);
  assert.equal(h.calls[0]?.query?.['comment_type'], 'pr_comment');
  assertQueryToken(h.calls[0]);

  assert.equal(page.items.length, 1);
  const only = page.items[0] as Comment;
  assert.equal(only.id, '9102');
  assert.equal(only.parent.kind, 'pull_request');
  assert.equal(only.parent.number, 7);
  assert.equal(only.parent.uid, 'octo-org/demo-project!7');
  assert.equal(only.uid, 'octo-org/demo-project#7/comments/9102');
  assert.equal(only.url, 'https://gitee.example.invalid/octo-org/demo-project/pulls/7#note_9102');
});

test('comments.list paginates numerically with a grb_ cursor', async () => {
  const h = giteeHarness([
    response(ISSUE_COMMENTS_PATH, [commentDto()]),
    response(ISSUE_COMMENTS_PATH, [commentDto({ id: 9104 })]),
  ]);
  const firstPage = await h.provider.comments.list(
    REPO,
    { kind: 'issue', number: '42' },
    { limit: 1 },
  );
  assert.equal(firstPage.items.length, 1);
  assert.match(firstPage.cursor ?? '', /^grb_/);
  await h.provider.comments.list(
    REPO,
    { kind: 'issue', number: '42' },
    { cursor: firstPage.cursor!, limit: 1 },
  );
  assert.equal(h.calls[1]?.query?.['page'], '2');
  assert.equal(h.calls[1]?.query?.['per_page'], '1');
});

test('comments.create posts a form body to the issue endpoint and writes the fixture comment', async () => {
  const h = giteeScenario('comment.create.ok');
  const created = await h.provider.comments.create(
    REPO,
    { kind: 'issue', number: '42' },
    { body: 'Recorded comment creation' },
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, ISSUE_COMMENTS_PATH);
  assertFormToken(h.calls[0]);
  assert.equal(h.calls[0]?.form?.['body'], 'Recorded comment creation');
  assert.equal(h.calls[0]?.headers?.['authorization'], undefined);
  assert.equal(created.id, '9003');
  assert.equal(created.body, 'Recorded comment creation');
  assert.equal(created.parent.number, '42');
  assert.equal(created.inReplyToId, null);
});

test('comments.create degrades reply linkage to a top-level comment with a warning', async () => {
  const h = giteeHarness([
    response(ISSUE_COMMENTS_PATH, commentDto({ id: 9105, in_reply_to_id: 9001 }), {
      method: 'POST',
      status: 201,
    }),
  ]);
  const created = await h.provider.comments.create(
    REPO,
    { kind: 'issue', number: '42' },
    { body: 'Reply attempt', inReplyToId: '9001' },
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.path, ISSUE_COMMENTS_PATH);
  assert.equal(h.calls[0]?.form?.['in_reply_to_id'], undefined);
  assertFormToken(h.calls[0]);
  assert.equal(created.inReplyToId, null);
});

test('comments.create on a PR uses the PR comments endpoint', async () => {
  const h = giteeHarness([
    response(PR_COMMENT_PATH, commentDto({ id: 9106 }), { method: 'POST', status: 201 }),
  ]);
  const created = await h.provider.comments.create(
    REPO,
    { kind: 'pull_request', number: 7 },
    { body: 'PR comment' },
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.path, PR_COMMENT_PATH);
  assert.equal(created.parent.kind, 'pull_request');
  assert.equal(created.parent.number, 7);
  assert.equal(created.parent.uid, 'octo-org/demo-project!7');
});

test('comments.create rejects internal comments before any HTTP call', async () => {
  const h = giteeHarness([]);
  await assert.rejects(
    h.provider.comments.create(
      REPO,
      { kind: 'issue', number: '42' },
      { body: 'secret', isInternal: true },
    ),
    (err: unknown) => {
      const e = err as { code?: string; capability?: string; reason?: string; field?: string };
      assert.equal(e.code, 'unsupported_capability');
      assert.equal(e.capability, 'comments.internal');
      assert.equal(e.reason, 'field');
      assert.equal(e.field, 'Comment.isInternal');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test('comment operations reject bad parents, identifiers, and repository refs before HTTP', async () => {
  const h = giteeHarness([]);
  await assert.rejects(
    h.provider.comments.list(REPO, { kind: 'unknown', number: 1 } as never),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    },
  );
  await assert.rejects(
    h.provider.comments.list(REPO, { kind: 'pull_request', number: 0 }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    },
  );
  await assert.rejects(
    h.provider.comments.list(REPO, { kind: 'issue', number: '#42' }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_input');
      return true;
    },
  );
  await assert.rejects(h.provider.comments.get(REPO, 'bad/id'), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'invalid_input');
    return true;
  });
  await assert.rejects(
    h.provider.comments.list('../escape', { kind: 'issue', number: '42' }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'repo_ref_invalid');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test('comments.get uses a remembered PR parent path and maps the PR comment URL', async () => {
  const h = giteeHarness([
    response(PR_COMMENT_PATH, [
      commentDto({
        id: 9102,
        html_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7#note_9102',
        pull_request_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7',
        comment_type: 'pr_comment',
      }),
    ]),
    response(
      `${REPO_PATH}/pulls/comments/9102`,
      commentDto({
        id: 9102,
        html_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7#note_9102',
        pull_request_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/7',
      }),
    ),
  ]);
  await h.provider.comments.list(REPO, { kind: 'pull_request', number: 7 });
  const got = await h.provider.comments.get(REPO, '9102');
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1]?.method, 'GET');
  assert.equal(h.calls[1]?.path, `${REPO_PATH}/pulls/comments/9102`);
  assertQueryToken(h.calls[1]);
  assert.equal(got.id, '9102');
  assert.equal(got.parent.kind, 'pull_request');
  assert.equal(got.parent.number, 7);
  assert.equal(got.url, 'https://gitee.example.invalid/octo-org/demo-project/pulls/7#note_9102');
  assertGiteeHeaders(h.calls[1]);
});

test('comments.get defaults an unknown comment id to the issue comments endpoint', async () => {
  const h = giteeHarness([
    response(
      `${REPO_PATH}/issues/comments/9101`,
      commentDto({
        id: 9101,
        issue_url: 'https://gitee.example.invalid/octo-org/demo-project/issues/42',
      }),
    ),
  ]);
  const got = await h.provider.comments.get(REPO, '9101');
  assert.equal(h.calls[0]?.path, `${REPO_PATH}/issues/comments/9101`);
  assert.equal(got.parent.kind, 'issue');
  assert.equal(got.parent.number, '42');
  assert.equal(got.parent.uid, 'octo-org/demo-project#42');
});

test('comments.update PATCHes the issue comment with a form body and maps the response directly', async () => {
  const h = giteeHarness([
    response(
      `${REPO_PATH}/issues/comments/9101`,
      commentDto({ id: 9101, body: 'Edited comment' }),
      { method: 'PATCH' },
    ),
  ]);
  const updated = await h.provider.comments.update(REPO, '9101', { body: 'Edited comment' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'PATCH');
  assert.equal(h.calls[0]?.path, `${REPO_PATH}/issues/comments/9101`);
  assertFormToken(h.calls[0]);
  assert.equal(h.calls[0]?.form?.['body'], 'Edited comment');
  assert.equal(updated.body, 'Edited comment');
  assert.equal(updated.parent.kind, 'issue');
});

test('comments.update uses a remembered PR comment path', async () => {
  const h = giteeHarness([
    response(PR_COMMENT_PATH, [commentDto({ id: 9102 })]),
    response(`${REPO_PATH}/pulls/comments/9102`, commentDto({ id: 9102, body: 'Edited PR' }), {
      method: 'PATCH',
    }),
  ]);
  await h.provider.comments.list(REPO, { kind: 'pull_request', number: 7 });
  const updated = await h.provider.comments.update(REPO, '9102', { body: 'Edited PR' });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1]?.path, `${REPO_PATH}/pulls/comments/9102`);
  assertFormToken(h.calls[1]);
  assert.equal(updated.parent.kind, 'pull_request');
});

test('comments.delete requires the destructive gate and deletes via the remembered parent path', async () => {
  const blocked = giteeHarness([]);
  await assert.rejects(blocked.provider.comments.delete(REPO, '9101'), (err: unknown) => {
    const e = err as { code?: string; capability?: string; reason?: string };
    assert.equal(e.code, 'unsupported_capability');
    assert.equal(e.capability, 'comments.delete');
    assert.equal(e.reason, 'disabled');
    return true;
  });
  assert.equal(blocked.calls.length, 0);

  const allowed = giteeHarness(
    [
      response(PR_COMMENT_PATH, [commentDto({ id: 9102 })]),
      response(`${REPO_PATH}/pulls/comments/9102`, undefined, {
        method: 'DELETE',
        status: 204,
      }),
    ],
    { allowDestructive: true },
  );
  await allowed.provider.comments.list(REPO, { kind: 'pull_request', number: 7 });
  await allowed.provider.comments.delete(REPO, '9102');
  assert.equal(allowed.calls.length, 2);
  assert.equal(allowed.calls[1]?.method, 'DELETE');
  assert.equal(allowed.calls[1]?.path, `${REPO_PATH}/pulls/comments/9102`);
  assertQueryToken(allowed.calls[1]);
});
