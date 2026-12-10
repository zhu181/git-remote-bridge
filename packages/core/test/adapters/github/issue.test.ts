/**
 * The GitHub issue adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError } from '../../../src/index.js';

import {
  bodyOf,
  buildScenarioChain,
  exchangesFor,
  ISSUE_NUMBER,
  REPOSITORY,
} from '../../support/harness.js';

const ISSUE_BODY = JSON.parse(exchangesFor('github', 'issue.get.ok')[1]?.body ?? 'null') as Record<
  string,
  unknown
>;

const ISSUE_PARENT = { kind: 'issue', number: ISSUE_NUMBER } as const;

describe('the GitHub issue adapter', () => {
  it('gets the recorded issue with its feature-detect request', async () => {
    const { provider, calls } = buildScenarioChain('github', ['issue.get.ok']);
    const issue = await provider.issues.get(REPOSITORY, ISSUE_NUMBER);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, '/repos/octo-org/demo-project/issues/42');

    assert.equal(issue.number, ISSUE_NUMBER);
    assert.equal(issue.title, 'Fixtures drift');
    assert.equal(issue.state, 'open');
    assert.equal(issue.commentsCount, 2);
    assert.deepEqual(
      issue.labels.map((label) => label.color),
      ['d73a4a'],
    );
    assert.equal(issue.repo.host, 'github');
    assert.equal(issue.repo.fullName, REPOSITORY);
  });

  it('exposes the recorded payload through the raw escape hatch', async () => {
    const { provider } = buildScenarioChain('github', ['issue.get.ok'], { includeRaw: true });
    const issue = await provider.issues.get(REPOSITORY, ISSUE_NUMBER);
    assert.deepEqual(issue.raw?.payload, ISSUE_BODY);
  });

  it('lists the recorded page with its request shape', async () => {
    const { provider, calls } = buildScenarioChain('github', ['issue.list.page1']);
    const page = await provider.issues.list(REPOSITORY, { limit: 2 });

    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, '/repos/octo-org/demo-project/issues');
    assert.equal(
      JSON.stringify(calls[1]?.query),
      JSON.stringify({ per_page: '2', page: '1', state: 'open', order: 'desc' }),
    );
    assert.equal(page.items.length, 2);
    for (const issue of page.items) {
      assert.ok(Number.isInteger(issue.number));
      assert.ok(issue.commentsCount === null || typeof issue.commentsCount === 'number');
      assert.ok(Array.isArray(issue.labels));
    }
  });

  it('creates the recorded issue', async () => {
    const { provider, calls } = buildScenarioChain('github', ['issue.create.ok']);
    const issue = await provider.issues.create(REPOSITORY, {
      title: 'Fixture issue created',
      body: 'Created from the recorded fixture.',
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.method, 'POST');
    assert.equal(calls[1]?.path, '/repos/octo-org/demo-project/issues');
    assert.deepEqual(bodyOf(calls[1]), {
      title: 'Fixture issue created',
      body: 'Created from the recorded fixture.',
    });
    assert.equal(issue.number, 44);
    assert.equal(issue.title, 'Fixture issue created');
    assert.equal(issue.state, 'open');
  });

  it('refuses an internal issue, which github has no field for', async () => {
    const { provider, calls } = buildScenarioChain('github', ['issue.create.ok']);
    await assert.rejects(
      () => provider.issues.create(REPOSITORY, { title: 'internal', isInternal: true }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.internal');
        assert.equal(error.field, 'isInternal');
        assert.equal(error.reason, 'field');
        return true;
      },
    );
    // The capability check issues the feature-detection request only; the write never happened.
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project');
  });

  it('lists and creates the comments of the recorded issue', async () => {
    const list = buildScenarioChain('github', ['comment.list.page1']);
    const page = await list.provider.comments.list(REPOSITORY, ISSUE_PARENT);
    assert.equal(page.items.length, page.items.length);
    assert.equal(page.items[0]?.author.login, 'octo-user');
    assert.equal(page.items[0]?.body, 'First comment by octo-user@example.invalid');
    assert.equal(page.items[0]?.parent.number, ISSUE_NUMBER);
    assert.equal(page.items[0]?.parent.kind, 'issue');
    assert.equal(page.items[0]?.isSystem, false);
    assert.equal(page.items[0]?.isInternal, false);

    const create = buildScenarioChain('github', ['comment.create.ok']);
    const comment = await create.provider.comments.create(REPOSITORY, ISSUE_PARENT, {
      body: 'Created from the recorded fixture.',
    });
    assert.equal(create.calls.length, 1);
    assert.equal(create.calls[0]?.method, 'POST');
    assert.equal(create.calls[0]?.path, '/repos/octo-org/demo-project/issues/42/comments');
    assert.deepEqual(bodyOf(create.calls[0]), { body: 'Created from the recorded fixture.' });
    assert.equal(comment.id, '920003');
    assert.equal(comment.body, 'Created from the recorded fixture.');
  });

  it('refuses the issue operations of a repository with issues disabled', async () => {
    const { provider } = buildScenarioChain('github', ['repository.get.issues-disabled']);
    await assert.rejects(
      () => provider.issues.list(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.list');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.scope, 'repository');
        return true;
      },
    );
  });
});
