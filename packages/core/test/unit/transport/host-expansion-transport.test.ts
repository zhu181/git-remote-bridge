import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthError,
  AuthTransport,
  BITBUCKET_PROFILE,
  CNB_PROFILE,
  DEFAULT_RETRY_POLICY,
  FetchTransport,
  FORGEJO_PROFILE,
  GITEA_PROFILE,
  GITEE_PROFILE,
  GITLAB_PROFILE,
  GITCODE_PROFILE,
  GITHUB_PROFILE,
  PolicyTransport,
  RecordedTransport,
  RETRY_BLOCKED_STATUSES,
  TransportError,
  buildAuthHeaders,
  createFakeClock,
  fromTransportError,
  isRetriableStatus,
  parseRateLimit,
  RateLimitTracker,
  createHttpResponse,
  redactBody,
  redactFormString,
  redactUrl,
  serializeFormFields,
  type Credential,
  type HostId,
  type HostProfile,
} from '../../../src/index.js';

function credential(host: HostId, kind: Credential['kind'] = 'pat'): Credential {
  return { host, token: 'secret-token', kind };
}

test('host profiles expose API path templates and auth placement for all eight hosts', () => {
  const profiles: ReadonlyArray<readonly [HostId, HostProfile]> = [
    ['github', GITHUB_PROFILE],
    ['gitlab', GITLAB_PROFILE],
    ['gitea', GITEA_PROFILE],
    ['forgejo', FORGEJO_PROFILE],
    ['bitbucket', BITBUCKET_PROFILE],
    ['gitee', GITEE_PROFILE],
    ['gitcode', GITCODE_PROFILE],
    ['cnb', CNB_PROFILE],
  ];
  for (const [host, profile] of profiles) {
    assert.equal(profile.id, host);
    assert.equal(profile.apiBaseUrl.endsWith('/'), false, host);
  }
  assert.equal(GITEA_PROFILE.apiPathTemplate, '/api/{v}');
  assert.equal(GITEA_PROFILE.apiVersion, 'v1');
  assert.equal(FORGEJO_PROFILE.apiBaseUrl, 'https://codeberg.org/api/v1');
  assert.equal(BITBUCKET_PROFILE.apiPathTemplate, '/{v}');
  assert.equal(BITBUCKET_PROFILE.apiVersion, '2.0');
  assert.equal(GITEE_PROFILE.apiBaseUrl, 'https://gitee.com/api/v5');
  assert.equal(GITEE_PROFILE.rateLimitStrategy, 'flat');
  assert.equal(GITEE_PROFILE.rateLimitHeaders.limit, 'x-ratelimit-limit');
  assert.equal(GITEE_PROFILE.rateLimitHeaders.remaining, 'x-ratelimit-remaining');
  assert.equal(GITEE_PROFILE.rateLimitHeaders.reset, undefined);
  assert.equal(BITBUCKET_PROFILE.rateLimitHeaders.limit, 'x-ratelimit-limit');
  assert.equal(BITBUCKET_PROFILE.rateLimitHeaders.resource, 'x-ratelimit-resource');
  assert.equal(BITBUCKET_PROFILE.rateLimitHeaders.remaining, undefined);
  assert.equal(GITCODE_PROFILE.apiVersion, 'v5');
  assert.equal(GITCODE_PROFILE.rateLimitStrategy, 'none');
  assert.equal(CNB_PROFILE.acceptHeader, 'application/vnd.cnb.api+json');
  assert.equal(CNB_PROFILE.apiPathTemplate, '');
  assert.equal(CNB_PROFILE.rateLimitStrategy, 'none');
  for (const profile of [GITEA_PROFILE, FORGEJO_PROFILE, GITCODE_PROFILE, CNB_PROFILE]) {
    assert.equal(profile.rateLimitStrategy, 'none', profile.id);
    assert.equal(profile.idempotencyHeader, undefined, profile.id);
  }
  for (const profile of [BITBUCKET_PROFILE, GITEE_PROFILE]) {
    assert.equal(profile.idempotencyHeader, undefined, profile.id);
  }
});

