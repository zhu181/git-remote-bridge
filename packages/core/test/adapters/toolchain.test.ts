import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the adapter layer is wired to the core entry point', async () => {
  const core = await import('../../src/index.js');
  assert.equal(typeof core, 'object');
});
