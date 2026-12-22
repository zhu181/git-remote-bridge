// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  REPOSITORY_FEATURE_SPECS,
  createRepositoryCapabilitiesCache,
  resolveRepositoryCapabilities,
  type HostId,
  type RepositoryFeatureId,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const FEATURES: readonly RepositoryFeatureId[] = [
  'issues',
  'pullRequests',
  'labels',
  'milestones',
  'discussions',
  'wiki',
];

const ALL_FALSE = {
  has_issues: false,
  has_pull_requests: false,
  has_discussions: false,
  has_wiki: false,
  issues_enabled: false,
  merge_requests_enabled: false,
  wiki_enabled: false,
  pull_requests_enabled: false,
};

const ALL_TRUE = {
  has_issues: true,
  has_pull_requests: true,
  has_discussions: true,
  has_wiki: true,
  issues_enabled: true,
  merge_requests_enabled: true,
  wiki_enabled: true,
  pull_requests_enabled: true,
};

const EXPECTED_FEATURES: Readonly<Record<HostId, Readonly<Record<RepositoryFeatureId, boolean>>>> =
  {
    github: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: true,
      wiki: true,
    },
    gitlab: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: true,
      wiki: true,
    },
    gitea: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: false,
      wiki: true,
    },
    forgejo: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: false,
      wiki: true,
    },
    bitbucket: {
      issues: false,
      pullRequests: true,
      labels: false,
      milestones: false,
      discussions: false,
      wiki: false,
    },
    gitee: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: false,
      wiki: true,
    },
    gitcode: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: false,
      wiki: false,
    },
    cnb: {
      issues: true,
      pullRequests: true,
      labels: true,
      milestones: false,
      discussions: false,
      wiki: false,
    },
  };

for (const host of Object.keys(EXPECTED_FEATURES) as HostId[]) {
  test(`${host}: repository features resolve from the chapter 4.1 flags`, () => {
    const result = resolveRepositoryCapabilities(host, 'acme/repo', ALL_TRUE);
    assert.equal(result.host, host);
    assert.equal(result.repo, 'acme/repo');
    assert.deepEqual(result.features, EXPECTED_FEATURES[host]);
    const disabled = FEATURES.filter((feature) => !result.features[feature]);
    assert.deepEqual(
      result.unavailable.map((entry) => entry.feature),
      disabled,
    );
    for (const entry of result.unavailable) {
      assert.equal(entry.reason, REPOSITORY_FEATURE_SPECS[host].reasons[entry.feature]);
      assert.ok(entry.reason.length > 0);
    }
  });
}

test('GitHub feature flags are enabled only by an explicit true, preserving existing semantics', () => {
  const missing = resolveRepositoryCapabilities('github', 'acme/repo', {});
  assert.deepEqual(missing.features, {
    issues: false,
    pullRequests: true,
    labels: true,
    milestones: true,
    discussions: false,
    wiki: false,
  });
  assert.deepEqual(
    missing.unavailable.map((entry) => entry.reason),
    [
      'the repository has issues disabled',
      'the repository has discussions disabled',
      'the repository has the wiki disabled',
    ],
  );

  const nonBoolean = resolveRepositoryCapabilities('github', 'acme/repo', {
    has_issues: 'true',
    has_discussions: 1,
    has_wiki: null,
  });
  assert.equal(nonBoolean.features.issues, false);
  assert.equal(nonBoolean.features.discussions, false);
  assert.equal(nonBoolean.features.wiki, false);
});

test('not-false flags stay enabled when missing or non-boolean and disable only on false', () => {
  for (const host of ['gitlab', 'gitea', 'forgejo', 'gitee'] as const) {
    const missing = resolveRepositoryCapabilities(host, 'acme/repo', {});
    assert.equal(missing.features.issues, true, `${host} issues when missing`);
    assert.equal(missing.features.pullRequests, true, `${host} pullRequests when missing`);
    assert.equal(missing.features.wiki, true, `${host} wiki when missing`);

    const disabled = resolveRepositoryCapabilities(host, 'acme/repo', ALL_FALSE);
    assert.equal(disabled.features.issues, false, `${host} issues when false`);
    assert.equal(disabled.features.pullRequests, false, `${host} pullRequests when false`);
    assert.equal(disabled.features.wiki, false, `${host} wiki when false`);
    assert.equal(
      disabled.features.discussions,
      host === 'gitlab',
      `${host} discussions are resolved from the chapter 4.1 rule`,
    );
    assert.deepEqual(
      disabled.unavailable.map((entry) => entry.feature),
      FEATURES.filter((feature) => !disabled.features[feature]),
    );
  }
  const weird = resolveRepositoryCapabilities('gitea', 'acme/repo', {
    has_issues: 0,
    has_pull_requests: 'false',
    has_wiki: null,
  });
  assert.equal(weird.features.issues, true);
  assert.equal(weird.features.pullRequests, true);
  assert.equal(weird.features.wiki, true);
});

test('always-feature hosts ignore payload flags, including legacy has_issues/has_wiki', () => {
  const bitbucket = resolveRepositoryCapabilities('bitbucket', 'acme/repo', ALL_TRUE);
  assert.deepEqual(bitbucket.features, EXPECTED_FEATURES.bitbucket);
  assert.deepEqual(
    bitbucket.unavailable.map((entry) => entry.feature),
    ['issues', 'labels', 'milestones', 'discussions', 'wiki'],
  );
  for (const entry of bitbucket.unavailable) assert.ok(entry.reason.length > 0);

  for (const host of ['gitcode', 'cnb'] as const) {
    const result = resolveRepositoryCapabilities(host, 'acme/repo', ALL_FALSE);
    assert.deepEqual(result.features, EXPECTED_FEATURES[host]);
  }
  assert.equal(
    resolveRepositoryCapabilities('github', 'acme/repo', null).features.pullRequests,
    true,
  );
});

test('repository capability cache memoizes concurrent and later loads and drops rejected entries', async () => {
  const cache = createRepositoryCapabilitiesCache();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = async () => {
    calls += 1;
    await gate;
    return resolveRepositoryCapabilities('gitea', 'acme/repo', ALL_TRUE);
  };

  const first = cache.get('acme/repo', load);
  const second = cache.get('acme/repo', load);
  assert.equal(first, second);
  assert.equal(calls, 1);
  release();
  assert.equal(await first, await second);
  assert.equal(await cache.get('acme/repo', load), await first);
  assert.equal(calls, 1);

  let rejectedCalls = 0;
  await assert.rejects(
    cache.get('acme/other', async () => {
      rejectedCalls += 1;
      throw new Error('boom');
    }),
    /boom/,
  );
  const recovered = await cache.get('acme/other', async () => {
    rejectedCalls += 1;
    return resolveRepositoryCapabilities('gitee', 'acme/other', ALL_TRUE);
  });
  assert.equal(rejectedCalls, 2);
  assert.equal(recovered.repo, 'acme/other');

  cache.clear();
  await cache.get('acme/repo', async () => {
    calls += 1;
    return resolveRepositoryCapabilities('gitea', 'acme/repo', ALL_TRUE);
  });
  assert.equal(calls, 2);
});