test('buildAuthHeaders is profile-driven for the new hosts — spec chapter 05 §4', () => {
  assert.deepEqual(buildAuthHeaders(credential('gitea', 'pat'), GITEA_PROFILE), {
    Authorization: 'token secret-token',
  });
  assert.deepEqual(buildAuthHeaders(credential('gitea', 'oauth'), GITEA_PROFILE), {
    Authorization: 'Bearer secret-token',
  });
  assert.deepEqual(buildAuthHeaders(credential('forgejo', 'pat'), FORGEJO_PROFILE), {
    Authorization: 'token secret-token',
  });
  assert.deepEqual(buildAuthHeaders(credential('forgejo', 'oauth'), FORGEJO_PROFILE), {
    Authorization: 'Bearer secret-token',
  });
  for (const [host, profile] of [
    ['bitbucket', BITBUCKET_PROFILE],
    ['gitcode', GITCODE_PROFILE],
    ['cnb', CNB_PROFILE],
  ] as const) {
    assert.deepEqual(buildAuthHeaders(credential(host, 'pat'), profile), {
      Authorization: 'Bearer secret-token',
    });
    assert.deepEqual(buildAuthHeaders(credential(host, 'oauth'), profile), {
      Authorization: 'Bearer secret-token',
    });
  }
  assert.deepEqual(buildAuthHeaders(credential('gitee', 'pat'), GITEE_PROFILE), {});
  assert.deepEqual(buildAuthHeaders(credential('gitee', 'oauth'), GITEE_PROFILE), {});
  for (const kind of ['fine-grained', 'job', 'installation'] as const) {
    assert.throws(
      () => buildAuthHeaders(credential('gitea', kind), GITEA_PROFILE),
      (error: unknown) => error instanceof AuthError,
    );
  }
});

test('form fields serialize in field order with URL encoding and a byte length', () => {
  assert.equal(serializeFormFields({ a: 'one two', b: 2, c: undefined, d: null }), 'a=one+two&b=2');
  assert.equal(
    serializeFormFields({ title: 'héllo', access_token: 't' }),
    'title=h%C3%A9llo&access_token=t',
  );
});

