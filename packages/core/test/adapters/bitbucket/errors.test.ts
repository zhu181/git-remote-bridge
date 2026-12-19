/**
 * Bitbucket Cloud adapter error normalization tests — spec chapters 05 §5.8 and 06 §6.2.
 *
 * The transcribed error fixtures exercise HTTP 4xx/5xx, Bitbucket's 555/429 semantics, the
 * non-JSON (HTML) 401 defense, ECONNRESET/timeout, and the ENOMATCH replay guard.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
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

import { REPO, bitbucketHarness, bitbucketScenario } from './helpers.js';

test('errors.404 normalizes to NotFoundError with the X-Request-Id detail', async () => {
  const h = bitbucketScenario('errors.404');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, 'not_found');
    assert.equal(err.host, 'bitbucket');
    assert.equal(err.status, 404);
    assert.equal(err.retryable, false);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-404');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.401 stays an AuthError even when the body is HTML', async () => {
  const h = bitbucketScenario('errors.401');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.code, 'auth_failed');
    assert.equal(err.status, 401);
    assert.equal(err.retryable, false);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-401');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403 normalizes to PermissionError', async () => {
  const h = bitbucketScenario('errors.403');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof PermissionError);
    assert.equal(err.code, 'permission_denied');
    assert.equal(err.status, 403);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-403');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403-rate-limit maps a Bitbucket 403 rate signal to RateLimitError', async () => {
  const h = bitbucketScenario('errors.403-rate-limit');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof RateLimitError);
    assert.equal(err.code, 'rate_limited');
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-403-rl');
    assert.equal(err.retryAfterMs, 60_000);
    return true;
  });
});

test('errors.409 normalizes to ConflictError', async () => {
  const h = bitbucketScenario('errors.409');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof ConflictError);
    assert.equal(err.code, 'conflict');
    assert.equal(err.status, 409);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-409');
    return true;
  });
});

test('errors.418 normalizes to UpstreamError', async () => {
  const h = bitbucketScenario('errors.418');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof UpstreamError);
    assert.equal(err.code, 'upstream_error');
    assert.equal(err.status, 418);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-418');
    return true;
  });
});

test('errors.422 normalizes to ValidationError', async () => {
  const h = bitbucketScenario('errors.422');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof ValidationError);
    assert.equal(err.code, 'invalid_input');
    assert.equal(err.status, 422);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-422');
    return true;
  });
});

test('errors.500 normalizes to HostUnavailableError after retries', async () => {
  const h = bitbucketScenario('errors.500');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof HostUnavailableError);
    assert.equal(err.code, 'host_unavailable');
    assert.equal(err.status, 500);
    assert.equal(err.retryable, true);
    assert.equal(err.details?.attempts, 4);
    assert.equal(err.details?.hostRequestId, 'req-bitbucket-err-500');
    return true;
  });
  assert.equal(h.calls.length, 4);
});

test('errors.network normalizes ECONNRESET to NetworkError after retries', async () => {
  const h = bitbucketScenario('errors.network');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NetworkError);
    assert.equal(err.code, 'network_error');
    assert.equal(err.details?.code, 'ECONNRESET');
    return true;
  });
  assert.ok(h.calls.length > 1);
});

test('errors.timeout normalizes ETIMEDOUT to TimeoutError with timeoutMs', async () => {
  const h = bitbucketScenario('errors.timeout');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof TimeoutError);
    assert.equal(err.code, 'timeout');
    assert.equal(err.details?.timeoutMs, 30_000);
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('an unmatched replay fails with NetworkError ENOMATCH instead of passing silently', async () => {
  const h = bitbucketHarness([]);
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NetworkError);
    assert.equal(err.code, 'network_error');
    assert.equal(err.details?.code, 'ENOMATCH');
    return true;
  });
});

test('every unsupported operation rejects before any HTTP request', async () => {
  const h = bitbucketHarness([]);
  const { provider } = h;

  const expectUnsupported = async (attempt: () => Promise<unknown>, capability?: string) => {
    await assert.rejects(attempt, (err: unknown) => {
      assert.ok(err instanceof CapabilityUnsupportedError);
      if (capability !== undefined) assert.equal(err.capability, capability);
      return true;
    });
  };

  // Issues: the Issue Tracker was removed (CHANGE-3401).
  await expectUnsupported(() => provider.issues.get(REPO, 42), 'issues.get');
  await expectUnsupported(() => provider.issues.list(REPO), 'issues.list');
  await expectUnsupported(() => provider.issues.create(REPO, { title: 'T' }), 'issues.create');
  await expectUnsupported(() => provider.issues.update(REPO, 42, {}), 'issues.update');
  await expectUnsupported(() => provider.issues.close(REPO, 42), 'issues.close');
  await expectUnsupported(() => provider.issues.reopen(REPO, 42), 'issues.reopen');
  await expectUnsupported(() => provider.issues.lock(REPO, 42, true), 'issues.lock');
  await expectUnsupported(
    () => provider.issues.transfer(REPO, 42, 'octo-org/other'),
    'issues.transfer',
  );
  await expectUnsupported(() => provider.issues.setLabels(REPO, 42, []), 'labels.setOnItem');
  await expectUnsupported(() => provider.issues.setAssignees(REPO, 42, []), 'assignees.set');
  await expectUnsupported(() => provider.issues.setMilestone(REPO, 42, null), 'milestones.set');

  // Labels: Bitbucket has no label API.
  await expectUnsupported(() => provider.labels.list(REPO), 'labels.list');
  await expectUnsupported(() => provider.labels.get(REPO, 'bug'), 'labels.get');
  await expectUnsupported(() => provider.labels.create(REPO, { name: 'bug' }), 'labels.create');
  await expectUnsupported(() => provider.labels.update(REPO, 'bug', {}), 'labels.update');
  await expectUnsupported(() => provider.labels.delete(REPO, 'bug'), 'labels.delete');

  // Pull-request side mutations without endpoints.
  await expectUnsupported(
    () => provider.pullRequests.requestReviewers(REPO, 41, []),
    'pullRequests.requestReviewers',
  );

  assert.equal(h.calls.length, 0);
});
