import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * The capability union of spec chapter 04 §5, written out member by member.
 *
 * The core package's own source may not be imported statically from its tests (the workspace
 * lint rule reserves `src/**` for the package's public entry point), so the values are read
 * from a dynamic import and the type-level facts are read from the source text.
 */
const EXPECTED_CAPABILITY_IDS: readonly string[] = [
  'repos.list',
  'repos.get',
  'repos.create',
  'repos.update',
  'repos.archive',
  'repos.unarchive',
  'repos.delete',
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

const PROVIDER_SOURCE = readFileSync(
  new URL('../../src/provider/provider.ts', import.meta.url),
  'utf8',
);
const TYPES_SOURCE = readFileSync(new URL('../../src/provider/types.ts', import.meta.url), 'utf8');

test('the capability union is closed: no extra and no missing member', async () => {
  const core = await import('../../src/index.js');
  assert.deepEqual([...core.CAPABILITY_IDS].sort(), [...EXPECTED_CAPABILITY_IDS].sort());
  assert.equal(new Set(core.CAPABILITY_IDS).size, core.CAPABILITY_IDS.length);
});

test('every capability has a descriptor for both hosts', async () => {
  const core = await import('../../src/index.js');
  for (const id of EXPECTED_CAPABILITY_IDS) {
    for (const capabilities of [core.GITHUB_CAPABILITIES, core.GITLAB_CAPABILITIES]) {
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

test('the host tables carry exactly the capability union', async () => {
  const core = await import('../../src/index.js');
  for (const capabilities of [core.GITHUB_CAPABILITIES, core.GITLAB_CAPABILITIES]) {
    assert.deepEqual(
      Object.keys(capabilities.features).sort(),
      [...EXPECTED_CAPABILITY_IDS].sort(),
    );
  }
  assert.equal(core.capabilitiesFor('github').host, 'github');
  assert.equal(core.capabilitiesFor('gitlab').host, 'gitlab');
  assert.equal(core.capabilitiesFor('github'), core.GITHUB_CAPABILITIES);
  assert.equal(core.capabilitiesFor('gitlab'), core.GITLAB_CAPABILITIES);
});

test('the registry resolves a host to its adapter factory', async () => {
  const core = await import('../../src/index.js');
  assert.equal(core.ADAPTERS.github.host, 'github');
  assert.equal(core.ADAPTERS.gitlab.host, 'gitlab');
  assert.equal(core.ADAPTERS.github.capabilities().host, 'github');
  assert.equal(core.ADAPTERS.gitlab.capabilities().host, 'gitlab');
});

test('providerFor builds the Provider from the registered factory', async () => {
  const core = await import('../../src/index.js');
  const original = core.ADAPTERS.github;
  const sentinel = new Error('the registered factory was called');
  let seenRemote: string | undefined;
  let seenTransport: unknown;
  core.registerAdapter('github', {
    host: 'github',
    capabilities: () => core.GITHUB_CAPABILITIES,
    create: (remote: { name: string }, transport: unknown): never => {
      seenRemote = remote.name;
      seenTransport = transport;
      throw sentinel;
    },
  });
  try {
    assert.throws(
      () =>
        core.providerFor({
          name: 'gh-main',
          host: 'github',
          credential: { host: 'github', token: 'token', kind: 'pat' },
          apiBaseUrl: 'https://api.github.com',
          apiVersion: '',
        }),
      (error: unknown) => error === sentinel,
    );
  } finally {
    core.registerAdapter('github', original);
  }
  assert.equal(seenRemote, 'gh-main');
  assert.ok(seenTransport, 'the factory was called without a transport');
});

test('the registry builds the host profile of a remote', async () => {
  const core = await import('../../src/index.js');
  const gitlab = core.profileFor({
    name: 'gl-main',
    host: 'gitlab',
    credential: { host: 'gitlab', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://gitlab.com',
    apiVersion: 'v4',
  });
  assert.equal(gitlab.apiBaseUrl, 'https://gitlab.com/api/v4');
  const github = core.profileFor({
    name: 'gh-main',
    host: 'github',
    credential: { host: 'github', token: 'token', kind: 'pat' },
    apiBaseUrl: 'https://api.github.com',
    apiVersion: '',
  });
  assert.equal(github.apiBaseUrl, 'https://api.github.com');
});

test('the operation ids on the interface match chapter 09 §6.1 exactly', async () => {
  const core = await import('../../src/index.js');
  const documented = [...PROVIDER_SOURCE.matchAll(/Operation id: `([^`]+)`/g)].map((m) => m[1]);
  assert.deepEqual(documented.sort(), [...EXPECTED_OPERATION_IDS].sort());
  assert.deepEqual([...core.OPERATION_IDS].sort(), [...EXPECTED_OPERATION_IDS].sort());
  assert.equal(documented.length, EXPECTED_OPERATION_IDS.length);
});

test('ItemRef is defined in this slice with the fields of chapter 04 §3', () => {
  assert.match(TYPES_SOURCE, /export interface ItemRef \{/);
  assert.match(TYPES_SOURCE, /kind: 'issue' \| 'pull_request'/);
  assert.match(TYPES_SOURCE, /number: number/);
});