test('AuthTransport serializes form requests and sets content headers', async () => {
  const wire = new RecordedTransport(
    [{ method: 'POST', path: '/api/v1/repos/acme/repo/issues', status: 201, body: '{}' }],
    { host: 'gitea' },
  );
  const auth = new AuthTransport(wire, {
    profile: GITEA_PROFILE,
    credential: credential('gitea'),
  });
  await auth.request({
    method: 'POST',
    path: '/api/v1/repos/acme/repo/issues',
    form: { title: 'héllo', body: 'x y' },
    headers: { 'x-custom': 'yes' },
  });
  const sent = wire.calls[0];
  assert.ok(sent);
  assert.equal(sent.body, 'title=h%C3%A9llo&body=x+y');
  const bodyText = sent.body as string;
  assert.equal(sent.headers?.['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(
    sent.headers?.['content-length'],
    String(new TextEncoder().encode(bodyText).byteLength),
  );
  assert.equal(sent.headers?.['x-custom'], 'yes');
  assert.equal(sent.headers?.['authorization'], 'token secret-token');
  assert.equal(sent.headers?.['accept'], 'application/json');
  assert.equal(sent.headers?.['x-github-api-version'], undefined);
});

test('form encoding preserves an explicit caller content type', async () => {
  const wire = new RecordedTransport(
    [{ method: 'POST', path: '/api/v1/repos/acme/repo/issues', status: 201, body: '{}' }],
    { host: 'gitea' },
  );
  const auth = new AuthTransport(wire, {
    profile: GITEA_PROFILE,
    credential: credential('gitea'),
  });
  await auth.request({
    method: 'POST',
    path: '/api/v1/repos/acme/repo/issues',
    encoding: 'form',
    form: { a: '1' },
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
  });
  assert.equal(
    wire.calls[0]?.headers?.['content-type'],
    'application/x-www-form-urlencoded; charset=utf-8',
  );
  assert.equal(wire.calls[0]?.headers?.['content-length'], '3');
});

test('Gitee injects access_token without an Authorization header', async () => {
  const wire = new RecordedTransport(
    [
      { method: 'GET', path: '/api/v5/user', status: 200, body: '{}' },
      { method: 'DELETE', path: '/api/v5/repos/acme/repo', status: 204, body: '' },
      { method: 'POST', path: '/api/v5/repos/acme/repo/issues', status: 201, body: '{}' },
      { method: 'POST', path: '/api/v5/repos/acme/repo/labels', status: 201, body: '{}' },
      { method: 'PATCH', path: '/api/v5/repos/acme/repo/issues/1', status: 200, body: '{}' },
    ],
    { host: 'gitee' },
  );
  const auth = new AuthTransport(wire, {
    profile: GITEE_PROFILE,
    credential: credential('gitee'),
  });
  await auth.request({
    method: 'GET',
    path: '/api/v5/user',
    headers: { Authorization: 'Bearer caller' },
  });
  await auth.request({ method: 'DELETE', path: '/api/v5/repos/acme/repo' });
  await auth.request({
    method: 'POST',
    path: '/api/v5/repos/acme/repo/issues',
    encoding: 'form',
    form: { title: 'T' },
  });
  await auth.request({
    method: 'POST',
    path: '/api/v5/repos/acme/repo/labels',
    encoding: 'json',
    body: JSON.stringify({ name: 'bug' }),
    headers: { 'content-type': 'application/json' },
  });
  await auth.request({
    method: 'PATCH',
    path: '/api/v5/repos/acme/repo/issues/1',
    body: JSON.stringify({ state: 'closed' }),
  });

  const [getCall, deleteCall, formCall, jsonCall, jsonNoHeaderCall] = wire.calls;
  assert.ok(getCall && deleteCall && formCall && jsonCall && jsonNoHeaderCall);

  assert.equal(getCall.query?.access_token, 'secret-token');
  assert.equal(getCall.headers?.['authorization'], undefined);

  assert.equal(deleteCall.query?.access_token, 'secret-token');

  assert.equal(formCall.form?.access_token, 'secret-token');
  assert.equal(formCall.query?.access_token, undefined);
  assert.equal(formCall.body, 'title=T&access_token=secret-token');
  assert.equal(formCall.headers?.['authorization'], undefined);
  assert.equal(formCall.headers?.['content-type'], 'application/x-www-form-urlencoded');

  assert.equal(jsonCall.query?.access_token, 'secret-token');
  assert.equal(jsonCall.headers?.['authorization'], undefined);
  assert.equal(jsonCall.headers?.['content-type'], 'application/json');
  assert.equal(jsonCall.body, '{"name":"bug"}');

  assert.equal(jsonNoHeaderCall.query?.access_token, 'secret-token');
  assert.equal(jsonNoHeaderCall.headers?.['content-type'], 'application/json');
  assert.equal(jsonNoHeaderCall.headers?.['authorization'], undefined);
});

test('Gitee form writes with a pre-serialized body append the token', async () => {
  const wire = new RecordedTransport(
    [{ method: 'POST', path: '/api/v5/repos/acme/repo/issues', status: 201, body: '{}' }],
    { host: 'gitee' },
  );
  const auth = new AuthTransport(wire, {
    profile: GITEE_PROFILE,
    credential: credential('gitee'),
  });
  await auth.request({
    method: 'POST',
    path: '/api/v5/repos/acme/repo/issues',
    encoding: 'form',
    body: 'title=T',
  });
  assert.equal(wire.calls[0]?.body, 'title=T&access_token=secret-token');
  assert.equal(
    wire.calls[0]?.headers?.['content-length'],
    String(new TextEncoder().encode('title=T&access_token=secret-token').byteLength),
  );
});

test('non-Gitee profiles keep auth in headers and send no Gitee query token', async () => {
  const wire = new RecordedTransport(
    [{ method: 'POST', path: '/api/v1/repos/acme/repo/issues', status: 201, body: '{}' }],
    { host: 'forgejo' },
  );
  const auth = new AuthTransport(wire, {
    profile: FORGEJO_PROFILE,
    credential: credential('forgejo', 'oauth'),
  });
  await auth.request({
    method: 'POST',
    path: '/api/v1/repos/acme/repo/issues',
    form: { title: 'T' },
  });
  assert.equal(wire.calls[0]?.query?.access_token, undefined);
  assert.equal(wire.calls[0]?.form?.access_token, undefined);
  assert.equal(wire.calls[0]?.headers?.['authorization'], 'Bearer secret-token');
});

test('all 2xx statuses succeed and empty 204 bodies are not parsed', async () => {
  const wire = new RecordedTransport(
    [
      { method: 'POST', path: '/api/v1/repos/acme/repo/issues', status: 201, body: '{"number":1}' },
      { method: 'PUT', path: '/api/v1/repos/acme/repo/issues/1', status: 202, body: '' },
      { method: 'DELETE', path: '/api/v1/repos/acme/repo/issues/1', status: 204, body: '' },
    ],
    { host: 'gitea' },
  );
  const policy = new PolicyTransport(wire, {
    profile: GITEA_PROFILE,
    credential: credential('gitea'),
  });
  const created = await policy.request({ method: 'POST', path: '/api/v1/repos/acme/repo/issues' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.json<{ number: number }>(), { number: 1 });
  const accepted = await policy.request({
    method: 'PUT',
    path: '/api/v1/repos/acme/repo/issues/1',
  });
  assert.equal(accepted.status, 202);
  const deleted = await policy.request({
    method: 'DELETE',
    path: '/api/v1/repos/acme/repo/issues/1',
  });
  assert.equal(deleted.status, 204);
  assert.equal(deleted.body.byteLength, 0);
});

test('redaction covers Gitee query and form tokens in URLs, bodies and error text', () => {
  const token = 'gitee-secret-token';
  assert.equal(
    redactUrl(`https://gitee.com/api/v5/user?access_token=${token}&x=1`),
    'https://gitee.com/api/v5/user?access_token=<redacted>&x=1',
  );
  assert.equal(
    redactFormString(`title=T&access_token=${token}`),
    'title=T&access_token=<redacted>',
  );
  assert.equal(String(redactBody(`access_token=${token}`)).includes(token), false);
  assert.deepEqual(redactBody({ access_token: token, title: 'T' }), {
    access_token: '<redacted>',
    title: 'T',
  });
});

test('redirects: follow up to 3 same-origin redirects preserving method, body and headers', async () => {
  const calls: Array<{
    url: string;
    method: string;
    body: unknown;
    headers: Record<string, string>;
  }> = [];
  const responses: Record<string, () => Response> = {
    'https://gitea.example.com/start': () =>
      new Response(null, { status: 301, headers: { location: '/next' } }),
    'https://gitea.example.com/next': () =>
      new Response(null, { status: 307, headers: { location: 'https://gitea.example.com/final' } }),
    'https://gitea.example.com/final': () =>
      new Response('done', { status: 200, headers: { 'content-type': 'text/plain' } }),
  };
  const fetchImpl = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body, headers });
    const responder = responses[url];
    if (responder === undefined) throw new Error(`unexpected fetch ${url}`);
    return responder();
  };
  const wire = new FetchTransport({
    baseUrl: 'https://gitea.example.com',
    host: 'gitea',
    fetchImpl,
  });
  const response = await wire.request({
    method: 'POST',
    path: '/start',
    body: 'a=1',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'token t' },
  });
  assert.equal(response.status, 200);
  assert.equal(new TextDecoder().decode(response.body), 'done');
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      'https://gitea.example.com/start',
      'https://gitea.example.com/next',
      'https://gitea.example.com/final',
    ],
  );
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.body, 'a=1');
    assert.equal(call.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(call.headers['authorization'], 'token t');
  }
});

