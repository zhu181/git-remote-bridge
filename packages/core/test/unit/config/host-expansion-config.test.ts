import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ConfigInvalidError,
  CredentialNotFoundError,
  HOST_DEFAULTS,
  HOST_IDS,
  RepoHostMismatchError,
  RepoRefInvalidError,
  isAllowedApiBaseUrl,
  normalizeApiBaseUrl,
  resolveRemote,
  resolveRepoRef,
  validateConfig,
  type BridgeConfig,
  type HostId,
} from '../../../src/index.js';

const EXPECTED_DEFAULTS: Readonly<
  Record<
    HostId,
    { apiBaseUrl: string; apiVersion: string; apiPathTemplate: string; webHostname: string }
  >
> = {
  github: {
    apiBaseUrl: 'https://api.github.com',
    apiVersion: '',
    apiPathTemplate: '',
    webHostname: 'github.com',
  },
  gitlab: {
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
    apiPathTemplate: '/api/{v}',
    webHostname: 'gitlab.com',
  },
  gitea: {
    apiBaseUrl: 'https://gitea.com',
    apiVersion: 'v1',
    apiPathTemplate: '/api/{v}',
    webHostname: 'gitea.com',
  },
  forgejo: {
    apiBaseUrl: 'https://codeberg.org',
    apiVersion: 'v1',
    apiPathTemplate: '/api/{v}',
    webHostname: 'codeberg.org',
  },
  bitbucket: {
    apiBaseUrl: 'https://api.bitbucket.org',
    apiVersion: '2.0',
    apiPathTemplate: '/{v}',
    webHostname: 'bitbucket.org',
  },
  gitee: {
    apiBaseUrl: 'https://gitee.com',
    apiVersion: 'v5',
    apiPathTemplate: '/api/{v}',
    webHostname: 'gitee.com',
  },
  gitcode: {
    apiBaseUrl: 'https://api.gitcode.com',
    apiVersion: 'v5',
    apiPathTemplate: '/api/{v}',
    webHostname: 'gitcode.com',
  },
  cnb: {
    apiBaseUrl: 'https://api.cnb.cool',
    apiVersion: '',
    apiPathTemplate: '',
    webHostname: 'cnb.cool',
  },
};

test('all eight host ids have the canonical defaults — spec chapter 02 §2.1', () => {
  assert.deepEqual(
    [...HOST_IDS],
    ['github', 'gitlab', 'gitea', 'forgejo', 'bitbucket', 'gitee', 'gitcode', 'cnb'],
  );
  for (const host of HOST_IDS) {
    const actual = HOST_DEFAULTS[host];
    const expected = EXPECTED_DEFAULTS[host];
    assert.equal(actual.apiBaseUrl, expected.apiBaseUrl, host);
    assert.equal(actual.apiVersion, expected.apiVersion, host);
    assert.equal(actual.apiPathTemplate, expected.apiPathTemplate, host);
    assert.equal(actual.webHostname, expected.webHostname, host);
    assert.equal(actual.webBaseUrl, `https://${expected.webHostname}`, host);
  }
});

test('a v1 config using each new host validates', () => {
  for (const host of HOST_IDS) {
    const config = validateConfig({
      version: 1,
      remotes: { main: { host, account: 'acme' } },
    });
    assert.equal(config.remotes['main']?.host, host);
  }
});

test('new hosts resolve their host token environment variable as a PAT fallback', () => {
  const envByHost: ReadonlyArray<readonly [HostId, string]> = [
    ['gitea', 'GITEA_TOKEN'],
    ['forgejo', 'FORGEJO_TOKEN'],
    ['bitbucket', 'BITBUCKET_TOKEN'],
    ['gitee', 'GITEE_TOKEN'],
    ['gitcode', 'GITCODE_TOKEN'],
    ['cnb', 'CNB_TOKEN'],
  ];
  for (const [host, variable] of envByHost) {
    const config: BridgeConfig = {
      version: 1,
      remotes: { main: { host, account: 'acme' } },
    };
    const resolved = resolveRemote(config, { remote: 'main' }, { [variable]: 'token-1' });
    assert.equal(resolved.credential.token, 'token-1', host);
    assert.equal(resolved.credential.kind, 'pat', host);
  }
});

