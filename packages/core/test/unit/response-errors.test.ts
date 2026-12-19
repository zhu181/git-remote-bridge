// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ConflictError,
  NotFoundError,
  RateLimitError,
  ValidationError,
  assertNoLogicalFailure,
  extractHostErrorEnvelope,
  hostErrorCategory,
  hostProfileForErrors,
  logicalFailureError,
  normalizeHostError,
  requestIdFromHeaders,
  requireJsonObject,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

test('error envelopes use the host-specific message, code, and validation extractors', () => {
  assert.deepEqual(
    extractHostErrorEnvelope(
      'gitea',
      { message: 'field is invalid', errors: [{ field: 'title', message: 'required' }] },
      '{"raw":true}',
    ),
    {
      host: 'gitea',
      message: 'field is invalid',
      code: 'field is invalid',
      fields: { request: 'field is invalid' },
      raw: '{"raw":true}',
    },
  );
  assert.equal(
    extractHostErrorEnvelope('bitbucket', { error: { message: 'nope', id: 'E1' } }).code,
    'E1',
  );
  assert.equal(
    extractHostErrorEnvelope('bitbucket', { error: { message: 'nope' } }).message,
    'nope',
  );
  assert.deepEqual(
    extractHostErrorEnvelope('cnb', { errmsg: 'bad fields', errcode: '4001', errparam: 'title' }),
    {
      host: 'cnb',
      message: 'bad fields',
      code: '4001',
      fields: { title: 'bad fields' },
      raw: { errmsg: 'bad fields', errcode: '4001', errparam: 'title' },
    },
  );
  assert.equal(extractHostErrorEnvelope('gitee', { message: 'denied' }).message, 'denied');
  assert.equal(extractHostErrorEnvelope('gitee', 'plain text').message, undefined);
  assert.equal(
    extractHostErrorEnvelope('github', { errors: [{ field: 'x', message: 'bad' }] }).fields?.x,
    'bad',
  );
});

test('request ids come from profile headers, case-insensitively', () => {
  assert.equal(requestIdFromHeaders('gitee', { 'X-Request-Id': '  req-1  ' }), 'req-1');
  assert.equal(
    requestIdFromHeaders('github', { 'x-github-request-id': 'gh-1', 'x-request-id': 'other' }),
    'gh-1',
  );
  assert.equal(requestIdFromHeaders('gitlab', { 'X-REQUEST-ID': 'gl-1' }), 'gl-1');
  assert.equal(requestIdFromHeaders('gitee', { 'x-request-id': '   ' }), undefined);
  assert.equal(requestIdFromHeaders('gitea', undefined), undefined);
});

test('normalizeHostError reuses profile status overrides and fills request ids from headers', () => {
  const gitee = normalizeHostError({
    host: 'gitee',
    status: 404,
    method: 'GET',
    path: '/api/v5/repos/acme/missing',
    body: { message: 'not found' },
    headers: { 'X-Request-Id': 'gitee-123' },
  });
  assert.ok(gitee instanceof NotFoundError);
  assert.equal(gitee.details?.hostRequestId, 'gitee-123');
  assert.equal(gitee.status, 404);

  const forgejo = normalizeHostError({
    host: 'forgejo',
    status: 412,
    method: 'POST',
    path: '/api/v1/repos/acme/repo/issues',
    body: { message: 'precondition failed' },
  });
  assert.ok(forgejo instanceof ConflictError);
  assert.equal(forgejo.status, 412);

  const forgejoQuota = normalizeHostError({
    host: 'forgejo',
    status: 413,
    method: 'POST',
    path: '/api/v1/repos/acme/repo/issues',
    body: { message: 'quota exceeded' },
    retryAfterMs: 5000,
  });
  assert.ok(forgejoQuota instanceof RateLimitError);
  assert.equal(forgejoQuota.retryAfterMs, 5000);

  const bitbucket = normalizeHostError({
    host: 'bitbucket',
    status: 410,
    method: 'GET',
    path: '/2.0/repositories/acme/repo',
    body: { detail: 'gone' },
  });
  assert.ok(bitbucket instanceof NotFoundError);

  const explicit = normalizeHostError({
    host: 'gitee',
    status: 500,
    method: 'GET',
    path: '/x',
    headers: { 'x-request-id': 'from-header' },
    requestId: 'explicit',
  });
  assert.equal(explicit.details?.hostRequestId, 'explicit');
});

