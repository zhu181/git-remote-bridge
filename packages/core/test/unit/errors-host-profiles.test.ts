import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthError,
  AuthTransport,
  ConflictError,
  GITEE_PROFILE,
  HostUnavailableError,
  NotFoundError,
  PermissionError,
  PolicyTransport,
  RateLimitError,
  RecordedTransport,
  TransportError,
  UpstreamError,
  ValidationError,
  classifyResponse,
  createHttpResponse,
  extractHostCode,
  fromHostError,
  fromTransportError,
  hostErrorMessage,
  mapStatusToKind,
  redactUrl,
  validationFields,
  type Credential,
  type HostId,
} from '../../src/index.js';

function hostEvent(
  host: HostId,
  status: number,
  extra: Partial<Parameters<typeof fromHostError>[0]> = {},
) {
  return fromHostError({
    host,
    status,
    method: 'GET',
    path: `/api/${host}`,
    ...extra,
  });
}

function jsonResponse(
  host: HostId,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return createHttpResponse({
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    host,
  });
}

test('host-specific error messages are extracted by profile', () => {
  assert.equal(hostErrorMessage('gitea', { message: 'not found' }), 'not found');
  assert.equal(hostErrorMessage('gitea', { error: { message: 'nested' } }), 'nested');
  assert.equal(
    hostErrorMessage('forgejo', { error: { message: 'quota exceeded' } }),
    'quota exceeded',
  );
  assert.equal(hostErrorMessage('forgejo', { quotaExceeded: true }), 'quota exceeded');
  assert.equal(
    hostErrorMessage('bitbucket', { error: { message: 'Repo missing' } }),
    'Repo missing',
  );
  assert.equal(hostErrorMessage('bitbucket', { error: { detail: 'Detail only' } }), 'Detail only');
  assert.equal(hostErrorMessage('gitee', { message: 'Forbidden' }), 'Forbidden');
  assert.equal(hostErrorMessage('gitcode', { message: 'Bad request' }), 'Bad request');
  assert.equal(hostErrorMessage('cnb', { errmsg: 'bad param' }), 'bad param');
  assert.equal(hostErrorMessage('cnb', { errmsg: 'outer', message: 'inner' }), 'outer');
  assert.equal(hostErrorMessage('gitea', 'not an object'), undefined);
});

test('host-specific error codes are extracted by profile', () => {
  assert.equal(
    extractHostCode('bitbucket', { error: { message: 'gone', id: 'repo_missing' } }),
    'repo_missing',
  );
  assert.equal(extractHostCode('cnb', { errmsg: 'bad', errcode: 'E400' }), 'E400');
  assert.equal(extractHostCode('github', { message: 'Validation Failed' }), 'Validation Failed');
  assert.equal(
    extractHostCode('gitlab', { error: 'invalid_token', message: '401 Unauthorized' }),
    'invalid_token',
  );
});

test('CNB errparam becomes validation fields and preserves status, host code and raw payload', () => {
  const rawText = '{"errmsg":"title required","errcode":"E400","errparam":"title"}';
  const error = hostEvent('cnb', 400, {
    body: { errmsg: 'title required', errcode: 'E400', errparam: 'title' },
    rawText,
    requestId: 'cnb-req-7',
  });
  assert.ok(error instanceof ValidationError);
  assert.equal(error.status, 400);
  assert.equal(error.hostCode, 'E400');
  assert.equal(error.raw, rawText);
  assert.deepEqual(error.details?.fields, { title: 'title required' });
  assert.equal(error.details?.hostRequestId, 'cnb-req-7');

  assert.deepEqual(
    validationFields('cnb', {
      errmsg: 'invalid fields',
      errparam: { title: 'is required', labels: ['must be an array', 'too long'] },
    }),
    { title: 'is required', labels: 'must be an array; too long' },
  );
});

test('status overrides map to the canonical classes without adding new classes', () => {
  const bitbucket410 = hostEvent('bitbucket', 410, {
    body: { error: { message: 'Repository deleted', id: 'repo_gone' } },
    rawText: '{"error":{"message":"Repository deleted","id":"repo_gone"}}',
  });
  assert.ok(bitbucket410 instanceof NotFoundError);
  assert.equal(bitbucket410.status, 410);
  assert.equal(bitbucket410.hostCode, 'repo_gone');
  assert.equal(bitbucket410.raw, '{"error":{"message":"Repository deleted","id":"repo_gone"}}');

  for (const host of ['gitea', 'forgejo', 'gitcode'] as const) {
    const error = hostEvent(host, 412);
    assert.ok(error instanceof ConflictError, `${host} 412`);
    assert.equal(error.status, 412);
  }
  for (const host of ['gitea', 'forgejo'] as const) {
    const error = hostEvent(host, 423);
    assert.ok(error instanceof ConflictError, `${host} 423`);
    assert.equal(error.status, 423);
  }

  const forgejo413 = hostEvent('forgejo', 413, {
    body: { message: 'quota exceeded' },
    rawText: '{"message":"quota exceeded"}',
  });
  assert.ok(forgejo413 instanceof RateLimitError);
  assert.equal(forgejo413.status, 413);
  assert.equal(forgejo413.raw, '{"message":"quota exceeded"}');

  const unavailable = hostEvent('gitea', 555, { attempts: 3, requestId: 'req-555' });
  assert.ok(unavailable instanceof HostUnavailableError);
  assert.equal(unavailable.status, 555);
  assert.equal(unavailable.retryable, true);
  assert.equal(unavailable.details?.attempts, 3);
  assert.equal(unavailable.details?.hostRequestId, 'req-555');

  for (const status of [411, 418, 413]) {
    const error = hostEvent('gitea', status);
    assert.ok(error instanceof UpstreamError);
    assert.equal(error.status, status);
  }
  for (const status of [403, 404, 406, 411, 418]) {
    const error = hostEvent('bitbucket', status);
    if (status === 403) assert.ok(error instanceof PermissionError);
    else if (status === 404) assert.ok(error instanceof NotFoundError);
    else assert.ok(error instanceof UpstreamError, `bitbucket ${String(status)}`);
    assert.equal(error.status, status);
  }
});

