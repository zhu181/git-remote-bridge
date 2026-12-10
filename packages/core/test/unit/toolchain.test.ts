import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the core package exposes a public entry point', async () => {
  // These toolchain tests assert the source tree itself, so the relative import is the point.
  // eslint-disable-next-line no-restricted-imports -- asserting the source entry point, not the package
  const core = await import('../../src/index.js');
  assert.equal(typeof core, 'object');
});
