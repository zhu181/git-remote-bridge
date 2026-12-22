import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AmbiguousRemoteError,
  ConfigInvalidError,
  CredentialNotFoundError,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
  resolveRemote,
  resolveRepoRef,
  type BridgeConfig,
  type ResolvedRemote,
} from '../../../src/index.js';

const config: BridgeConfig = {
  version: 1,
  defaultRemote: 'gh-main',
  remotes: {
    'gh-main': { host: 'github', account: 'zhu181', tokenEnv: 'GITHUB_TOKEN', tokenKind: 'pat' },
    'gl-main': { host: 'gitlab', account: 'acme', tokenEnv: 'GITLAB_TOKEN', tokenKind: 'pat' },
    'gl-other': { host: 'gitlab', account: 'other', tokenEnv: 'GITLAB_TOKEN', tokenKind: 'pat' },
  },
};

let home: string;

before(() => {
  home = mkdtempSync(join(tmpdir(), 'grb-resolve-'));
});

after(() => {
  rmSync(home, { recursive: true, force: true });
});

const env = { GITHUB_TOKEN: 'gh-token', GITLAB_TOKEN: 'gl-token' };

describe('resolveRemote — selection order (§8.1)', () => {
  it('selects the named remote', () => {
    const resolved = resolveRemote(config, { remote: 'gl-main' }, env);
    assert.equal(resolved.name, 'gl-main');
    assert.equal(resolved.host, 'gitlab');
    assert.equal(resolved.account, 'acme');
  });

  it('raises RemoteNotFoundError for an unknown name', () => {
    assert.throws(
      () => resolveRemote(config, { remote: 'nope' }, env),
      (error: unknown) => {
        assert.ok(error instanceof RemoteNotFoundError);
        assert.equal(error.details?.requested, 'nope');
        assert.deepEqual(error.details?.configured, ['gh-main', 'gl-main', 'gl-other']);
        return true;
      },
    );
  });

  it('selects by host when exactly one remote has it', () => {
    const single: BridgeConfig = {
      version: 1,
      remotes: { 'gh-main': { host: 'github', account: 'zhu181' } },
    };
    const resolved = resolveRemote(single, { host: 'github' }, env);
    assert.equal(resolved.name, 'gh-main');
  });

  it('raises RemoteNotFoundError when no remote has the requested host', () => {
    assert.throws(
      () => resolveRemote(config, { host: 'bitbucket' }, env),
      (error: unknown) => error instanceof RemoteNotFoundError,
    );
  });

  it('raises AmbiguousRemoteError when several remotes have the host', () => {
    assert.throws(
      () => resolveRemote(config, { host: 'gitlab' }, env),
      (error: unknown) => {
        assert.ok(error instanceof AmbiguousRemoteError);
        assert.deepEqual(
          error.details?.candidates.map((candidate) => candidate.name),
          ['gl-main', 'gl-other'],
        );
        return true;
      },
    );
  });

  it('combines the host and account filters', () => {
    const resolved = resolveRemote(config, { host: 'gitlab', account: 'other' }, env);
    assert.equal(resolved.name, 'gl-other');
  });

  it('falls back to GRB_REMOTE', () => {
    const resolved = resolveRemote(config, {}, { ...env, GRB_REMOTE: 'gl-main' });
    assert.equal(resolved.name, 'gl-main');
  });

  it('falls back to GRB_HOST', () => {
    const single: BridgeConfig = {
      version: 1,
      remotes: {
        'gh-main': { host: 'github', account: 'zhu181' },
        'gl-main': { host: 'gitlab', account: 'acme' },
      },
    };
    const resolved = resolveRemote(single, {}, { ...env, GRB_HOST: 'gitlab' });
    assert.equal(resolved.name, 'gl-main');
  });

  it('falls back to GRB_ACCOUNT', () => {
    const resolved = resolveRemote(config, {}, { ...env, GRB_ACCOUNT: 'other' });
    assert.equal(resolved.name, 'gl-other');
  });

  it('falls back to the config defaultRemote', () => {
    const resolved = resolveRemote(config, {}, env);
    assert.equal(resolved.name, 'gh-main');
  });

  it('falls back to the single remote when the config has exactly one', () => {
    const single: BridgeConfig = {
      version: 1,
      remotes: { 'gh-main': { host: 'github', account: 'zhu181' } },
    };
    const resolved = resolveRemote(single, {}, env);
    assert.equal(resolved.name, 'gh-main');
  });

  it('raises AmbiguousRemoteError when nothing selects a remote', () => {
    const many: BridgeConfig = {
      version: 1,
      remotes: {
        'gh-main': { host: 'github', account: 'zhu181' },
        'gl-main': { host: 'gitlab', account: 'acme' },
      },
    };
    assert.throws(
      () => resolveRemote(many, {}, env),
      (error: unknown) => {
        assert.ok(error instanceof AmbiguousRemoteError);
        assert.equal(error.details?.candidates.length, 2);
        return true;
      },
    );
  });

  it('rejects --host together with --remote', () => {
    assert.throws(
      () => resolveRemote(config, { remote: 'gh-main', host: 'github' }, env),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
  });
});

describe('resolveRemote — credentials (§6.2, §6.3, §7.1)', () => {
  it('prefers the configured tokenEnv', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github', tokenEnv: 'MY_TOKEN' } } },
      { remote: 'r' },
      { MY_TOKEN: 'from-env', GITHUB_TOKEN: 'from-host' },
    );
    assert.equal(resolved.credential.token, 'from-env');
    assert.equal(resolved.credential.host, 'github');
  });

  it('uses GRB_TOKEN when the remote defines no tokenEnv', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github' } } },
      { remote: 'r' },
      { GRB_TOKEN: 'global', GITHUB_TOKEN: 'from-host' },
    );
    assert.equal(resolved.credential.token, 'global');
  });

  it('uses the per-host fallback variables', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github' } } },
      { remote: 'r' },
      { GH_TOKEN: 'from-alias' },
    );
    assert.equal(resolved.credential.token, 'from-alias');
    assert.equal(resolved.credential.kind, 'pat');
  });

  it('prefers GITHUB_TOKEN over GH_TOKEN', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github' } } },
      { remote: 'r' },
      { GITHUB_TOKEN: 'primary', GH_TOKEN: 'alias' },
    );
    assert.equal(resolved.credential.token, 'primary');
  });

  it('reads the first line of a token file', () => {
    const file = join(home, 'token.txt');
    writeFileSync(file, 'file-token\nsecond-line\n', 'utf8');
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github', tokenFile: file } } },
      { remote: 'r' },
      {},
    );
    assert.equal(resolved.credential.token, 'file-token');
  });

  it('uses the inline token last', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github', token: 'inline-token' } } },
      { remote: 'r' },
      {},
    );
    assert.equal(resolved.credential.token, 'inline-token');
  });

  it('raises CredentialNotFoundError when nothing resolves', () => {
    assert.throws(
      () => resolveRemote({ version: 1, remotes: { r: { host: 'github' } } }, { remote: 'r' }, {}),
      (error: unknown) => {
        assert.ok(error instanceof CredentialNotFoundError);
        assert.equal(error.details?.remote, 'r');
        return true;
      },
    );
  });

  it('uses the configured token kind verbatim', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github', tokenEnv: 'T', tokenKind: 'oauth' } } },
      { remote: 'r' },
      { T: 'token' },
    );
    assert.equal(resolved.credential.kind, 'oauth');
  });

  it('honours GRB_TOKEN_KIND', () => {
    const resolved = resolveRemote(
      { version: 1, remotes: { r: { host: 'github', tokenEnv: 'T', tokenKind: 'oauth' } } },
      { remote: 'r' },
      { T: 'token', GRB_TOKEN_KIND: 'fine-grained' },
    );
    assert.equal(resolved.credential.kind, 'fine-grained');
  });

  it('rejects an invalid GRB_TOKEN_KIND', () => {
    assert.throws(
      () =>
        resolveRemote(
          { version: 1, remotes: { r: { host: 'github', tokenEnv: 'T' } } },
          { remote: 'r' },
          { T: 'token', GRB_TOKEN_KIND: 'magic' },
        ),
      (error: unknown) => error instanceof ConfigInvalidError,
    );
  });
});

