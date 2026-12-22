/**
 * The shared Gitea/Forgejo issue adapter — host-expansion spec chapter 6.1.
 *
 * The recorded scenarios cover reads and creation; the remaining writes use hand-written exchanges
 * so the request bodies (milestone clearing, due-date clearing, the lock key) can be asserted.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, ValidationError } from '../../../src/index.js';

import {
  buildScenarioChain,
  buildScenarioHarness,
  ISSUE_NUMBER,
  REPOSITORY,
} from '../../support/harness.js';
import {
  GITEA_HOSTS,
  empty,
  harnessFor,
  issuePayload,
  json,
  labelPayloads,
  milestonePayload,
  repoGet,
  webBase,
  withAdapter,
} from './helpers.js';

const REPO_PATH = '/repos/octo-org/demo-project';
const ISSUES_PATH = `${REPO_PATH}/issues`;
const ISSUE_PATH = `${ISSUES_PATH}/${ISSUE_NUMBER}`;

describe('the Gitea issue adapter', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      it('maps the recorded issue onto the canonical shape', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'issue.get.ok', withAdapter(host));
        const issue = await provider.issues.get(REPOSITORY, ISSUE_NUMBER);

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`GET ${REPO_PATH}`, `GET ${ISSUE_PATH}`],
        );

        assert.equal(issue.host, host);
        assert.equal(issue.repo.fullName, REPOSITORY);
        assert.equal(issue.number, ISSUE_NUMBER);
        assert.equal(issue.uid, `${REPOSITORY}#${String(ISSUE_NUMBER)}`);
        assert.equal(issue.title, 'The paging cursor skips the last page');
        assert.equal(issue.state, 'open');
        assert.equal(issue.author.login, 'octo-user');
        assert.equal(issue.labels[0]?.name, 'bug');
        assert.equal(issue.milestone?.id, '501');
        assert.equal(issue.milestone?.uid, `${REPOSITORY}#milestones/501`);
        assert.equal(issue.milestone?.dueOn, '2024-06-30');
        assert.equal(issue.url, `${webBase(host)}/octo-org/demo-project/issues/42`);
        // Chapter 6.1: the host reports no state reason, no internal flag and no comment count.
        assert.equal(issue.stateReason, undefined);
        assert.equal(issue.isInternal, false);
        assert.equal(issue.closedBy, null);
        assert.equal(issue.commentsCount, null);
        assert.equal(issue.dueOn, null);
        assert.equal(issue.locked, false);
      });

      it('lists issues with the recorded numeric page', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'issue.list.page1',
          withAdapter(host),
        );

        const page = await provider.issues.list(REPOSITORY, { state: 'all', limit: 2 });

        assert.deepEqual(
          page.items.map((item) => item.number),
          [42, 38],
        );
        assert.equal(page.items[1]?.state, 'closed');
        const list = calls[1];
        assert.equal(list?.path, ISSUES_PATH);
        assert.equal(list?.query?.state, 'all');
        assert.equal(list?.query?.type, 'issues');
        assert.equal(list?.query?.page, '1');
        assert.equal(list?.query?.limit, '2');
      });

      it('translates the list filters the host understands', async () => {
        const { provider, calls } = harnessFor(host, [repoGet(host), json('GET', ISSUES_PATH, [])]);

        await provider.issues.list(REPOSITORY, {
          labels: ['bug', 'enhancement'],
          assignee: { login: 'octo-user' },
          search: 'cursor',
          since: '2024-05-01T00:00:00Z',
          order: { field: 'updated', direction: 'asc' },
        });

        const list = calls[1];
        assert.equal(list?.query?.labels, 'bug,enhancement');
        assert.equal(list?.query?.assignee, 'octo-user');
        assert.equal(list?.query?.q, 'cursor');
        assert.equal(list?.query?.since, '2024-05-01T00:00:00Z');
        // Chapter 6.1: Gitea pins the issue order, Forgejo accepts `sort`.
        assert.equal(list?.query?.sort, host === 'forgejo' ? 'leastupdate' : undefined);
        assert.equal(list?.query?.order, undefined);
      });

      it('creates the recorded issue', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'issue.create.ok',
          withAdapter(host),
        );

        const issue = await provider.issues.create(REPOSITORY, {
          title: 'Document the Forgejo draft prefix',
          body: 'The draft marker differs per product.',
          assignees: [{ login: 'octo-user' }],
        });

        assert.equal(issue.number, 45);
        assert.equal(issue.state, 'open');
        assert.equal(calls[1]?.method, 'POST');
        assert.equal(calls[1]?.path, ISSUES_PATH);
      });

      it('writes the due date as an end-of-day timestamp', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('POST', ISSUES_PATH, issuePayload(host, { number: 46 }), { status: 201 }),
        ]);

        await provider.issues.create(REPOSITORY, { title: 'Add a due date', dueOn: '2024-07-31' });

        const body = JSON.parse(String(calls[1]?.body)) as Record<string, unknown>;
        assert.equal(body.due_date, '2024-07-31T23:59:59Z');
      });

      it('rejects a malformed due date before any request', async () => {
        const { provider, calls } = harnessFor(host, [repoGet(host)]);

        await assert.rejects(
          () => provider.issues.create(REPOSITORY, { title: 'Bad date', dueOn: '31.07.2024' }),
          (error: unknown) => error instanceof ValidationError,
        );
        // The repository flags are resolved before the due date is validated.
        assert.equal(calls.length, 1);
      });

      it('rejects the internal flag of the canonical model', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.issues.create(REPOSITORY, { title: 'Internal', isInternal: true }),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'issues.internal');
            assert.equal(error.reason, 'field');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('clears the milestone with the zero sentinel', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host, { milestone: null }), { status: 201 }),
        ]);

        const issue = await provider.issues.update(REPOSITORY, ISSUE_NUMBER, { milestone: null });

        assert.equal(issue.milestone, null);
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { milestone: 0 });
      });

      it('clears the due date with the unset flag', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host), { status: 201 }),
        ]);

        await provider.issues.update(REPOSITORY, ISSUE_NUMBER, { dueOn: null });

        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { unset_due_date: true });
      });

      it('sets the due date on update as an end-of-day timestamp', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host, { due_date: '2024-07-31T23:59:59Z' }), {
            status: 201,
          }),
        ]);

        const issue = await provider.issues.update(REPOSITORY, ISSUE_NUMBER, {
          dueOn: '2024-07-31',
        });

        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { due_date: '2024-07-31T23:59:59Z' });
        assert.equal(issue.dueOn, '2024-07-31');
      });

      it('drops the state reason it cannot represent', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host, { state: 'closed' }), { status: 201 }),
        ]);

        await provider.issues.update(REPOSITORY, ISSUE_NUMBER, {
          state: 'closed',
          stateReason: 'not_planned',
        });

        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { state: 'closed' });
      });

      it('closes and reopens an issue', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host, { state: 'closed' }), { status: 201 }),
          json('PATCH', ISSUE_PATH, issuePayload(host), { status: 201 }),
        ]);

        const closed = await provider.issues.close(REPOSITORY, ISSUE_NUMBER);
        const reopened = await provider.issues.reopen(REPOSITORY, ISSUE_NUMBER);

        assert.equal(closed.state, 'closed');
        assert.equal(reopened.state, 'open');
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { state: 'closed' });
        assert.deepEqual(JSON.parse(String(calls[2]?.body)), { state: 'open' });
        // The repository flags are resolved once and cached.
        assert.equal(calls.length, 3);
      });

      it('locks and unlocks an issue with the product lock key', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          empty('PUT', `${ISSUE_PATH}/lock`, 204),
          json('GET', ISSUE_PATH, issuePayload(host, { is_locked: true })),
          empty('DELETE', `${ISSUE_PATH}/lock`, 204),
          json('GET', ISSUE_PATH, issuePayload(host)),
        ]);

        const locked = await provider.issues.lock(REPOSITORY, ISSUE_NUMBER, true);
        const unlocked = await provider.issues.lock(REPOSITORY, ISSUE_NUMBER, false);

        assert.equal(locked.locked, true);
        assert.equal(unlocked.locked, false);
        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [
            `GET ${REPO_PATH}`,
            `PUT ${ISSUE_PATH}/lock`,
            `GET ${ISSUE_PATH}`,
            `DELETE ${ISSUE_PATH}/lock`,
            `GET ${ISSUE_PATH}`,
          ],
        );
        // Chapter 6.1: the lock reason key differs between the products.
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), {
          [host === 'gitea' ? 'lock_reason' : 'reason']: '',
        });
      });

      it('rejects a transfer before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.issues.transfer(REPOSITORY, ISSUE_NUMBER, 'octo-org/other-project'),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'issues.transfer');
            assert.equal(error.reason, 'unsupported');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('replaces the label set through numeric ids', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('GET', `${REPO_PATH}/labels`, labelPayloads(), {
            query: { page: '1', limit: '100' },
          }),
          empty('PUT', `${ISSUE_PATH}/labels`, 200),
          json('GET', ISSUE_PATH, issuePayload(host)),
        ]);

        await provider.issues.setLabels(REPOSITORY, ISSUE_NUMBER, ['bug', 'enhancement']);

        assert.deepEqual(JSON.parse(String(calls[2]?.body)), { labels: [101, 102] });
        assert.equal(calls[2]?.method, 'PUT');
        assert.equal(calls[3]?.path, ISSUE_PATH);
      });

      it('clears the label set with the collection delete', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          empty('DELETE', `${ISSUE_PATH}/labels`, 204),
          json('GET', ISSUE_PATH, issuePayload(host, { labels: [] })),
        ]);

        await provider.issues.setLabels(REPOSITORY, ISSUE_NUMBER, []);

        assert.equal(calls[1]?.method, 'DELETE');
        assert.equal(calls[1]?.path, `${ISSUE_PATH}/labels`);
        assert.equal(calls[1]?.body, undefined);
      });

      it('sets the assignees through their logins', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host), { status: 201 }),
          json('GET', ISSUE_PATH, issuePayload(host)),
        ]);

        await provider.issues.setAssignees(REPOSITORY, ISSUE_NUMBER, [
          { login: 'octo-user' },
          { login: 'reviewer-one' },
        ]);

        assert.deepEqual(JSON.parse(String(calls[1]?.body)), {
          assignees: ['octo-user', 'reviewer-one'],
        });
      });

      it('sets and clears the milestone', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('PATCH', ISSUE_PATH, issuePayload(host, { milestone: milestonePayload() }), {
            status: 201,
          }),
          json('GET', ISSUE_PATH, issuePayload(host, { milestone: milestonePayload() })),
          json('PATCH', ISSUE_PATH, issuePayload(host, { milestone: null }), { status: 201 }),
          json('GET', ISSUE_PATH, issuePayload(host, { milestone: null })),
        ]);

        await provider.issues.setMilestone(REPOSITORY, ISSUE_NUMBER, { id: '501' });
        const cleared = await provider.issues.setMilestone(REPOSITORY, ISSUE_NUMBER, null);

        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { milestone: 501 });
        assert.deepEqual(JSON.parse(String(calls[3]?.body)), { milestone: 0 });
        assert.equal(cleared.milestone, null);
      });

      it('finds the milestone by title', async () => {
        const { provider, calls } = harnessFor(host, [
          repoGet(host),
          json('GET', `${REPO_PATH}/milestones`, [milestonePayload()], {
            query: { state: 'all', page: '1', limit: '100' },
          }),
          json('PATCH', ISSUE_PATH, issuePayload(host), { status: 201 }),
        ]);

        await provider.issues.update(REPOSITORY, ISSUE_NUMBER, { milestone: { title: 'v0.2' } });

        assert.equal(calls[1]?.path, `${REPO_PATH}/milestones`);
        assert.deepEqual(JSON.parse(String(calls[2]?.body)), { milestone: 501 });
      });

      it('reports a milestone title the repository does not have', async () => {
        const { provider } = harnessFor(host, [
          repoGet(host),
          json('GET', `${REPO_PATH}/milestones`, [milestonePayload()], {
            query: { state: 'all', page: '1', limit: '100' },
          }),
        ]);

        await assert.rejects(
          () => provider.issues.update(REPOSITORY, ISSUE_NUMBER, { milestone: { title: 'v9' } }),
          (error: unknown) => {
            assert.equal((error as { code?: string }).code, 'not_found');
            return true;
          },
        );
      });

      it('rejects an issue number that is not numeric', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.issues.get(REPOSITORY, 'abc'),
          (error: unknown) => error instanceof ValidationError,
        );
        assert.equal(calls.length, 0);
      });

      it('walks both recorded list pages', async () => {
        const { provider, calls } = buildScenarioChain(
          host,
          ['issue.list.page1'],
          withAdapter(host),
        );

        const page = await provider.issues.list(REPOSITORY, { state: 'all', limit: 2 });

        assert.equal(page.items.length, 2);
        assert.equal(calls.length, 2);
      });
    });
  }
});
