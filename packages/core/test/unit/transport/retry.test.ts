// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  computeDelay,
  createHttpResponse,
  computeServerWait,
  createFakeClock,
  DEFAULT_RETRY_POLICY,
  GITHUB_PROFILE,
  GITLAB_PROFILE,
  type HttpRequest,
  isMethodEligible,
  isRetriableSocketError,
  isRetriableStatus,
  parseRetryAfter,
  PolicyTransport,
  RecordedTransport,
  TransportError,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const CREDENTIAL = { host: 'github', token: 'ghp_xxx', kind: 'pat' } as const;

test('the shipped retry policy is the one of spec chapter 05 §7.1', () => {
  assert.deepEqual(DEFAULT_RETRY_POLICY, {
    maxAttempts: 4,
    baseDelayMs: 500,
    factor: 2,
    maxDelayMs: 30_000,
    maxWaitMs: 60_000,
    maxTotalDelayMs: 120_000,
    retryMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'],
    retryWithIdempotencyKey: true,
    retryStatusCodes: [408, 425, 429, 500, 502, 503, 504],
    retryErrorCodes: [
      'ECONNRESET',
      'ECONNREFUSED',
      'EPIPE',
      'ETIMEDOUT',
      'EAI_AGAIN',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_SOCKET',
    ],
  });
});

test('the backoff grows exponentially and the jitter is full — spec chapter 05 §7.2', () => {
  const policy = DEFAULT_RETRY_POLICY;
  assert.equal(
    computeDelay(policy, 1, () => 1),
    500,
  );
  assert.equal(
    computeDelay(policy, 2, () => 1),
    1000,
  );
  assert.equal(
    computeDelay(policy, 3, () => 1),
    2000,
  );
  assert.equal(
    computeDelay(policy, 1, () => 0),
    0,
  );
  assert.equal(
    computeDelay(policy, 1, () => 0.5),
    250,
  );
  assert.equal(
    computeDelay(policy, 2, () => 0.5),
    500,
  );
});

test('the backoff never exceeds the maximum delay — spec chapter 05 §7.1', () => {
  assert.equal(
    computeDelay(DEFAULT_RETRY_POLICY, 20, () => 1),
    30_000,
  );
});

test('only the methods of the policy are retried — spec chapter 05 §7.3', () => {
  const policy = DEFAULT_RETRY_POLICY;
  assert.equal(isMethodEligible({ method: 'GET', path: '/x' }, policy), true);
  assert.equal(isMethodEligible({ method: 'DELETE', path: '/x' }, policy), true);
  assert.equal(isMethodEligible({ method: 'POST', path: '/x' }, policy), false);
  assert.equal(isMethodEligible({ method: 'POST', path: '/x', idempotencyKey: 'k' }, policy), true);
  assert.equal(isMethodEligible({ method: 'PATCH', path: '/x' }, policy), false);
});

test('the retriable statuses and socket codes are the ones of the spec', () => {
  const policy = DEFAULT_RETRY_POLICY;
  assert.equal(isRetriableStatus(429, policy), true);
  assert.equal(isRetriableStatus(503, policy), true);
  assert.equal(isRetriableStatus(409, policy), false);
  assert.equal(isRetriableStatus(404, policy), false);
  assert.equal(isRetriableSocketError('ECONNRESET', policy), true);
  assert.equal(isRetriableSocketError('ENOTFOUND', policy), false);
  assert.equal(isRetriableSocketError(undefined, policy), false);
});

test('a Retry-After in seconds becomes milliseconds — spec chapter 05 §7.6', () => {
  assert.equal(parseRetryAfter('2', 0), 2000);
  assert.equal(parseRetryAfter('120', 0), 120_000);
});

test('a Retry-After as an HTTP date is the difference to now — spec chapter 05 §7.6', () => {
  const now = Date.parse('2024-01-01T00:00:00Z');
  assert.equal(parseRetryAfter('Mon, 01 Jan 2024 00:00:30 GMT', now), 30_000);
  assert.equal(parseRetryAfter('Mon, 01 Jan 2023 00:00:00 GMT', now), 0);
});

test('an unusable Retry-After is ignored — spec chapter 05 §7.6', () => {
  assert.equal(parseRetryAfter(undefined, 0), undefined);
  assert.equal(parseRetryAfter('soon', 0), undefined);
});

