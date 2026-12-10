import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the adapter layer is wired to the core entry point', async () => {
  // These toolchain tests assert the source tree itself, so the relative import is the point.
  // eslint-disable-next-line no-restricted-imports -- asserting the source entry point, not the package
  const core = await import('../../src/index.js');
  assert.equal(typeof core, 'object');
});
