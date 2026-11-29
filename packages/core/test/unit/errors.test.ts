import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import * as core from '../../src/index.js';
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AmbiguousRemoteError,
  AuthError,
  BridgeError,
  CapabilityUnsupportedError,
  ConfigInvalidError,
  ConfigNotFoundError,
  ConflictError,
  CredentialHostMismatchError,
  CredentialNotFoundError,
  ERROR_CLASSES,
  ERROR_EXIT_CODES,
  ERROR_HTTP_STATUSES,
  HostUnavailableError,
  InternalError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
  TimeoutError,
  ValidationError,
  isBridgeError,
  toErrorPayload,
} from '../../src/index.js';

/** The catalogue of spec chapter 09 §3, with the exit code and HTTP status of §7.3. */
const CATALOGUE: Array<[string, string, boolean, number, number]> = [
  // class name, code, retryable, CLI exit code, HTTP status
  ['NotFoundError', 'not_found', false, 4, 404],
  ['AuthError', 'auth_failed', false, 77, 401],
  ['PermissionError', 'permission_denied', false, 77, 403],
  ['RateLimitError', 'rate_limited', true, 75, 429],
  ['ValidationError', 'invalid_input', false, 2, 400],
  ['CapabilityUnsupportedError', 'unsupported_capability', false, 78, 501],
  ['HostUnavailableError', 'host_unavailable', true, 70, 502],
  ['NetworkError', 'network_error', true, 70, 502],
  ['TimeoutError', 'timeout', false, 124, 504],
  ['ConflictError', 'conflict', false, 3, 409],
  ['UpstreamError', 'upstream_error', false, 70, 502],
  ['InternalError', 'internal_error', false, 1, 500],
  ['ConfigNotFoundError', 'config_not_found', false, 69, 500],
  ['ConfigInvalidError', 'config_invalid', false, 69, 500],
  ['RemoteNotFoundError', 'remote_not_found', false, 64, 404],
  ['AmbiguousRemoteError', 'remote_ambiguous', false, 64, 400],
  ['CredentialNotFoundError', 'credential_not_found', false, 69, 401],
  ['CredentialHostMismatchError', 'credential_host_mismatch', false, 69, 500],
  ['RepoRefInvalidError', 'repo_ref_invalid', false, 2, 400],
  ['RepoHostMismatchError', 'repo_host_mismatch', false, 2, 400],
];

test('the catalogue has the twenty classes of spec chapter 09 §3', () => {
  assert.equal(CATALOGUE.length, 20);
  assert.equal(Object.keys(ERROR_CLASSES).length, 20);
  for (const [name] of CATALOGUE) {
    assert.ok(name in ERROR_CLASSES, `${name} is missing from ERROR_CLASSES`);
  }
});

test('every class carries its code, retryable flag, exit code and HTTP status', () => {
  for (const [name, code, retryable, exitCode, httpStatus] of CATALOGUE) {
    const ctor = (ERROR_CLASSES as unknown as Record<string, new (message: string) => BridgeError>)[
      name
    ];
    assert.ok(ctor, `${name} is not a class`);
    const err =
      name === 'CapabilityUnsupportedError'
        ? new CapabilityUnsupportedError('m', {
            host: 'github',
            capability: 'issues.internal',
            reason: 'unsupported',
            scope: 'host',
          })
        : new ctor('m');
    assert.equal(err.code, code, `${name}.code`);
    assert.equal(err.retryable, retryable, `${name}.retryable`);
    assert.equal((ctor as unknown as { exitCode: number }).exitCode, exitCode, `${name} exit code`);
    assert.equal(
      (ctor as unknown as { httpStatus: number }).httpStatus,
      httpStatus,
      `${name} HTTP status`,
    );
    assert.equal(ERROR_EXIT_CODES[err.code], exitCode, `${name} exit code table`);
    assert.equal(ERROR_HTTP_STATUSES[err.code], httpStatus, `${name} HTTP status table`);
    assert.ok(err instanceof BridgeError, `${name} extends BridgeError`);
    assert.equal(err.name, name, `${name}.name`);
  }
});

