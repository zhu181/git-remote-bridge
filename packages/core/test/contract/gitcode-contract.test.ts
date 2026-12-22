/**
 * GitCode host conformance — spec chapter 06 §9.2, chapter 07 §7.5 and chapter 6.4.
 *
 * The shared provider contract runs against the GitCode adapter registered below; the
 * host-specific capability cases exercise GitCode rows that are not covered by the universal
 * scenarios through inline exchanges.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { registerAdapter } from '../../src/index.js';
// Importing the GitHub module registers its factory, which the foreign-cursor contract case
// uses as the "other host" for every non-GitHub host.
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../src/adapters/github/index.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { gitcodeAdapterFactory } from '../../src/adapters/gitcode/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { runProviderContract } from './provider-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  assertDegradeDescriptor,
  expectPositiveFixture,
  runCapabilityContract,
  type CapabilityContractCase,
} from './capability-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { issueNumberFor, jsonExchange, type InlineResponse } from '../support/mapping.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { REPOSITORY } from '../support/harness.js';

registerAdapter('gitcode', gitcodeAdapterFactory);

runProviderContract({
  host: 'gitcode',
  provider: async () => {
    throw new Error('the contract suite builds fixtures through the harness');
  },
});

const USER = {
  id: 1001,
  login: 'octo-user',
  name: 'Octo User',
  avatar_url: 'https://gitcode.example.invalid/avatars/octo-user.png',
  html_url: 'https://gitcode.example.invalid/octo-user',
  type: 'User',
};

function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1234567,
    name: 'demo-project',
    path: 'demo-project',
    full_name: 'octo-org/demo-project',
    description: 'Fixture repository',
    private: true,
    public: false,
    internal: false,
    default_branch: 'main',
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
    http_url_to_repo: 'https://gitcode.example.invalid/octo-org/demo-project.git',
    ssh_url_to_repo: 'git@gitcode.example.invalid:octo-org/demo-project.git',
    owner: {
      id: 42,
      login: 'octo-org',
      name: 'Octo Organization',
      type: 'Organization',
      html_url: 'https://gitcode.example.invalid/octo-org',
    },
    stargazers_count: 12,
    forks_count: 3,
    watchers_count: 12,
    open_issues_count: 4,
    created_at: '2024-03-01T10:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    ...overrides,
  };
}

function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 5141,
    number: 41,
    title: 'Add host expansion fixture',
    body: 'Fixture pull request body',
    state: 'open',
    draft: false,
    user: USER,
    assignees: [],
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: null,
    head: {
      ref: 'feature/gitcode',
      sha: '1111111111111111111111111111111111111111',
      label: 'octo-user:feature/gitcode',
      repo: { id: 1234567, full_name: 'octo-org/demo-project' },
    },
    base: {
      ref: 'main',
      sha: '2222222222222222222222222222222222222222',
      label: 'octo-org:main',
      repo: { id: 1234567, full_name: 'octo-org/demo-project' },
    },
    created_at: '2026-11-18T09:00:00+08:00',
    updated_at: '2026-11-18T10:00:00+08:00',
    merged_at: null,
    closed_at: null,
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project/pull/41',
    ...overrides,
  };
}

function issueDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 142042,
    number: 42,
    title: 'Add GitCode fixture',
    body: 'Fixture issue body',
    state: 'open',
    user: USER,
    assignee: null,
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: null,
    created_at: '2026-11-18T09:00:00+08:00',
    updated_at: '2026-11-18T10:00:00+08:00',
    html_url: 'https://gitcode.example.invalid/octo-org/demo-project/issues/42',
    comments: 2,
    ...overrides,
  };
}

function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 9003,
    body: 'Fixture comment',
    user: USER,
    created_at: '2026-11-18T09:30:00+08:00',
    updated_at: '2026-11-18T09:30:00+08:00',
    target: { issue: { number: 42 } },
    ...overrides,
  };
}

function labelDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 7003, name: 'triage', color: '#FF0000', ...overrides };
}

function exchanges(responses: InlineResponse[]) {
  return responses.map(jsonExchange);
}

const ISSUE_PATH = `/repos/${REPOSITORY}/issues/42`;
const OWNER_ISSUE_PATH = `/repos/octo-org/issues/42`;

/**
 * Host-specific rows outside the universal scenario catalogue. Each case supplies explicit
 * inline exchanges and asserts the documented GitCode semantics.
 */
