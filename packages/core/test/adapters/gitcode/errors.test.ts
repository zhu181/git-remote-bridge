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
import { gitcodeHarness, gitcodeScenario, REPO } from './helpers.js';

test('errors.404 normalizes to NotFoundError with the X-Request-Id detail', async () => {
  const h = gitcodeScenario('errors.404');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NotFoundError);
    assert.equal(error.code, 'not_found');
    assert.equal(error.host, 'gitcode');
    assert.equal(error.status, 404);
    assert.equal(error.retryable, false);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-404');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.401 normalizes to AuthError with a single attempt', async () => {
  const h = gitcodeScenario('errors.401');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof AuthError);
    assert.equal(error.code, 'auth_failed');
    assert.equal(error.status, 401);
    assert.equal(error.retryable, false);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-401');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403 normalizes to PermissionError', async () => {
  const h = gitcodeScenario('errors.403');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof PermissionError);
    assert.equal(error.code, 'permission_denied');
    assert.equal(error.status, 403);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-403');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.403-rate-limit maps the GitCode rate signal to RateLimitError', async () => {
  const h = gitcodeScenario('errors.403-rate-limit');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof RateLimitError);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.status, 403);
    assert.equal(error.retryAfterMs, 60_000);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-403-rl');
    return true;
  });
  assert.ok(h.calls.length >= 1);
});

test('errors.409 normalizes to ConflictError', async () => {
  const h = gitcodeScenario('errors.409');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof ConflictError);
    assert.equal(error.code, 'conflict');
    assert.equal(error.status, 409);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-409');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.418 normalizes to UpstreamError', async () => {
  const h = gitcodeScenario('errors.418');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof UpstreamError);
    assert.equal(error.code, 'upstream_error');
    assert.equal(error.status, 418);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-418');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('errors.422 normalizes to ValidationError with validation fields', async () => {
  const h = gitcodeScenario('errors.422');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof ValidationError);
    assert.equal(error.code, 'invalid_input');
    assert.equal(error.status, 422);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-422');
    assert.deepEqual(error.details?.fields, { request: 'Validation failed' });
    return true;
  });
});

test('errors.500 normalizes to HostUnavailableError after retries', async () => {
  const h = gitcodeScenario('errors.500');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof HostUnavailableError);
    assert.equal(error.code, 'host_unavailable');
    assert.equal(error.status, 500);
    assert.equal(error.retryable, true);
    assert.equal(error.details?.attempts, 4);
    assert.equal(error.details?.hostRequestId, 'req-gitcode-err-500');
    return true;
  });
  assert.equal(h.calls.length, 4);
});

test('errors.network normalizes ECONNRESET to NetworkError after retries', async () => {
  const h = gitcodeScenario('errors.network');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NetworkError);
    assert.equal(error.code, 'network_error');
    assert.equal(error.details?.code, 'ECONNRESET');
    return true;
  });
  assert.ok(h.calls.length > 1);
});

test('errors.timeout normalizes ETIMEDOUT to TimeoutError with timeoutMs', async () => {
  const h = gitcodeScenario('errors.timeout');
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof TimeoutError);
    assert.equal(error.code, 'timeout');
    assert.equal(error.details?.timeoutMs, 30_000);
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('an unmatched replay fails with NetworkError ENOMATCH instead of passing silently', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(h.provider.repos.get(REPO), (error: unknown) => {
    assert.ok(error instanceof NetworkError);
    assert.equal(error.code, 'network_error');
    assert.equal(error.details?.code, 'ENOMATCH');
    return true;
  });
});

test('destructive and unsupported operations reject with CapabilityUnsupportedError', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(h.provider.repos.delete(REPO), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'repos.delete');
    assert.equal(error.reason, 'disabled');
    return true;
  });
  await assert.rejects(h.provider.repos.readme(REPO), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'repos.readme');
    assert.equal(error.reason, 'unsupported');
    return true;
  });
  assert.equal(h.calls.length, 0);
});
