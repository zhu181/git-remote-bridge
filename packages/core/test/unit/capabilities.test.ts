// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  BITBUCKET_CAPABILITIES,
  CAPABILITY_IDS,
  CNB_CAPABILITIES,
  FORGEJO_CAPABILITIES,
  GITEA_CAPABILITIES,
  GITCODE_CAPABILITIES,
  GITEE_CAPABILITIES,
  GITHUB_CAPABILITIES,
  GITLAB_CAPABILITIES,
  capabilitiesFor,
  type CapabilityDescriptor,
  type HostId,
  type ProviderCapabilities,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

type Cell = 'Pd' | 'Pe' | 'U';

const EXPECTED: Readonly<Record<HostId, ProviderCapabilities>> = {
  github: GITHUB_CAPABILITIES,
  gitlab: GITLAB_CAPABILITIES,
  gitea: GITEA_CAPABILITIES,
  forgejo: FORGEJO_CAPABILITIES,
  bitbucket: BITBUCKET_CAPABILITIES,
  gitee: GITEE_CAPABILITIES,
  gitcode: GITCODE_CAPABILITIES,
  cnb: CNB_CAPABILITIES,
};

/** The chapter 4.2 matrix, with every non-supported cell written out. */
const MATRIX_CELLS: Readonly<
  Record<Exclude<HostId, 'github' | 'gitlab'>, Readonly<Partial<Record<string, Cell>>>>