describe('resolveRemote — API coordinates (§3.1, §7.1)', () => {
  it('uses the host defaults', () => {
    const resolved = resolveRemote(config, { remote: 'gh-main' }, env);
    assert.equal(resolved.apiBaseUrl, 'https://api.github.com');
    const gitlab = resolveRemote(config, { remote: 'gl-main' }, env);
    assert.equal(gitlab.apiBaseUrl, 'https://gitlab.com');
    assert.equal(gitlab.apiVersion, 'v4');
  });

  it('uses the configured apiBaseUrl and apiVersion', () => {
    const resolved = resolveRemote(
      {
        version: 1,
        remotes: {
          r: {
            host: 'gitlab',
            tokenEnv: 'T',
            apiBaseUrl: 'https://gitlab.example.com',
            apiVersion: 'v5',
          },
        },
      },
      { remote: 'r' },
      { T: 'token' },
    );
    assert.equal(resolved.apiBaseUrl, 'https://gitlab.example.com');
    assert.equal(resolved.apiVersion, 'v5');
  });

  it('lets the environment override the API coordinates on a versioned host', () => {
    const resolved = resolveRemote(
      config,
      { remote: 'gl-main' },
      {
        ...env,
        GRB_API_BASE_URL: 'https://gitlab.example.com',
        GRB_API_VERSION: 'v9',
      },
    );
    assert.equal(resolved.apiBaseUrl, 'https://gitlab.example.com');
    assert.equal(resolved.apiVersion, 'v9');
  });

  it('accepts but ignores apiVersion on hosts without a version path', () => {
    const resolved = resolveRemote(
      config,
      { remote: 'gh-main' },
      { ...env, GRB_API_VERSION: 'v9' },
    );
    assert.equal(resolved.apiVersion, '');
  });

  it('lets the environment override the account', () => {
    const resolved = resolveRemote(config, { remote: 'gh-main' }, { ...env, GRB_ACCOUNT: 'acme' });
    assert.equal(resolved.account, 'acme');
  });
});

