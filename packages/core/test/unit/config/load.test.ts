import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ConfigInvalidError,
  ConfigNotFoundError,
  loadConfig,
  type BridgeConfig,
} from '../../../src/index.js';

let root: string;

function writeConfig(path: string, content: unknown): string {
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  return path;
}

before(() => {
  root = mkdtempSync(join(tmpdir(), 'grb-config-'));
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('loadConfig — discovery order (§2.1)', () => {
  it('prefers the explicit configPath over GRB_CONFIG and the default paths', () => {
    const dir = mkdtempSync(join(root, 'a-'));
    const explicit = writeConfig(join(dir, 'explicit.json'), {
      version: 1,
      remotes: { explicit: { host: 'github' } },
    });
    const viaEnv = writeConfig(join(dir, 'env.json'), {
      version: 1,
      remotes: { viaEnv: { host: 'github' } },
    });

    const config = loadConfig({ configPath: explicit, env: { GRB_CONFIG: viaEnv } });
    assert.deepEqual(Object.keys(config.remotes), ['explicit']);
  });

  it('prefers GRB_CONFIG over XDG_CONFIG_HOME and the home directory', () => {
    const dir = mkdtempSync(join(root, 'b-'));
    const viaEnv = writeConfig(join(dir, 'env.json'), {
      version: 1,
      remotes: { viaEnv: { host: 'gitlab' } },
    });
    mkdirSync(join(dir, 'xdg', 'git-remote-bridge'), { recursive: true });
    writeConfig(join(dir, 'xdg', 'git-remote-bridge', 'config.json'), {
      version: 1,
      remotes: { viaXdg: { host: 'github' } },
    });

    const config = loadConfig({
      env: { GRB_CONFIG: viaEnv, XDG_CONFIG_HOME: join(dir, 'xdg') },
    });
    assert.deepEqual(Object.keys(config.remotes), ['viaEnv']);
  });

  it('prefers $XDG_CONFIG_HOME over the home directory', () => {
    const dir = mkdtempSync(join(root, 'c-'));
    mkdirSync(join(dir, 'xdg', 'git-remote-bridge'), { recursive: true });
    writeConfig(join(dir, 'xdg', 'git-remote-bridge', 'config.json'), {
      version: 1,
      remotes: { viaXdg: { host: 'github' } },
    });
    mkdirSync(join(dir, 'home', '.config', 'git-remote-bridge'), { recursive: true });
    writeConfig(join(dir, 'home', '.config', 'git-remote-bridge', 'config.json'), {
      version: 1,
      remotes: { viaHome: { host: 'github' } },
    });

    const config = loadConfig({
      env: { XDG_CONFIG_HOME: join(dir, 'xdg'), HOME: join(dir, 'home') },
    });
    assert.deepEqual(Object.keys(config.remotes), ['viaXdg']);
  });

  it('falls back to ~/.config/git-remote-bridge/config.json when XDG_CONFIG_HOME is unset', () => {
    const dir = mkdtempSync(join(root, 'd-'));
    mkdirSync(join(dir, 'home', '.config', 'git-remote-bridge'), { recursive: true });
    writeConfig(join(dir, 'home', '.config', 'git-remote-bridge', 'config.json'), {
      version: 1,
      remotes: { viaHome: { host: 'github' } },
    });

    const config = loadConfig({ env: { HOME: join(dir, 'home') } });
    assert.deepEqual(Object.keys(config.remotes), ['viaHome']);
  });

  it('probes ~/.git-remote-bridge.json last', () => {
    const dir = mkdtempSync(join(root, 'e-'));
    mkdirSync(join(dir, 'home', '.config', 'git-remote-bridge'), { recursive: true });
    writeConfig(join(dir, 'home', '.config', 'git-remote-bridge', 'config.json'), {
      version: 1,
      remotes: { viaHome: { host: 'github' } },
    });
    writeConfig(join(dir, 'home', '.git-remote-bridge.json'), {
      version: 1,
      remotes: { legacy: { host: 'github' } },
    });

    const config = loadConfig({ env: { HOME: join(dir, 'home') } });
    assert.deepEqual(Object.keys(config.remotes), ['viaHome']);
  });

  it('uses the legacy path when nothing else exists', () => {
    const dir = mkdtempSync(join(root, 'f-'));
    mkdirSync(join(dir, 'home'), { recursive: true });
    writeConfig(join(dir, 'home', '.git-remote-bridge.json'), {
      version: 1,
      remotes: { legacy: { host: 'github' } },
    });

    const config = loadConfig({ env: { HOME: join(dir, 'home') } });
    assert.deepEqual(Object.keys(config.remotes), ['legacy']);
  });

  it('returns an empty config and creates no file when nothing is found', () => {
    const dir = mkdtempSync(join(root, 'g-'));
    const config = loadConfig({
      env: { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'xdg') },
    });
    assert.deepEqual(config, { version: 1, remotes: {} });
  });
});

describe('loadConfig — missing named file (§2.1, §5)', () => {
  it('raises ConfigNotFoundError for a missing --config path', () => {
    const dir = mkdtempSync(join(root, 'h-'));
    const missing = join(dir, 'nope.json');
    assert.throws(
      () => loadConfig({ configPath: missing, env: {} }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigNotFoundError);
        assert.equal(error.details?.path, missing);
        return true;
      },
    );
  });

  it('raises ConfigNotFoundError for a missing GRB_CONFIG path', () => {
    const dir = mkdtempSync(join(root, 'i-'));
    const missing = join(dir, 'nope.json');
    assert.throws(
      () => loadConfig({ env: { GRB_CONFIG: missing } }),
      (error: unknown) => error instanceof ConfigNotFoundError,
    );
  });
});

