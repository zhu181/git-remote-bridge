// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  createFakeClock,
  loadRecordedExchanges,
  RecordedTransport,
  TransportError,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the recorded transport records every call — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{"id":1}' },
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{"id":1}' },
  ]);
  await wire.request({ method: 'GET', path: '/repos/o/r' });
  await wire.request({ method: 'GET', path: '/repos/o/r', query: { page: '2' } });
  assert.equal(wire.calls.length, 2);
  assert.equal(wire.calls[0]?.method, 'GET');
  assert.equal(wire.calls[0]?.path, '/repos/o/r');
  assert.deepEqual(wire.calls[1]?.query, { page: '2' });
  assert.equal(wire.matchCount('/repos/o/r'), 2);
});

test('a recorded exchange is replayed — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{"id":1}' },
  ]);
  const response = await wire.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json(), { id: 1 });
  assert.equal(response.headers['content-type'], undefined);
});

test('the method is matched case-insensitively — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'get', path: '/repos/o/r', status: 200, body: '{}' },
  ]);
  const response = await wire.request({ method: 'GET', path: '/repos/o/r' });
  assert.equal(response.status, 200);
});

test('the query of an exchange must be a subset of the query of the request', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', query: { state: 'open' }, status: 200, body: '{}' },
  ]);
  const response = await wire.request({
    method: 'GET',
    path: '/repos/o/r',
    query: { state: 'open', per_page: '10' },
  });
  assert.equal(response.status, 200);
});

test('an exchange is consumed once — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 200, body: '{}' },
  ]);
  await wire.request({ method: 'GET', path: '/repos/o/r' });
  await assert.rejects(
    () => wire.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'network');
      assert.equal(err.code, 'ENOMATCH');
      assert.equal(err.message, 'no recorded exchange for GET /repos/o/r');
      return true;
    },
  );
});

test('a wildcard path is reusable — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/*', status: 200, body: '{}' },
  ]);
  await wire.request({ method: 'GET', path: '/repos/o/r' });
  await wire.request({ method: 'GET', path: '/repos/o/other' });
  assert.equal(wire.calls.length, 2);
});

test('a recorded failure is replayed as a network failure — spec chapter 05 §11.3', async () => {
  const wire = new RecordedTransport([
    { method: 'GET', path: '/repos/o/r', status: 0, error: { code: 'ECONNRESET' } },
  ]);
  await assert.rejects(
    () => wire.request({ method: 'GET', path: '/repos/o/r' }),
    (err: unknown) => {
      if (!(err instanceof TransportError)) return false;
      assert.equal(err.kind, 'network');
      assert.equal(err.code, 'ECONNRESET');
      return true;
    },
  );
});

test('the delay of an exchange is honoured through the injected clock', async () => {
  const clock = createFakeClock(0);
  const wire = new RecordedTransport(
    [{ method: 'GET', path: '/repos/o/r', status: 200, body: '{}', delayMs: 250 }],
    { clock },
  );
  await wire.request({ method: 'GET', path: '/repos/o/r' });
  assert.deepEqual(clock.sleeps, [250]);
});

test('a recorded file is loaded — spec chapter 05 §11.4', () => {
  const exchanges = loadRecordedExchanges({
    version: 1,
    exchanges: [{ method: 'GET', path: '/repos/o/r', status: 200, body: '{}' }],
  });
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0]?.path, '/repos/o/r');
});

test('a malformed recorded file is refused — spec chapter 05 §11.4', () => {
  assert.throws(() => loadRecordedExchanges({}), Error);
  assert.throws(() => loadRecordedExchanges({ version: 1 }), Error);
  assert.throws(() => loadRecordedExchanges({ version: 1, exchanges: [{}] }), Error);
  assert.throws(() => loadRecordedExchanges('nope'), Error);
});