const GITCODE_CAPABILITY_CASES: readonly CapabilityContractCase[] = [
  {
    capability: 'repos.update',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'PATCH',
          path: `/repos/${REPOSITORY}`,
          body: repoDto({
            description: 'Updated',
            homepage: 'https://gitcode.example.invalid/docs',
          }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const repo = await provider.repos.update(REPOSITORY, {
        description: 'Updated',
        homepage: 'https://gitcode.example.invalid/docs',
      });
      assert.equal(repo.description, 'Updated');
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'repos.internalVisibility',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: '/user/repos',
          status: 201,
          body: repoDto({
            id: 1234568,
            name: 'internal-project',
            path: 'internal-project',
            full_name: 'octo-org/internal-project',
            private: true,
            public: false,
            internal: false,
            web_url: 'https://gitcode.example.invalid/octo-org/internal-project',
          }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const repo = await provider.repos.create({
        name: 'internal-project',
        visibility: 'internal',
      });
      assert.equal(repo.visibility, 'private');
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /internal/i);
    },
  },
  {
    capability: 'issues.closeReason',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
        { path: ISSUE_PATH, body: issueDto({ state: 'closed' }) },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.close(
        REPOSITORY,
        issueNumberFor('gitcode', 42),
        'completed',
      );
      assert.equal(issue.state, 'closed');
      assert.equal(calls.length, 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /dropped with a warning/);
    },
  },
  {
    capability: 'issues.dueDate',
    preflight: async ({ provider }) => {
      await provider.issues.update(REPOSITORY, issueNumberFor('gitcode', 42), {
        dueOn: '2026-12-01',
      });
    },
  },
  {
    capability: 'issues.internal',
    preflight: async ({ provider }) => {
      await provider.issues.create(REPOSITORY, {
        title: 'Private issue',
        isInternal: true,
      });
    },
  },
  {
    capability: 'issues.types',
    scenario: 'inline',
    options: {
      includeRaw: true,
      exchanges: exchanges([{ path: ISSUE_PATH, body: issueDto({ issue_type: 'bug' }) }]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitcode', 42));
      assert.equal(issue.raw?.source, 'gitcode.rest');
      const payload = issue.raw?.payload as Record<string, unknown> | undefined;
      assert.equal(payload?.issue_type, 'bug');
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /enterprise-only|not representable/);
    },
  },
  {
    capability: 'issues.priority',
    name: 'issues.priority (raw-only)',
    rawOnly: {
      scenario: 'inline',
      options: {
        exchanges: exchanges([{ path: ISSUE_PATH, body: issueDto({ priority: 2 }) }]),
      },
      step: async ({ provider }) => {
        const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitcode', 42));
        assert.equal(issue.raw?.source, 'gitcode.rest');
        const payload = issue.raw?.payload as Record<string, unknown> | undefined;
        assert.equal(payload?.priority, 2);
        assert.equal((issue as unknown as Record<string, unknown>).priority, undefined);
      },
    },
  },
  {
    capability: 'issues.weight',
    name: 'issues.weight (raw-only)',
    rawOnly: {
      scenario: 'inline',
      options: {
        exchanges: exchanges([{ path: ISSUE_PATH, body: issueDto() }]),
      },
      step: async ({ provider }) => {
        const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitcode', 42));
        const payload = issue.raw?.payload as Record<string, unknown> | undefined;
        assert.equal(payload?.weight, undefined);
        assert.equal((issue as unknown as Record<string, unknown>).weight, undefined);
      },
    },
  },
  {
    capability: 'issues.lock',
    preflight: async ({ provider }) => {
      await provider.issues.lock(REPOSITORY, issueNumberFor('gitcode', 42), true);
    },
  },
  {
    capability: 'issues.transfer',
    preflight: async ({ provider }) => {
      await provider.issues.transfer(REPOSITORY, issueNumberFor('gitcode', 42), 'octo-org/other');
    },
  },
  {
    capability: 'pullRequests.setTargetBranch',
    preflight: async ({ provider }) => {
      await provider.pullRequests.update(REPOSITORY, 41, { targetRef: 'main' });
    },
  },
  {
    capability: 'comments.replies',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `/repos/${REPOSITORY}/issues/42/comments`,
          status: 201,
          body: commentDto(),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const comment = await provider.comments.create(
        REPOSITORY,
        { kind: 'issue', number: issueNumberFor('gitcode', 42) },
        { body: 'Reply', inReplyToId: '9001' },
      );
      assert.equal(comment.inReplyToId, null);
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /top-level/);
    },
  },
  {
    capability: 'comments.internal',
    preflight: async ({ provider }) => {
      await provider.comments.create(
        REPOSITORY,
        { kind: 'issue', number: issueNumberFor('gitcode', 42) },
        { body: 'internal', isInternal: true },
      );
    },
  },
  {
    capability: 'comments.review',
    name: 'comments.review (raw-only diff comments)',
    rawOnly: {
      scenario: 'comment.list.page1',
      step: async ({ provider }) => {
        const page = await provider.comments.list(REPOSITORY, {
          kind: 'issue',
          number: issueNumberFor('gitcode', 42),
        });
        assert.ok(page.items.length > 0);
        assert.ok(page.items.every((comment) => comment.raw?.source === 'gitcode.rest'));
      },
    },
  },
  {
    capability: 'labels.get',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          path: `/repos/${REPOSITORY}/labels`,
          body: [labelDto({ id: 7001, name: 'bug', color: '#FF0000' })],
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const label = await provider.labels.get(REPOSITORY, 'bug');
      assert.equal(label.name, 'bug');
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /list plus exact match/);
    },
  },
  {
    capability: 'labels.description',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `/repos/${REPOSITORY}/labels`,
          status: 201,
          body: labelDto(),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const label = await provider.labels.create(REPOSITORY, {
        name: 'triage',
        color: 'FF0000',
        description: 'Dropped on GitCode',
      });
      assert.equal(label.description, null);
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /no description/i);
    },
  },
  {
    capability: 'labels.default',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `/repos/${REPOSITORY}/labels`,
          status: 201,
          body: labelDto(),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const label = await provider.labels.create(REPOSITORY, {
        name: 'triage',
        color: 'FF0000',
        default: true,
      });
      assert.equal(label.default, false);
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /no default-label/i);
    },
  },
  {
    capability: 'assignees.set',
    preflight: async ({ provider }) => {
      await provider.issues.setAssignees(REPOSITORY, issueNumberFor('gitcode', 42), [
        { login: 'octo-user' },
        { login: 'octo-reviewer' },
      ]);
    },
  },
  {
    capability: 'hostSideSearch',
    scenario: 'inline',
    options: {
      exchanges: exchanges([{ path: `/repos/${REPOSITORY}/issues`, body: [issueDto()] }]),
    },
    positive: async ({ provider, calls }) => {
      const page = await provider.issues.list(REPOSITORY, { search: 'alphanumeric' });
      assert.ok(page.items.length > 0);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.query?.search, 'alphanumeric');
    },
  },
];

