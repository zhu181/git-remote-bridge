/**
 * Bitbucket Cloud comment adapter tests — spec chapter 06 §6.2 (comments.*).
 *
 * Bitbucket supports pull-request comments only; every issue-parent call must reject with zero
 * requests, and inline diff comments are filtered out of canonical listings.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  PULL_REQUEST_NUMBER,
  REPO,
  REPO_PATH,
  assertBearerHeader,
  bitbucketHarness,
  bitbucketScenario,
  commentDto,
  page,
} from './helpers.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { bodyOf } from '../../support/harness.js';

const PR_PATH = `${REPO_PATH}/pullrequests/${PULL_REQUEST_NUMBER}`;

describe('the Bitbucket comment adapter', () => {
  it('lists pull-request comments and filters inline comments', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: `${PR_PATH}/comments`,
        query: { pagelen: '30', page: '1' },
        body: page([
          commentDto(),
          // An inline diff-anchored comment: host-only review data, not a canonical comment.
          commentDto({ id: 9102, inline: { from: 10, to: null, path: 'src/index.ts' } }),
        ]),
      },
    ]);

    const result = await provider.comments.list(REPO, {
      kind: 'pull_request',
      number: PULL_REQUEST_NUMBER,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${PR_PATH}/comments`);
    assert.deepEqual(calls[0]?.query, { pagelen: '30', page: '1' });
    assertBearerHeader(calls[0]);

    assert.equal(result.items.length, 1);
    const comment = result.items[0];
    assert.equal(comment?.id, '9101');
    assert.equal(comment?.uid, `${REPO}#${PULL_REQUEST_NUMBER}/comments/9101`);
    assert.equal(comment?.parent.kind, 'pull_request');
    assert.equal(comment?.parent.number, PULL_REQUEST_NUMBER);
    assert.equal(comment?.parent.uid, `${REPO}#${PULL_REQUEST_NUMBER}`);
    assert.equal(comment?.body, 'Fixture comment');
    assert.equal(comment?.inReplyToId, null);
    assert.equal(comment?.isSystem, false);
    assert.equal(comment?.isInternal, false);
  });

  it('maps reply linkage from the comment parent', async () => {
    const { provider } = bitbucketHarness([
      {
        path: `${PR_PATH}/comments`,
        body: page([commentDto({ parent: { id: 9000, type: 'pullrequest_comment' } })]),
      },
    ]);

    const result = await provider.comments.list(REPO, {
      kind: 'pull_request',
      number: PULL_REQUEST_NUMBER,
    });

    assert.equal(result.items[0]?.inReplyToId, '9000');
  });

  it('rejects issue parents before any request', async () => {
    const { provider, calls } = bitbucketHarness([]);

    await assert.rejects(
      provider.comments.list(REPO, { kind: 'issue', number: 42 }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('follows the opaque next cursor for comment pages', async () => {
    const next = `https://api.bitbucket.example.invalid/2.0${PR_PATH}/comments?pagelen=30&page=2`;
    const first = bitbucketHarness([
      { path: `${PR_PATH}/comments`, body: page([commentDto()], next) },
    ]);

    const page1 = await first.provider.comments.list(REPO, {
      kind: 'pull_request',
      number: PULL_REQUEST_NUMBER,
    });
    assert.ok(page1.cursor);
    assert.match(page1.cursor ?? '', /^grb_/);

    const second = bitbucketHarness([
      { path: `${PR_PATH}/comments`, body: page([commentDto({ id: 9103 })]) },
    ]);
    const page2 = await second.provider.comments.list(
      REPO,
      { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
      { cursor: page1.cursor },
    );

    assert.equal(second.calls.length, 1);
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0]?.id, '9103');
  });

  it('gets a comment and derives the parent number from the dto', async () => {
    const { provider, calls } = bitbucketHarness([
      { path: `${REPO_PATH}/pullrequests/comments/9101`, body: commentDto() },
    ]);

    const comment = await provider.comments.get(REPO, '9101');

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, `${REPO_PATH}/pullrequests/comments/9101`);
    assert.equal(comment.parent.number, PULL_REQUEST_NUMBER);
    assert.equal(comment.body, 'Fixture comment');
  });

  it('creates a top-level comment with raw content', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'POST', path: `${PR_PATH}/comments`, body: commentDto() },
    ]);

    const comment = await provider.comments.create(
      REPO,
      { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
      { body: 'A new fixture comment' },
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PR_PATH}/comments`);
    assert.deepEqual(bodyOf(calls[0]), { content: { raw: 'A new fixture comment' } });
    assert.equal(comment.body, 'Fixture comment');
  });

  it('rejects the internal flag and degrades replies to top-level', async () => {
    const rejected = bitbucketHarness([]);
    await assert.rejects(
      rejected.provider.comments.create(
        REPO,
        { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
        { body: 'internal', isInternal: true },
      ),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(rejected.calls.length, 0);

    const degraded = bitbucketHarness([
      { method: 'POST', path: `${PR_PATH}/comments`, body: commentDto() },
    ]);
    await degraded.provider.comments.create(
      REPO,
      { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
      { body: 'A reply', inReplyToId: '9000' },
    );
    assert.equal(degraded.calls.length, 1);
    assert.deepEqual(bodyOf(degraded.calls[0]), { content: { raw: 'A reply' } });
  });

  it('updates a comment with raw content', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'PUT', path: `${REPO_PATH}/pullrequests/comments/9101`, body: commentDto() },
    ]);

    const comment = await provider.comments.update(REPO, '9101', { body: 'Edited' });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'PUT');
    assert.deepEqual(bodyOf(calls[0]), { content: { raw: 'Edited' } });
    assert.equal(comment.parent.number, PULL_REQUEST_NUMBER);
  });

  it('requires the destructive gate before deleting a comment', async () => {
    const denied = bitbucketHarness([]);
    await assert.rejects(
      denied.provider.comments.delete(REPO, '9101'),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(denied.calls.length, 0);

    const allowed = bitbucketHarness(
      [{ method: 'DELETE', path: `${REPO_PATH}/pullrequests/comments/9101`, status: 204 }],
      { allowDestructive: true },
    );
    await allowed.provider.comments.delete(REPO, '9101');
    assert.equal(allowed.calls.length, 1);
    assert.equal(allowed.calls[0]?.method, 'DELETE');
  });

  it('retains the raw envelope when includeRaw is set', async () => {
    const { provider } = bitbucketHarness(
      [{ method: 'POST', path: `${PR_PATH}/comments`, body: commentDto() }],
      { includeRaw: true },
    );

    const comment = await provider.comments.create(
      REPO,
      { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
      { body: 'Raw comment' },
    );

    assert.ok(comment.raw);
    assert.equal(comment.raw?.host, 'bitbucket');
    assert.equal(comment.raw?.source, 'bitbucket.rest');
    assert.equal((comment.raw?.payload as Record<string, unknown>)['id'], 9101);
  });

  it('rejects a non-numeric pull request parent with invalid input', async () => {
    const { provider, calls } = bitbucketHarness([]);

    await assert.rejects(
      provider.comments.list(REPO, { kind: 'pull_request', number: 'not-a-number' }),
      (error: { code: string }) => {
        assert.equal(error.code, 'invalid_input');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('lists comments through a fixture-backed scenario harness', async () => {
    const harness = bitbucketScenario('comment.list.page1');
    const result = await harness.provider.comments.list(REPO, {
      kind: 'pull_request',
      number: PULL_REQUEST_NUMBER,
    });

    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.path, `${PR_PATH}/comments`);
    assert.equal(result.items[0]?.parent.number, PULL_REQUEST_NUMBER);
  });

  it('creates a comment through a fixture-backed scenario harness', async () => {
    const harness = bitbucketScenario('comment.create.ok');
    const comment = await harness.provider.comments.create(
      REPO,
      { kind: 'pull_request', number: PULL_REQUEST_NUMBER },
      { body: 'A fixture comment' },
    );

    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.method, 'POST');
    assert.ok(comment.body.length > 0);
  });
});
