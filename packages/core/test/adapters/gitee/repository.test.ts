/**
 * The Gitee repository adapter — spec chapter 06 §6.3 (repositories).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  RepoRefInvalidError,
  RepoHostMismatchError,
  ValidationError,
  type Repo,
} from '../../../src/index.js';
import { REPOSITORY } from '../../support/harness.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import {
  assertFormToken,
  assertQueryToken,
  formFields,
  giteeHarness,
  giteeScenario,
  HOST,
  REPO,
  REPO_PATH,
  repoDto,
} from './helpers.js';
import { response } from '../../support/mapping.js';

describe('the Gitee repository adapter', () => {
  it('maps the recorded repository and its protected-branch probe', async () => {
    const { provider, calls } = giteeScenario('repository.get.ok', { includeRaw: true });
    const repo = await provider.repos.get(REPOSITORY);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, REPO_PATH);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, `${REPO_PATH}/branches/main`);
    assertQueryToken(calls[0]);
    assertQueryToken(calls[1]);

    assert.equal(repo.host, 'gitee');
    assert.equal(repo.id, '1234567');
    assert.equal(repo.uid, REPO);
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.fullName, REPO);
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.owner.kind, 'organization');
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.defaultBranch, 'main');
    assert.equal(repo.defaultBranchProtected, true);
    assert.equal(repo.isFork, false);
    assert.equal(repo.isArchived, false);
    assert.equal(repo.isDisabled, false);
    assert.equal(repo.isTemplate, false);
    assert.deepEqual(repo.topics, []);
    assert.equal(repo.url, 'https://gitee.example.invalid/octo-org/demo-project');
    assert.equal(repo.cloneUrl, 'https://gitee.example.invalid/octo-org/demo-project.git');
    assert.equal(repo.sshUrl, 'git@gitee.example.invalid:octo-org/demo-project.git');
    assert.equal(repo.license?.key, '');
    assert.equal(repo.license?.name, 'MIT License');
    assert.equal(repo.license?.spdxId, null);
    assert.equal(repo.createdAt, '2024-03-01T10:00:00.000Z');
    assert.equal(repo.updatedAt, '2026-11-18T08:12:00.000Z');
    assert.equal(repo.pushedAt, '2026-11-18T08:12:00.000Z');
    assert.equal(repo.raw?.host, HOST);
    assert.equal(repo.raw?.source, 'gitee.rest');
    assert.equal((repo.raw?.payload as { full_name?: string }).full_name, REPO);
  });

  it('maps the recorded not-found error with the Gitee request id', async () => {
    const { provider, calls } = giteeScenario('repository.get.not-found');

    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        const failure = error as {
          code?: string;
          host?: string;
          status?: number;
          details?: { hostRequestId?: string };
        };
        assert.equal(failure.host, 'gitee');
        assert.equal(failure.code, 'not_found');
        assert.equal(failure.status, 404);
        assert.equal(failure.details?.hostRequestId, 'req-gitee-not-found-1');
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('keeps defaultBranchProtected null when the branch probe fails', async () => {
    const { provider, calls } = giteeHarness([
      response(REPO_PATH, repoDto()),
      response(`${REPO_PATH}/branches/main`, { message: 'Not Found' }, { status: 404 }),
    ]);
    const repo = await provider.repos.get(REPO);

    assert.equal(calls.length, 2);
    assert.equal(repo.defaultBranchProtected, null);
  });

  it('resolves repository features from the repository GET response', async () => {
    const { provider, calls } = giteeScenario('repository.get.ok');
    const caps = await provider.repositoryCapabilities(REPOSITORY);
    const cached = await provider.repositoryCapabilities(REPOSITORY);

    assert.equal(calls.length, 1);
    assert.equal(caps.host, 'gitee');
    assert.equal(caps.repo, REPO);
    assert.equal(caps.features.issues, true);
    assert.equal(caps.features.pullRequests, true);
    assert.equal(caps.features.labels, true);
    assert.equal(caps.features.milestones, true);
    assert.equal(caps.features.discussions, false);
    assert.equal(caps.features.wiki, true);
    assert.deepEqual(caps, cached);
  });

  it('reports disabled features and refuses issue calls with zero extra requests', async () => {
    const { provider, calls } = giteeScenario('repository.get.issues-disabled');
    const caps = await provider.repositoryCapabilities(REPOSITORY);

    assert.equal(caps.features.issues, false);
    assert.equal(
      caps.unavailable.some((entry) => entry.feature === 'issues'),
      true,
    );
    assert.equal(calls.length, 1);

    await assert.rejects(
      () => provider.issues.list(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.code, 'unsupported_capability');
        assert.equal(error.capability, 'issues.list');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.scope, 'repository');
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('lists repositories for the requested scope, account, query and order', async () => {
    const { provider, calls } = giteeHarness([
      response('/user/repos', [repoDto()], {
        headers: { 'x-total-count': '2' },
      }),
    ]);
    const page = await provider.repos.list({
      scope: 'member',
      query: 'demo',
      order: { field: 'updated', direction: 'asc' },
      limit: 1,
    });

    assert.equal(page.items.length, 1);
    assert.ok(page.cursor);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, '/user/repos');
    assert.equal(calls[0]?.query?.page, '1');
    assert.equal(calls[0]?.query?.per_page, '1');
    assert.equal(calls[0]?.query?.affiliation, 'collaborator,organization_member');
    assert.equal(calls[0]?.query?.q, 'demo');
    assert.equal(calls[0]?.query?.sort, 'updated');
    assert.equal(calls[0]?.query?.direction, 'asc');
    assertQueryToken(calls[0]);
    const decoded = decodePageCursor(page.cursor ?? '', HOST);
    assert.equal(decoded.page, 2);
    assert.equal(decoded.perPage, 1);
  });

  it('uses owned scope and the user repository endpoint for another account', async () => {
    const { provider, calls } = giteeHarness([
      response('/users/other-user/repos', [repoDto()]),
      response('/user/repos', [repoDto()]),
    ]);
    await provider.repos.list({ scope: 'owned', account: 'other-user' });
    await provider.repos.list({ scope: 'owned' });

    assert.equal(calls[0]?.path, '/users/other-user/repos');
    assert.equal(calls[0]?.query?.affiliation, undefined);
    assert.equal(calls[1]?.path, '/user/repos');
    assert.equal(calls[1]?.query?.affiliation, 'owner');
  });

  it('returns the next cursor from a full page and accepts it on page 2', async () => {
    const { provider, calls } = giteeHarness([
      response('/user/repos', [repoDto()], {
        headers: { 'x-total-count': '2' },
      }),
      response(
        '/user/repos',
        [repoDto({ id: 7002, name: 'second', full_name: 'octo-org/second' })],
        {
          headers: { 'x-total-count': '1' },
        },
      ),
    ]);
    const first = await provider.repos.list({ limit: 1 });
    assert.ok(first.cursor);
    const second = await provider.repos.list({ limit: 1, cursor: first.cursor });
    assert.equal(second.items[0]?.fullName, 'octo-org/second');
    assert.equal(calls[1]?.query?.page, '2');
    assert.equal(second.cursor, undefined);
  });

  it('creates a user repository using a form write with Gitee visibility semantics', async () => {
    const { provider, calls } = giteeHarness([
      response(
        '/user/repos',
        repoDto({ id: 7010, full_name: 'octo-org/new-repo', name: 'new-repo' }),
        {
          method: 'POST',
          status: 201,
        },
      ),
    ]);
    const repo = await provider.repos.create({
      name: 'new-repo',
      description: 'Created fixture',
      visibility: 'private',
      initializeWithReadme: true,
      isTemplate: true,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, '/user/repos');
    assertFormToken(calls[0]);
    assert.deepEqual(formFields(calls[0]), {
      name: 'new-repo',
      description: 'Created fixture',
      private: 'true',
      auto_init: 'true',
    });
    assert.equal(repo.fullName, 'octo-org/new-repo');
  });

  it('creates an organization repository with public=2 for internal visibility', async () => {
    const { provider, calls } = giteeHarness([
      response('/orgs/fixture%20org/repos', repoDto({ full_name: 'fixture org/team-repo' }), {
        method: 'POST',
        status: 201,
      }),
    ]);
    await provider.repos.create({
      name: 'team-repo',
      owner: 'fixture org',
      visibility: 'internal',
      description: 'Internal fixture',
    });

    assert.equal(calls[0]?.path, '/orgs/fixture%20org/repos');
    assertFormToken(calls[0]);
    assert.deepEqual(formFields(calls[0]), {
      name: 'team-repo',
      description: 'Internal fixture',
      public: '2',
    });
  });

  it('updates a repository with PATCH form fields and always sends name', async () => {
    const { provider, calls } = giteeHarness([
      response(REPO_PATH, repoDto({ description: 'Updated' }), { method: 'PATCH' }),
    ]);
    const repo = await provider.repos.update(REPO, {
      description: 'Updated',
      homepage: null,
      defaultBranch: 'develop',
      visibility: 'public',
      topics: ['ignored'],
    });

    assert.equal(calls[0]?.method, 'PATCH');
    assert.equal(calls[0]?.path, REPO_PATH);
    assertFormToken(calls[0]);
    assert.deepEqual(formFields(calls[0]), {
      name: 'demo-project',
      description: 'Updated',
      homepage: '',
      default_branch: 'develop',
      private: 'false',
    });
    assert.equal(repo.description, 'Updated');
  });

  it('degrades internal visibility on update to private', async () => {
    const { provider, calls } = giteeHarness([
      response(REPO_PATH, repoDto({ private: true, public: false }), { method: 'PATCH' }),
    ]);
    const repo = await provider.repos.update(REPO, { visibility: 'internal' });

    assert.equal(calls[0]?.form?.['private'], 'true');
    assert.equal(repo.visibility, 'private');
  });

  it('deletes a repository only when the destructive gate is enabled', async () => {
    const blocked = giteeHarness([]);
    await assert.rejects(
      () => blocked.provider.repos.delete(REPO),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.reason, 'disabled');
        assert.equal(error.capability, 'repos.delete');
        return true;
      },
    );
    assert.equal(blocked.calls.length, 0);

    const allowed = giteeHarness(
      [response(REPO_PATH, undefined, { method: 'DELETE', status: 204 })],
      {
        allowDestructive: true,
      },
    );
    await allowed.provider.repos.delete(REPO);
    assert.equal(allowed.calls.length, 1);
    assert.equal(allowed.calls[0]?.method, 'DELETE');
    assert.equal(allowed.calls[0]?.path, REPO_PATH);
    assertQueryToken(allowed.calls[0]);
  });

  it('rejects archive and unarchive preflight with zero requests', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () => provider.repos.archive(REPO),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'repos.archive');
        assert.equal(error.reason, 'unsupported');
        return true;
      },
    );
    await assert.rejects(
      () => provider.repos.unarchive(REPO),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'repos.unarchive');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('reads a README with an optional ref', async () => {
    const body = {
      content: 'IyBSRUFETUU=',
      encoding: 'base64',
      html_url: 'https://gitee.example.invalid/octo-org/demo-project/blob/main/README.md',
      name: 'README.md',
      path: 'README.md',
      sha: 'abc123',
    };
    const { provider, calls } = giteeHarness([
      response(`${REPO_PATH}/readme`, body),
      response(`${REPO_PATH}/readme`, body),
    ]);
    const readme = await provider.repos.readme(REPO);
    await provider.repos.readme(REPO, { ref: 'develop' });

    assert.equal(readme.content, 'IyBSRUFETUU=');
    assert.equal(readme.encoding, 'base64');
    assert.equal(readme.name, 'README.md');
    assert.equal(calls[0]?.query?.ref, undefined);
    assert.equal(calls[0]?.query?.access_token !== undefined, true);
    assert.equal(calls[1]?.query?.ref, 'develop');
  });

  it('rejects unsafe repository references and foreign hosts before network', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () => provider.repos.get('octo-org/demo-project/extra'),
      (error: unknown) => {
        assert.ok(error instanceof RepoRefInvalidError);
        assert.equal(error.code, 'repo_ref_invalid');
        return true;
      },
    );
    await assert.rejects(
      () => provider.repos.get('../escape'),
      (error: unknown) => {
        assert.ok(error instanceof RepoRefInvalidError);
        return true;
      },
    );
    await assert.rejects(
      () => provider.repos.get('https://github.example.invalid/octo-org/demo-project'),
      (error: unknown) => error instanceof RepoHostMismatchError,
    );
    assert.equal(calls.length, 0);
  });

  it('rejects invalid provider list options preflight', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () => provider.repos.list({ cursor: 'not-a-cursor' }),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('maps the canonical Repo shape without inventing absent fields', async () => {
    const { provider } = giteeHarness([
      response(
        REPO_PATH,
        repoDto({
          description: null,
          homepage: null,
          license: null,
          ssh_url: undefined,
          fork: true,
          public: false,
          private: false,
          internal: true,
        }),
      ),
    ]);
    const repo: Repo = await provider.repos.get(REPO);
    assert.equal(repo.visibility, 'internal');
    assert.equal(repo.description, null);
    assert.equal(repo.homepage, null);
    assert.equal(repo.license, null);
    assert.equal(repo.sshUrl, null);
    assert.equal(repo.isFork, true);
  });
});
