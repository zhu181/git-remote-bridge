// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthTransport,
  createFakeClock,
  GITHUB_PROFILE,
  GITLAB_PROFILE,
  PolicyTransport,
  RecordedTransport,
  TransportError,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const GITHUB_CREDENTIAL = { host: 'github', token: 'ghp_xxx', kind: 'pat' } as const;
const GITLAB_CREDENTIAL = { host: 'gitlab', token: 'glpat-xxx', kind: 'pat' } as const;

test('the standard headers of GitHub are on the wire — spec chapter 05 §4.3', async () => {
  const wire = new RecordedTransport([{ method: 'GET', path: '/repos/o/r', status: 200 }]);
  const transport = new AuthTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
  });
  await transport.request({ method: 'GET', path: '/repos/o/r' });
  const headers = wire.calls[0]?.headers ?? {};
  assert.equal(headers['accept'], 'application/vnd.github+json');
  assert.equal(headers['user-agent'], GITHUB_PROFILE.userAgent);
  assert.equal(headers['x-github-api-version'], '2022-11-28');
  assert.equal(headers['authorization'], 'token ghp_xxx');
});

test('the standard headers of GitLab are on the wire — spec chapter 05 §4.3', async () => {
  const wire = new RecordedTransport([{ method: 'GET', path: '/projects/o%2Fr', status: 200 }]);
  const transport = new AuthTransport(wire, {
    profile: GITLAB_PROFILE,
    credential: GITLAB_CREDENTIAL,
  });
  await transport.request({ method: 'GET', path: '/projects/o%2Fr' });
  const headers = wire.calls[0]?.headers ?? {};
  assert.equal(headers['accept'], 'application/json');
  assert.equal(headers['user-agent'], GITLAB_PROFILE.userAgent);
  assert.equal(headers['private-token'], 'glpat-xxx');
  assert.equal(headers['authorization'], undefined);
});

test('the accept header of the profile wins over the one of the caller — spec chapter 05 §4.3', async () => {
  const wire = new RecordedTransport([{ method: 'GET', path: '/repos/o/r', status: 200 }]);
  const transport = new AuthTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
  });
  await transport.request({
    method: 'GET',
    path: '/repos/o/r',
    headers: { accept: 'text/plain' },
  });
  assert.equal(wire.calls[0]?.headers?.['accept'], 'application/vnd.github+json');
});

test('a body carries the JSON content type — spec chapter 05 §4.3', async () => {
  const wire = new RecordedTransport([{ method: 'POST', path: '/repos/o/r/issues', status: 201 }]);
  const transport = new AuthTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
  });
  await transport.request({ method: 'POST', path: '/repos/o/r/issues', body: '{"title":"x"}' });
  assert.equal(wire.calls[0]?.headers?.['content-type'], 'application/json');
});

test('the idempotency key is sent as a header — spec chapter 05 §7.3', async () => {
  const wire = new RecordedTransport([{ method: 'POST', path: '/repos/o/r/issues', status: 201 }]);
  const transport = new AuthTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
  });
  await transport.request({
    method: 'POST',
    path: '/repos/o/r/issues',
    body: '{}',
    idempotencyKey: 'key-1',
  });
  assert.equal(wire.calls[0]?.headers?.['idempotency-key'], 'key-1');
});

test('the host request id is stamped on the response — spec chapter 05 §5', async () => {
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 200,
      headers: { 'x-github-request-id': 'ABC:123' },
    },
  ]);
  const transport = new AuthTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
  });
  const response = await transport.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(response.requestId, 'ABC:123');
});

test('a 404 becomes a not-found failure — spec chapter 05 §8.2', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/missing',
      status: 404,
      headers: { 'content-type': 'application/json', 'x-github-request-id': 'ABC:9' },
      body: '{"message":"Not Found"}',
    },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/missing' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'not-found');
      assert.equal(err.status, 404);
      assert.equal(err.requestId, 'ABC:9');
      assert.equal(err.attempts, 1);
      return true;
    },
  );
});

test('the body of a failure carries no secret — spec chapter 05 §9.3', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 400,
      headers: { 'content-type': 'application/json' },
      body: '{"token":"ghp_secret","message":"bad"}',
    },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      const body = err.body as Record<string, unknown>;
      assert.equal(body['token'], '<redacted>');
      assert.equal(body['message'], 'bad');
      return true;
    },
  );
});

test('the URL of a failure carries no secret — spec chapter 05 §9.3', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 400,
      headers: { 'content-type': 'application/json' },
      body: '{"message":"bad"}',
    },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () =>
      transport.request({ method: 'GET', path: '/repos/o/r', query: { access_token: 'secret' } }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.url?.includes('secret'), false);
      assert.equal(err.url?.includes('access_token=<redacted>'), true);
      return true;
    },
  );
});

test('a GitHub 403 that names a secondary rate limit is a rate-limit failure — spec chapter 09 §5', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 403,
      headers: { 'content-type': 'application/json' },
      body: '{"message":"You have exceeded a secondary rate limit"}',
    },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'rate-limit');
      return true;
    },
  );
});

test('a GitHub 403 without a rate-limit signal is a permission failure — spec chapter 09 §5', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 403,
      headers: { 'content-type': 'application/json' },
      body: '{"message":"Resource not accessible by personal access token"}',
    },
  ]);
  const transport = new PolicyTransport(wire, {
    profile: GITHUB_PROFILE,
    credential: GITHUB_CREDENTIAL,
    clock,
    rng: () => 0,
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'forbidden');
      return true;
    },
  );
});

test('the rate-limit state of the transport follows the headers — spec chapter 05 §6.1', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport([
    {
      method: 'GET',
      path: '/repos/o/r',
      status: 200,
      headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '59' },
    },
  ]);
  const transport = new PolicyTransport(
    new AuthTransport(wire, {
      profile: GITHUB_PROFILE,
      credential: GITHUB_CREDENTIAL,
      clock,
    }),
    { profile: GITHUB_PROFILE, credential: GITHUB_CREDENTIAL, clock, rng: () => 0 },
  );
  await transport.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(transport.rateLimit().remaining, 59);
  assert.equal(transport.rateLimit().limit, 60);
});