describe('resolveRepoRef — forms (§4.1, §4.2, §4.3)', () => {
  const gh: ResolvedRemote = {
    name: 'gh-main',
    host: 'github',
    account: 'zhu181',
    credential: { host: 'github', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://api.github.com',
    apiVersion: '',
  };
  const gl: ResolvedRemote = {
    name: 'gl-main',
    host: 'gitlab',
    account: 'acme',
    credential: { host: 'gitlab', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
  };

  it('resolves the owner/repo path form', () => {
    assert.deepEqual(resolveRepoRef('zhu181/git-remote-bridge', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'git-remote-bridge',
      account: 'zhu181',
    });
  });

  it('resolves the bare repo form against the remote account', () => {
    assert.deepEqual(resolveRepoRef('webapp', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'webapp',
      account: 'zhu181',
    });
  });

  it('resolves a GitLab nested namespace', () => {
    assert.deepEqual(resolveRepoRef('acme/platform/web', gl), {
      host: 'gitlab',
      owner: 'acme/platform',
      name: 'web',
      account: 'acme/platform',
    });
  });

  it('resolves an https URL', () => {
    assert.deepEqual(resolveRepoRef('https://github.com/zhu181/x', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'x',
      account: 'zhu181',
    });
  });

  it('resolves an SCP-like URL', () => {
    assert.deepEqual(resolveRepoRef('git@github.com:zhu181/x.git', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'x',
      account: 'zhu181',
    });
  });

  it('resolves an ssh URL', () => {
    assert.deepEqual(resolveRepoRef('ssh://git@github.com/zhu181/x.git', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'x',
      account: 'zhu181',
    });
  });

  it('resolves a git URL', () => {
    assert.deepEqual(resolveRepoRef('git://github.com/zhu181/x', gh), {
      host: 'github',
      owner: 'zhu181',
      name: 'x',
      account: 'zhu181',
    });
  });

  it('strips a trailing slash and a trailing .git', () => {
    const resolved = resolveRepoRef('https://github.com/zhu181/x.git/', gh);
    assert.equal(resolved.name, 'x');
    assert.equal(resolveRepoRef('zhu181/x.git', gh).name, 'x');
  });

  it('keeps the owner of a reference that names one', () => {
    const resolved = resolveRepoRef('other/x', gh);
    assert.equal(resolved.owner, 'other');
    assert.equal(resolved.account, 'other');
  });

  it('raises RepoHostMismatchError for another host', () => {
    assert.throws(
      () => resolveRepoRef('https://gitlab.com/acme/webapp', gh),
      (error: unknown) => {
        assert.ok(error instanceof RepoHostMismatchError);
        assert.equal(error.details?.refHost, 'gitlab');
        assert.equal(error.details?.remoteHost, 'github');
        return true;
      },
    );
  });

  it('raises RepoRefInvalidError for credentials in the URL', () => {
    assert.throws(
      () => resolveRepoRef(`https://user:${'pw'}@github.com/zhu181/x`, gh),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
  });

  it('raises RepoRefInvalidError for an empty reference', () => {
    assert.throws(
      () => resolveRepoRef('  ', gh),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
  });

  it('raises RepoRefInvalidError for a URL without a repository', () => {
    assert.throws(
      () => resolveRepoRef('https://github.com/', gh),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
  });

  it('raises RepoRefInvalidError for an unsupported scheme', () => {
    assert.throws(
      () => resolveRepoRef('ftp://github.com/zhu181/x', gh),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
  });

  it('raises RepoRefInvalidError when the remote has no account for a bare name', () => {
    const withoutAccount: ResolvedRemote = {
      name: gh.name,
      host: gh.host,
      credential: gh.credential,
      apiBaseUrl: gh.apiBaseUrl,
      apiVersion: gh.apiVersion,
    };
    assert.throws(
      () => resolveRepoRef('x', withoutAccount),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
  });
});
