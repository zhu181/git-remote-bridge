/**
 * The GitLab repository adapter — spec chapter 06 §9.1.
 *
 * Every request is answered by a recorded exchange through `RecordedTransport`; no test in this
 * file opens a socket.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { NetworkError, NotFoundError } from '../../../src/index.js';

import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  exchangesFor,
  REPOSITORY,
} from '../../support/harness.js';

const PROJECT_PATH = '/projects/octo-org%2Fdemo-project';
const REPOSITORY_BODY = JSON.parse(
  exchangesFor('gitlab', 'repository.get.ok')[0]?.body ?? 'null',
) as Record<string, unknown>;

describe('the GitLab repository adapter', () => {
  it('maps the recorded project onto the canonical shape', async () => {
    const { provider, calls } = buildScenarioHarness('gitlab', 'repository.get.ok');
    const repo = await provider.repos.get(REPOSITORY);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, PROJECT_PATH);

    assert.equal(repo.host, 'gitlab');
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.fullName, REPOSITORY);
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.owner.kind, 'group');
    assert.equal(repo.description, 'Fixture project');
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.defaultBranch, 'main');
    assert.equal(repo.url, 'https://gitlab.example.invalid/octo-org/demo-project');
    assert.equal(repo.cloneUrl, 'https://gitlab.example.invalid/octo-org/demo-project.git');
    assert.equal(repo.sshUrl, 'git@gitlab.example.invalid:octo-org/demo-project.git');
    assert.equal(repo.stars, 12);
    assert.equal(repo.license?.spdxId, 'MIT');
    assert.ok(repo.id.length > 0);
    assert.ok(repo.uid.length > 0);
  });

  it('exposes the recorded payload through the raw escape hatch', async () => {
    const { provider } = buildScenarioHarness('gitlab', 'repository.get.ok', { includeRaw: true });
    const repo = await provider.repos.get(REPOSITORY);

    assert.equal(repo.raw?.host, 'gitlab');
    assert.deepEqual(repo.raw?.payload, REPOSITORY_BODY);
  });

  it('reports the features of the project', async () => {
    const { provider } = buildScenarioHarness('gitlab', 'repository.get.ok');
    const features = await provider.repositoryCapabilities(REPOSITORY);

    assert.equal(features.host, 'gitlab');
    assert.equal(features.repo, REPOSITORY);
    assert.equal(features.features.issues, true);
    assert.equal(features.features.pullRequests, true);
  });

  it('rejects the repository with the normalized not-found error', async () => {
    const { provider, calls } = buildScenarioHarness('gitlab', 'repository.get.not-found');

    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NotFoundError);
        assert.equal(error.host, 'gitlab');
        assert.equal(error.code, 'not_found');
        assert.equal(error.status, 404);
        assert.equal(error.hostCode, '404 Project Not Found');
        assert.equal(error.retryable, false);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('reports the features the project disabled', async () => {
    const { provider } = buildScenarioHarness('gitlab', 'repository.get.issues-disabled');
    const features = await provider.repositoryCapabilities(REPOSITORY);

    assert.equal(features.repo, REPOSITORY);
    assert.equal(features.features.issues, false);
    assert.equal(features.features.pullRequests, true);
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildHarnessWithExchanges('gitlab', []);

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
});
