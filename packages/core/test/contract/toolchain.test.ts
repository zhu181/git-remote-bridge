import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the provider contract suite is loadable', async () => {
  const core = await import('../../src/index.js');
  assert.equal(typeof core, 'object');
});