> = {
  gitea: {
    'repos.readme': 'U',
    'repos.internalVisibility': 'Pd',
    'pullRequests.draft': 'Pd',
    'pullRequests.mergeQueue': 'U',
    'issues.transfer': 'U',
    'issues.closeReason': 'Pd',
    'issues.dueDate': 'Pd',
    'issues.internal': 'U',
    'issues.types': 'U',
    'issues.priority': 'U',
    'issues.weight': 'U',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.default': 'Pd',
    hostSideSearch: 'Pd',
  },
  forgejo: {
    'repos.readme': 'U',
    'repos.internalVisibility': 'Pd',
    'pullRequests.draft': 'Pd',
    'pullRequests.mergeQueue': 'U',
    'issues.transfer': 'U',
    'issues.closeReason': 'Pd',
    'issues.dueDate': 'Pd',
    'issues.internal': 'U',
    'issues.types': 'U',
    'issues.priority': 'U',
    'issues.weight': 'U',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.default': 'Pd',
    hostSideSearch: 'Pd',
  },
  bitbucket: {
    'repos.list': 'Pd',
    'repos.archive': 'U',
    'repos.unarchive': 'U',
    'repos.readme': 'U',
    'repos.internalVisibility': 'U',
    'pullRequests.reopen': 'U',
    'pullRequests.requestReviewers': 'U',
    'pullRequests.draft': 'Pe',
    'pullRequests.mergeQueue': 'Pe',
    'issues.list': 'U',
    'issues.get': 'U',
    'issues.create': 'U',
    'issues.update': 'U',
    'issues.close': 'U',
    'issues.reopen': 'U',
    'issues.lock': 'U',
    'issues.transfer': 'U',
    'issues.closeReason': 'U',
    'issues.dueDate': 'U',
    'issues.internal': 'U',
    'issues.types': 'U',
    'issues.priority': 'U',
    'issues.weight': 'U',
    'comments.list': 'Pe',
    'comments.get': 'Pe',
    'comments.create': 'Pe',
    'comments.update': 'Pe',
    'comments.delete': 'Pe',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.list': 'U',
    'labels.get': 'U',
    'labels.create': 'U',
    'labels.update': 'U',
    'labels.delete': 'U',
    'labels.description': 'U',
    'labels.default': 'U',
    'labels.setOnItem': 'U',
    'assignees.set': 'U',
    'milestones.set': 'U',
    hostSideSearch: 'U',
  },
  gitee: {
    'repos.update': 'Pd',
    'repos.archive': 'U',
    'repos.unarchive': 'U',
    'repos.internalVisibility': 'Pd',
    'pullRequests.update': 'Pd',
    'pullRequests.requestReviewers': 'Pd',
    'pullRequests.setTargetBranch': 'U',
    'pullRequests.mergeQueue': 'U',
    'issues.update': 'Pd',
    'issues.lock': 'U',
    'issues.transfer': 'U',
    'issues.closeReason': 'Pd',
    'issues.dueDate': 'Pd',
    'issues.internal': 'Pd',
    'issues.types': 'Pd',
    'issues.priority': 'Pe',
    'issues.weight': 'U',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.description': 'Pd',
    'labels.default': 'Pd',
    'assignees.set': 'Pe',
    hostSideSearch: 'Pd',
  },
  gitcode: {
    'repos.archive': 'Pe',
    'repos.unarchive': 'Pe',
    'repos.readme': 'U',
    'repos.internalVisibility': 'Pd',
    'pullRequests.close': 'Pe',
    'pullRequests.reopen': 'Pe',
    'pullRequests.setTargetBranch': 'Pe',
    'pullRequests.mergeQueue': 'U',
    'issues.lock': 'U',
    'issues.transfer': 'U',
    'issues.closeReason': 'Pd',
    'issues.dueDate': 'U',
    'issues.internal': 'U',
    'issues.types': 'Pd',
    'issues.priority': 'Pe',
    'issues.weight': 'U',
    'comments.list': 'Pe',
    'comments.get': 'Pe',
    'comments.create': 'Pe',
    'comments.update': 'Pe',
    'comments.delete': 'Pe',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.get': 'Pd',
    'labels.description': 'Pd',
    'labels.default': 'Pd',
    'assignees.set': 'Pe',
  },
  cnb: {
    'repos.create': 'Pd',
    'repos.update': 'Pd',
    'repos.readme': 'U',
    'repos.internalVisibility': 'U',
    'pullRequests.create': 'Pd',
    'pullRequests.update': 'Pd',
    'pullRequests.requestReviewers': 'Pd',
    'pullRequests.draft': 'Pe',
    'pullRequests.setTargetBranch': 'U',
    'pullRequests.mergeQueue': 'U',
    'issues.create': 'Pd',
    'issues.update': 'Pd',
    'issues.lock': 'U',
    'issues.transfer': 'U',
    'issues.dueDate': 'Pd',
    'issues.internal': 'Pd',
    'issues.types': 'U',
    'issues.priority': 'Pe',
    'issues.weight': 'U',
    'comments.delete': 'U',
    'comments.replies': 'Pd',
    'comments.internal': 'U',
    'comments.review': 'U',
    'labels.get': 'Pd',
    'labels.default': 'Pd',
    'assignees.set': 'Pd',
    'milestones.set': 'U',
    hostSideSearch: 'Pd',
  },
};

for (const [host, capabilities] of Object.entries(EXPECTED) as [HostId, ProviderCapabilities][]) {
  test(`${host}: chapter 4.2 matrix covers all 55 descriptors`, () => {
    assert.equal(capabilities.host, host);
    assert.equal(capabilitiesFor(host), capabilities);
    assert.deepEqual(Object.keys(capabilities.features).sort(), [...CAPABILITY_IDS].sort());

    for (const id of CAPABILITY_IDS) {
      const descriptor = capabilities.features[id];
      assert.ok(descriptor, `${host}/${id} is missing`);
      if (host === 'github' || host === 'gitlab') {
        // GitHub/GitLab descriptors predate chapter 4.2 and legitimately encode their own
        // partial/unsupported rows; the six host-expansion matrices are asserted in full.
        assert.ok(
          ['supported', 'partial', 'unsupported'].includes(descriptor.support),
          `${host}/${id} has an invalid support level`,
        );
        if (descriptor.support !== 'supported') {
          assert.ok(descriptor.note && descriptor.note.length > 0, `${host}/${id} needs a note`);
        }
      } else {
        assertCell(host, id, descriptor, MATRIX_CELLS[host][id] ?? 'S');
      }
    }
  });
}

