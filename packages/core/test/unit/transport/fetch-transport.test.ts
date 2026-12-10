// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { FetchTransport, TransportError } from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** A fetch stub that answers without touching the network. */
function stubFetch(
  responder: (url: string, init: RequestInit) => Response | Promise<Response>,
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    return responder(url, init ?? {});
  }) as unknown as typeof fetch;
}

test('the wire performs one request and lower-cases the headers — spec chapter 05 §11.2', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const transport = new FetchTransport({
    baseUrl: 'https://api.github.com',
    fetchImpl: stubFetch((url, init) => {
      seen.push({ url, init });
      return new Response('{"id":1}', {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-GitHub-Request-Id': 'ABC:1' },
      });
    }),
  });
  const response = await transport.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.url, 'https://api.github.com/repos/o/r');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/json');
  assert.equal(response.attempts, 1);
  assert.deepEqual(response.json(), { id: 1 });
});

test('the wire passes the query of the request — spec chapter 05 §11.2', async () => {
  const seen: string[] = [];
  const transport = new FetchTransport({
    baseUrl: 'https://api.github.com',
    fetchImpl: stubFetch((url) => {
      seen.push(url);
      return new Response('{}', { status: 200 });
    }),
  });
  await transport.request({ method: 'GET', path: '/repos/o/r', query: { page: '2' } });
  assert.equal(seen[0], 'https://api.github.com/repos/o/r?page=2');
});

test('a socket failure becomes a network failure — spec chapter 05 §11.2', async () => {
  const transport = new FetchTransport({
    baseUrl: 'https://api.github.com',
    fetchImpl: stubFetch(() => {
      const err = new Error('socket hang up');
      (err as { code?: string }).code = 'ECONNRESET';
      throw err;
    }),
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'network');
      assert.equal(err.code, 'ECONNRESET');
      return true;
    },
  );
});

test('an aborted request becomes a timeout — spec chapter 05 §10.1', async () => {
  const transport = new FetchTransport({
    baseUrl: 'https://api.github.com',
    timeoutMs: 5,
    fetchImpl: stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    ),
  });
  await assert.rejects(
    () => transport.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'timeout');
      return true;
    },
  );
});
