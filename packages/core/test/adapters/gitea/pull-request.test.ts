/**
 * The shared Gitea/Forgejo pull-request adapter — host-expansion spec chapter 6.1.
 *
 * The recorded scenarios cover the read paths and the merge write; the remaining writes are driven
 * by hand-written exchanges so each request body can be asserted exactly. No test opens a socket.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, ValidationError } from '../../../src/index.js';

import {
  buildScenarioChain,
  buildScenarioHarness,
  PULL_REQUEST_NUMBER,
  REPOSITORY,
} from '../../support/harness.js';
import {
  GITEA_HOSTS,
  empty,
  harnessFor,
  json,
  labelPayloads,
  milestonePayload,
  pullPayload,
  userPayload,
  webBase,
  withAdapter,
} from './helpers.js';

const PULLS_PATH = '/repos/octo-org/demo-project/pulls';
const PULL_PATH = `${PULLS_PATH}/${PULL_REQUEST_NUMBER}`;
const LABELS_PATH = '/repos/octo-org/demo-project/labels';

describe('the Gitea pull-request adapter', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      it('maps the recorded pull request onto the canonical shape', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'pull-request.get.ok',
          withAdapter(host),
        );
        const pull = await provider.pullRequests.get(REPOSITORY, PULL_REQUEST_NUMBER);

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'GET');
        assert.equal(calls[0]?.path, PULL_PATH);

        assert.equal(pull.host, host);
        assert.equal(pull.repo.fullName, REPOSITORY);
        assert.equal(pull.number, PULL_REQUEST_NUMBER);
        assert.equal(pull.uid, `${REPOSITORY}#${String(PULL_REQUEST_NUMBER)}`);
        assert.equal(pull.title, 'Add the transport seam');
        assert.equal(pull.state, 'open');
        assert.equal(pull.isDraft, false);
        assert.equal(pull.author.login, 'octo-user');
        assert.equal(pull.sourceRef, 'feature/transport');
        assert.equal(pull.targetRef, 'main');
        assert.equal(pull.sourceRepo?.fullName, REPOSITORY);
        assert.equal(pull.labels.length, 1);
        assert.equal(pull.labels[0]?.name, 'bug');
        assert.equal(pull.labels[0]?.color, 'D73A4A');
        assert.equal(pull.milestone?.uid, `${REPOSITORY}#milestones/501`);
        assert.equal(pull.url, `${webBase(host)}/octo-org/demo-project/pulls/41`);
        assert.equal(pull.mergedAt, null);
        // Chapter 6.1: the host reports a comment count on issues only.
        assert.equal(pull.commentsCount, null);
        assert.equal(pull.locked, false);
      });

      it('walks the recorded pages with the numeric cursor', async () => {
        const { provider, calls } = buildScenarioChain(
          host,
          ['pull-request.list.page1', 'pull-request.list.page2'],
          withAdapter(host),
        );

        const first = await provider.pullRequests.list(REPOSITORY, { state: 'open', limit: 2 });
        assert.equal(first.items.length, 2);
        assert.deepEqual(
          first.items.map((item) => item.number),
          [41, 40],
        );
        assert.ok(first.cursor !== undefined);

        const second = await provider.pullRequests.list(REPOSITORY, {
          state: 'open',
          limit: 2,
          cursor: first.cursor,
        });
        assert.deepEqual(
          second.items.map((item) => item.number),
          [39],
        );
        assert.equal(second.cursor, undefined);

        assert.deepEqual(
          calls.map(
            (call) =>
              `${call.method} ${call.path}?page=${String(call.query?.page)}&limit=${String(call.query?.limit)}`,
          ),
          [`GET ${PULLS_PATH}?page=1&limit=2`, `GET ${PULLS_PATH}?page=2&limit=2`],
        );
        assert.equal(calls[0]?.query?.state, 'open');
      });

      it('asks the host for closed pull requests when the merged state is requested', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', PULLS_PATH, [
            pullPayload(host, {
              number: 38,
              state: 'closed',
              merged: true,
              merged_at: '2024-05-04T09:00:00Z',
              merged_by: userPayload(),
              merge_commit_sha: 'cccc3333',
            }),
            pullPayload(host, { number: 37, state: 'closed', merged: false }),
          ]),
        ]);

        const page = await provider.pullRequests.list(REPOSITORY, { state: 'merged' });

        assert.equal(calls[0]?.query?.state, 'closed');
        assert.deepEqual(
          page.items.map((item) => `${String(item.number)}:${item.state}`),
          ['38:merged'],
        );
      });

      it('filters drafts on the client because the host has no draft filter', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', PULLS_PATH, [
            pullPayload(host),
            pullPayload(host, {
              number: 40,
              draft: true,
              title: 'WIP: Rework the pagination helpers',
            }),
          ]),
        ]);

        const page = await provider.pullRequests.list(REPOSITORY, { draft: true });

        assert.deepEqual(
          page.items.map((item) => item.number),
          [40],
        );
        assert.equal(calls[0]?.query?.draft, undefined);
      });

      it('derives the draft flag from the title prefix when the host omits it', async () => {
        const dto = pullPayload(host, { title: 'WIP: Rework the pagination helpers' });
        delete (dto as Record<string, unknown>).draft;
        const { provider } = harnessFor(host, [json('GET', PULL_PATH, dto)]);

        const pull = await provider.pullRequests.get(REPOSITORY, PULL_REQUEST_NUMBER);

        assert.equal(pull.isDraft, true);
      });

      it('creates a draft pull request with the product draft prefix', async () => {
        const expectedTitle = host === 'gitea' ? 'WIP: Add the tests' : '[WIP] Add the tests';
        const exchanges = [
          json('GET', LABELS_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
          json('POST', PULLS_PATH, pullPayload(host, { title: expectedTitle, draft: true }), {
            status: 201,
          }),
        ];
        if (host === 'forgejo') {
          exchanges.push(empty('POST', `${PULL_PATH}/requested_reviewers`, 201));
          exchanges.push(
            json('GET', PULL_PATH, pullPayload(host, { title: expectedTitle, draft: true })),
          );
        }
        const { provider, calls } = harnessFor(host, exchanges);

        const pull = await provider.pullRequests.create(REPOSITORY, {
          title: 'Add the tests',
          body: 'Covers the seam.',
          sourceRef: 'feature/tests',
          targetRef: 'main',
          isDraft: true,
          reviewers: [{ login: 'reviewer-one' }],
          labels: ['bug'],
        });

        assert.equal(pull.isDraft, true);
        assert.equal(pull.title, expectedTitle);

        const body = JSON.parse(String(calls[1]?.body)) as Record<string, unknown>;
        assert.equal(calls[1]?.method, 'POST');
        assert.equal(calls[1]?.path, PULLS_PATH);
        assert.equal(body.title, expectedTitle);
        assert.equal(body.head, 'feature/tests');
        assert.equal(body.base, 'main');
        assert.equal(body.body, 'Covers the seam.');
        assert.deepEqual(body.labels, [101]);
        // Chapter 6.1: only Gitea accepts reviewers in the creation body.
        assert.deepEqual(body.reviewers, host === 'gitea' ? ['reviewer-one'] : undefined);

        if (host === 'forgejo') {
          // Chapter 6.1: Forgejo applies reviewers in a documented follow-up request.
          assert.equal(calls[2]?.path, `${PULL_PATH}/requested_reviewers`);
          assert.deepEqual(JSON.parse(String(calls[2]?.body)), { reviewers: ['reviewer-one'] });
          assert.equal(calls[3]?.path, PULL_PATH);
          assert.equal(calls.length, 4);
        } else {
          assert.equal(calls.length, 2);
        }
      });

      it('reports a host that ignores the draft prefix', async () => {
        const { provider } = harnessFor(host, [
          json('POST', PULLS_PATH, pullPayload(host, { draft: false }), { status: 201 }),
        ]);

        await assert.rejects(
          () =>
            provider.pullRequests.create(REPOSITORY, {
              title: 'Add the tests',
              sourceRef: 'feature/tests',
              targetRef: 'main',
              isDraft: true,
            }),
          (error: unknown) => {
            assert.ok(error instanceof ValidationError);
            assert.ok(error.details?.fields?.isDraft !== undefined);
            return true;
          },
        );
      });

      it('updates a pull request with a partial patch', async () => {
        const { provider, calls } = harnessFor(host, [
          json('PATCH', PULL_PATH, pullPayload(host, { title: 'Renamed', state: 'closed' }), {
            status: 201,
          }),
        ]);

        const pull = await provider.pullRequests.update(REPOSITORY, PULL_REQUEST_NUMBER, {
          title: 'Renamed',
          state: 'closed',
        });

        assert.equal(pull.title, 'Renamed');
        assert.equal(calls[0]?.method, 'PATCH');
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { title: 'Renamed', state: 'closed' });
      });

      it('strips the draft prefix when a draft is published', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', PULL_PATH, pullPayload(host, { title: 'WIP: Add the tests', draft: true })),
          json('PATCH', PULL_PATH, pullPayload(host, { title: 'Add the tests', draft: false }), {
            status: 201,
          }),
        ]);

        const pull = await provider.pullRequests.update(REPOSITORY, PULL_REQUEST_NUMBER, {
          isDraft: false,
        });

        assert.equal(pull.isDraft, false);
        assert.deepEqual(
          calls.map((call) => call.method),
          ['GET', 'PATCH'],
        );
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { title: 'Add the tests' });
      });

      it('rejects clearing a pull request milestone before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.pullRequests.update(REPOSITORY, PULL_REQUEST_NUMBER, { milestone: null }),
          (error: unknown) => {
            assert.ok(error instanceof ValidationError);
            assert.ok(error.details?.fields?.milestone !== undefined);
            return true;
          },
        );
        await assert.rejects(
          () => provider.pullRequests.setMilestone(REPOSITORY, PULL_REQUEST_NUMBER, null),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('rejects a milestone number selector before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.pullRequests.setMilestone(REPOSITORY, PULL_REQUEST_NUMBER, { number: 2 }),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('refuses to merge without allowDestructive', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.pullRequests.merge(REPOSITORY, PULL_REQUEST_NUMBER),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'pullRequests.merge');
            assert.equal(error.reason, 'disabled');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('merges with the capitalized host merge body', async () => {
        const { provider, calls } = harnessFor(
          host,
          [
            empty('POST', `${PULL_PATH}/merge`, 200),
            json(
              'GET',
              PULL_PATH,
              pullPayload(host, {
                state: 'closed',
                merged: true,
                merged_at: '2024-05-05T09:00:00Z',
                merge_commit_sha: 'dddd4444',
              }),
            ),
          ],
          { allowDestructive: true },
        );

        const pull = await provider.pullRequests.merge(REPOSITORY, PULL_REQUEST_NUMBER, {
          method: 'squash',
          commitMessage: 'Squash the seam\n\nDetails follow.',
          deleteSourceBranch: true,
        });

        assert.equal(pull.state, 'merged');
        assert.equal(calls[0]?.method, 'POST');
        assert.equal(calls[0]?.path, `${PULL_PATH}/merge`);
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), {
          Do: 'squash',
          MergeTitleField: 'Squash the seam',
          // The message keeps everything after the first newline, blank line included.
          MergeMessageField: '\nDetails follow.',
          delete_branch_after_merge: true,
        });
        assert.equal(calls[1]?.path, PULL_PATH);
      });

      it('merges the recorded pull request', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'pull-request.merge.ok', {
          ...withAdapter(host),
          allowDestructive: true,
        });

        const pull = await provider.pullRequests.merge(REPOSITORY, PULL_REQUEST_NUMBER);

        assert.equal(pull.state, 'merged');
        assert.ok(pull.mergedAt !== null);
        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`POST ${PULL_PATH}/merge`, `GET ${PULL_PATH}`],
        );
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { Do: 'merge' });
      });

      it('closes and reopens a pull request', async () => {
        const { provider, calls } = harnessFor(host, [
          json('PATCH', PULL_PATH, pullPayload(host, { state: 'closed' }), { status: 201 }),
          json('PATCH', PULL_PATH, pullPayload(host), { status: 201 }),
        ]);

        const closed = await provider.pullRequests.close(REPOSITORY, PULL_REQUEST_NUMBER);
        const reopened = await provider.pullRequests.reopen(REPOSITORY, PULL_REQUEST_NUMBER);

        assert.equal(closed.state, 'closed');
        assert.equal(reopened.state, 'open');
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { state: 'closed' });
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { state: 'open' });
      });

      it('requests reviewers and re-reads the pull request', async () => {
        const { provider, calls } = harnessFor(host, [
          empty('POST', `${PULL_PATH}/requested_reviewers`, 201),
          json('GET', PULL_PATH, pullPayload(host)),
        ]);

        await provider.pullRequests.requestReviewers(REPOSITORY, PULL_REQUEST_NUMBER, [
          { login: 'reviewer-one' },
          { login: 'reviewer-two' },
        ]);

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`POST ${PULL_PATH}/requested_reviewers`, `GET ${PULL_PATH}`],
        );
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), {
          reviewers: ['reviewer-one', 'reviewer-two'],
        });
      });

      it('sets the label set through numeric ids', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', LABELS_PATH, labelPayloads(), { query: { page: '1', limit: '100' } }),
          empty('PATCH', PULL_PATH, 201),
          json('GET', PULL_PATH, pullPayload(host)),
        ]);

        await provider.pullRequests.setLabels(REPOSITORY, PULL_REQUEST_NUMBER, [
          'bug',
          'enhancement',
        ]);

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`GET ${LABELS_PATH}`, `PATCH ${PULL_PATH}`, `GET ${PULL_PATH}`],
        );
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { labels: [101, 102] });
      });

      it('clears the label set with an empty array', async () => {
        const { provider, calls } = harnessFor(host, [
          empty('PATCH', PULL_PATH, 201),
          json('GET', PULL_PATH, pullPayload(host, { labels: [] })),
        ]);

        await provider.pullRequests.setLabels(REPOSITORY, PULL_REQUEST_NUMBER, []);

        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { labels: [] });
      });

      it('sets the assignees through their logins', async () => {
        const { provider, calls } = harnessFor(host, [
          empty('PATCH', PULL_PATH, 201),
          json('GET', PULL_PATH, pullPayload(host)),
        ]);

        await provider.pullRequests.setAssignees(REPOSITORY, PULL_REQUEST_NUMBER, [
          { login: 'octo-user' },
        ]);

        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { assignees: ['octo-user'] });
      });

      it('rejects an assignee selector without a login', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.pullRequests.setAssignees(REPOSITORY, PULL_REQUEST_NUMBER, [{ id: '7' }]),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('sets the milestone by id and by title', async () => {
        const { provider, calls } = harnessFor(host, [
          empty('PATCH', PULL_PATH, 201),
          json('GET', PULL_PATH, pullPayload(host)),
          json('GET', '/repos/octo-org/demo-project/milestones', [milestonePayload()], {
            query: { state: 'all', page: '1', limit: '100' },
          }),
          empty('PATCH', PULL_PATH, 201),
          json('GET', PULL_PATH, pullPayload(host)),
        ]);

        await provider.pullRequests.setMilestone(REPOSITORY, PULL_REQUEST_NUMBER, { id: '501' });
        await provider.pullRequests.setMilestone(REPOSITORY, PULL_REQUEST_NUMBER, {
          title: 'v0.2',
        });

        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { milestone: 501 });
        assert.deepEqual(JSON.parse(String(calls[3]?.body)), { milestone: 501 });
        assert.equal(calls[2]?.path, '/repos/octo-org/demo-project/milestones');
      });

      it('rejects a pull-request number that is not a positive integer', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.pullRequests.get(REPOSITORY, 0),
          (error: unknown) => {
            assert.ok(error instanceof ValidationError);
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });
    });
  }
});
