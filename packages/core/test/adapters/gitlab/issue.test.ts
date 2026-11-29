/**
 * The GitLab issue adapter — spec chapter 06 §9.1.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { NetworkError } from '../../../src/index.js';

import { bodyOf, buildScenarioChain, REPOSITORY } from '../../support/harness.js';

const PROJECT_PATH = '/projects/octo-org%2Fdemo-project';
const ITEM = { kind: 'issue', number: 42 } as const;

describe('the GitLab issue adapter', () => {
  it('maps the recorded issue onto the canonical shape', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['issue.get.ok']);
    const issue = await provider.issues.get(REPOSITORY, 42);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/issues/42`);

    assert.equal(issue.number, 42);
    assert.equal(issue.title, 'Fixtures drift');
    assert.equal(issue.state, 'open');
    assert.equal(issue.author.login, 'octo-user');
    assert.equal(issue.commentsCount, 2);
    assert.ok(Array.isArray(issue.labels));
    assert.equal(issue.url, 'https://gitlab.example.invalid/octo-org/demo-project/-/issues/42');
  });

  it('lists the recorded page with its request shape', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['issue.list.page1']);
    const page = await provider.issues.list(REPOSITORY, { limit: 2 });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/issues`);
    assert.deepEqual(calls[0]?.query, {
      per_page: 2,
      page: 1,
      scope: 'all',
      state: 'all',
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]?.number, 42);
  });

  it('creates an issue from the recorded exchange', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['issue.create.ok']);
    const issue = await provider.issues.create(REPOSITORY, {
      title: 'Recorded issue',
      body: 'Recorded issue body',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/issues`);
    assert.deepEqual(bodyOf(calls[0]), {
      title: 'Recorded issue',
      description: 'Recorded issue body',
      confidential: false,
    });
    assert.equal(issue.title, 'Fixture issue created');
    assert.equal(issue.state, 'open');
  });

  it('lists the recorded notes of the issue', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['comment.list.page1']);
    const page = await provider.comments.list(REPOSITORY, ITEM);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/issues/42/notes`);
    assert.deepEqual(calls[0]?.query, {
      per_page: 30,
      page: 1,
      sort: 'asc',
      order_by: 'created_at',
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.cursor, undefined);
    for (const comment of page.items) {
      assert.equal(comment.author.login, 'octo-user');
      assert.equal(comment.parent.number, 42);
      assert.equal(comment.isInternal, false);
      assert.ok(
        comment.body.includes('First comment by octo-user@example.invalid') ||
          comment.body === 'Second comment',
      );
    }
  });

  it('creates a note from the recorded exchange', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['comment.create.ok']);
    const comment = await provider.comments.create(REPOSITORY, ITEM, { body: 'Recorded comment' });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PROJECT_PATH}/issues/42/notes`);
    assert.deepEqual(bodyOf(calls[0]), {
      body: 'Recorded comment',
      confidential: false,
    });
    assert.equal(comment.body, 'Created from the recorded fixture.');
    assert.equal(comment.parent.number, 42);
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildScenarioChain('gitlab', []);

    await assert.rejects(
      () => provider.issues.get(REPOSITORY, 42),
      (error: unknown) => {
        assert.ok(error instanceof NetworkError);
        assert.equal(error.code, 'network_error');
        assert.equal(error.details?.code, 'ENOMATCH');
        return true;
      },
    );
  });
});
