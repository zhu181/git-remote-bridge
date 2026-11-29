import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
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
  fromHostError,
  fromTransportError,
  TRANSPORT_KIND_TO_CLASS,
  type TransportErrorKind,
} from '../../src/index.js';

/**
 * The transport mapping table of `05-transport.md` §8.3 (row for row), with the exit code and
 * HTTP status of the same table. `09` §4.3 supersedes `05` §8.3 but agrees with it row for row.
 */
const TRANSPORT_TABLE: Array<[TransportErrorKind, string, number, number]> = [
  ['auth', 'AuthError', 77, 401],
  ['forbidden', 'PermissionError', 77, 403],
  ['not-found', 'NotFoundError', 4, 404],
  ['validation', 'ValidationError', 2, 400],
  ['conflict', 'ConflictError', 3, 409],
  ['rate-limit', 'RateLimitError', 75, 429],
  ['server', 'HostUnavailableError', 70, 502],
  ['network', 'NetworkError', 70, 502],
  ['timeout', 'TimeoutError', 124, 504],
  ['malformed', 'UpstreamError', 70, 502],
  ['unknown', 'UpstreamError', 70, 502],
];

test('the transport kinds map to the classes of chapter 05 §8.3 row for row', () => {
  assert.equal(TRANSPORT_TABLE.length, 11);
  for (const [kind, className, exitCode, httpStatus] of TRANSPORT_TABLE) {
    assert.equal(TRANSPORT_KIND_TO_CLASS[kind], className, `kind ${kind}`);

    const err = fromTransportError({ kind }, { host: 'github', remote: 'gh-main' });
    assert.equal(err.constructor.name, className, `kind ${kind} class`);
    assert.equal(err.code, classNameToCode(className), `kind ${kind} code`);
    assert.equal(exitCodeOf(err), exitCode, `kind ${kind} exit code`);
    assert.equal(httpStatusOf(err), httpStatus, `kind ${kind} HTTP status`);
    assert.equal(err.host, 'github');
    assert.equal(err.remote, 'gh-main');
  }
});

test('the transport table has exactly the eleven kinds of chapter 05 §8.1', () => {
  assert.deepEqual(Object.keys(TRANSPORT_KIND_TO_CLASS).sort(), [
    'auth',
    'conflict',
    'forbidden',
    'malformed',
    'network',
    'not-found',
    'rate-limit',
    'server',
    'timeout',
    'unknown',
    'validation',
  ]);
  assert.deepEqual(
    TRANSPORT_TABLE.map(([kind]) => kind).sort(),
    Object.keys(TRANSPORT_KIND_TO_CLASS).sort(),
  );
});

test('server and network map to HostUnavailableError and NetworkError, not UpstreamError', () => {
  const server = fromTransportError(
    { kind: 'server', status: 503, attempts: 4 },
    { host: 'github' },
  );
  assert.ok(server instanceof HostUnavailableError);
  assert.equal(server.retryable, true);
  assert.deepEqual(server.details, { attempts: 4 });
  assert.equal(server.status, 503);

  const network = fromTransportError(
    { kind: 'network', socketCode: 'ECONNRESET' },
    { host: 'gitlab' },
  );
  assert.ok(network instanceof NetworkError);
  assert.equal(network.retryable, true);
  assert.deepEqual(network.details, { code: 'ECONNRESET' });
  assert.equal(network.status, undefined);
});

test('a rate-limited transport failure carries the wait instruction and the quota', () => {
  const err = fromTransportError(
    {
      kind: 'rate-limit',
      status: 429,
      retryAfterMs: 42_000,
      rateLimit: {
        host: 'github',
        limit: 5000,
        remaining: 0,
        resetAt: Date.parse('2026-11-29T16:00:00.000Z'),
      },
    },
    { host: 'github' },
  );
  assert.ok(err instanceof RateLimitError);
  assert.equal(err.retryable, true);
  assert.equal(err.retryAfterMs, 42_000);
  assert.deepEqual(err.details, {
    limit: 5000,
    remaining: 0,
    resetAt: '2026-11-29T16:00:00.000Z',
  });
});

test('a timed-out transport failure carries the timeout', () => {
  const err = fromTransportError({ kind: 'timeout', timeoutMs: 30_000 }, { host: 'github' });
  assert.ok(err instanceof TimeoutError);
  assert.equal(err.retryable, false);
  assert.deepEqual(err.details, { timeoutMs: 30_000 });
});

