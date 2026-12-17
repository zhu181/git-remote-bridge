/**
 * The GitLab adapter against the recorded error corpus — spec chapter 06 §10.
 *
 * One scenario per error class: the recorded exchange is replayed through `RecordedTransport`
 * and the adapter must fail with the normalized class, status and host code.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthError,
  CapabilityUnsupportedError,
  ConflictError,
  HostUnavailableError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  TimeoutError,
  UpstreamError,
  ValidationError,
} from '../../../src/index.js';

import { buildScenarioChain, REPOSITORY } from '../../support/harness.js';

/** The error scenarios of chapter 06 §10 and the class each one normalizes to. */
const SCENARIOS: { scenario: string; status: number }[] = [
  { scenario: 'errors.404', status: 404 },
  { scenario: 'errors.401', status: 401 },
  { scenario: 'errors.403', status: 403 },
  { scenario: 'errors.403-rate-limit', status: 429 },
  { scenario: 'errors.409', status: 409 },
  { scenario: 'errors.418', status: 418 },
  { scenario: 'errors.422', status: 400 },
];

describe('the GitLab adapter against the recorded error corpus', () => {
  for (const { scenario, status } of SCENARIOS) {
    it(`normalizes ${scenario} with status ${status}`, async () => {
      const { provider, calls } = buildScenarioChain('gitlab', [scenario]);

      await assert.rejects(
        () => provider.repos.get(REPOSITORY),
        (error: unknown) => {
          const failure = error as { code?: string; host?: string; status?: number };
          assert.equal(failure.host, 'gitlab');
          assert.equal(failure.status, status);
          assert.ok(
            [
              'not_found',
              'auth_failed',
              'permission_denied',
              'rate_limited',
              'conflict',
              'upstream_error',
              'invalid_input',
            ].includes(failure.code ?? ''),
            `unexpected code ${failure.code ?? ''}`,
          );
          return true;
        },
      );
      assert.equal(calls.length, 1);
    });
  }

  it('normalizes 404 as NotFoundError', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.404']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NotFoundError);
        assert.equal(error.code, 'not_found');
        assert.equal(error.status, 404);
        assert.equal(error.hostCode, '404 Project Not Found');
        assert.equal(error.retryable, false);
        return true;
      },
    );
  });

  it('normalizes 401 as AuthError', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['errors.401']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof AuthError);
        assert.equal(error.code, 'auth_failed');
        assert.equal(error.status, 401);
        assert.equal(error.hostCode, '401 Unauthorized');
        assert.equal(error.retryable, false);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('normalizes 403 as PermissionError', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.403']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof PermissionError);
        assert.equal(error.code, 'permission_denied');
        assert.equal(error.status, 403);
        return true;
      },
    );
  });

  it('normalizes 429 as RateLimitError with the retry-after hint', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.403-rate-limit']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof RateLimitError);
        assert.equal(error.code, 'rate_limited');
        assert.equal(error.status, 429);
        assert.equal(error.hostCode, 'Retry later');
        return true;
      },
    );
  });

  it('normalizes 409 as ConflictError', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.409']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof ConflictError);
        assert.equal(error.code, 'conflict');
        return true;
      },
    );
  });

  it('normalizes 400 as ValidationError with the host fields', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.422']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, 'invalid_input');
        assert.equal(error.status, 400);
        assert.equal(error.hostCode, 'title is missing');
        return true;
      },
    );
  });

  it('normalizes 500 as HostUnavailableError after four attempts', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['errors.500']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof HostUnavailableError);
        assert.equal(error.code, 'host_unavailable');
        assert.equal(error.status, 500);
        assert.equal(error.retryable, true);
        assert.equal(error.details?.attempts, 4);
        return true;
      },
    );
    assert.equal(calls.length, 4);
  });

  it('normalizes 418 as UpstreamError', async () => {
    const { provider } = buildScenarioChain('gitlab', ['errors.418']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof UpstreamError);
        assert.equal(error.code, 'upstream_error');
        assert.equal(error.status, 418);
        return true;
      },
    );
  });

  it('normalizes a reset connection as NetworkError after four attempts', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['errors.network']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NetworkError);
        assert.equal(error.code, 'network_error');
        assert.equal(error.details?.code, 'ECONNRESET');
        return true;
      },
    );
    assert.equal(calls.length, 4);
  });

  it('normalizes a timeout as TimeoutError on the first attempt', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['errors.timeout']);
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof TimeoutError);
        assert.equal(error.code, 'timeout');
        assert.equal(error.details?.timeoutMs, 30000);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('refuses a destructive operation without the opt-in', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['repository.get.ok']);
    await assert.rejects(
      () => provider.labels.delete(REPOSITORY, 'enhancement'),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.code, 'unsupported_capability');
        assert.equal(error.capability, 'labels.delete');
        assert.equal(error.reason, 'disabled');
        assert.equal(error.scope, 'host');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('rejects an unsupported capability of the host', async () => {
    const { provider } = buildScenarioChain('gitlab', ['repository.get.ok']);
    await assert.rejects(
      () => provider.issues.transfer(REPOSITORY, 42, 'octo-org/other'),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.transfer');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.scope, 'host');
        return true;
      },
    );
  });

  it('rejects repos.readme before any host call (GitLab has no canonical README)', async () => {
    const { provider, calls } = buildScenarioChain('gitlab', ['repository.get.ok']);
    await assert.rejects(
      () => provider.repos.readme(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.code, 'unsupported_capability');
        assert.equal(error.capability, 'repos.readme');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.scope, 'host');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('fails with ENOMATCH instead of passing silently', async () => {
    const { provider } = buildScenarioChain('gitlab', []);

    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NetworkError);
        assert.equal(error.code, 'network_error');
        assert.equal(error.details?.code, 'ENOMATCH');
        assert.ok(error.raw === undefined || typeof error.raw === 'string');
        return true;
      },
    );
  });
});
