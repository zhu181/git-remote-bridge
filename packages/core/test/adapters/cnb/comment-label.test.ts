import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, NotFoundError, ValidationError } from '../../../src/index.js';
import { bodyOf } from '../../support/harness.js';
import { response } from '../../support/mapping.js';
import {
  REPO,
  REPO_PATH,
  assertCnbCall,
  assertCnbHeaders,
  cnbHarness,
  cnbScenario,
  commentDto,
  labelDto,
} from './helpers.js';

const ISSUE_COMMENTS = `${REPO_PATH}/-/issues/42/comments`;
const LABELS = `${REPO_PATH}/-/labels`;

describe('CNB adapter comments', () => {
  it('lists issue comments without actor lookups (fixture)', async () => {
    const harness = cnbScenario('comment.list.page1');
    const page = await harness.provider.comments.list(REPO, { kind: 'issue', number: 42 });

    assert.equal(harness.calls.length, 1);
    assertCnbHeaders(harness.calls[0]);
    assertCnbCall(harness.calls[0], 'GET', ISSUE_COMMENTS, {
      page: 1,
      page_size: 30,
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]!.id, '7001');
    assert.equal(page.items[0]!.parent.kind, 'issue');
    assert.equal(page.items[0]!.parent.number, 42);
    assert.equal(page.items[0]!.author.login, 'octo-user');
    assert.equal(page.items[0]!.author.url, null);
    assert.equal(page.items[0]!.inReplyToId, null);
  });

  it('creates an issue comment and resolves its author (fixture)', async () => {
    const harness = cnbScenario('comment.create.ok');
    const comment = await harness.provider.comments.create(
      REPO,
      { kind: 'issue', number: 42 },
      { body: 'Created from fixture' },
    );

    assert.equal(harness.calls.length, 2);
    assertCnbCall(harness.calls[0], 'POST', ISSUE_COMMENTS);
    assert.deepEqual(bodyOf(harness.calls[0]), { body: 'Created from fixture' });
    assertCnbCall(harness.calls[1], 'GET', '/users/octo-user');
    assert.equal(comment.id, '7003');
    assert.equal(comment.parent.kind, 'issue');
    assert.equal(comment.parent.number, 42);
    assert.equal(comment.author.url, 'https://cnb.example.invalid/octo-user');
    assert.equal(comment.inReplyToId, null);
  });

  it('uses pull-request comment paths and drops reply linkage (inline)', async () => {
    const harness = cnbHarness([
      response(
        `${REPO_PATH}/-/pulls/41/comments`,
        commentDto({
          id: '7004',
          body: 'Top level reply',
          author: undefined,
        }),
        { method: 'POST', status: 201 },
      ),
      response(
        `${REPO_PATH}/-/pulls/41/comments/7004`,
        commentDto({
          id: '7004',
          body: 'Fetched comment',
          author: undefined,
        }),
      ),
    ]);
    const created = await harness.provider.comments.create(
      REPO,
      { kind: 'pull_request', number: 41 },
      { body: 'Top level reply', inReplyToId: '7000' },
    );

    assertCnbCall(harness.calls[0], 'POST', `${REPO_PATH}/-/pulls/41/comments`);
    assert.deepEqual(bodyOf(harness.calls[0]), { body: 'Top level reply' });
    assert.equal(created.inReplyToId, null);

    const fetched = await harness.provider.comments.get(REPO, '7004');
    assertCnbCall(harness.calls[1], 'GET', `${REPO_PATH}/-/pulls/41/comments/7004`);
    assert.equal(fetched.parent.kind, 'pull_request');
    assert.equal(fetched.parent.number, 41);
    assert.equal(fetched.body, 'Fetched comment');
  });

  it('rejects internal comments before any request', async () => {
    const harness = cnbHarness([]);
    await assert.rejects(
      harness.provider.comments.create(
        REPO,
        { kind: 'issue', number: 42 },
        { body: 'Internal', isInternal: true },
      ),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'comments.internal');
        return true;
      },
    );
    assert.equal(harness.calls.length, 0);
  });

  it('remembers comment routes from list responses and updates in place', async () => {
    const harness = cnbHarness([
      response(ISSUE_COMMENTS, [commentDto({ id: '7005', author: undefined })]),
      response(
        `${ISSUE_COMMENTS}/7005`,
        commentDto({
          id: '7005',
          body: 'Edited comment',
          author: undefined,
        }),
        { method: 'PATCH' },
      ),
    ]);

    await harness.provider.comments.list(REPO, { kind: 'issue', number: 42 });
    const updated = await harness.provider.comments.update(REPO, '7005', {
      body: 'Edited comment',
    });

    assertCnbCall(harness.calls[0], 'GET', ISSUE_COMMENTS, { page: 1, page_size: 30 });
    assertCnbCall(harness.calls[1], 'PATCH', `${ISSUE_COMMENTS}/7005`);
    assert.deepEqual(bodyOf(harness.calls[1]), { body: 'Edited comment' });
    assert.equal(updated.body, 'Edited comment');
    assert.equal(updated.parent.number, 42);
  });

  it('requires a known parent route before get/update and rejects delete', async () => {
    const harness = cnbHarness([]);
    await assert.rejects(harness.provider.comments.get(REPO, 'unknown-1'), (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.match(error.message, /has no known parent; list the parent comments first/);
      return true;
    });
    await assert.rejects(
      harness.provider.comments.update(REPO, 'unknown-2', { body: 'x' }),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.match(error.message, /has no known parent; get or list the comment first/);
        return true;
      },
    );
    await assert.rejects(harness.provider.comments.delete(REPO, '7001'), (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'comments.delete');
      return true;
    });
    assert.equal(harness.calls.length, 0);
  });
});

