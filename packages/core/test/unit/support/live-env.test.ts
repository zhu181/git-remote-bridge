import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { HOST_IDS, HOST_PROFILES, type HostId } from '../../../src/index.js';
import {
  LIVE_TOKEN_ENVS,
  isLiveEnabled,
  liveApiBaseUrl,
  liveHostConfig,
  liveSkipReason,
  liveWritesEnabled,
  parseLiveHosts,
  parseLiveTarget,
  resolveLiveTarget,
  resolveLiveToken,
  selectedLiveHosts,
  writeSmokeSkipReason,
} from '../../support/live-env.js';
import { installNoNetworkGuard } from '../../support/no-network.js';

const TOKENS: Record<HostId, Record<string, string>> = {
  github: { GRB_GITHUB_TOKEN: 'github-primary', GITHUB_TOKEN: 'github-legacy', GH_TOKEN: 'gh' },
  gitlab: { GRB_GITLAB_TOKEN: 'gitlab-primary', GITLAB_TOKEN: 'gitlab-legacy', GL_TOKEN: 'gl' },
  gitea: { GRB_GITEA_TOKEN: 'gitea-primary', GITEA_TOKEN: 'gitea-legacy' },
  forgejo: { GRB_FORGEJO_TOKEN: 'forgejo-primary', FORGEJO_TOKEN: 'forgejo-legacy' },
  bitbucket: { GRB_BITBUCKET_TOKEN: 'bitbucket-primary', BITBUCKET_TOKEN: 'bitbucket-legacy' },
  gitee: { GRB_GITEE_TOKEN: 'gitee-primary', GITEE_TOKEN: 'gitee-legacy' },
  gitcode: { GRB_GITCODE_TOKEN: 'gitcode-primary', GITCODE_TOKEN: 'gitcode-legacy' },
  cnb: { GRB_CNB_TOKEN: 'cnb-primary', CNB_TOKEN: 'cnb-legacy' },
};

function configured(host: HostId): Record<string, string> {
  return {
    GRB_LIVE: '1',
    [`GRB_${host.toUpperCase()}_TOKEN`]: `${host}-token`,
    [`GRB_${host.toUpperCase()}_TARGET`]: `octo-org/demo-project`,
  };
}

