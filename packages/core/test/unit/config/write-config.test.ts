import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { ConfigInvalidError, writeConfigFile, type BridgeConfig } from '../../../src/index.js';

let root: string;

function validConfig(): BridgeConfig {
  return {
    version: 1,
    remotes: {
      'gh-main': { host: 'github', account: 'zhu181', tokenEnv: 'GITHUB_TOKEN' },
    },
  };
}

/** A document the schema of §2.3 rejects: a remote whose host is not a host id. */
function invalidConfig(): unknown {
  return {
    version: 1,
    remotes: { 'gh-main': { host: 'not-a-host' } },
  };
}

before(() => {
  root = mkdtempSync(join(tmpdir(), 'grb-write-config-'));
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('writeConfigFile — chapter 03 §8.3 (amendment 43)', () => {
  it('writes JSON with a two-space indent and a trailing newline', () => {
    const path = join(root, 'indent', 'config.json');
    writeConfigFile(path, validConfig());
    const text = readFileSync(path, 'utf8');
    assert.equal(text, `${JSON.stringify(validConfig(), null, 2)}\n`);
    assert.ok(text.includes('\n  "version": 1,'), 'the document is indented by two spaces');
    assert.ok(text.endsWith('}\n'), 'the document ends with a newline');
  });

  it('replaces an existing file atomically, leaving no temp file behind', () => {
    const dir = join(root, 'atomic');
    const path = join(dir, 'config.json');
    writeConfigFile(path, { version: 1, remotes: {} });
    const next = validConfig();
    writeConfigFile(path, next);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), next);
    assert.deepEqual(
      readdirSync(dir),
      ['config.json'],
      'the temp file was renamed, not left behind',
    );
  });

  it('never writes an invalid config, and leaves the existing file untouched', () => {
    const dir = join(root, 'invalid');
    const path = join(dir, 'config.json');
    writeConfigFile(path, validConfig());
    const before = readFileSync(path, 'utf8');

    assert.throws(
      () => writeConfigFile(path, invalidConfig() as BridgeConfig),
      (error: unknown) => error instanceof ConfigInvalidError && error.code === 'config_invalid',
    );
    assert.equal(readFileSync(path, 'utf8'), before, 'the file on disk did not change');
  });

  it('does not create a missing file when the config is invalid', () => {
    const path = join(root, 'missing', 'config.json');
    assert.throws(
      () => writeConfigFile(path, invalidConfig() as BridgeConfig),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
    assert.equal(existsSync(path), false);
  });
});