test('no class is spelled CapabilityError', () => {
  assert.equal((core as Record<string, unknown>)['CapabilityError'], undefined);
  assert.ok(core['CapabilityUnsupportedError']);
  assert.equal(
    new CapabilityUnsupportedError('x', {
      host: 'github',
      capability: 'issues.internal',
      reason: 'field',
      scope: 'host',
    }).code,
    'unsupported_capability',
  );
});

test('toPayload renders the wire shape of chapter 09 §9', () => {
  const err = new NotFoundError('repository "zhu181/nope" not found', {
    host: 'github',
    remote: 'gh-main',
    operation: 'repos.get',
    status: 404,
    hostCode: 'Not Found',
    details: { resource: 'repository', uid: 'zhu181/nope' },
  });
  const payload = err.toPayload();
  assert.deepEqual(payload, {
    code: 'not_found',
    class: 'NotFoundError',
    message: 'repository "zhu181/nope" not found',
    host: 'github',
    remote: 'gh-main',
    operation: 'repos.get',
    status: 404,
    hostCode: 'Not Found',
    retryable: false,
    details: { resource: 'repository', uid: 'zhu181/nope' },
  });
  // W2: optional fields are omitted, never emitted as null.
  assert.equal('raw' in payload, false);
  assert.equal('retryAfterMs' in payload, false);
});

test('the payload of a failure without context carries only the mandatory fields', () => {
  const payload = new InternalError('internal error in pullRequests.list').toPayload();
  assert.deepEqual(payload, {
    code: 'internal_error',
    class: 'InternalError',
    message: 'internal error in pullRequests.list',
    retryable: false,
  });
});

test('isBridgeError and toErrorPayload handle foreign throwables', () => {
  assert.equal(isBridgeError(new ConflictError('conflict')), true);
  assert.equal(isBridgeError(new Error('boom')), false);
  assert.deepEqual(toErrorPayload(new Error('boom')), {
    error: { code: 'internal_error', class: 'Error', message: 'boom', retryable: false },
  });
  const envelope = toErrorPayload(
    new TimeoutError('request to github timed out after 30000ms', {
      details: { timeoutMs: 30_000 },
    }),
  );
  assert.equal(envelope.error.code, 'timeout');
  assert.equal(envelope.error.retryable, false);
});

test('NetworkError narrows retryable by socket code (chapter 09 §4.9)', () => {
  assert.equal(new NetworkError('m', { details: { code: 'ECONNRESET' } }).retryable, true);
  assert.equal(new NetworkError('m', { details: { code: 'ENOTFOUND' } }).retryable, false);
  assert.equal(new NetworkError('m', { details: { code: 'ERR_INVALID_URL' } }).retryable, false);
  assert.equal(new NetworkError('m', { details: { code: 'ECONNABORTED' } }).retryable, false);
  // The class default is true when no socket code is known.
  assert.equal(new NetworkError('m').retryable, true);
});