function assertCell(
  host: string,
  id: string,
  descriptor: CapabilityDescriptor,
  cell: Cell | 'S',
): void {
  if (cell === 'S') {
    assert.equal(descriptor.support, 'supported', `${host}/${id}`);
    assert.equal(descriptor.whenUnsupported, 'error', `${host}/${id}`);
    assert.equal(descriptor.unrepresentableFields, undefined, `${host}/${id}`);
    return;
  }
  if (cell === 'U') {
    assert.equal(descriptor.support, 'unsupported', `${host}/${id}`);
    assert.equal(descriptor.whenUnsupported, 'error', `${host}/${id}`);
  } else {
    assert.equal(descriptor.support, 'partial', `${host}/${id}`);
    assert.equal(descriptor.whenUnsupported, cell === 'Pd' ? 'degrade' : 'error', `${host}/${id}`);
  }
  assert.ok(descriptor.note && descriptor.note.length > 0, `${host}/${id} needs a row note`);
}

test('GitLab chapter 4 row notes override the stale descriptor drift', () => {
  const features = GITLAB_CAPABILITIES.features;
  assert.equal(features['issues.closeReason'].support, 'partial');
  assert.equal(features['issues.closeReason'].whenUnsupported, 'degrade');
  assert.deepEqual(features['issues.closeReason'].unrepresentableFields, ['Issue.stateReason']);
  assert.match(String(features['issues.closeReason'].note), /dropped with a warning/);

  assert.equal(features['comments.replies'].support, 'partial');
  assert.equal(features['comments.replies'].whenUnsupported, 'degrade');
  assert.deepEqual(features['comments.replies'].unrepresentableFields, ['Comment.inReplyToId']);

  assert.equal(features['labels.default'].support, 'partial');
  assert.equal(features['labels.default'].whenUnsupported, 'degrade');
  assert.deepEqual(features['labels.default'].unrepresentableFields, ['Label.default']);
});

test('chapter 4 row notes drive representative descriptors and unrepresentable fields', () => {
  assert.equal(GITEA_CAPABILITIES.features['repos.readme'].support, 'unsupported');
  assert.deepEqual(GITEA_CAPABILITIES.features['repos.readme'].unrepresentableFields, [
    'RepoReadme',
  ]);
  assert.match(String(GITEA_CAPABILITIES.features['repos.readme'].note), /no README/);
  assert.deepEqual(GITEA_CAPABILITIES.features['labels.default'].unrepresentableFields, [
    'Label.default',
  ]);
  assert.equal(GITEA_CAPABILITIES.features['labels.default'].whenUnsupported, 'degrade');

  assert.deepEqual(BITBUCKET_CAPABILITIES.features['repos.list'].unrepresentableFields, [
    'Repo.watchers',
    'Repo.openIssues',
    'Repo.license',
    'Repo.pushedAt',
  ]);
  assert.equal(BITBUCKET_CAPABILITIES.features['comments.list'].whenUnsupported, 'error');
  assert.deepEqual(BITBUCKET_CAPABILITIES.features['comments.list'].unrepresentableFields, [
    'Comment.parent',
  ]);

  assert.equal(GITEE_CAPABILITIES.features['issues.priority'].whenUnsupported, 'error');
  assert.equal(GITEE_CAPABILITIES.features['assignees.set'].whenUnsupported, 'error');
  assert.deepEqual(GITEE_CAPABILITIES.features['issues.lock'].unrepresentableFields, [
    'Issue.locked',
  ]);

  assert.deepEqual(GITCODE_CAPABILITIES.features['issues.types'].unrepresentableFields, [
    'Issue.type',
  ]);
  assert.equal(GITCODE_CAPABILITIES.features['issues.types'].whenUnsupported, 'degrade');

  assert.equal(CNB_CAPABILITIES.features['issues.closeReason'].support, 'supported');
  assert.equal(CNB_CAPABILITIES.features['issues.closeReason'].note, undefined);
  assert.deepEqual(CNB_CAPABILITIES.features['issues.dueDate'].unrepresentableFields, [
    'Issue.dueOn',
  ]);
  assert.equal(CNB_CAPABILITIES.features['comments.delete'].support, 'unsupported');
});