test('the remaining transport kinds map to their class', () => {
  assert.ok(fromTransportError({ kind: 'auth' }, { host: 'github' }) instanceof AuthError);
  assert.ok(
    fromTransportError({ kind: 'forbidden' }, { host: 'github' }) instanceof PermissionError,
  );
  assert.ok(fromTransportError({ kind: 'not-found' }, { host: 'github' }) instanceof NotFoundError);
  assert.ok(
    fromTransportError({ kind: 'validation' }, { host: 'github' }) instanceof ValidationError,
  );
  assert.ok(fromTransportError({ kind: 'conflict' }, { host: 'github' }) instanceof ConflictError);
  assert.ok(fromTransportError({ kind: 'malformed' }, { host: 'github' }) instanceof UpstreamError);
  assert.ok(fromTransportError({ kind: 'unknown' }, { host: 'github' }) instanceof UpstreamError);
});

/* -------------------------------------------------------------------------- */
/* from-host.ts                                                                */
/* -------------------------------------------------------------------------- */

const BASE = { method: 'GET', path: '/repos/zhu181/git-remote-bridge' };

test('a GitHub 403 with rate-limit signals is a RateLimitError', () => {
  const withHeaders = fromHostError({
    ...BASE,
    host: 'github',
    status: 403,
    retryAfterMs: 42_000,
    rateLimit: { host: 'github', limit: 5000, remaining: 0 },
  });
  assert.ok(withHeaders instanceof RateLimitError);
  assert.equal(withHeaders.retryable, true);
  assert.equal(withHeaders.retryAfterMs, 42_000);

  const withSecondaryBody = fromHostError({
    ...BASE,
    host: 'github',
    status: 403,
    body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes.' },
  });
  assert.ok(withSecondaryBody instanceof RateLimitError);

  const withPrimaryBody = fromHostError({
    ...BASE,
    host: 'github',
    status: 403,
    body: { message: 'API rate limit exceeded for user ID 1.' },
  });
  assert.ok(withPrimaryBody instanceof RateLimitError);
});

test('a GitHub 403 without rate-limit signals is a PermissionError', () => {
  const err = fromHostError({
    ...BASE,
    host: 'github',
    status: 403,
    body: { message: 'Resource not accessible by integration' },
  });
  assert.ok(err instanceof PermissionError);
  assert.equal(err.retryable, false);
  assert.equal(err.status, 403);
  assert.equal(err.hostCode, 'Resource not accessible by integration');
});

test('a GitLab 403 without a rate-limit signal is a PermissionError', () => {
  const err = fromHostError({
    ...BASE,
    host: 'gitlab',
    status: 403,
    body: { message: '403 Forbidden' },
    rateLimit: { host: 'gitlab', limit: 100, remaining: 0 },
  });
  assert.ok(err instanceof PermissionError);
  assert.equal(err instanceof RateLimitError, false);
});

test('a GitLab 403 with an abuse-detection body is a RateLimitError', () => {
  const err = fromHostError({
    ...BASE,
    host: 'gitlab',
    status: 403,
    body: { message: 'Retry later' },
    retryAfterMs: 1_000,
  });
  assert.ok(err instanceof RateLimitError);
  assert.equal(err.retryable, true);
});

test('a GitLab 429 is a RateLimitError', () => {
  const err = fromHostError({
    ...BASE,
    host: 'gitlab',
    status: 429,
    retryAfterMs: 1_000,
    rateLimit: { host: 'gitlab', limit: 100, remaining: 0 },
  });
  assert.ok(err instanceof RateLimitError);
  assert.equal(err.retryable, true);
});

