/**
 * CNB adapter error-normalization tests — spec chapter 6.5 and chapter 5 error taxonomy.
 *
 * The transcribed CNB error fixtures exercise HTTP 4xx/5xx, CNB's 403 rate-limit signal,
 * ECONNRESET, timeout, and the ENOMATCH replay guard. X-Request-Id must travel into
 * `details.hostRequestId`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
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
import { REPO, REQUEST_ID, cnbHarness, cnbScenario } from './helpers.js';

test('errors.404 normalizes to NotFoundError with the X-Request-Id detail', async () => {
  const harness = cnbScenario('errors.404');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NotFoundError);
    assert.equal(error.code, 'not_found');
    assert.equal(error.host, 'cnb');
    assert.equal(error.status, 404);
    assert.equal(error.retryable, false);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
  assert.equal(harness.calls.length, 1);
});

test('repository.get.not-found fixture maps to NotFoundError', async () => {
  const harness = cnbScenario('repository.get.not-found');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NotFoundError);
    assert.equal(error.status, 404);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
  assert.equal(harness.calls.length, 1);
});

test('errors.401 normalizes to AuthError with one attempt', async () => {
  const harness = cnbScenario('errors.401');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof AuthError);
    assert.equal(error.code, 'auth_failed');
    assert.equal(error.status, 401);
    assert.equal(error.retryable, false);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
  assert.equal(harness.calls.length, 1);
});

test('errors.403 normalizes to PermissionError', async () => {
  const harness = cnbScenario('errors.403');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof PermissionError);
    assert.equal(error.code, 'permission_denied');
    assert.equal(error.status, 403);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
  assert.equal(harness.calls.length, 1);
});

test('errors.403-rate-limit maps CNB rate signals to RateLimitError', async () => {
  const harness = cnbScenario('errors.403-rate-limit');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof RateLimitError);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.status, 403);
    assert.equal(error.retryAfterMs, 60_000);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
});

test('errors.409 normalizes to ConflictError', async () => {
  const harness = cnbScenario('errors.409');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof ConflictError);
    assert.equal(error.code, 'conflict');
    assert.equal(error.status, 409);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
});

test('errors.418 normalizes to UpstreamError', async () => {
  const harness = cnbScenario('errors.418');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof UpstreamError);
    assert.equal(error.code, 'upstream_error');
    assert.equal(error.status, 418);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
});

test('errors.422 normalizes to ValidationError with CNB errparam fields', async () => {
  const harness = cnbScenario('errors.422');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof ValidationError);
    assert.equal(error.code, 'invalid_input');
    assert.equal(error.status, 422);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    assert.deepEqual(error.details?.fields, { name: 'is invalid' });
    return true;
  });
});

test('errors.500 normalizes to HostUnavailableError after retries', async () => {
  const harness = cnbScenario('errors.500');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof HostUnavailableError);
    assert.equal(error.code, 'host_unavailable');
    assert.equal(error.status, 500);
    assert.equal(error.retryable, true);
    assert.equal(error.details?.attempts, 4);
    assert.equal(error.details?.hostRequestId, REQUEST_ID);
    return true;
  });
  assert.equal(harness.calls.length, 4);
});

test('errors.network normalizes ECONNRESET to NetworkError after retries', async () => {
  const harness = cnbScenario('errors.network');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NetworkError);
    assert.equal(error.code, 'network_error');
    assert.equal(error.details?.code, 'ECONNRESET');
    return true;
  });
  assert.ok(harness.calls.length > 1);
});

test('errors.timeout normalizes ETIMEDOUT to TimeoutError with timeoutMs', async () => {
  const harness = cnbScenario('errors.timeout');
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof TimeoutError);
    assert.equal(error.code, 'timeout');
    assert.equal(error.details?.timeoutMs, 30_000);
    return true;
  });
  assert.equal(harness.calls.length, 1);
});

test('an unmatched replay fails with NetworkError ENOMATCH instead of passing silently', async () => {
  const harness = cnbHarness([]);
  await assert.rejects(harness.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NetworkError);
    assert.equal(error.code, 'network_error');
    assert.equal(error.details?.code, 'ENOMATCH');
    return true;
  });
});
