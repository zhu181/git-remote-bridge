/**
 * The shared Gitea/Forgejo repository adapter — host-expansion spec chapter 6.1.
 *
 * Both products are served by one adapter, so every case runs against both hosts. Responses come
 * from recorded exchanges (fixtures for the recorded scenarios, hand-written payloads for the
 * write paths); no test in this file opens a socket.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  NetworkError,
  NotFoundError,
  RepoRefInvalidError,
} from '../../../src/index.js';

import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  exchangesFor,
  REPOSITORY,
} from '../../support/harness.js';
import {
  GITEA_HOSTS,
  empty,
  harnessFor,
  json,
  repositoryPayload,
  webBase,
  withAdapter,
} from './helpers.js';

const REPOSITORY_PATH = '/repos/octo-org/demo-project';
const BRANCH_PATH = `${REPOSITORY_PATH}/branches/main`;

describe('the Gitea repository adapter', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      it('maps the recorded repository onto the canonical shape', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'repository.get.ok',
          withAdapter(host),
        );
        const repo = await provider.repos.get(REPOSITORY);

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`GET ${REPOSITORY_PATH}`, `GET ${BRANCH_PATH}`],
        );

        assert.equal(repo.host, host);
        assert.equal(repo.id, '731');
        assert.equal(repo.uid, REPOSITORY);
        assert.equal(repo.name, 'demo-project');
        assert.equal(repo.fullName, REPOSITORY);
        assert.equal(repo.owner.login, 'octo-org');
        assert.equal(repo.owner.id, '42');
        assert.equal(repo.owner.kind, 'user');
        assert.equal(repo.description, 'Demo project used by the bridge fixture corpus');
        assert.equal(repo.visibility, 'public');
        assert.equal(repo.defaultBranch, 'main');
        assert.equal(repo.url, `${webBase(host)}/octo-org/demo-project`);
        assert.equal(repo.cloneUrl, `${webBase(host)}/octo-org/demo-project.git`);
        assert.equal(
          repo.sshUrl,
          `git@${webBase(host).replace('https://', '')}:octo-org/demo-project.git`,
        );
        assert.equal(repo.language, 'TypeScript');
        assert.deepEqual(repo.topics, ['git', 'bridge']);
        assert.equal(repo.stars, 12);
        assert.equal(repo.forks, 3);
        assert.equal(repo.openIssues, 2);
        assert.equal(repo.isArchived, false);
        assert.equal(repo.isFork, false);
        assert.equal(repo.isDisabled, false);
        // Chapter 6.1: the host never reports a push timestamp, so it is not invented.
        assert.equal(repo.pushedAt, null);
        // Chapter 6.1: only the Gitea name list exists, so there is no key or SPDX id.
        assert.equal(repo.license, null);
        assert.equal(repo.defaultBranchProtected, true);
      });

      it('exposes the recorded payload through the raw escape hatch', async () => {
        const recorded = exchangesFor(host, 'repository.get.ok')[0]?.body ?? 'null';
        const { provider } = buildScenarioHarness(
          host,
          'repository.get.ok',
          withAdapter(host, { includeRaw: true }),
        );
        const repo = await provider.repos.get(REPOSITORY);

        assert.equal(repo.raw?.host, host);
        assert.equal(repo.raw?.source, `${host}.rest`);
        assert.deepEqual(repo.raw?.payload, JSON.parse(recorded) as unknown);
      });

      it('reports the features of the repository from its flags', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'repository.get.ok',
          withAdapter(host),
        );
        const features = await provider.repositoryCapabilities(REPOSITORY);

        assert.equal(features.host, host);
        assert.equal(features.repo, REPOSITORY);
        assert.deepEqual(features.features, {
          issues: true,
          pullRequests: true,
          labels: true,
          milestones: true,
          discussions: false,
          wiki: true,
        });
        assert.deepEqual(features.unavailable, [
          { feature: 'discussions', reason: 'the host has no discussions API' },
        ]);
        // The feature payload is the repository document, fetched once and cached.
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.path, REPOSITORY_PATH);
      });

      it('rejects the repository with the normalized not-found error', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'repository.get.not-found',
          withAdapter(host),
        );

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof NotFoundError);
            assert.equal(error.host, host);
            assert.equal(error.code, 'not_found');
            assert.equal(error.status, 404);
            assert.equal(error.retryable, false);
            return true;
          },
        );
        assert.equal(calls.length, 1);
      });

      it('reports the features the repository disabled', async () => {
        const { provider } = buildScenarioHarness(
          host,
          'repository.get.issues-disabled',
          withAdapter(host),
        );
        const features = await provider.repositoryCapabilities(REPOSITORY);

        assert.equal(features.features.issues, false);
        assert.equal(features.features.pullRequests, true);
        assert.deepEqual(
          features.unavailable.map((entry) => entry.feature),
          ['issues', 'discussions'],
        );
      });

      it('refuses to read issues of a repository with issues disabled', async () => {
        const { provider, calls } = buildScenarioHarness(
          host,
          'repository.get.issues-disabled',
          withAdapter(host),
        );

        await assert.rejects(
          () => provider.issues.get(REPOSITORY, 42),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'issues.list');
            assert.equal(error.reason, 'unsupported');
            assert.equal(error.scope, 'repository');
            return true;
          },
        );
        // The gate resolves the repository flags first, then stops.
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.path, REPOSITORY_PATH);
      });

      it('fails with ENOMATCH instead of passing silently', async () => {
        const { provider } = buildHarnessWithExchanges(host, [], withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof NetworkError);
            assert.equal(error.code, 'network_error');
            assert.equal(error.details?.code, 'ENOMATCH');
            return true;
          },
        );
      });

      it('rejects a malformed repository reference before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.get('octo-org/demo-project/extra'),
          (error: unknown) => {
            assert.ok(error instanceof RepoRefInvalidError);
            assert.equal(error.code, 'repo_ref_invalid');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('lists the repositories of the account with explicit pagination', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', '/user/repos', [repositoryPayload(host)], {
            query: { page: '1', limit: '30' },
          }),
        ]);

        const page = await provider.repos.list({ order: { field: 'created', direction: 'desc' } });

        assert.equal(page.items.length, 1);
        assert.equal(page.items[0]?.fullName, REPOSITORY);
        assert.equal(calls[0]?.method, 'GET');
        assert.equal(calls[0]?.path, '/user/repos');
        assert.equal(calls[0]?.query?.page, '1');
        assert.equal(calls[0]?.query?.limit, '30');
        // Chapter 6.1: only Forgejo accepts the owned-repository ordering parameter.
        assert.equal(calls[0]?.query?.order_by, host === 'forgejo' ? 'newest' : undefined);
      });

      it('lists the repositories of another account through the user endpoint', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', '/users/other-user/repos', [repositoryPayload(host)]),
        ]);

        const page = await provider.repos.list({ account: 'other-user' });

        assert.equal(page.items.length, 1);
        assert.equal(calls[0]?.path, '/users/other-user/repos');
      });

      it('lists the repositories of an organization through the org endpoint', async () => {
        const { provider, calls } = harnessFor(host, [
          json('GET', '/orgs/octo-org/repos', [repositoryPayload(host)]),
        ]);

        await provider.repos.list({ scope: 'member', account: 'octo-org' });

        assert.equal(calls[0]?.path, '/orgs/octo-org/repos');
      });

      it('rejects the member scope without an account', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(() => provider.repos.list({ scope: 'member', account: '' }));
        assert.equal(calls.length, 0);
      });

      it('searches repositories through the search endpoint', async () => {
        const { provider, calls } = harnessFor(host, [
          json(
            'GET',
            '/repos/search',
            { ok: true, data: [repositoryPayload(host)] },
            {
              query: { q: 'demo', sort: 'alpha', order: 'asc' },
            },
          ),
        ]);

        const page = await provider.repos.list({ query: 'demo', order: { field: 'title' } });

        assert.equal(page.items.length, 1);
        assert.equal(calls[0]?.path, '/repos/search');
        assert.equal(calls[0]?.query?.q, 'demo');
        assert.equal(calls[0]?.query?.sort, 'alpha');
        assert.equal(calls[0]?.query?.order, 'asc');
      });

      it('rejects a search response that reports ok=false', async () => {
        const { provider } = harnessFor(host, [
          json('GET', '/repos/search', { ok: false, data: [] }),
        ]);

        await assert.rejects(() => provider.repos.list({ query: 'demo' }));
      });

      it('creates a repository under the user', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', '/user/repos', repositoryPayload(host), { status: 201 }),
        ]);

        const repo = await provider.repos.create({
          name: 'demo-project',
          description: 'Fixture project',
          visibility: 'public',
          initializeWithReadme: true,
        });

        assert.equal(repo.fullName, REPOSITORY);
        assert.equal(calls[0]?.method, 'POST');
        assert.equal(calls[0]?.path, '/user/repos');
        const body = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
        assert.deepEqual(body, {
          name: 'demo-project',
          description: 'Fixture project',
          private: false,
          auto_init: true,
          readme: 'Default',
        });
      });

      it('creates a repository under an organization', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', '/orgs/octo-org/repos', repositoryPayload(host), { status: 201 }),
        ]);

        await provider.repos.create({ name: 'demo-project', owner: 'octo-org' });

        assert.equal(calls[0]?.path, '/orgs/octo-org/repos');
      });

      it('degrades an internal visibility request to a private repository', async () => {
        const { provider, calls } = harnessFor(host, [
          json('POST', '/user/repos', repositoryPayload(host, { private: true }), { status: 201 }),
        ]);

        const repo = await provider.repos.create({ name: 'demo-project', visibility: 'internal' });

        assert.equal(repo.visibility, 'private');
        const body = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
        assert.equal(body.private, true);
      });

      it('updates a repository with a partial patch', async () => {
        const { provider, calls } = harnessFor(host, [
          json('PATCH', REPOSITORY_PATH, repositoryPayload(host, { description: 'Updated' }), {
            status: 201,
          }),
        ]);

        const repo = await provider.repos.update(REPOSITORY, { description: 'Updated' });

        assert.equal(repo.description, 'Updated');
        assert.equal(calls[0]?.method, 'PATCH');
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { description: 'Updated' });
      });

      it('writes topics through the separate topics endpoint and re-reads the repository', async () => {
        const { provider, calls } = harnessFor(host, [
          empty('PUT', `${REPOSITORY_PATH}/topics`, 204),
          json('GET', REPOSITORY_PATH, repositoryPayload(host, { topics: ['git'] })),
          json('GET', BRANCH_PATH, { name: 'main', protected: false }),
        ]);

        const repo = await provider.repos.update(REPOSITORY, { topics: ['git'] });

        assert.deepEqual(repo.topics, ['git']);
        assert.equal(repo.defaultBranchProtected, false);
        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.path}`),
          [`PUT ${REPOSITORY_PATH}/topics`, `GET ${REPOSITORY_PATH}`, `GET ${BRANCH_PATH}`],
        );
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { topics: ['git'] });
      });

      it('archives and unarchives a repository', async () => {
        const { provider, calls } = harnessFor(host, [
          json('PATCH', REPOSITORY_PATH, repositoryPayload(host, { archived: true }), {
            status: 201,
          }),
          json('PATCH', REPOSITORY_PATH, repositoryPayload(host, { archived: false }), {
            status: 201,
          }),
        ]);

        const archived = await provider.repos.archive(REPOSITORY);
        const unarchived = await provider.repos.unarchive(REPOSITORY);

        assert.equal(archived.isArchived, true);
        assert.equal(unarchived.isArchived, false);
        assert.deepEqual(JSON.parse(String(calls[0]?.body)), { archived: true });
        assert.deepEqual(JSON.parse(String(calls[1]?.body)), { archived: false });
      });

      it('refuses to delete a repository without allowDestructive', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.delete(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'repos.delete');
            assert.equal(error.reason, 'disabled');
            assert.equal(error.scope, 'host');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('deletes a repository when destructive writes are allowed', async () => {
        const { provider, calls } = harnessFor(host, [empty('DELETE', REPOSITORY_PATH)], {
          allowDestructive: true,
        });

        await provider.repos.delete(REPOSITORY);

        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.method, 'DELETE');
        assert.equal(calls[0]?.path, REPOSITORY_PATH);
      });

      it('rejects a readme request before any HTTP call', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.readme(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'repos.readme');
            assert.equal(error.reason, 'unsupported');
            assert.equal(error.scope, 'host');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('reports the capability table of the host', () => {
        const { provider } = harnessFor(host, []);
        const capabilities = provider.capabilities();

        assert.equal(capabilities.host, host);
        assert.equal(capabilities.features['repos.get']?.support, 'supported');
        assert.equal(capabilities.features['repos.readme']?.support, 'unsupported');
        assert.equal(capabilities.features['issues.transfer']?.support, 'unsupported');
        assert.equal(capabilities.features['pullRequests.draft']?.support, 'partial');
        assert.equal(capabilities.features['pullRequests.draft']?.whenUnsupported, 'degrade');
      });

      it('reports the rate-limit state of the transport', () => {
        const { provider } = harnessFor(host, []);

        // Chapter 5: the products publish no quota headers, so the state stays empty.
        assert.equal(provider.rateLimit().remaining, undefined);
        assert.equal(provider.rateLimit().exhausted, false);
      });
    });
  }
});
