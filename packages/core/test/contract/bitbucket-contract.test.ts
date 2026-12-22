/**
 * Bitbucket Cloud host conformance — spec chapter 06 §9.2 and chapter 07 §7.5.
 *
 * The shared provider contract runs against the Bitbucket adapter registered below; the
 * host-specific capability cases exercise Bitbucket rows not covered by the universal
 * scenarios (workspace-scoped listing, merge strategies, decline-close, PR-only comments)
 * through inline exchanges.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { registerAdapter } from '../../src/index.js';
// Importing the GitHub module registers its factory, which the foreign-cursor contract case
// uses as the "other host" for every non-GitHub host.
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../src/adapters/github/index.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { bitbucketAdapterFactory } from '../../src/adapters/bitbucket/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { runProviderContract } from './provider-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  assertDegradeDescriptor,
  runCapabilityContract,
  type CapabilityContractCase,
} from './capability-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { jsonExchange, type InlineResponse } from '../support/mapping.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { REPOSITORY } from '../support/harness.js';

registerAdapter('bitbucket', bitbucketAdapterFactory);

runProviderContract({
  host: 'bitbucket',
  provider: async () => {
    throw new Error('the contract suite builds fixtures through the harness');
  },
});

const REPO_PATH = `/repositories/${REPOSITORY}`;
const PR_PATH = `${REPO_PATH}/pullrequests/41`;
const REPO_UUID = '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}';
const USER_UUID = '{a9c8e7d6-1111-2222-3333-444455556666}';

function userDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'user',
    uuid: USER_UUID,
    account_id: '557058:a9c8e7d6',
    nickname: 'octo-org',
    display_name: 'Octo Org',
    links: {
      html: { href: `https://bitbucket.example.invalid/${USER_UUID}/` },
      avatar: { href: 'https://bitbucket.example.invalid/account/octo-org/avatar/32/' },
    },
    ...overrides,
  };
}

function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'repository',
    uuid: REPO_UUID,
    full_name: REPOSITORY,
    name: 'demo-project',
    slug: 'demo-project',
    scm: 'git',
    description: 'Fixture repository',
    is_private: false,
    language: 'typescript',
    mainbranch: { name: 'main' },
    created_on: '2024-03-01T18:00:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    owner: userDto(),
    links: {
      html: { href: `https://bitbucket.example.invalid/${REPOSITORY}` },
      clone: [
        { name: 'https', href: `https://bitbucket.example.invalid/${REPOSITORY}.git` },
        { name: 'ssh', href: `git@bitbucket.example.invalid:${REPOSITORY}.git` },
      ],
    },
    ...overrides,
  };
}

function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'pullrequest',
    id: 41,
    title: 'Fixture pull request',
    description: 'Fixture PR body',
    rendered: {
      description: { raw: 'Fixture PR body', markup: 'markdown', html: '<p>Fixture PR body</p>' },
    },
    state: 'OPEN',
    draft: false,
    comment_count: 2,
    author: userDto(),
    reviewers: [],
    source: {
      branch: { name: 'feature' },
      commit: { type: 'commit', hash: 'a'.repeat(40) },
      repository: {
        uuid: REPO_UUID,
        full_name: REPOSITORY,
        links: { html: { href: `https://bitbucket.example.invalid/${REPOSITORY}` } },
      },
    },
    destination: {
      branch: { name: 'main' },
      commit: { type: 'commit', hash: 'b'.repeat(40) },
      repository: {
        uuid: REPO_UUID,
        full_name: REPOSITORY,
        links: { html: { href: `https://bitbucket.example.invalid/${REPOSITORY}` } },
      },
    },
    created_on: '2026-11-17T18:00:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    links: {
      html: { href: `https://bitbucket.example.invalid/${REPOSITORY}/pull-requests/41` },
    },
    ...overrides,
  };
}

function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'pullrequest_comment',
    id: 9101,
    content: { raw: 'Fixture comment', markup: 'markdown', html: '<p>Fixture comment</p>' },
    user: userDto(),
    created_on: '2026-11-18T16:12:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    deleted: false,
    links: {
      self: {
        href: `https://api.bitbucket.example.invalid/2.0${REPO_PATH}/pullrequests/comments/9101`,
      },
      html: {
        href: `https://bitbucket.example.invalid/${REPOSITORY}/pull-requests/41/_/comments#comment-9101`,
      },
    },
    pullrequest: { id: 41, title: 'Fixture pull request' },
    ...overrides,
  };
}

function page(values: unknown[], next?: string): Record<string, unknown> {
  return {
    values,
    ...(next === undefined ? {} : { next }),
    pagelen: 30,
    page: 1,
    size: values.length,
  };
}

function exchanges(responses: InlineResponse[]) {
  return responses.map(jsonExchange);
}

/**
 * Host-specific rows outside the universal scenario catalogue. Each case supplies explicit
 * inline exchanges (never fixtures) and asserts the documented Bitbucket semantics.
 */
