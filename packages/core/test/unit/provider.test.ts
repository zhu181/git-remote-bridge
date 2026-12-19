// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ADAPTERS,
  CAPABILITY_IDS,
  GITHUB_CAPABILITIES,
  GITLAB_CAPABILITIES,
  OPERATION_IDS,
  capabilitiesFor,
  placeholderFactory,
  profileFor,
  providerFor,
  registerAdapter,
  transportFor,
  type ItemRef,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

/** The capability union of spec chapter 04 §5, written out member by member. */
const EXPECTED_CAPABILITY_IDS: readonly string[] = [
  'repos.list',
  'repos.get',
  'repos.create',
  'repos.update',
  'repos.archive',
  'repos.unarchive',
  'repos.delete',
  'repos.readme',
  'repos.internalVisibility',
  'pullRequests.list',
  'pullRequests.get',
  'pullRequests.create',
  'pullRequests.update',
  'pullRequests.merge',
  'pullRequests.mergeSquash',
  'pullRequests.mergeRebase',
  'pullRequests.close',
  'pullRequests.reopen',
  'pullRequests.requestReviewers',
  'pullRequests.draft',
  'pullRequests.setTargetBranch',
  'pullRequests.mergeQueue',
  'issues.list',
  'issues.get',
  'issues.create',
  'issues.update',
  'issues.close',
  'issues.reopen',
  'issues.lock',
  'issues.transfer',
  'issues.closeReason',
  'issues.dueDate',
  'issues.internal',
  'issues.types',
  'issues.priority',
  'issues.weight',
  'comments.list',
  'comments.get',
  'comments.create',
  'comments.update',
  'comments.delete',
  'comments.replies',
  'comments.internal',
  'comments.review',
  'labels.list',
  'labels.get',
  'labels.create',
  'labels.update',
  'labels.delete',
  'labels.description',
  'labels.default',
  'labels.setOnItem',
  'assignees.set',
  'milestones.set',
  'hostSideSearch',
];

/** The operation ids of spec chapter 09 §6.1, written out member by member. */
const EXPECTED_OPERATION_IDS: readonly string[] = [
  'repos.get',
  'repos.list',
  'repos.create',
  'repos.update',
  'repos.archive',
  'repos.unarchive',
  'repos.delete',
  'repos.readme',
  'pullRequests.get',
  'pullRequests.list',
  'pullRequests.create',
  'pullRequests.update',
  'pullRequests.merge',
  'pullRequests.close',
  'pullRequests.reopen',
  'pullRequests.requestReviewers',
  'pullRequests.setLabels',
  'pullRequests.setAssignees',
  'pullRequests.setMilestone',
  'issues.get',
  'issues.list',
  'issues.create',
  'issues.update',
  'issues.close',
  'issues.reopen',
  'issues.lock',
  'issues.transfer',
  'issues.setLabels',
  'issues.setAssignees',
  'issues.setMilestone',
  'comments.list',
  'comments.get',
  'comments.create',
  'comments.update',
  'comments.delete',
  'labels.list',
  'labels.get',
  'labels.create',
  'labels.update',
  'labels.delete',
  'provider.capabilities',
  'provider.repositoryCapabilities',
  'provider.rateLimit',
];

test('the capability union is closed: no extra and no missing member', () => {
  assert.deepEqual([...CAPABILITY_IDS].sort(), [...EXPECTED_CAPABILITY_IDS].sort());
  assert.equal(new Set(CAPABILITY_IDS).size, CAPABILITY_IDS.length);
});

test('every capability has a descriptor for both hosts', () => {
  for (const id of EXPECTED_CAPABILITY_IDS) {
    for (const capabilities of [GITHUB_CAPABILITIES, GITLAB_CAPABILITIES]) {
      const descriptor = capabilities.features[id as keyof typeof capabilities.features];
      assert.ok(descriptor, `${capabilities.host} has no descriptor for ${id}`);
      assert.ok(
        ['supported', 'partial', 'unsupported'].includes(descriptor.support),
        `${capabilities.host}/${id} has an invalid support level`,
      );
      assert.ok(
        ['error', 'degrade', 'feature-detect'].includes(descriptor.whenUnsupported),
        `${capabilities.host}/${id} has no behaviour when unsupported`,
      );
      if (descriptor.support === 'partial') {
        assert.ok(descriptor.note, `${capabilities.host}/${id} is partial but carries no note`);
      }
    }
  }
});

test('the host tables carry exactly the capability union', () => {
  for (const capabilities of [GITHUB_CAPABILITIES, GITLAB_CAPABILITIES]) {
    assert.deepEqual(
      Object.keys(capabilities.features).sort(),
      [...EXPECTED_CAPABILITY_IDS].sort(),
    );
  }
  assert.equal(capabilitiesFor('github').host, 'github');
  assert.equal(capabilitiesFor('gitlab').host, 'gitlab');
  assert.equal(capabilitiesFor('github'), GITHUB_CAPABILITIES);
  assert.equal(capabilitiesFor('gitlab'), GITLAB_CAPABILITIES);
});