test('each class carries its own details shape', () => {
  assert.deepEqual(
    new ValidationError('m', { details: { fields: { title: 'must not be empty' } } }).details,
    { fields: { title: 'must not be empty' } },
  );
  assert.deepEqual(new HostUnavailableError('m', { details: { attempts: 4 } }).details, {
    attempts: 4,
  });
  assert.deepEqual(new TimeoutError('m', { details: { timeoutMs: 30_000 } }).details, {
    timeoutMs: 30_000,
  });
  assert.deepEqual(new ConflictError('m', { details: { reason: 'label_exists' } }).details, {
    reason: 'label_exists',
  });
  assert.deepEqual(new InternalError('m', { details: { cause: 'boom' } }).details, {
    cause: 'boom',
  });
  assert.deepEqual(
    new ConfigNotFoundError('m', { details: { path: '/etc/grb/config.json' } }).details,
    {
      path: '/etc/grb/config.json',
    },
  );
  assert.deepEqual(
    new ConfigInvalidError('m', { details: { path: 'c.json', field: 'a.b', reason: 'bad' } })
      .details,
    { path: 'c.json', field: 'a.b', reason: 'bad' },
  );
  assert.deepEqual(
    new RemoteNotFoundError('m', { details: { requested: 'gh-main', configured: ['gl-main'] } })
      .details,
    { requested: 'gh-main', configured: ['gl-main'] },
  );
  assert.deepEqual(
    new AmbiguousRemoteError('m', {
      details: { candidates: [{ name: 'gh-main', host: 'github' }] },
    }).details,
    { candidates: [{ name: 'gh-main', host: 'github' }] },
  );
  assert.deepEqual(
    new CredentialNotFoundError('m', {
      details: { remote: 'gh-main', sources: ['env:GITHUB_TOKEN'] },
    }).details,
    { remote: 'gh-main', sources: ['env:GITHUB_TOKEN'] },
  );
  assert.deepEqual(
    new CredentialHostMismatchError('m', {
      details: { remote: 'gh-main', remoteHost: 'github', credentialHost: 'gitlab' },
    }).details,
    { remote: 'gh-main', remoteHost: 'github', credentialHost: 'gitlab' },
  );
  assert.deepEqual(
    new RepoRefInvalidError('m', { details: { ref: 'owner//repo', reason: 'bad' } }).details,
    { ref: 'owner//repo', reason: 'bad' },
  );
  assert.deepEqual(
    new RepoHostMismatchError('m', {
      details: {
        ref: 'gitlab.com/o/r',
        refHost: 'gitlab',
        remote: 'gh-main',
        remoteHost: 'github',
      },
    }).details,
    { ref: 'gitlab.com/o/r', refHost: 'gitlab', remote: 'gh-main', remoteHost: 'github' },
  );
  assert.deepEqual(
    new AuthError('m', { details: { credentialSource: 'env:GITHUB_TOKEN' } }).details,
    {
      credentialSource: 'env:GITHUB_TOKEN',
    },
  );
  assert.deepEqual(
    new PermissionError('m', { details: { requiredPermission: 'write:issues' } }).details,
    {
      requiredPermission: 'write:issues',
    },
  );
  assert.deepEqual(
    new RateLimitError('m', {
      details: { limit: 5000, remaining: 0, resetAt: '2026-11-29T16:00:00.000Z' },
    }).details,
    { limit: 5000, remaining: 0, resetAt: '2026-11-29T16:00:00.000Z' },
  );
});

test('CapabilityUnsupportedError carries its fixed shape (chapter 09 §3.6)', () => {
  const err = new CapabilityUnsupportedError(
    'github does not support capability "issues.internal" (reason: field, field: isInternal)',
    {
      host: 'github',
      capability: 'issues.internal',
      reason: 'field',
      scope: 'host',
      field: 'isInternal',
      note: 'GitHub has no internal issues.',
    },
  );
  assert.equal(err.code, 'unsupported_capability');
  assert.equal(err.retryable, false);
  assert.equal(err.host, 'github');
  assert.equal(err.capability, 'issues.internal');
  assert.equal(err.reason, 'field');
  assert.equal(err.scope, 'host');
  assert.equal(err.field, 'isInternal');
  assert.equal(err.note, 'GitHub has no internal issues.');
  assert.equal(err.status, undefined);
  const payload = err.toPayload();
  assert.equal(payload.capability, 'issues.internal');
  assert.equal(payload.capabilityReason, 'field');
  assert.equal(payload.capabilityScope, 'host');
  assert.deepEqual(payload.details, {
    field: 'isInternal',
    note: 'GitHub has no internal issues.',
  });
});

test('RateLimitError carries the wait instruction and its hint', () => {
  const err = new RateLimitError('rate limit exceeded on github (retry after 42s)', {
    host: 'github',
    status: 429,
    retryAfterMs: 42_000,
    details: { limit: 5000, remaining: 0, resetAt: '2026-11-29T16:00:00.000Z' },
  });
  assert.equal(err.retryable, true);
  assert.equal(err.retryAfterMs, 42_000);
  assert.equal(err.hint, 'retry after 42s');
  assert.equal(err.toPayload()['retryAfterMs'], 42_000);
});
