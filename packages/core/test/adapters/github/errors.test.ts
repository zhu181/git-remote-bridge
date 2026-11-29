/**
 * The GitHub error adapter — spec chapter 06 §10.
 *
 * Every scenario replays one recorded failing exchange; the assertion is the normalized error
 * class, the preserved host status and the host error code, plus the attempt count the retry
 * budget of the transport produced (chapter 05 §8).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthError,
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

import { buildScenarioHarness, exchangesFor, REPOSITORY } from '../../support/harness.js';

const bodyOfScenario = (scenario: string): string =>
  exchangesFor('github', scenario)[0]?.body ?? '';

describe('the GitHub error adapter', () => {
  it('normalizes a not-found response', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.404');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof NotFoundError);
        assert.equal(error.code, 'not_found');
        assert.equal(error.status, 404);
        assert.equal(error.hostCode, 'Not Found');
        assert.equal(error.retryable, false);
        assert.equal(error.raw, bodyOfScenario('errors.404'));
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('normalizes an auth failure and never retries it', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.401');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof AuthError);
        assert.equal(error.code, 'auth_failed');
        assert.equal(error.status, 401);
        assert.equal(error.hostCode, 'Bad credentials');
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('classifies a 403 without a rate-limit signal as a permission error', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.403');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof PermissionError);
        assert.equal(error.status, 403);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('classifies a 403 whose body announces a secondary rate limit', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.403-rate-limit');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof RateLimitError);
        assert.equal(error.code, 'rate_limited');
        assert.equal(error.status, 403);
        assert.equal(error.retryable, true);
        return true;
      },
    );
    // Without a wait hint the transport does not retry (chapter 05 §8).
    assert.equal(calls.length, 1);
  });

  it('normalizes a conflict', async () => {
    const { provider } = buildScenarioHarness('github', 'errors.409');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => error instanceof ConflictError && error.status === 409,
    );
  });

  it('normalizes an unknown status as an upstream error', async () => {
    const { provider } = buildScenarioHarness('github', 'errors.418');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof UpstreamError);
        assert.equal(error.status, 418);
        return true;
      },
    );
  });

  it('normalizes a validation failure with its host fields', async () => {
    const { provider } = buildScenarioHarness('github', 'errors.422');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, 'invalid_input');
        assert.equal(error.status, 422);
        assert.equal(error.hostCode, 'Validation Failed');
        return true;
      },
    );
  });

  it('normalizes a server failure after the retry budget is exhausted', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.500');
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

  it('normalizes a recorded socket failure', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.network');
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

  it('normalizes a recorded timeout and never retries it', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'errors.timeout');
    await assert.rejects(
      () => provider.repos.get(REPOSITORY),
      (error: unknown) => {
        assert.ok(error instanceof TimeoutError);
        assert.equal(error.code, 'timeout');
        assert.equal(error.details?.timeoutMs, 30_000);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('refuses a destructive operation without the opt-in', async () => {
    const { provider, calls } = buildScenarioHarness('github', 'repository.get.ok');
    await assert.rejects(
      () => provider.repos.delete(REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'unsupported_capability');
        assert.equal((error as { capability?: string }).capability, 'repos.delete');
        assert.equal((error as { reason?: string }).reason, 'disabled');
        assert.equal((error as { scope?: string }).scope, 'host');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });
});