test('the server wait prefers Retry-After, then the reset header — spec chapter 05 §7.4', () => {
  const now = 1_000_000;
  const response = createHttpResponse({
    status: 429,
    headers: { 'retry-after': '2', 'x-ratelimit-reset': '9999' },
  });
  const wait = computeServerWait(response, GITHUB_PROFILE, now, DEFAULT_RETRY_POLICY);
  assert.equal(wait?.source, 'retry-after');
  assert.equal(wait?.waitMs, 2000);
});

test('the reset header of a rate-limit failure is honoured — spec chapter 05 §7.4', () => {
  const now = 1_000_000;
  const response = createHttpResponse({
    status: 429,
    headers: { 'x-ratelimit-reset': '3600' },
  });
  const wait = computeServerWait(response, GITHUB_PROFILE, now, DEFAULT_RETRY_POLICY);
  assert.equal(wait?.source, 'reset');
  assert.equal(wait?.instructionMs, 3600 * 1000 - now);
});

test('the reset-time header of GitLab is honoured — spec chapter 05 §7.4', () => {
  const now = Date.parse('2024-01-01T00:00:00Z');
  const response = createHttpResponse({
    status: 429,
    headers: { 'ratelimit-reset-time': '2024-01-01T00:01:00Z' },
  });
  const wait = computeServerWait(response, GITLAB_PROFILE, now, DEFAULT_RETRY_POLICY);
  assert.equal(wait?.source, 'reset-time');
  assert.equal(wait?.waitMs, 60_000);
});

test('a wait is capped at the maximum wait — spec chapter 05 §7.4', () => {
  const response = createHttpResponse({
    status: 429,
    headers: { 'retry-after': '600' },
  });
  const wait = computeServerWait(response, GITHUB_PROFILE, 0, DEFAULT_RETRY_POLICY);
  assert.equal(wait?.waitMs, 60_000);
  assert.equal(wait?.instructionMs, 600_000);
});

test('a retriable status is retried with the jittered backoff — spec chapter 05 §7.5', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 500 },
    { method: 'GET', path: '/repos/o/r', status: 500 },
    { method: 'GET', path: '/repos/o/r', status: 500 },
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{"ok":true}' },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0.5,
  });
  const response = await transport.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(response.status, 200);
  assert.equal(wire.calls.length, 4);
  assert.deepEqual(clock.sleeps, [250, 500, 1000]);
});

test('a Retry-After is honoured without jitter — spec chapter 05 §7.4', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 429, headers: { 'retry-after': '2' } },
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{}' },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0.5,
  });
  const response = await transport.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(response.status, 200);
  assert.deepEqual(clock.sleeps, [2000]);
});

test('a rate-limit failure without a hint is not retried — spec chapter 05 §7.4', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([{ method: 'GET', path: '/repos/o/r', status: 429 }]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0.5,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'rate-limit');
      assert.equal(err.retryAfterMs, undefined);
      assert.equal(err.attempts, 1);
      return true;
    },
  );
  assert.equal(wire.calls.length, 1);
  assert.deepEqual(clock.sleeps, []);
});

test('a POST without an idempotency key is not retried — spec chapter 05 §7.3', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    { method: 'POST', path: '/repos/o/r/issues', status: 503 },
    { method: 'POST', path: '/repos/o/r/issues', status: 200, body: '{}' },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0.5,
  });
  await assert.rejects(
    () => transport.request({ method: 'POST', path: '/repos/o/r/issues' }),
    TransportError,
  );
  assert.equal(wire.calls.length, 1);
});

test('a POST with an idempotency key is retried — spec chapter 05 §7.3', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    { method: 'POST', path: '/repos/o/r/issues', status: 503 },
    { method: 'POST', path: '/repos/o/r/issues', status: 200, body: '{}' },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0,
  });
  const request: HttpRequest = {
    method: 'POST',
    path: '/repos/o/r/issues',
    idempotencyKey: 'key-1',
  };
  const response = await transport.request(request);
  assert.equal(response.status, 200);
  assert.equal(wire.calls.length, 2);
});

test('a socket failure is retried up to the maximum number of attempts — spec chapter 05 §7.5', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/*', status: 0, error: { code: 'ECONNRESET' } },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'network');
      assert.equal(err.attempts, 4);
      return true;
    },
  );
  assert.equal(wire.calls.length, 4);
  assert.deepEqual(clock.sleeps, [0, 0, 0]);
});
