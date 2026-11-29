import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the core package exposes a public entry point', async () => {
  const core = await import('../../src/index.js');
  assert.equal(typeof core, 'object');
});
