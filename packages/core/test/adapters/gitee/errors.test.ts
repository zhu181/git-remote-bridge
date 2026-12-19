/**
 * Gitee adapter error normalization tests — spec chapter 6.3 and chapter 5 error taxonomy.
 *
 * The transcribed error fixtures exercise HTTP 4xx/5xx, Gitee's 403 rate-limit signal,
 * ECONNRESET, timeout, and the ENOMATCH replay guard. X-Request-Id must travel into
 * `details.hostRequestId`.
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
import { giteeHarness, giteeScenario, REPO } from './helpers.js';

test('errors.404 normalizes to NotFoundError with the X-Request-Id detail', async () => {
  const h = giteeScenario('errors.404');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, 'not_found');
    assert.equal(err.host, 'gitee');
    assert.equal(err.status, 404);
    assert.equal(err.retryable, false);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-404');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.401 normalizes to AuthError with one attempt', async () => {
  const h = giteeScenario('errors.401');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.code, 'auth_failed');
    assert.equal(err.status, 401);
    assert.equal(err.retryable, false);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-401');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403 normalizes to PermissionError', async () => {
  const h = giteeScenario('errors.403');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof PermissionError);
    assert.equal(err.code, 'permission_denied');
    assert.equal(err.status, 403);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-403');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403-rate-limit maps Gitee 403 rate signals to RateLimitError', async () => {
  const h = giteeScenario('errors.403-rate-limit');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof RateLimitError);
    assert.equal(err.code, 'rate_limited');
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-403-rl');
    assert.equal(err.retryAfterMs, 60_000);
    assert.equal(err.details?.limit, 5000);
    assert.equal(err.details?.remaining, 0);
    return true;
  });
});

test('errors.409 normalizes to ConflictError', async () => {
  const h = giteeScenario('errors.409');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof ConflictError);
    assert.equal(err.code, 'conflict');
    assert.equal(err.status, 409);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-409');
    return true;
  });
});

test('errors.418 normalizes to UpstreamError', async () => {
  const h = giteeScenario('errors.418');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof UpstreamError);
    assert.equal(err.code, 'upstream_error');
    assert.equal(err.status, 418);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-418');
    return true;
  });
});

test('errors.422 normalizes to ValidationError with Gitee validation fields', async () => {
  const h = giteeScenario('errors.422');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof ValidationError);
    assert.equal(err.code, 'invalid_input');
    assert.equal(err.status, 422);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-422');
    assert.deepEqual(err.details?.fields, { request: 'Validation failed' });
    return true;
  });
});

test('errors.500 normalizes to HostUnavailableError after retries', async () => {
  const h = giteeScenario('errors.500');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof HostUnavailableError);
    assert.equal(err.code, 'host_unavailable');
    assert.equal(err.status, 500);
    assert.equal(err.retryable, true);
    assert.equal(err.details?.attempts, 4);
    assert.equal(err.details?.hostRequestId, 'req-gitee-err-500');
    return true;
  });
  assert.equal(h.calls.length, 4);
});

test('errors.network normalizes ECONNRESET to NetworkError after retries', async () => {
  const h = giteeScenario('errors.network');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NetworkError);
    assert.equal(err.code, 'network_error');
    assert.equal(err.details?.code, 'ECONNRESET');
    return true;
  });
  assert.ok(h.calls.length > 1);
});

test('errors.timeout normalizes ETIMEDOUT to TimeoutError with timeoutMs', async () => {
  const h = giteeScenario('errors.timeout');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof TimeoutError);
    assert.equal(err.code, 'timeout');
    assert.equal(err.details?.timeoutMs, 30_000);
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('an unmatched replay fails with NetworkError ENOMATCH instead of passing silently', async () => {
  const h = giteeHarness([]);
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NetworkError);
    assert.equal(err.code, 'network_error');
    assert.equal(err.details?.code, 'ENOMATCH');
    return true;
  });
});

test('destructive and unsupported operations reject with CapabilityUnsupportedError', async () => {
  const h = giteeHarness([]);
  await assert.rejects(h.provider.repos.archive(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.archive');
    assert.equal(err.reason, 'unsupported');
    return true;
  });
  await assert.rejects(h.provider.repos.delete(REPO), (err: unknown) => {
    assert.equal((err as { capability?: string }).capability, 'repos.delete');
    assert.equal((err as { reason?: string }).reason, 'disabled');
    return true;
  });
  assert.equal(h.calls.length, 0);
});
