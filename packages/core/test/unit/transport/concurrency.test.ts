// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { Semaphore } from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a semaphore hands out at most its limit of slots — spec chapter 05 §10.2', async () => {
  const semaphore = new Semaphore(2);
  assert.equal(semaphore.capacity, 2);
  await semaphore.acquire();
  await semaphore.acquire();
  assert.equal(semaphore.inFlight, 2);
  let third = false;
  const waiting = semaphore.acquire().then(() => {
    third = true;
  });
  assert.equal(semaphore.queued, 1);
  assert.equal(third, false);
  semaphore.release();
  await waiting;
  assert.equal(third, true);
  assert.equal(semaphore.inFlight, 2);
});

test('a semaphore runs a task while holding a slot — spec chapter 05 §10.2', async () => {
  const semaphore = new Semaphore(1);
  const seen = await semaphore.run(async () => semaphore.inFlight);
  assert.equal(seen, 1);
  assert.equal(semaphore.inFlight, 0);
});

test('a semaphore needs a limit of at least one', () => {
  assert.throws(() => new Semaphore(0), RangeError);
});
