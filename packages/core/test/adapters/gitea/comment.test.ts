/**
 * The shared Gitea/Forgejo comment adapter — host-expansion spec chapter 6.1.
 *
 * The per-issue comment endpoint of both products is not paginated, so the adapter fetches the
 * collection once and slices it locally with an offset cursor; these tests pin that behaviour.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, ValidationError } from '../../../src/index.js';

import { buildScenarioHarness, ISSUE_NUMBER, REPOSITORY } from '../../support/harness.js';
import {
  GITEA_HOSTS,
  commentPayload,
  empty,
  harnessFor,
  json,
  webBase,
  withAdapter,
} from './helpers.js';

const REPO_PATH = '/repos/octo-org/demo-project';
const ISSUE_COMMENTS = `${REPO_PATH}/issues/${ISSUE_NUMBER}/comments`;
const COMMENT_PATH = `${REPO_PATH}/issues/comments/9001`;

describe('the Gitea comment adapter', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      it('maps the recorded comments onto the canonical shape', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'comment.list.page1',
          withAdapter(host),
        );

        const page = await provider.comments.list(REPOSITORY, {
          kind: 'issue',
          number: ISSUE_NUMBER,
        });

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'GET');
        assert.equal(calls[0]?.path, ISSUE_COMMENTS);
        // Chapter 6.1: the per-issue endpoint takes no page or limit.
        assert.equal(calls[0]?.query, undefined);

        assert.equal(page.items.length, 2);
        const first = page.items[0];
        assert.equal(first?.id, '9001');
        assert.equal(first?.uid, `${REPOSITORY}#${String(ISSUE_NUMBER)}/comments/9001`);
        assert.equal(first?.host, host);
        assert.equal(first?.repo.fullName, REPOSITORY);
        assert.equal(first?.author.login, 'octo-user');
        assert.equal(first?.parent.kind, 'issue');
        assert.equal(first?.parent.number, ISSUE_NUMBER);
        assert.equal(first?.parent.uid, `${REPOSITORY}#${String(ISSUE_NUMBER)}`);
        assert.equal(
          first?.url,
          `${webBase(host)}/octo-org/demo-project/issues/42#issuecomment-9001`,
        );
        // Chapter 6.1: neither product models system comments, internal notes or replies.
        assert.equal(first?.isSystem, false);
        assert.equal(first?.isInternal, false);
        assert.equal(first?.inReplyToId, null);
        assert.equal(page.cursor, undefined);
      });

      it('slices the unpaginated collection with an offset cursor', async () => {
        const items = [
          commentPayload(host, { id: 9001 }),
          commentPayload(host, { id: 9002, body: 'Second comment.' }),
        ];
        const { provider, calls } = harnessFor(host, [
          json('GET', ISSUE_COMMENTS, items),
          json('GET', ISSUE_COMMENTS, items),
        ]);
        const parent = { kind: 'issue' as const, number: ISSUE_NUMBER };

        const first = await provider.comments.list(REPOSITORY, parent, { limit: 1 });
        assert.equal(first.items.length, 1);
        assert.equal(first.items[0]?.id, '9001');
        assert.ok(first.cursor !== undefined);

        const second = await provider.comments.list(REPOSITORY, parent, {
          limit: 1,
          ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
        });
        assert.equal(second.items.length, 1);
        assert.equal(second.items[0]?.id, '9002');

        assert.equal(calls.length, 2);
      });

      it('derives the parent of a comment from its html links', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', COMMENT_PATH, commentPayload(host)),
        ]);

        const comment = await provider.comments.get(REPOSITORY, '9001');

        assert.equal(calls[0]?.path, COMMENT_PATH);
        assert.equal(comment.parent.kind, 'issue');
        assert.equal(comment.parent.number, ISSUE_NUMBER);
      });

      it('derives a pull-request parent from the pull request link', async () => {
        const { provider } = harnessFor(host, [
          json(
            'GET',
            COMMENT_PATH,
            commentPayload(host, {
              issue_url: `${webBase(host)}/octo-org/demo-project/issues/41`,
              pull_request_url: `${webBase(host)}/octo-org/demo-project/pulls/41`,
            }),
          ),
        ]);

        const comment = await provider.comments.get(REPOSITORY, '9001');

        assert.equal(comment.parent.kind, 'pull_request');
        assert.equal(comment.parent.number, 41);
        assert.equal(comment.parent.uid, `${REPOSITORY}!41`);
      });

      it('rejects a comment that carries no parent reference', async () => {
        const { provider } = harnessFor(host, [
          json('GET', COMMENT_PATH, commentPayload(host, { issue_url: '', pull_request_url: '' })),
        ]);

        await assert.rejects(
          () => provider.comments.get(REPOSITORY, '9001'),
          (error: unknown) => error instanceof ValidationError,
        );
      });

      it('creates the recorded comment', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'comment.create.ok',
          withAdapter(host),
        );

        const comment = await provider.comments.create(
          REPOSITORY,
          { kind: 'issue', number: ISSUE_NUMBER },
          { body: 'Reproduced on the current head of the branch.' },
        );

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'POST');
        assert.equal(calls[0]?.path, ISSUE_COMMENTS);
        assert.equal(comment.id, '9003');
        assert.equal(comment.body, 'Reproduced on the current head of the branch.');
        assert.equal(comment.parent.kind, 'issue');
        assert.equal(comment.parent.number, ISSUE_NUMBER);
      });

      it('keeps a reply request as a top-level comment', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', ISSUE_COMMENTS, commentPayload(host, { id: 9004 }), { status: 201 }),
        ]);

        const comment = await provider.comments.create(
          REPOSITORY,
          { kind: 'issue', number: ISSUE_NUMBER },
          { body: 'A reply.', inReplyToId: '9001' },
        );

        // Chapter 4.2 `comments.replies` P·d: the reply degrades to a top-level comment.
        assert.equal(comment.inReplyToId, null);
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { body: 'A reply.' });
      });

      it('rejects an internal comment before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () =>
            provider.comments.create(
              REPOSITORY,
              { kind: 'issue', number: ISSUE_NUMBER },
              { body: 'Internal.', isInternal: true },
            ),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'comments.internal');
            assert.equal(error.reason, 'field');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('updates a comment after resolving its parent', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', COMMENT_PATH, commentPayload(host)),
          json('PATCH', `${ISSUE_COMMENTS}/9001`, commentPayload(host, { body: 'Edited.' }), {
            status: 200,
          }),
        ]);

        const comment = await provider.comments.update(REPOSITORY, '9001', { body: 'Edited.' });

        assert.equal(comment.body, 'Edited.');
        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`GET ${COMMENT_PATH}`, `PATCH ${ISSUE_COMMENTS}/9001`],
        );
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { body: 'Edited.' });
      });

      it('remembers the parent of a comment it created', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', ISSUE_COMMENTS, commentPayload(host, { id: 9005 }), { status: 201 }),
          json('PATCH', `${ISSUE_COMMENTS}/9005`, commentPayload(host, { id: 9005 }), {
            status: 200,
          }),
        ]);

        await provider.comments.create(
          REPOSITORY,
          { kind: 'issue', number: ISSUE_NUMBER },
          { body: 'New comment.' },
        );
        await provider.comments.update(REPOSITORY, '9005', { body: 'Edited.' });

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`POST ${ISSUE_COMMENTS}`, `PATCH ${ISSUE_COMMENTS}/9005`],
        );
      });

      it('refuses to delete a comment without allowDestructive', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.comments.delete(REPOSITORY, '9001'),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'comments.delete');
            assert.equal(error.reason, 'disabled');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('deletes a comment when destructive writes are allowed', async () => {
        const { provider, calls } = harnessFor(host, [empty('DELETE', COMMENT_PATH, 204)], {
          allowDestructive: true,
        });

        await provider.comments.delete(REPOSITORY, '9001');

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'DELETE');
        assert.equal(calls[0]?.path, COMMENT_PATH);
      });

      it('rejects a comment id that is not numeric', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.comments.get(REPOSITORY, 'abc'),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });
    });
  }
});
