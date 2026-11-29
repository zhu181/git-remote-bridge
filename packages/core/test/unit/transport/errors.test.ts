// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  classifyResponse,
  createHttpResponse,
  fromTransportError,
  mapStatusToKind,
  NotFoundError,
  RateLimitError,
  TransportError,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the statuses map to the kinds of spec chapter 05 §8.2', () => {
  assert.equal(mapStatusToKind('github', 400, undefined, {}), 'validation');
  assert.equal(mapStatusToKind('github', 401, undefined, {}), 'auth');
  assert.equal(mapStatusToKind('github', 404, undefined, {}), 'not-found');
  assert.equal(mapStatusToKind('github', 409, undefined, {}), 'conflict');
  assert.equal(mapStatusToKind('github', 422, undefined, {}), 'validation');
  assert.equal(mapStatusToKind('github', 429, undefined, {}), 'rate-limit');
  assert.equal(mapStatusToKind('github', 500, undefined, {}), 'server');
  assert.equal(mapStatusToKind('github', 503, undefined, {}), 'server');
  assert.equal(mapStatusToKind('github', 418, undefined, {}), 'unknown');
});

test('a 429 is a rate-limit failure even without rate-limit headers — spec chapter 05 §6.3', () => {
  const response = createHttpResponse({ status: 429, headers: {} });
  assert.equal(classifyResponse('github', response), 'rate-limit');
  assert.equal(classifyResponse('gitlab', response), 'rate-limit');
});

test('a GitHub 403 that names a rate limit is a rate-limit failure — spec chapter 09 §5', () => {
  assert.equal(
    mapStatusToKind('github', 403, { message: 'You have exceeded a secondary rate limit' }, {}),
    'rate-limit',
  );
  assert.equal(
    mapStatusToKind('github', 403, { message: 'API rate limit exceeded' }, {}),
    'rate-limit',
  );
  assert.equal(
    mapStatusToKind(
      'github',
      403,
      { message: 'Resource not accessible by personal access token' },
      {},
    ),
    'forbidden',
  );
});

test('a GitLab 403 that asks to retry later is a rate-limit failure — spec chapter 09 §5', () => {
  assert.equal(mapStatusToKind('gitlab', 403, { message: 'Retry later' }, {}), 'rate-limit');
  assert.equal(mapStatusToKind('gitlab', 403, { message: '403 Forbidden' }, {}), 'forbidden');
});

test('a transport failure maps to the canonical class — spec chapter 09 §4.3', () => {
  const rateLimited = new TransportError({ kind: 'rate-limit', host: 'github', status: 429 });
  assert.ok(fromTransportError(rateLimited, { host: 'github' }) instanceof RateLimitError);
  const missing = new TransportError({ kind: 'not-found', host: 'github', status: 404 });
  assert.ok(fromTransportError(missing, { host: 'github' }) instanceof NotFoundError);
});

test('a transport failure carries the fields of spec chapter 05 §8.1', () => {
  const failure = new TransportError({
    kind: 'server',
    host: 'github',
    status: 500,
    code: 'server_error',
    requestId: 'ABC:1',
    method: 'GET',
    url: 'https://api.github.com/repos/o/r',
    attempts: 3,
    retryAfterMs: 1000,
  });
  assert.equal(failure.kind, 'server');
  assert.equal(failure.host, 'github');
  assert.equal(failure.status, 500);
  assert.equal(failure.code, 'server_error');
  assert.equal(failure.requestId, 'ABC:1');
  assert.equal(failure.method, 'GET');
  assert.equal(failure.attempts, 3);
  assert.equal(failure.retryAfterMs, 1000);
});
