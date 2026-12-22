/**
 * Bitbucket Cloud repository adapter tests — spec chapter 06 §6.2 (repos.*).
 *
 * Every supported call replays through the real transport stack against inline exchanges;
 * unsupported capability cases must reject with zero recorded requests.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  REPO,
  REPO_PATH,
  USER_UUID,
  assertBearerHeader,
  bitbucketHarness,
  page,
  repoDto,
  userDto,
} from './helpers.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { bodyOf } from '../../support/harness.js';

describe('the Bitbucket repository adapter', () => {
  it('maps a repository GET through the canonical model', async () => {
    const { provider, calls } = bitbucketHarness([{ path: REPO_PATH, body: repoDto() }]);
    const repo = await provider.repos.get(REPO);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, REPO_PATH);
    assertBearerHeader(calls[0]);

    assert.equal(repo.host, 'bitbucket');
    assert.equal(repo.fullName, 'octo-org/demo-project');
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.visibility, 'public');
    assert.equal(repo.defaultBranch, 'main');
    assert.equal(repo.cloneUrl, `https://bitbucket.example.invalid/${REPO}.git`);
    assert.equal(repo.sshUrl, `git@bitbucket.example.invalid:${REPO}.git`);
    assert.equal(repo.stars, 0);
    assert.equal(repo.openIssues, 0);
    assert.equal(repo.pushedAt, null);
  });

  it('maps private repositories and feature flags', async () => {
    const { provider } = bitbucketHarness([
      {
        path: REPO_PATH,
        body: repoDto({
          is_private: true,
          has_issues: true, // legacy flag must be ignored (CHANGE-3401)
          has_wiki: true,
        }),
      },
    ]);
    const repo = await provider.repos.get(REPO);

    assert.equal(repo.visibility, 'private');
    assert.equal(repo.isArchived, false);
    assert.equal(repo.isDisabled, false);
    assert.equal(repo.isTemplate, false);
  });

  it('resolves repository capabilities from the cached repository DTO', async () => {
    const { provider, calls } = bitbucketHarness([{ path: REPO_PATH, body: repoDto() }]);

    const first = await provider.repositoryCapabilities(REPO);
    const second = await provider.repositoryCapabilities(REPO);

    assert.equal(calls.length, 1, 'the repository DTO must be fetched once');
    assert.equal(first.host, 'bitbucket');
    assert.equal(first.repo, REPO);
    assert.equal(first.features.issues, false);
    assert.equal(first.features.pullRequests, true);
    assert.equal(first.features.labels, false);
    assert.equal(first.features.milestones, false);
    assert.deepEqual(second, first);
  });

  it('lists repositories for an explicit account with one call per page', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: '/repositories/octo-org',
        query: { pagelen: '30', page: '1' },
        body: page([repoDto()]),
      },
    ]);

    const result = await provider.repos.list({ account: 'octo-org' });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, '/repositories/octo-org');
    assert.deepEqual(calls[0]?.query, { pagelen: '30', page: '1' });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.fullName, REPO);
    assert.equal(result.cursor, undefined);
  });

  it('enumerates workspaces when no account is given', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: '/user/workspaces',
        query: { pagelen: '100', page: '1' },
        body: page([
          { type: 'workspace', uuid: '{1111-2222}', slug: 'octo-org' },
          { type: 'workspace', uuid: '{3333-4444}', slug: 'octo-labs' },
        ]),
      },
      { path: '/repositories/octo-org', body: page([repoDto()]) },
      { path: '/repositories/octo-labs', body: page([]) },
    ]);

    const result = await provider.repos.list({});

    assert.equal(calls.length, 3);
    assert.equal(calls[0]?.path, '/user/workspaces');
    assert.deepEqual(
      calls.slice(1).map((call) => call.path),
      ['/repositories/octo-org', '/repositories/octo-labs'],
    );
    assert.equal(result.items.length, 1);
  });

  it('passes role, q, and sort filters to the workspace listing', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: '/repositories/octo-org',
        query: { pagelen: '10', page: '1', role: 'owner', q: 'demo', sort: '-created_on' },
        body: page([repoDto()]),
      },
    ]);

    await provider.repos.list({
      account: 'octo-org',
      scope: 'owned',
      query: 'demo',
      order: { field: 'created', direction: 'desc' },
      limit: 10,
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.query, {
      pagelen: '10',
      page: '1',
      role: 'owner',
      q: 'demo',
      sort: '-created_on',
    });
  });

  it('exposes the opaque next cursor from the last workspace page', async () => {
    const next = `https://api.bitbucket.example.invalid/2.0/repositories/octo-org?pagelen=30&page=2`;
    const { provider } = bitbucketHarness([
      { path: '/repositories/octo-org', body: page([repoDto()], next) },
    ]);

    const result = await provider.repos.list({ account: 'octo-org' });

    assert.ok(result.cursor);
    assert.match(result.cursor ?? '', /^grb_/);
  });

  it('creates a repository with scm git and private visibility', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        method: 'POST',
        path: '/repositories/octo-org/new-project',
        body: repoDto({ name: 'new-project' }),
      },
    ]);

    const repo = await provider.repos.create({
      name: 'new-project',
      owner: 'octo-org',
      description: 'Created by the fixture test',
      visibility: 'private',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, '/repositories/octo-org/new-project');
    assert.deepEqual(bodyOf(calls[0]), {
      scm: 'git',
      name: 'new-project',
      description: 'Created by the fixture test',
      is_private: true,
    });
    assert.equal(repo.name, 'new-project');
  });

  it('rejects internal visibility on create before any request', async () => {
    const { provider, calls } = bitbucketHarness([]);

    await assert.rejects(
      provider.repos.create({ name: 'new-project', owner: 'octo-org', visibility: 'internal' }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('updates a repository with only the provided fields', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'PUT', path: REPO_PATH, body: repoDto({ description: 'Updated' }) },
    ]);

    await provider.repos.update(REPO, { description: 'Updated' });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'PUT');
    assert.deepEqual(bodyOf(calls[0]), {
      description: 'Updated',
    });
  });

  it('requires the destructive gate before deleting a repository', async () => {
    const denied = bitbucketHarness([]);
    await assert.rejects(denied.provider.repos.delete(REPO), (error: { code: string }) => {
      assert.equal(error.code, 'unsupported_capability');
      return true;
    });
    assert.equal(denied.calls.length, 0);

    const allowed = bitbucketHarness([{ method: 'DELETE', path: REPO_PATH, status: 204 }], {
      allowDestructive: true,
    });
    await allowed.provider.repos.delete(REPO);
    assert.equal(allowed.calls.length, 1);
    assert.equal(allowed.calls[0]?.method, 'DELETE');
  });

  it('fails archive, unarchive, and readme before any request', async () => {
    const { provider, calls } = bitbucketHarness([]);

    for (const attempt of [
      () => provider.repos.archive(REPO),
      () => provider.repos.unarchive(REPO),
      () => provider.repos.readme(REPO),
    ]) {
      await assert.rejects(attempt, (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      });
    }
    assert.equal(calls.length, 0);
  });

  it('surfaces host errors with the bitbucket host id', async () => {
    const { provider } = bitbucketHarness([
      {
        path: REPO_PATH,
        status: 404,
        body: {
          type: 'error',
          error: { message: 'Repository octo-org/demo-project not found' },
        },
      },
    ]);

    await assert.rejects(provider.repos.get(REPO), (error: { code: string; host: string }) => {
      assert.equal(error.code, 'not_found');
      assert.equal(error.host, 'bitbucket');
      return true;
    });
  });

  it('maps the workspace owner even when links are missing', async () => {
    const { provider } = bitbucketHarness([
      { path: REPO_PATH, body: repoDto({ owner: userDto({ links: undefined }) }) },
    ]);
    const repo = await provider.repos.get(REPO);
    assert.equal(repo.owner.id, USER_UUID);
    assert.equal(repo.owner.url, null);
  });
});