test('redirects: more than 3 redirects and cross-origin redirects are rejected', async () => {
  const chain = async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const step = Number(url.split('/').pop());
    return new Response(null, {
      status: 302,
      headers: { location: `/${String(step + 1)}` },
    });
  };
  const tooMany = new FetchTransport({
    baseUrl: 'https://gitea.example.com',
    host: 'gitea',
    fetchImpl: chain,
  });
  await assert.rejects(
    tooMany.request({ method: 'GET', path: '/1' }),
    (error: unknown) => error instanceof TransportError && error.kind === 'unknown',
  );

  const crossOrigin = new FetchTransport({
    baseUrl: 'https://gitea.example.com',
    host: 'gitea',
    fetchImpl: async () =>
      new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
  });
  await assert.rejects(
    crossOrigin.request({ method: 'GET', path: '/start', query: { access_token: 's3cr3t-xyz' } }),
    (error: unknown) => {
      assert.ok(error instanceof TransportError);
      assert.equal(error.kind, 'unknown');
      assert.equal(error.url?.includes('s3cr3t-xyz'), false);
      assert.equal(error.message.includes('s3cr3t-xyz'), false);
      return true;
    },
  );
});

test('redirects: 303 is not followed', async () => {
  let calls = 0;
  const wire = new FetchTransport({
    baseUrl: 'https://gitea.example.com',
    host: 'gitea',
    fetchImpl: async () => {
      calls += 1;
      return new Response(null, { status: 303, headers: { location: '/elsewhere' } });
    },
  });
  const response = await wire.request({ method: 'POST', path: '/start' });
  assert.equal(response.status, 303);
  assert.equal(calls, 1);
});