test('host token fallbacks do not leak across hosts', () => {
  const config: BridgeConfig = {
    version: 1,
    remotes: { main: { host: 'gitea', account: 'acme' } },
  };
  assert.throws(
    () => resolveRemote(config, { remote: 'main' }, { GITHUB_TOKEN: 'gh' }),
    (error: unknown) => error instanceof CredentialNotFoundError,
  );
});

test('apiBaseUrl validation follows the addressing rules — spec chapter 02 §2.2', () => {
  assert.equal(isAllowedApiBaseUrl('https://gitea.example.com'), true);
  assert.equal(isAllowedApiBaseUrl('https://gitea.example.com/sub/path'), true);
  assert.equal(isAllowedApiBaseUrl('http://localhost:3000/gitlab'), true);
  assert.equal(isAllowedApiBaseUrl('http://127.0.0.1:8080'), true);
  assert.equal(isAllowedApiBaseUrl('http://gitea.local/api'), true);
  assert.equal(isAllowedApiBaseUrl('http://gitea.example.com'), false);
  assert.equal(isAllowedApiBaseUrl('https://gitea.example.com/ bad'), false);
  assert.equal(isAllowedApiBaseUrl('https://user:pass@gitea.example.com'), false);
  assert.equal(isAllowedApiBaseUrl('https://gitea.example.com?x=1'), false);
  assert.equal(isAllowedApiBaseUrl('https://gitea.example.com#frag'), false);
  assert.equal(isAllowedApiBaseUrl('ssh://gitea.example.com'), false);
});

test('apiBaseUrl normalization strips a matching API root leniently and idempotently', () => {
  assert.equal(
    normalizeApiBaseUrl('https://gitea.example.com/api/v1/', 'gitea'),
    'https://gitea.example.com',
  );
  assert.equal(
    normalizeApiBaseUrl('https://gitea.example.com/api/v1', 'gitea', 'v1'),
    'https://gitea.example.com',
  );
  assert.equal(
    normalizeApiBaseUrl('https://gitlab.example.com/gitlab/api/v4', 'gitlab', 'v4'),
    'https://gitlab.example.com/gitlab',
  );
  assert.equal(
    normalizeApiBaseUrl('https://api.bitbucket.org/2.0', 'bitbucket'),
    'https://api.bitbucket.org',
  );
  assert.equal(normalizeApiBaseUrl('https://api.github.com/', 'github'), 'https://api.github.com');
  assert.equal(normalizeApiBaseUrl('https://api.cnb.cool', 'cnb'), 'https://api.cnb.cool');
  assert.equal(
    normalizeApiBaseUrl('https://gitea.example.com/sub/api/v1', 'gitea'),
    'https://gitea.example.com/sub',
  );
  assert.equal(normalizeApiBaseUrl('http://gitea.example.com', 'gitea'), undefined);
});

test('resolveRemote normalizes a full API root from config and environment', () => {
  const config: BridgeConfig = {
    version: 1,
    remotes: {
      gitea: {
        host: 'gitea',
        account: 'acme',
        token: 't',
        apiBaseUrl: 'https://gitea.example.com/api/v1/',
      },
      bitbucket: {
        host: 'bitbucket',
        account: 'acme',
        token: 't',
        apiBaseUrl: 'https://api.bitbucket.org/2.0',
      },
    },
  };
  const gitea = resolveRemote(config, { remote: 'gitea' }, {});
  assert.equal(gitea.apiBaseUrl, 'https://gitea.example.com');
  assert.equal(gitea.apiVersion, 'v1');

  const bitbucket = resolveRemote(
    config,
    { remote: 'bitbucket' },
    { GRB_API_BASE_URL: 'https://api.bitbucket.org/2.0/' },
  );
  assert.equal(bitbucket.apiBaseUrl, 'https://api.bitbucket.org');
  assert.equal(bitbucket.apiVersion, '2.0');
});