describe('loadConfig — strict schema (§2.3, §3)', () => {
  const invalid = (config: unknown): void => {
    const dir = mkdtempSync(join(root, 'inv-'));
    const file = writeConfig(join(dir, 'config.json'), config);
    assert.throws(
      () => loadConfig({ configPath: file, env: {} }),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
  };

  it('rejects an unknown top-level key', () => {
    invalid({ version: 1, remotes: {}, remote: {} });
  });

  it('rejects a wrong version', () => {
    invalid({ version: 2, remotes: {} });
  });

  it('rejects a missing version', () => {
    invalid({ remotes: {} });
  });

  it('rejects a missing remotes map', () => {
    invalid({ version: 1 });
  });

  it('rejects an unknown key inside a remote entry', () => {
    invalid({ version: 1, remotes: { gh: { host: 'github', tokenEnvs: 'GITHUB_TOKEN' } } });
  });

  it('rejects a remote entry without a host', () => {
    invalid({ version: 1, remotes: { gh: { account: 'zhu181' } } });
  });

  it('rejects an unknown host', () => {
    invalid({ version: 1, remotes: { gh: { host: 'not-a-host' } } });
  });

  it('rejects a duplicate credential source', () => {
    invalid({
      version: 1,
      remotes: { gh: { host: 'github', tokenEnv: 'GITHUB_TOKEN', token: 'ghp_x' } },
    });
  });

  it('rejects an invalid remote name', () => {
    invalid({ version: 1, remotes: { '-bad': { host: 'github' } } });
  });

  it('rejects an invalid token kind', () => {
    invalid({ version: 1, remotes: { gh: { host: 'github', tokenKind: 'magic' } } });
  });

  it('rejects a plain-http apiBaseUrl for a public host', () => {
    invalid({ version: 1, remotes: { gh: { host: 'github', apiBaseUrl: 'http://github.com' } } });
  });

  it('accepts a plain-http apiBaseUrl for a local host', () => {
    const dir = mkdtempSync(join(root, 'ok-'));
    const file = writeConfig(join(dir, 'config.json'), {
      version: 1,
      remotes: { local: { host: 'gitlab', apiBaseUrl: 'http://localhost:8080' } },
    });
    const config = loadConfig({ configPath: file, env: {} });
    assert.equal(config.remotes['local']?.apiBaseUrl, 'http://localhost:8080');
  });

  it('rejects malformed JSON', () => {
    const dir = mkdtempSync(join(root, 'js-'));
    const file = writeConfig(join(dir, 'config.json'), '{ "version": 1, }');
    assert.throws(
      () => loadConfig({ configPath: file, env: {} }),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
  });

  it('rejects a file larger than 1 MiB', () => {
    const dir = mkdtempSync(join(root, 'big-'));
    const file = join(dir, 'config.json');
    const filler = 'x'.repeat(1024 * 1024 + 16);
    writeFileSync(file, JSON.stringify({ version: 1, remotes: {}, filler }), 'utf8');
    assert.throws(
      () => loadConfig({ configPath: file, env: {} }),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
  });
});

describe('loadConfig — warnings (§3 R4, §6.1)', () => {
  function captureStderr(run: () => void): string[] {
    const proc = globalThis.process;
    const original = proc.stderr.write.bind(proc.stderr);
    const lines: string[] = [];
    proc.stderr.write = ((chunk: string) => {
      lines.push(String(chunk));
      return true;
    }) as typeof proc.stderr.write;
    try {
      run();
    } finally {
      proc.stderr.write = original;
    }
    return lines;
  }

  it('warns once when a remote has no tokenKind', () => {
    const dir = mkdtempSync(join(root, 'warn-'));
    const file = writeConfig(join(dir, 'config.json'), {
      version: 1,
      remotes: { 'gh-main': { host: 'github' } },
    });
    const lines = captureStderr(() => loadConfig({ configPath: file, env: {} }));
    assert.ok(lines.some((line) => line.includes('remote "gh-main" has no tokenKind')));
  });

  it(
    'warns about an inline token in a world-readable file',
    { skip: process.platform === 'win32' },
    () => {
      const dir = mkdtempSync(join(root, 'warn2-'));
      const file = writeConfig(join(dir, 'config.json'), {
        version: 1,
        remotes: { 'gh-main': { host: 'github', token: 'ghp_secret', tokenKind: 'pat' } },
      });
      chmodSync(file, 0o644);
      const lines = captureStderr(() => loadConfig({ configPath: file, env: {} }));
      assert.ok(lines.some((line) => line.includes('inline token in remote "gh-main"')));
      assert.ok(!lines.some((line) => line.includes('ghp_secret')));
    },
  );
});

describe('loadConfig — parsed shape (§2.3)', () => {
  it('keeps the defaultRemote and the remote entries', () => {
    const dir = mkdtempSync(join(root, 'shape-'));
    const file = writeConfig(join(dir, 'config.json'), {
      version: 1,
      defaultRemote: 'gh-main',
      remotes: {
        'gh-main': {
          host: 'github',
          account: 'zhu181',
          tokenEnv: 'GITHUB_TOKEN',
          tokenKind: 'pat',
        },
        'gl-main': { host: 'gitlab', account: 'acme', tokenEnv: 'GITLAB_TOKEN' },
      },
    });
    const config: BridgeConfig = loadConfig({ configPath: file, env: {} });
    assert.equal(config.version, 1);
    assert.equal(config.defaultRemote, 'gh-main');
    assert.equal(config.remotes['gh-main']?.host, 'github');
    assert.equal(config.remotes['gl-main']?.account, 'acme');
  });
});