const BITBUCKET_CAPABILITY_CASES: readonly CapabilityContractCase[] = [
  {
    capability: 'repos.list',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          path: '/user/workspaces',
          query: { pagelen: '100', page: '1' },
          body: page([{ type: 'workspace', uuid: '{1111-2222}', slug: 'octo-org' }]),
        },
        { path: '/repositories/octo-org', body: page([repoDto()]) },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const result = await provider.repos.list({});
      assert.equal(result.items.length, 1);
      assert.equal(result.items[0]?.fullName, REPOSITORY);
      assert.ok(calls.length >= 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /workspace/i);
    },
  },
  {
    capability: 'repos.create',
    scenario: 'inline',
    options: {
      exchanges: exchanges([{ method: 'POST', path: REPO_PATH, body: repoDto() }]),
    },
    positive: async ({ provider, calls }) => {
      const repo = await provider.repos.create({
        name: 'demo-project',
        owner: 'octo-org',
        visibility: 'private',
      });
      assert.equal(repo.fullName, REPOSITORY);
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'repos.archive',
    preflight: async ({ provider }) => {
      await provider.repos.archive(REPOSITORY);
    },
  },
  {
    capability: 'repos.unarchive',
    preflight: async ({ provider }) => {
      await provider.repos.unarchive(REPOSITORY);
    },
  },
  {
    capability: 'repos.readme',
    preflight: async ({ provider }) => {
      await provider.repos.readme(REPOSITORY);
    },
  },
  {
    capability: 'repos.internalVisibility',
    preflight: async ({ provider }) => {
      await provider.repos.create({ name: 'demo-project', visibility: 'internal' });
    },
  },
  {
    capability: 'repos.delete',
    scenario: 'inline',
    options: {
      exchanges: exchanges([{ method: 'DELETE', path: REPO_PATH, status: 204 }]),
      allowDestructive: true,
    },
    positive: async ({ provider, calls }) => {
      await provider.repos.delete(REPOSITORY);
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'pullRequests.setTargetBranch',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'PUT',
          path: PR_PATH,
          body: prDto({ destination: { branch: { name: 'release' } } }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.update(REPOSITORY, 41, { targetRef: 'release' });
      assert.equal(pr.targetRef, 'release');
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'pullRequests.draft',
    preflight: async ({ provider }) => {
      await provider.pullRequests.update(REPOSITORY, 41, { isDraft: true });
    },
  },
  {
    capability: 'pullRequests.reopen',
    preflight: async ({ provider }) => {
      await provider.pullRequests.reopen(REPOSITORY, 41);
    },
  },
  {
    capability: 'pullRequests.requestReviewers',
    preflight: async ({ provider }) => {
      await provider.pullRequests.requestReviewers(REPOSITORY, 41, [{ login: 'octo-reviewer' }]);
    },
  },
  {
    capability: 'pullRequests.mergeSquash',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
        {
          path: PR_PATH,
          body: prDto({
            state: 'MERGED',
            closed_on: '2026-11-19T10:00:00+00:00',
            merge_commit: { type: 'commit', hash: 'c'.repeat(40) },
          }),
        },
      ]),
      allowDestructive: true,
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.merge(REPOSITORY, 41, { method: 'squash' });
      assert.equal(pr.state, 'merged');
      assert.equal(calls.length, 2);
    },
  },
  {
    capability: 'pullRequests.mergeRebase',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
        {
          path: PR_PATH,
          body: prDto({
            state: 'MERGED',
            closed_on: '2026-11-19T10:00:00+00:00',
            merge_commit: { type: 'commit', hash: 'c'.repeat(40) },
          }),
        },
      ]),
      allowDestructive: true,
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.merge(REPOSITORY, 41, { method: 'rebase' });
      assert.equal(pr.state, 'merged');
      assert.equal(calls.length, 2);
    },
  },
  {
    capability: 'pullRequests.close',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `${PR_PATH}/decline`,
          body: prDto({ state: 'DECLINED', closed_on: '2026-11-19T10:00:00+00:00' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.close(REPOSITORY, 41);
      assert.equal(pr.state, 'closed');
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'comments.replies',
    scenario: 'inline',
    options: {
      exchanges: exchanges([{ method: 'POST', path: `${PR_PATH}/comments`, body: commentDto() }]),
    },
    positive: async ({ provider, calls }) => {
      const comment = await provider.comments.create(
        REPOSITORY,
        { kind: 'pull_request', number: 41 },
        { body: 'A reply', inReplyToId: '9000' },
      );
      // Reply creation posts a top-level comment; the linkage only exists on reads.
      assert.equal(comment.inReplyToId, null);
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /reply/i);
    },
  },
  {
    capability: 'comments.internal',
    preflight: async ({ provider }) => {
      await provider.comments.create(
        REPOSITORY,
        { kind: 'pull_request', number: 41 },
        { body: 'internal note', isInternal: true },
      );
    },
  },
  {
    capability: 'assignees.set',
    preflight: async ({ provider }) => {
      await provider.pullRequests.setAssignees(REPOSITORY, 41, []);
    },
  },
  {
    capability: 'milestones.set',
    preflight: async ({ provider }) => {
      await provider.pullRequests.setMilestone(REPOSITORY, 41, null);
    },
  },
  {
    capability: 'labels.setOnItem',
    preflight: async ({ provider }) => {
      await provider.pullRequests.setLabels(REPOSITORY, 41, ['bug']);
    },
  },
  {
    capability: 'issues.list',
    preflight: async ({ provider }) => {
      await provider.issues.list(REPOSITORY);
    },
  },
  {
    capability: 'issues.create',
    preflight: async ({ provider }) => {
      await provider.issues.create(REPOSITORY, { title: 'T' });
    },
  },
  {
    capability: 'labels.create',
    preflight: async ({ provider }) => {
      await provider.labels.create(REPOSITORY, { name: 'bug' });
    },
  },
];

runCapabilityContract({ host: 'bitbucket' }, BITBUCKET_CAPABILITY_CASES);