test('the host status rows of chapter 09 §5 map to their classes', () => {
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 401 }) instanceof AuthError);
  assert.ok(fromHostError({ ...BASE, host: 'gitlab', status: 401 }) instanceof AuthError);
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 404 }) instanceof NotFoundError);
  assert.ok(fromHostError({ ...BASE, host: 'gitlab', status: 404 }) instanceof NotFoundError);
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 409 }) instanceof ConflictError);
  assert.ok(fromHostError({ ...BASE, host: 'gitlab', status: 409 }) instanceof ConflictError);
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 400 }) instanceof ValidationError);
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 422 }) instanceof ValidationError);
  assert.ok(fromHostError({ ...BASE, host: 'gitlab', status: 400 }) instanceof ValidationError);
  assert.ok(fromHostError({ ...BASE, host: 'github', status: 429 }) instanceof RateLimitError);
  assert.ok(fromHostError({ ...BASE, host: 'gitlab', status: 429 }) instanceof RateLimitError);
  for (const status of [500, 502, 503, 504]) {
    assert.ok(
      fromHostError({ ...BASE, host: 'github', status }) instanceof HostUnavailableError,
      `github ${status}`,
    );
    assert.ok(
      fromHostError({ ...BASE, host: 'gitlab', status }) instanceof HostUnavailableError,
      `gitlab ${status}`,
    );
  }
  // Other 4xx and a 2xx with an error body are unclassifiable (R4).
  assert.ok(
    fromHostError({ ...BASE, host: 'github', status: 418, body: { message: 'teapot' } }) instanceof
      UpstreamError,
  );
  assert.ok(
    fromHostError({
      ...BASE,
      host: 'gitlab',
      status: 402,
      body: { message: 'payment required' },
    }) instanceof UpstreamError,
  );
  assert.ok(
    fromHostError({
      ...BASE,
      host: 'github',
      status: 200,
      body: { message: 'not json' },
    }) instanceof UpstreamError,
  );
});

test('the host translation stamps the operation and the remote', () => {
  const err = fromHostError({
    ...BASE,
    host: 'github',
    status: 404,
    operation: 'repos.get',
    remote: 'gh-main',
  });
  assert.equal(err.operation, 'repos.get');
  assert.equal(err.remote, 'gh-main');
  assert.equal(err.host, 'github');
  assert.equal(err.status, 404);
});

test('the host translation extracts the host-native code and the validation fields', () => {
  const github = fromHostError({
    ...BASE,
    host: 'github',
    status: 422,
    body: {
      message: 'Validation Failed',
      errors: [{ field: 'title', message: 'must not be empty' }],
    },
  });
  assert.equal(github.hostCode, 'Validation Failed');
  assert.deepEqual(github.details, { fields: { title: 'must not be empty' } });

  const gitlab = fromHostError({
    ...BASE,
    host: 'gitlab',
    status: 400,
    body: { error: 'invalid_request', message: { title: ['must not be empty'] } },
  });
  assert.equal(gitlab.hostCode, 'invalid_request');
  assert.deepEqual(gitlab.details, { fields: { title: 'must not be empty' } });
});

/* -------------------------------------------------------------------------- */

function classNameToCode(className: string): string {
  const codes: Record<string, string> = {
    AuthError: 'auth_failed',
    PermissionError: 'permission_denied',
    RateLimitError: 'rate_limited',
    ValidationError: 'invalid_input',
    CapabilityUnsupportedError: 'unsupported_capability',
    HostUnavailableError: 'host_unavailable',
    NetworkError: 'network_error',
    TimeoutError: 'timeout',
    ConflictError: 'conflict',
    UpstreamError: 'upstream_error',
    InternalError: 'internal_error',
    NotFoundError: 'not_found',
    ConfigNotFoundError: 'config_not_found',
    ConfigInvalidError: 'config_invalid',
    RemoteNotFoundError: 'remote_not_found',
    AmbiguousRemoteError: 'remote_ambiguous',
    CredentialNotFoundError: 'credential_not_found',
    CredentialHostMismatchError: 'credential_host_mismatch',
    RepoRefInvalidError: 'repo_ref_invalid',
    RepoHostMismatchError: 'repo_host_mismatch',
  };
  const code = codes[className];
  assert.ok(code, `unknown class ${className}`);
  return code;
}

function exitCodeOf(err: { code: string }): number {
  const exitCodes: Record<string, number> = {
    auth_failed: 77,
    permission_denied: 77,
    rate_limited: 75,
    invalid_input: 2,
    host_unavailable: 70,
    network_error: 70,
    timeout: 124,
    conflict: 3,
    upstream_error: 70,
    not_found: 4,
  };
  const exitCode = exitCodes[err.code];
  assert.ok(exitCode !== undefined, `unknown code ${err.code}`);
  return exitCode;
}

function httpStatusOf(err: { code: string }): number {
  const statuses: Record<string, number> = {
    auth_failed: 401,
    permission_denied: 403,
    rate_limited: 429,
    invalid_input: 400,
    host_unavailable: 502,
    network_error: 502,
    timeout: 504,
    conflict: 409,
    upstream_error: 502,
    not_found: 404,
  };
  const status = statuses[err.code];
  assert.ok(status !== undefined, `unknown code ${err.code}`);
  return status;
}
