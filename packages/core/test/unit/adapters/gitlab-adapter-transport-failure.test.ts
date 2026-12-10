import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  GitLabAdapter,
  NotFoundError,
  RateLimitError,
  TransportError,
  type HttpTransport,
  type RateLimitState,
  type ResolvedRemote,
} from '../../../src/index.js';

/**
 * A transport that already stopped retrying: what the real transport hands the adapter for a
 * non-2xx response (spec chapter 05 §8). The adapter has to translate it, not pass it on.
 */
class HostAnsweringTransport implements HttpTransport {
  readonly state: RateLimitState = { limit: 600, remaining: 599, resetAt: 1_800_000_000_000 };
  constructor(
    private readonly failure: Omit<ConstructorParameters<typeof TransportError>[0], 'host'>,
  ) {}

  async request(): Promise<never> {
    throw new TransportError({
      host: 'gitlab',
      method: 'GET',
      url: 'https://gitlab.example/api/v4/projects/acme%2Fplatform/repository/branches',
      attempts: 4,
      ...this.failure,
    });
  }

  rateLimit(): RateLimitState {
    return this.state;
  }

  async close(): Promise<void> {
    return Promise.resolve();
  }
}

const REMOTE: ResolvedRemote = {
  name: 'lab',
  host: 'gitlab',
  account: 'acme',
  credential: { host: 'gitlab', token: 't', kind: 'pat' },
  apiBaseUrl: 'https://gitlab.example/api/v4',
  apiVersion: 'v4',
};

function adapterWith(
  failure: Omit<ConstructorParameters<typeof TransportError>[0], 'host'>,
): GitLabAdapter {
  return new GitLabAdapter(REMOTE, new HostAnsweringTransport(failure), {});
}

test('a thrown host answer becomes a NotFoundError, not a raw transport failure', async () => {
  const gitlab = adapterWith({
    kind: 'not-found',
    message: '404 Project Not Found',
    status: 404,
    code: 'Not Found',
  });
  await assert.rejects(gitlab.repos.get('acme/platform'), (err: unknown) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.status, 404);
    assert.equal(err.host, 'gitlab');
    // The class the SDK/CLI/HTTP layer switch on — before this change the raw TransportError
    // escaped here and the server answered 500 for a 404.
    assert.equal(err.code, 'not_found');
    return true;
  });
});

test('a thrown 403 with a rate-limit body is a RateLimitError (chapter 09 §5 R2)', async () => {
  const gitlab = adapterWith({
    kind: 'forbidden',
    message: '403 Retry later',
    status: 403,
    retryAfterMs: 61_000,
    body: { message: 'Retry later' },
  });
  await assert.rejects(gitlab.repos.get('acme/platform'), (err: unknown) => {
    assert.ok(err instanceof RateLimitError, `expected RateLimitError, got ${String(err)}`);
    assert.equal(err.code, 'rate_limited');
    return true;
  });
});

test('the host request id of a thrown answer reaches the error details (chapter 08 §8.1)', async () => {
  const gitlab = adapterWith({
    kind: 'not-found',
    message: '404 Project Not Found',
    status: 404,
    requestId: 'req_gl_42',
  });
  await assert.rejects(gitlab.repos.get('acme/platform'), (err: unknown) => {
    assert.ok(err instanceof NotFoundError);
    assert.deepEqual(err.details, { hostRequestId: 'req_gl_42' });
    return true;
  });
});