runCapabilityContract({ host: 'gitcode' }, GITCODE_CAPABILITY_CASES);

/**
 * Positive checks for P·e rows whose supported portion is exercised through an inline request
 * sequence. They are kept outside `runCapabilityContract` because that runner classifies a P·e
 * row as a zero-request preflight case.
 */
describe('the supported portions of GitCode P·e capabilities', () => {
  const REPO_PATH = `/repos/${REPOSITORY}`;
  const PR_PATH = `${REPO_PATH}/pulls/41`;
  const COMMENT_ITEM_PATH = `${REPO_PATH}/issues/comments/9100`;

  it('archives and unarchives through the organization status endpoint', async () => {
    await expectPositiveFixture(
      'gitcode',
      'repos.archive',
      'inline',
      async ({ provider }) => {
        const repo = await provider.repos.archive(REPOSITORY);
        assert.equal(repo.isArchived, true);
      },
      {
        exchanges: exchanges([
          {
            method: 'PUT',
            path: '/org/octo-org/repo/demo-project/status',
            body: {},
          },
          { path: REPO_PATH, body: repoDto({ archived: true, status: 2 }) },
        ]),
      },
    );
    await expectPositiveFixture(
      'gitcode',
      'repos.unarchive',
      'inline',
      async ({ provider }) => {
        const repo = await provider.repos.unarchive(REPOSITORY);
        assert.equal(repo.isArchived, false);
      },
      {
        exchanges: exchanges([
          {
            method: 'PUT',
            path: '/org/octo-org/repo/demo-project/status',
            body: {},
          },
          { path: REPO_PATH, body: repoDto({ archived: false, status: 0 }) },
        ]),
      },
    );
  });

  it('closes and reopens pull requests and verifies the read-back', async () => {
    await expectPositiveFixture(
      'gitcode',
      'pullRequests.close',
      'inline',
      async ({ provider }) => {
        const pr = await provider.pullRequests.close(REPOSITORY, 41);
        assert.equal(pr.state, 'closed');
      },
      {
        exchanges: exchanges([
          { method: 'PATCH', path: PR_PATH, body: {} },
          {
            path: PR_PATH,
            body: prDto({ state: 'closed', closed_at: '2026-11-18T11:00:00+08:00' }),
          },
        ]),
      },
    );
    await expectPositiveFixture(
      'gitcode',
      'pullRequests.reopen',
      'inline',
      async ({ provider }) => {
        const pr = await provider.pullRequests.reopen(REPOSITORY, 41);
        assert.equal(pr.state, 'open');
      },
      {
        exchanges: exchanges([
          { method: 'PATCH', path: PR_PATH, body: {} },
          { path: PR_PATH, body: prDto({ state: 'open' }) },
        ]),
      },
    );
  });

  it('creates, reads, updates and deletes issue comments', async () => {
    await expectPositiveFixture(
      'gitcode',
      'comments.create',
      'inline',
      async ({ provider }) => {
        const created = await provider.comments.create(
          REPOSITORY,
          { kind: 'issue', number: issueNumberFor('gitcode', 42) },
          { body: 'Contract comment' },
        );
        assert.equal(created.id, '9100');
      },
      {
        exchanges: exchanges([
          {
            method: 'POST',
            path: `${ISSUE_PATH}/comments`,
            status: 201,
            body: commentDto({ id: 9100 }),
          },
        ]),
      },
    );
    await expectPositiveFixture(
      'gitcode',
      'comments.get',
      'inline',
      async ({ provider }) => {
        const comment = await provider.comments.get(REPOSITORY, '9100');
        assert.equal(comment.id, '9100');
      },
      {
        exchanges: exchanges([{ path: COMMENT_ITEM_PATH, body: commentDto({ id: 9100 }) }]),
      },
    );
    await expectPositiveFixture(
      'gitcode',
      'comments.update',
      'inline',
      async ({ provider }) => {
        const comment = await provider.comments.update(REPOSITORY, '9100', {
          body: 'Updated contract comment',
        });
        assert.equal(comment.body, 'Updated contract comment');
      },
      {
        exchanges: exchanges([
          {
            method: 'PATCH',
            path: COMMENT_ITEM_PATH,
            body: commentDto({ id: 9100, body: 'Updated contract comment' }),
          },
        ]),
      },
    );
    await expectPositiveFixture(
      'gitcode',
      'comments.delete',
      'inline',
      async ({ provider }) => {
        await provider.comments.delete(REPOSITORY, '9100');
      },
      {
        allowDestructive: true,
        exchanges: exchanges([{ method: 'DELETE', path: COMMENT_ITEM_PATH, status: 204 }]),
      },
    );
  });
});