describe('CNB adapter labels', () => {
  it('lists labels with pagination (fixture)', async () => {
    const harness = cnbScenario('label.list.ok');
    const page = await harness.provider.labels.list(REPO);

    assert.equal(harness.calls.length, 1);
    assertCnbHeaders(harness.calls[0]);
    assertCnbCall(harness.calls[0], 'GET', LABELS, { page: 1, page_size: 30 });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]!.name, 'fixture');
    assert.equal(page.items[0]!.description, 'Fixture label');
    assert.equal(page.items[0]!.color, 'c5def5');
    assert.equal(page.cursor, undefined);
  });

  it('creates a label, strips # from the color, and drops default (fixture)', async () => {
    const harness = cnbScenario('label.create.ok');
    const label = await harness.provider.labels.create(REPO, {
      name: 'fixture-label',
      color: '#1d76db',
      description: 'Created from fixture',
      default: true,
    });

    assert.equal(harness.calls.length, 1);
    assertCnbCall(harness.calls[0], 'POST', LABELS);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      name: 'fixture-label',
      color: '1d76db',
      description: 'Created from fixture',
    });
    assert.equal(label.name, 'fixture-label');
    assert.equal(label.color, '1d76db');
    assert.equal(label.default, false);
  });

  it('gets a label by paging all labels, caching the exact match, then reports misses', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) =>
      labelDto({ id: `l-${index}`, name: `label-${index}` }),
    );
    const harness = cnbHarness([
      response(LABELS, firstPage),
      response(LABELS, [labelDto({ id: 'l-target', name: 'fixture', color: '0075ca' })]),
    ]);

    const found = await harness.provider.labels.get(REPO, 'fixture');
    assert.equal(found.name, 'fixture');
    assert.equal(found.color, '0075ca');
    assert.equal(harness.calls.length, 2);
    assertCnbCall(harness.calls[0], 'GET', LABELS, { page: 1, page_size: 100 });
    assertCnbCall(harness.calls[1], 'GET', LABELS, { page: 2, page_size: 100 });

    const cached = await harness.provider.labels.get(REPO, 'fixture');
    assert.equal(cached.name, 'fixture');
    assert.equal(harness.calls.length, 2);

    await assert.rejects(harness.provider.labels.get(REPO, 'missing'), (error: unknown) => {
      assert.ok(error instanceof NotFoundError);
      assert.equal(error.message, 'CNB label missing was not found');
      assert.equal(error.status, 404);
      return true;
    });
    assert.equal(harness.calls.length, 2);
  });

  it('treats a short first page of labels as a complete cache', async () => {
    const harness = cnbHarness([response(LABELS, [labelDto({ name: 'triage' })])]);
    await harness.provider.labels.list(REPO);
    const cached = await harness.provider.labels.get(REPO, 'triage');
    assert.equal(cached.name, 'triage');
    await assert.rejects(harness.provider.labels.get(REPO, 'absent'), (error: unknown) => {
      assert.ok(error instanceof NotFoundError);
      return true;
    });
    assert.equal(harness.calls.length, 1);
  });

  it('falls back to fetching all labels when create returns no identity', async () => {
    const harness = cnbHarness([
      response(LABELS, {}, { method: 'POST', status: 201 }),
      response(LABELS, [labelDto({ id: 'l-new', name: 'new-label', color: '00ff00' })]),
    ]);
    const created = await harness.provider.labels.create(REPO, { name: 'new-label' });
    assert.equal(created.name, 'new-label');
    assert.equal(harness.calls.length, 2);
    assertCnbCall(harness.calls[0], 'POST', LABELS);
    assertCnbCall(harness.calls[1], 'GET', LABELS, { page: 1, page_size: 100 });
  });

  it('updates a label with the encoded old name and stripped color', async () => {
    const harness = cnbHarness([
      response(
        `${LABELS}/old%20name`,
        { id: 'label-old', name: 'new-name', color: '123456', description: 'Updated' },
        { method: 'PATCH' },
      ),
    ]);
    const updated = await harness.provider.labels.update(REPO, 'old name', {
      name: 'new-name',
      color: '#123456',
      description: 'Updated',
    });

    assert.equal(harness.calls.length, 1);
    assertCnbCall(harness.calls[0], 'PATCH', `${LABELS}/old%20name`);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      new_name: 'new-name',
      color: '123456',
      description: 'Updated',
    });
    assert.equal(updated.name, 'new-name');
    assert.equal(updated.color, '123456');
  });

  it('gates label deletion behind allowDestructive', async () => {
    const blocked = cnbHarness([]);
    await assert.rejects(blocked.provider.labels.delete(REPO, 'triage'), (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'labels.delete');
      assert.equal(error.reason, 'disabled');
      return true;
    });
    assert.equal(blocked.calls.length, 0);

    const allowed = cnbHarness(
      [
        response(`${LABELS}/good%20first%20issue`, undefined, {
          method: 'DELETE',
          status: 204,
          rawBody: '',
        }),
      ],
      { allowDestructive: true },
    );
    await allowed.provider.labels.delete(REPO, 'good first issue');
    assert.equal(allowed.calls.length, 1);
    assertCnbCall(allowed.calls[0], 'DELETE', `${LABELS}/good%20first%20issue`);
  });
});