test('amendments 41/42/44: the three new features carry the host asymmetry', () => {
  const github = GITHUB_CAPABILITIES.features;
  const gitlab = GITLAB_CAPABILITIES.features;

  assert.equal(github['issues.dueDate'].support, 'unsupported');
  assert.equal(github['issues.dueDate'].whenUnsupported, 'error');
  assert.deepEqual(github['issues.dueDate'].unrepresentableFields, ['Issue.dueOn']);
  assert.equal(github['issues.internal'].support, 'unsupported');
  assert.equal(github['issues.internal'].whenUnsupported, 'error');
  assert.deepEqual(github['issues.internal'].unrepresentableFields, ['Issue.isInternal']);
  assert.equal(github['labels.default'].support, 'supported');

  assert.equal(gitlab['issues.dueDate'].support, 'supported');
  assert.equal(gitlab['issues.internal'].support, 'supported');
  assert.equal(gitlab['labels.default'].support, 'partial');
  assert.equal(gitlab['labels.default'].whenUnsupported, 'degrade');
  assert.deepEqual(gitlab['labels.default'].unrepresentableFields, ['Label.default']);
});

test('repos.readme: GitHub supported, GitLab unsupported with an error (spec 04 §6)', () => {
  const github = GITHUB_CAPABILITIES.features['repos.readme'];
  const gitlab = GITLAB_CAPABILITIES.features['repos.readme'];

  assert.equal(github.support, 'supported');
  assert.equal(github.whenUnsupported, 'error');
  assert.equal(gitlab.support, 'unsupported');
  assert.equal(gitlab.whenUnsupported, 'error');
  assert.match(String(gitlab.note), /files API/);
});

test('the registry resolves a host to its adapter factory', () => {
  assert.equal(ADAPTERS.github?.host, 'github');
  assert.equal(ADAPTERS.gitlab?.host, 'gitlab');
  assert.equal(ADAPTERS.github?.capabilities().host, 'github');
  assert.equal(ADAPTERS.gitlab?.capabilities().host, 'gitlab');
});

test('providerFor builds the Provider from the registered factory', () => {
  const original = ADAPTERS.github;
  assert.ok(original, 'the GitHub placeholder is registered');
  const sentinel = new Error('the registered factory was called');
  let seenRemote: string | undefined;
  let seenTransport: unknown;
  registerAdapter('github', {
    host: 'github',
    capabilities: () => GITHUB_CAPABILITIES,
    create: (remote, transport): never => {
      seenRemote = remote.name;
      seenTransport = transport;
      throw sentinel;
    },
  });
  try {
    assert.throws(
      () =>
        providerFor({
          name: 'gh-main',
          host: 'github',
          credential: { host: 'github', token: 'token', kind: 'pat' },
          apiBaseUrl: 'https://api.github.com',
          apiVersion: '',
        }),
      (error: unknown) => error === sentinel,
    );
  } finally {
    registerAdapter('github', original);
  }
  assert.equal(seenRemote, 'gh-main');
  assert.ok(seenTransport, 'the factory was called without a transport');
});

test('the placeholder factory refuses to build a Provider until the adapter slice registers one', () => {
  const remote = {
    name: 'gl-main',
    host: 'gitlab' as const,
    credential: { host: 'gitlab' as const, token: 'token', kind: 'pat' as const },
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
  };
  const factory = placeholderFactory('gitlab');
  assert.equal(factory.host, 'gitlab');
  assert.equal(factory.capabilities().host, 'gitlab');
  assert.throws(
    () => factory.create(remote, transportFor(remote), {}),
    /adapter is not implemented yet/,
  );
});

test('the registry builds the host profile of a remote', () => {
  const gitlab = profileFor({
    name: 'gl-main',
    host: 'gitlab',
    credential: { host: 'gitlab', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
  });
  assert.equal(gitlab.apiBaseUrl, 'https://gitlab.com/api/v4');
  const github = profileFor({
    name: 'gh-main',
    host: 'github',
    credential: { host: 'github', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://api.github.com',
    apiVersion: '',
  });
  assert.equal(github.apiBaseUrl, 'https://api.github.com');
});

test('the operation ids match chapter 09 §6.1 exactly', () => {
  assert.deepEqual([...OPERATION_IDS].sort(), [...EXPECTED_OPERATION_IDS].sort());
  assert.equal(OPERATION_IDS.length, EXPECTED_OPERATION_IDS.length);
});

test('ItemRef names the canonical resource kinds', () => {
  const ref: ItemRef = { kind: 'issue', number: 1 };
  assert.equal(ref.kind, 'issue');
  assert.equal(ref.number, 1);
});

test('providerFor reports every host whose adapter is not registered yet', () => {
  const unregistered = ['gitea', 'forgejo', 'bitbucket', 'gitee', 'gitcode', 'cnb'] as const;
  for (const host of unregistered) {
    assert.equal(ADAPTERS[host], undefined, `${host} must not have a stub adapter`);
    assert.throws(
      () =>
        providerFor({
          name: `${host}-main`,
          host,
          credential: { host, token: 'token', kind: 'pat' },
          apiBaseUrl: `https://api.${host}.example`,
          apiVersion: '',
        }),
      new RegExp(
        `the ${host} adapter is not registered yet; register it with registerAdapter\\(\\)`,
      ),
    );
  }
});