test('network error URLs and messages redact Gitee access_token', async () => {
  const wire = new FetchTransport({
    baseUrl: 'https://gitee.com',
    host: 'gitee',
    timeoutMs: 5_000,
    fetchImpl: async (input) => {
      throw new Error(`connect ECONNREFUSED ${String(input)} access_token=gitee-secret-token`);
    },
  });
  await assert.rejects(
    wire.request({
      method: 'GET',
      path: '/api/v5/user',
      query: { access_token: 'gitee-secret-token' },
    }),
    (error: unknown) => {
      assert.ok(error instanceof TransportError);
      assert.equal(error.kind, 'network');
      assert.equal(error.url?.includes('gitee-secret-token'), false);
      assert.equal(error.message.includes('gitee-secret-token'), false);
      assert.ok(error.url?.includes('access_token=<redacted>'));
      return true;
    },
  );
});

test('POST/PATCH retry only when the profile declares an idempotency header and a key is given', async () => {
  for (const method of ['POST', 'PATCH'] as const) {
    const giteaWire = new RecordedTransport(
      [
        { method, path: '/api/v1/repos/acme/repo/issues', status: 503, body: '' },
        { method, path: '/api/v1/repos/acme/repo/issues', status: 200, body: '{}' },
      ],
      { host: 'gitea' },
    );
    const giteaProfile = GITEA_PROFILE;
    const giteaCredential = credential('gitea');
    const gitea = new PolicyTransport(
      new AuthTransport(giteaWire, { profile: giteaProfile, credential: giteaCredential }),
      {
        profile: GITEA_PROFILE,
        credential: credential('gitea'),
        rng: () => 0.5,
      },
    );
    await assert.rejects(
      gitea.request({
        method,
        path: '/api/v1/repos/acme/repo/issues',
        idempotencyKey: 'local-key',
      }),
      (error: unknown) => error instanceof TransportError && error.status === 503,
    );
    assert.equal(giteaWire.calls.length, 1, method);
    assert.equal(giteaWire.calls[0]?.headers?.['idempotency-key'], undefined, method);
  }

  const githubWire = new RecordedTransport(
    [
      { method: 'POST', path: '/repos/acme/repo/issues', status: 503, body: '' },
      { method: 'POST', path: '/repos/acme/repo/issues', status: 200, body: '{}' },
    ],
    { host: 'github' },
  );
  const githubCredential = credential('github');
  const github = new PolicyTransport(
    new AuthTransport(githubWire, { profile: GITHUB_PROFILE, credential: githubCredential }),
    {
      profile: GITHUB_PROFILE,
      credential: githubCredential,
      rng: () => 0.5,
    },
  );
  const response = await github.request({
    method: 'POST',
    path: '/repos/acme/repo/issues',
    idempotencyKey: 'gh-key',
  });
  assert.equal(response.status, 200);
  assert.equal(githubWire.calls.length, 2);
  assert.equal(githubWire.calls[0]?.headers?.['idempotency-key'], 'gh-key');
});

