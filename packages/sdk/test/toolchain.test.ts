import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the sdk package exposes a public entry point', async () => {
  const pkg = await import('../src/index.js');
  assert.equal(typeof pkg, 'object');
});