describe('live smoke environment and zero-network skip logic — chapter 07 §7.7', () => {
  it('skips cleanly with no network when GRB_LIVE is absent', () => {
    const removeGuard = installNoNetworkGuard();
    try {
      assert.equal(isLiveEnabled({}), false);
      assert.equal(liveWritesEnabled({}), false);
      for (const host of HOST_IDS) {
        assert.equal(liveSkipReason(host, {}), 'GRB_LIVE is not set to 1');
        assert.equal(writeSmokeSkipReason(host, {}), 'GRB_LIVE is not set to 1');
        assert.equal(liveHostConfig(host, {}), undefined);
      }
      assert.equal(globalThis.fetch.name, 'stub');
    } finally {
      removeGuard();
    }
  });

  it('accepts primary and legacy token names for all eight hosts in precedence order', () => {
    for (const host of HOST_IDS) {
      const names = LIVE_TOKEN_ENVS[host];
      assert.equal(names[0], `GRB_${host.toUpperCase()}_TOKEN`);
      const env = TOKENS[host];
      assert.deepEqual(resolveLiveToken(host, env), {
        name: names[0]!,
        token: env[names[0]!]!,
      });
      const legacyName = names[names.length - 1]!;
      assert.deepEqual(resolveLiveToken(host, { [legacyName]: 'legacy-token' }), {
        name: legacyName,
        token: 'legacy-token',
      });
      assert.equal(resolveLiveToken(host, { [names[0]!]: '' }), undefined);
    }
    assert.deepEqual(LIVE_TOKEN_ENVS.github, ['GRB_GITHUB_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']);
    assert.deepEqual(LIVE_TOKEN_ENVS.gitlab, ['GRB_GITLAB_TOKEN', 'GITLAB_TOKEN', 'GL_TOKEN']);
  });

  it('requires both token and target per host and reports which one is missing', () => {
    assert.equal(
      liveSkipReason('gitee', { GRB_LIVE: '1' }),
      'no gitee token (set one of GRB_GITEE_TOKEN, GITEE_TOKEN)',
    );
    assert.equal(
      liveSkipReason('gitee', { GRB_LIVE: '1', GRB_GITEE_TOKEN: 'token' }),
      'no gitee target (set GRB_GITEE_TARGET)',
    );
    assert.equal(
      liveSkipReason('gitee', {
        GRB_LIVE: '1',
        GRB_GITEE_TOKEN: 'token',
        GRB_GITEE_TARGET: '   ',
      }),
      'no gitee target (set GRB_GITEE_TARGET)',
    );
    for (const host of HOST_IDS) {
      const env = configured(host);
      assert.equal(liveSkipReason(host, env), undefined);
      assert.deepEqual(resolveLiveTarget(host, env), {
        name: `GRB_${host.toUpperCase()}_TARGET`,
        target: 'octo-org/demo-project',
      });
      const config = liveHostConfig(host, env);
      assert.equal(config?.host, host);
      assert.equal(config?.token, `${host}-token`);
      assert.equal(config?.target, 'octo-org/demo-project');
      assert.equal(config?.apiBaseUrl, HOST_PROFILES[host].apiBaseUrl);
    }
  });

  it('filters hosts with GRB_LIVE_HOSTS and rejects unknown names', () => {
    assert.deepEqual(parseLiveHosts(undefined), [...HOST_IDS]);
    assert.deepEqual(parseLiveHosts(''), [...HOST_IDS]);
    assert.deepEqual(parseLiveHosts(' Gitee, cnb ,gitee'), ['gitee', 'cnb']);
    assert.deepEqual(selectedLiveHosts({ GRB_LIVE_HOSTS: 'bitbucket' }), ['bitbucket']);
    assert.equal(
      liveSkipReason('github', { ...configured('github'), GRB_LIVE_HOSTS: 'gitee' }),
      'github is excluded by GRB_LIVE_HOSTS',
    );
    assert.throws(
      () => parseLiveHosts('github,sourcehut'),
      /GRB_LIVE_HOSTS names unknown host\(s\): sourcehut; known hosts: github, gitlab/,
    );
  });

  it('honours per-host API base URL overrides and strips trailing slashes', () => {
    assert.equal(
      liveApiBaseUrl('gitee', {
        GRB_GITEE_API_BASE_URL: 'https://gitee-proxy.example.invalid/api/v5/',
      }),
      'https://gitee-proxy.example.invalid/api/v5',
    );
    assert.equal(
      liveApiBaseUrl('cnb', { GRB_CNB_API_BASE_URL: '  ' }),
      HOST_PROFILES.cnb.apiBaseUrl,
    );
    assert.equal(
      liveHostConfig('gitcode', {
        ...configured('gitcode'),
        GRB_GITCODE_API_BASE_URL: 'https://gitcode-proxy.example.invalid/',
      })?.apiBaseUrl,
      'https://gitcode-proxy.example.invalid',
    );
  });

  it('gates writes behind GRB_LIVE_WRITES in addition to the live read-only gate', () => {
    const env = configured('github');
    assert.equal(liveWritesEnabled(env), false);
    assert.match(writeSmokeSkipReason('github', env) ?? '', /GRB_LIVE_WRITES is not set to 1/);
    assert.equal(writeSmokeSkipReason('github', { ...env, GRB_LIVE_WRITES: '1' }), undefined);
  });

  it('parses canonical owner/repo targets and rejects malformed values before any request', () => {
    assert.deepEqual(parseLiveTarget('gitee', ' /octo-org/demo-project/ '), {
      owner: 'octo-org',
      repo: 'demo-project',
      fullName: 'octo-org/demo-project',
    });
    for (const raw of ['', 'octo-org', 'octo-org/demo-project/extra', 'octo-org//demo-project']) {
      assert.throws(
        () => parseLiveTarget('gitee', raw),
        /GRB_GITEE_TARGET must name an owner\/repo target, not/,
      );
    }
  });
});