test('403 is a rate limit only with a profile-recognized signal or exhausted quota', () => {
  assert.ok(
    hostEvent('gitee', 403, { body: { message: 'API rate limit exceeded' } }) instanceof
      RateLimitError,
  );
  assert.ok(hostEvent('gitee', 403, { body: { message: 'Forbidden' } }) instanceof PermissionError);
  assert.ok(
    hostEvent('gitcode', 403, { body: { message: 'Too Many Requests' } }) instanceof RateLimitError,
  );
  assert.ok(
    hostEvent('gitcode', 403, { body: { message: 'Forbidden' } }) instanceof PermissionError,
  );
  assert.ok(hostEvent('forgejo', 403, { body: { quotaExceeded: true } }) instanceof RateLimitError);
  assert.ok(hostEvent('gitea', 403, { body: { message: 'Forbidden' } }) instanceof PermissionError);
  assert.ok(
    hostEvent('bitbucket', 403, { body: { error: { message: 'Forbidden' } } }) instanceof
      PermissionError,
  );

  const giteeExhausted = classifyResponse(
    'gitee',
    jsonResponse('gitee', 403, { message: 'Forbidden' }, { 'x-ratelimit-remaining': '0' }),
  );
  assert.equal(giteeExhausted, 'rate-limit');

  const bitbucketNearLimit = classifyResponse(
    'bitbucket',
    jsonResponse(
      'bitbucket',
      403,
      { error: { message: 'Forbidden' } },
      { 'x-ratelimit-limit': '100', 'x-ratelimit-resource': 'NearLimit' },
    ),
  );
  assert.equal(bitbucketNearLimit, 'forbidden');

  const bitbucketRecognized = classifyResponse(
    'bitbucket',
    jsonResponse('bitbucket', 403, { error: { message: 'Rate limit exceeded' } }),
  );
  assert.equal(bitbucketRecognized, 'rate-limit');

  assert.equal(
    mapStatusToKind(
      'bitbucket',
      403,
      { error: { message: 'Forbidden' } },
      { 'x-ratelimit-remaining': '0' },
    ),
    'forbidden',
  );
  assert.equal(mapStatusToKind('bitbucket', 410, undefined, {}), 'not-found');
  assert.equal(mapStatusToKind('gitea', 412, undefined, {}), 'conflict');
  assert.equal(mapStatusToKind('gitea', 423, undefined, {}), 'conflict');
  assert.equal(mapStatusToKind('forgejo', 413, undefined, {}), 'rate-limit');
  assert.equal(mapStatusToKind('gitcode', 412, undefined, {}), 'conflict');
  assert.equal(mapStatusToKind('gitea', 555, undefined, {}), 'server');
  assert.equal(mapStatusToKind('gitea', 411, undefined, {}), 'unknown');
  assert.equal(mapStatusToKind('bitbucket', 418, undefined, {}), 'unknown');
});

test('a 401 carries the request id and non-JSON error bodies fall back to status', () => {
  const unauthorized = hostEvent('gitee', 401, { requestId: 'gitee-401-id' });
  assert.ok(unauthorized instanceof AuthError);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.details?.hostRequestId, 'gitee-401-id');

  const html = hostEvent('gitea', 502, { rawText: '<html>Bad Gateway</html>', attempts: 2 });
  assert.ok(html instanceof HostUnavailableError);
  assert.equal(html.status, 502);
  assert.equal(html.raw, '<html>Bad Gateway</html>');
  assert.equal(html.details?.attempts, 2);
});

test('Gitee X-Request-Id surfaces through the transport stack and canonical error details', async () => {
  const wire = new RecordedTransport(
    [
      {
        method: 'GET',
        path: '/user',
        status: 403,
        headers: { 'content-type': 'application/json', 'x-request-id': 'gitee-req-42' },
        body: '{"message":"Forbidden"}',
      },
    ],
    { host: 'gitee' },
  );
  const credential: Credential = { host: 'gitee', token: 'secret-token', kind: 'pat' };
  const auth = new AuthTransport(wire, { profile: GITEE_PROFILE, credential });
  const policy = new PolicyTransport(auth, { profile: GITEE_PROFILE, credential });
  let caught: unknown;
  try {
    await policy.request({ method: 'GET', path: '/user' });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof TransportError);
  assert.equal(caught.kind, 'forbidden');
  assert.equal(caught.requestId, 'gitee-req-42');
  assert.equal(caught.url?.includes('secret-token'), false);
  assert.equal(caught.url, redactUrl('https://gitee.com/api/v5/user'));

  const canonical = fromTransportError(caught, { host: 'gitee', operation: 'user.get' });
  assert.ok(canonical instanceof PermissionError);
  assert.equal(canonical.details?.hostRequestId, 'gitee-req-42');
  assert.equal(canonical.status, 403);
  assert.equal(canonical.host, 'gitee');
});
