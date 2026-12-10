import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  NetworkError,
  RateLimitError,
  UpstreamError,
  fromTransportError,
  type TransportErrorKind,
} from '../../src/index.js';

/**
 * A transport failure that stopped retrying: the transport already carries the status, the host
 * request id, the body and the wait instruction (`05` §8.2, `translateResponse`).
 *
 * This is what a real `TransportError` looks like from `fromTransportError`'s side of the wall —
 * it is structurally typed, so a literal is enough.
 */
function responseFailure(overrides: {
  kind: TransportErrorKind;
  status: number;
  body?: unknown;
  requestId?: string;
  retryAfterMs?: number;
}): Parameters<typeof fromTransportError>[0] {
  return {
    kind: overrides.kind,
    status: overrides.status,
    method: 'GET',
    url: 'https://api.github.com/repos/zhu181/git-remote-bridge',
    attempts: 1,
    ...(overrides.body === undefined ? {} : { body: overrides.body }),
    ...(overrides.requestId === undefined ? {} : { requestId: overrides.requestId }),
    ...(overrides.retryAfterMs === undefined ? {} : { retryAfterMs: overrides.retryAfterMs }),
  };
}

const HOST = { host: 'github', remote: 'gh-main', operation: 'repos.get' } as const;

test('a response failure is translated by the host table, not a second one (chapter 09 §5)', () => {
  const cases: Array<[TransportErrorKind, number, unknown, string]> = [
    ['not-found', 404, { message: 'Not Found' }, 'NotFoundError'],
    ['forbidden', 403, { message: 'Resource not accessible' }, 'PermissionError'],
    ['auth', 401, { message: 'Bad credentials' }, 'AuthError'],
    ['conflict', 409, { message: 'HEAD is not a development branch' }, 'ConflictError'],
    ['validation', 400, { message: 'Validation Failed' }, 'ValidationError'],
    // a 5xx is host-available-per-the-table, not an uncategorised upstream failure
    ['server', 502, undefined, 'HostUnavailableError'],
  ];
  for (const [kind, status, body, className] of cases) {
    const err = fromTransportError(responseFailure({ kind, status, body }), HOST);
    assert.equal(err.constructor.name, className, `${status} ${kind}`);
  }
});

test('the 403-by-body rule applies to a thrown response too (chapter 09 §5 R2, amendment 24)', () => {
  const err = fromTransportError(
    responseFailure({
      kind: 'forbidden',
      status: 403,
      body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes.' },
      retryAfterMs: 12_345,
    }),
    HOST,
  );
  assert.ok(err instanceof RateLimitError);
  assert.equal(err.status, 403);
  assert.equal(err.retryAfterMs, 12_345);
  assert.equal(err.retryable, true);
});

test('a response failure carries the host request id in its details (chapter 08 §8.1)', () => {
  const err = fromTransportError(
    responseFailure({ kind: 'not-found', status: 404, requestId: '5C6E:0F0F:1A2B3C' }),
    HOST,
  );
  assert.deepEqual(err.details, { hostRequestId: '5C6E:0F0F:1A2B3C' });
});

test('a response failure without a request id carries no placeholder', () => {
  const err = fromTransportError(responseFailure({ kind: 'not-found', status: 404 }), HOST);
  assert.equal(err.details, undefined);
});

test('the rate-limit details of a thrown response survive the hand-over', () => {
  const err = fromTransportError(
    responseFailure({
      kind: 'rate-limit',
      status: 429,
      body: { message: 'API rate limit exceeded' },
      requestId: 'req_1',
      retryAfterMs: 30_000,
    }),
    HOST,
  );
  assert.ok(err instanceof RateLimitError);
  assert.equal(err.details?.hostRequestId, 'req_1');
  assert.equal(err.details?.resetAt, undefined);
});

test('a structural failure keeps its own translation and its request id', () => {
  const err = fromTransportError(
    {
      kind: 'network',
      socketCode: 'ECONNRESET',
      method: 'GET',
      url: 'https://api.github.com/repos/zhu181/git-remote-bridge',
      attempts: 1,
      requestId: 'req_net',
    },
    HOST,
  );
  assert.ok(err instanceof NetworkError);
  assert.equal(err.details?.hostRequestId, 'req_net');
  assert.equal(err.status, undefined);
});

test('a response failure keeps the operation, the remote and the host', () => {
  const err = fromTransportError(
    responseFailure({ kind: 'validation', status: 400, body: { message: 'bad' } }),
    { host: 'gitlab', remote: 'lab-main', operation: 'pullRequests.create' },
  );
  assert.equal(err.host, 'gitlab');
  assert.equal(err.remote, 'lab-main');
  assert.equal(err.operation, 'pullRequests.create');
});

test('a malformed host body is not parsed, and the class stays an upstream failure', () => {
  const err = fromTransportError(
    {
      kind: 'malformed',
      status: 200,
      method: 'GET',
      url: 'https://api.github.com/repos/zhu181/git-remote-bridge',
      attempts: 1,
    },
    HOST,
  );
  assert.ok(err instanceof UpstreamError);
});