test('429 without a server wait uses bounded exponential backoff; Retry-After takes precedence', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport(
    [
      { method: 'GET', path: '/api/v1/repos/acme/repo/issues', status: 429, body: '' },
      { method: 'GET', path: '/api/v1/repos/acme/repo/issues', status: 200, body: '[]' },
    ],
    { host: 'gitea', clock },
  );
  const transport = new PolicyTransport(wire, {
    profile: GITEA_PROFILE,
    credential: credential('gitea'),
    clock,
    rng: () => 0.5,
  });
  const response = await transport.request({
    method: 'GET',
    path: '/api/v1/repos/acme/repo/issues',
  });
  assert.equal(response.status, 200);
  assert.equal(wire.calls.length, 2);
  assert.deepEqual(clock.sleeps, [250]);

  const serverClock = createFakeClock(0);
  const serverWire = new RecordedTransport(
    [
      {
        method: 'GET',
        path: '/api/v1/repos/acme/repo/issues',
        status: 429,
        headers: { 'retry-after': '3' },
        body: '',
      },
      { method: 'GET', path: '/api/v1/repos/acme/repo/issues', status: 200, body: '[]' },
    ],
    { host: 'forgejo', clock: serverClock },
  );
  const serverTransport = new PolicyTransport(serverWire, {
    profile: FORGEJO_PROFILE,
    credential: credential('forgejo'),
    clock: serverClock,
    rng: () => 0.5,
  });
  const ok = await serverTransport.request({
    method: 'GET',
    path: '/api/v1/repos/acme/repo/issues',
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(serverClock.sleeps, [3000]);
});

test('blocked statuses are never retried and 555 maps to HostUnavailable', async () => {
  for (const status of RETRY_BLOCKED_STATUSES) {
    assert.equal(isRetriableStatus(status, DEFAULT_RETRY_POLICY), false, String(status));
  }
  for (const status of [409, 410, 412, 413, 418, 423, 555]) {
    const wire = new RecordedTransport(
      [
        { method: 'GET', path: '/retry', status, headers: { 'retry-after': '1' }, body: '' },
        { method: 'GET', path: '/retry', status: 200, body: '{}' },
      ],
      { host: 'forgejo' },
    );
    const transport = new PolicyTransport(wire, {
      profile: FORGEJO_PROFILE,
      credential: credential('forgejo'),
      clock: createFakeClock(0),
      rng: () => 0.5,
    });
    await assert.rejects(
      transport.request({ method: 'GET', path: '/retry' }),
      (error: unknown) => error instanceof TransportError && error.status === status,
    );
    assert.equal(wire.calls.length, 1, String(status));
  }

  const wire = new RecordedTransport(
    [
      { method: 'GET', path: '/slow', status: 555, body: '' },
      { method: 'GET', path: '/slow', status: 200, body: '{}' },
    ],
    { host: 'gitea' },
  );
  const transport = new PolicyTransport(wire, {
    profile: GITEA_PROFILE,
    credential: credential('gitea'),
    clock: createFakeClock(0),
  });
  let captured: unknown;
  try {
    await transport.request({ method: 'GET', path: '/slow' });
  } catch (error) {
    captured = error;
  }
  assert.ok(captured instanceof TransportError);
  assert.equal(captured.status, 555);
  const canonical = fromTransportError(captured, { host: 'gitea' });
  assert.equal(canonical.code, 'host_unavailable');
  assert.equal(canonical.retryable, true);
  assert.equal(canonical.status, 555);
  assert.equal(wire.calls.length, 1);
});

test('partial and none rate-limit profiles only expose verified fields', () => {
  const gitee = parseRateLimit(
    { 'x-ratelimit-limit': '100', 'x-ratelimit-remaining': '0' },
    GITEE_PROFILE,
  );
  assert.equal(gitee?.resetAt, undefined);
  assert.deepEqual(gitee, { limit: 100, remaining: 0, exhausted: true });

  const bitbucket = parseRateLimit(
    {
      'x-ratelimit-limit': '1000',
      'x-ratelimit-resource': 'NearLimit',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-consumed': '999',
    },
    BITBUCKET_PROFILE,
  );
  assert.equal(bitbucket?.remaining, undefined);
  assert.equal(bitbucket?.exhausted, undefined);
  assert.equal(bitbucket?.resetAt, undefined);
  assert.deepEqual(bitbucket, { limit: 1000, resource: 'NearLimit' });

  const headers = { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0' };
  assert.equal(parseRateLimit(headers, GITEA_PROFILE), undefined);
  assert.equal(parseRateLimit(headers, FORGEJO_PROFILE), undefined);
  assert.equal(parseRateLimit(headers, GITCODE_PROFILE), undefined);
  assert.equal(parseRateLimit(headers, CNB_PROFILE), undefined);

  const clock = createFakeClock(100);
  const tracker = new RateLimitTracker(BITBUCKET_PROFILE, clock);
  tracker.observe(
    createHttpResponse({
      status: 200,
      headers: { 'x-ratelimit-limit': '1000', 'x-ratelimit-resource': 'NearLimit' },
    }),
  );
  assert.equal(tracker.state.host, 'bitbucket');
  assert.equal(tracker.state.limit, 1000);
  assert.equal(tracker.state.resource, 'NearLimit');
  assert.equal(tracker.state.remaining, undefined);
  assert.equal(tracker.state.exhausted, false);
  assert.equal(tracker.state.resetAt, undefined);
  assert.equal(tracker.msUntilReset(), 0);
});
