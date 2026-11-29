/**
 * The GitHub repository adapter — spec chapter 06 §9.1.
 *
 * Every test replays a recorded exchange: no test in this file opens a socket.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { NetworkError, NotFoundError } from '../../../src/index.js';

import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  exchangesFor,
  REPOSITORY,
} from '../../support/harness.js';

const REPOSITORY_BODY = JSON.parse(
  exchangesFor('github', 'repository.get.ok')[0]?.body ?? 'null',
) as Record<string, unknown>;

describe('the GitHub repository adapter', () => {
  it('maps the recorded repository onto the canonical shape', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'repository.get.ok');
    const repo = await provider.repos.get(REPOSITORY);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, '/repos/octo-org/demo-project');

    assert.equal(repo.host, 'github');
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.fullName, REPOSITORY);
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.owner.kind, 'organization');
    assert.equal(repo.description, 'Fixture repository');
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.defaultBranch, 'main');
    assert.equal(repo.url, 'https://github.example.invalid/octo-org/demo-project');
    assert.equal(repo.stars, 12);
    assert.equal(repo.license?.spdxId, 'MIT');
    assert.ok(repo.id.length > 0);
    assert.ok(repo.uid.length > 0);
  });

  it('exposes the recorded payload through the raw escape hatch', async () => {
    const { provider } = buildScenarioHarness('github', 'repository.get.ok', { includeRaw: true });
    const repo = await provider.repos.get(REPOSITORY);

    assert.equal(repo.raw?.host, 'github');
    assert.deepEqual(repo.raw?.payload, REPOSITORY_BODY);
  });

  it('reports the features of the repository', async () => {
    const { provider } = buildScenarioHarness('github', 'repository.get.ok');
    const features = await provider.repositoryCapabilities(REPOSITORY);

    assert.equal(features.host, 'github');
    assert.equal(features.repo, REPOSITORY);
    assert.equal(features.features.issues, true);
    assert.equal(features.features.discussions, false);
  });

  it('rejects the repository with the normalized not-found error', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'repository.get.not-found');

    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NotFoundError);
        assert.equal(error.host, 'github');
        assert.equal(error.status, 404);
        assert.equal(error.code, 'not_found');
        assert.equal(error.hostCode, 'Not Found');
        assert.equal(error.retryable, false);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('rejects the issue operations of a repository with issues disabled', async () => {
    const { provider } = buildScenarioHarness('github', 'repository.get.issues-disabled');
    const features = await provider.repositoryCapabilities(REPOSITORY);
    assert.equal(features.features.issues, false);

    await assert.rejects(
      () => provider.issues.get(REPOSITORY, 42),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'unsupported_capability');
        assert.equal((error as { capability?: string }).capability, 'issues.list');
        assert.equal((error as { reason?: string }).reason, 'unsupported');
        assert.equal((error as { scope?: string }).scope, 'repository');
        return true;
      },
    );
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildHarnessWithExchanges('github', []);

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