test('error category and profile helpers dispatch by host', () => {
  assert.equal(hostErrorCategory('gitea', 412), 'conflict');
  assert.equal(hostErrorCategory('gitcode', 412), 'conflict');
  assert.equal(hostErrorCategory('forgejo', 413), 'rate-limit');
  assert.equal(hostErrorCategory('bitbucket', 410), 'not-found');
  assert.equal(hostErrorCategory('gitee', 422), 'validation');
  assert.equal(hostProfileForErrors('cnb').messageStyle, 'cnb');
  assert.equal(hostProfileForErrors('bitbucket').statusOverrides[410], 'not-found');
});

test('CNB HTTP 200 {merged:false} maps to ConflictError with message, raw payload, and request id', () => {
  const body = {
    merged: false,
    errmsg: 'merge conflict on protected branch',
    errcode: 'merge_failed',
  };
  const error = logicalFailureError({
    host: 'cnb',
    operation: 'pullRequests.merge',
    status: 200,
    body,
    rawText: '{"merged":false}',
    remote: 'cnb-main',
    headers: { 'x-request-id': 'cnb-1' },
  });
  assert.ok(error instanceof ConflictError);
  assert.equal(error.message, 'merge conflict on protected branch');
  assert.equal(error.status, 200);
  assert.equal(error.host, 'cnb');
  assert.equal(error.hostCode, 'merge_failed');
  assert.equal(error.raw, '{"merged":false}');
  assert.equal(error.remote, 'cnb-main');
  assert.equal(error.operation, 'pullRequests.merge');
  assert.equal(error.details?.hostRequestId, 'cnb-1');

  assert.throws(
    () =>
      assertNoLogicalFailure({
        host: 'cnb',
        operation: 'pullRequests.mergeSquash',
        status: 201,
        body: { merged: false },
      }),
    (thrown: unknown) =>
      thrown instanceof ConflictError &&
      thrown.message === 'CNB reported that the merge did not complete' &&
      thrown.raw !== undefined,
  );
});

test('logical failure detection is CNB-specific, 2xx-only, and limited to merge operations', () => {
  const base = { host: 'cnb' as const, operation: 'pullRequests.merge', body: { merged: false } };
  assert.equal(logicalFailureError({ ...base, host: 'gitea', status: 200 }), undefined);
  assert.equal(logicalFailureError({ ...base, status: 409 }), undefined);
  assert.equal(logicalFailureError({ ...base, status: 304 }), undefined);
  assert.equal(logicalFailureError({ ...base, body: { merged: true }, status: 200 }), undefined);
  assert.equal(logicalFailureError({ ...base, body: null, status: 200 }), undefined);
  assert.equal(logicalFailureError({ ...base, body: [], status: 200 }), undefined);
  assert.equal(
    logicalFailureError({ ...base, operation: 'pullRequests.create', status: 200 }),
    undefined,
  );
  assert.equal(
    logicalFailureError({ ...base, operation: undefined, status: 200 }) instanceof ConflictError,
    true,
  );
  assert.doesNotThrow(() =>
    assertNoLogicalFailure({ ...base, body: { merged: true }, status: 200 }),
  );
  assert.doesNotThrow(() => assertNoLogicalFailure({ ...base, status: 400 }));
});

test('requireJsonObject accepts only plain JSON objects', () => {
  assert.deepEqual(requireJsonObject({ a: 1 }, 'repos.get'), { a: 1 });
  for (const value of [null, undefined, [], 'text', 42]) {
    assert.throws(
      () => requireJsonObject(value, 'repos.get'),
      (error: unknown) =>
        error instanceof ValidationError && /expected a JSON object/.test(error.message),
    );
  }
});