test('hosts without a version path ignore apiVersion and resolveRemote rejects a bad base URL', () => {
  const config: BridgeConfig = {
    version: 1,
    remotes: {
      gh: { host: 'github', token: 't', apiVersion: 'v9' },
      cnb: { host: 'cnb', token: 't', apiVersion: 'v2' },
    },
  };
  assert.equal(resolveRemote(config, { remote: 'gh' }, {}).apiVersion, '');
  assert.equal(resolveRemote(config, { remote: 'gh' }, { GRB_API_VERSION: 'v9' }).apiVersion, '');
  assert.equal(resolveRemote(config, { remote: 'cnb' }, {}).apiVersion, '');
  assert.equal(resolveRemote(config, { remote: 'cnb' }, { GRB_API_VERSION: 'v2' }).apiVersion, '');

  assert.throws(
    () => resolveRemote(config, { remote: 'cnb' }, { GRB_API_BASE_URL: 'http://api.cnb.cool' }),
    (error: unknown) => error instanceof ConfigInvalidError,
  );
});

test('repo references map known web hosts and deployment paths for new hosts', () => {
  const cases: ReadonlyArray<readonly [HostId, string, string]> = [
    ['gitea', 'https://gitea.example.com', 'https://gitea.example.com/acme/repo'],
    ['forgejo', 'https://codeberg.org', 'https://codeberg.org/acme/repo'],
    ['bitbucket', 'https://bitbucket.org', 'https://bitbucket.org/acme/repo'],
    ['gitee', 'https://gitee.example.com', 'https://gitee.example.com/acme/repo'],
    ['gitcode', 'https://api.gitcode.com', 'https://gitcode.com/acme/repo'],
    ['cnb', 'https://api.cnb.cool', 'https://cnb.cool/acme/repo'],
  ];
  for (const [host, apiBaseUrl, ref] of cases) {
    const config: BridgeConfig = {
      version: 1,
      remotes: { main: { host, account: 'acme', token: 't', apiBaseUrl } },
    };
    const remote = resolveRemote(config, { remote: 'main' }, {});
    const resolved = resolveRepoRef(ref, remote);
    assert.equal(resolved.host, host, ref);
    assert.equal(resolved.owner, 'acme', ref);
    assert.equal(resolved.name, 'repo', ref);
    assert.equal(resolved.account, 'acme', ref);
  }
});

test('the dedicated API web host is derived by stripping the api. prefix', () => {
  const config: BridgeConfig = {
    version: 1,
    remotes: {
      cnb: { host: 'cnb', account: 'acme', token: 't', apiBaseUrl: 'https://api.cnb.example.com' },
    },
  };
  const remote = resolveRemote(config, { remote: 'cnb' }, {});
  const resolved = resolveRepoRef('https://cnb.example.com/acme/repo', remote);
  assert.equal(resolved.host, 'cnb');
});

test('pasted API URL shapes are rejected as invalid references', () => {
  const cases: Array<[HostId, string, string]> = [
    ['gitea', 'https://gitea.example.com', 'https://gitea.example.com/api/v1/repos/acme/repo'],
    ['gitee', 'https://gitee.com', 'https://gitee.com/api/v5/repos/acme/repo'],
    [
      'bitbucket',
      'https://api.bitbucket.org',
      'https://api.bitbucket.org/2.0/repositories/acme/repo',
    ],
    ['cnb', 'https://api.cnb.cool', 'https://api.cnb.cool/acme/repo'],
  ];
  for (const [host, apiBaseUrl, ref] of cases) {
    const config: BridgeConfig = {
      version: 1,
      remotes: { main: { host, account: 'acme', token: 't', apiBaseUrl } },
    };
    const remote = resolveRemote(config, { remote: 'main' }, {});
    assert.throws(
      () => resolveRepoRef(ref, remote),
      (error: unknown) => error instanceof RepoRefInvalidError,
      `${host}: ${ref}`,
    );
  }
});

test('a known host mismatch remains a RepoHostMismatchError', () => {
  const config: BridgeConfig = {
    version: 1,
    remotes: {
      gitea: {
        host: 'gitea',
        account: 'acme',
        token: 't',
        apiBaseUrl: 'https://gitea.example.com',
      },
    },
  };
  const remote = resolveRemote(config, { remote: 'gitea' }, {});
  assert.throws(
    () => resolveRepoRef('https://codeberg.org/acme/repo', remote),
    (error: unknown) => {
      assert.ok(error instanceof RepoHostMismatchError);
      assert.equal(error.details?.refHost, 'forgejo');
      return true;
    },
  );
});
