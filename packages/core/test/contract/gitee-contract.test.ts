/**
 * Gitee host conformance — spec chapter 06 §9.2 and chapter 07 §7.5.
 *
 * The shared provider contract runs against the Gitee adapter registered below; the
 * host-specific capability cases exercise Gitee rows not covered by the universal scenarios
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
import { giteeAdapterFactory } from '../../src/adapters/gitee/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { runProviderContract } from './provider-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  assertDegradeDescriptor,
  runCapabilityContract,
  type CapabilityContractCase,
} from './capability-contract.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { issueNumberFor, jsonExchange, type InlineResponse } from '../support/mapping.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { REPOSITORY } from '../support/harness.js';

registerAdapter('gitee', giteeAdapterFactory);

runProviderContract({
  host: 'gitee',
  provider: async () => {
    throw new Error('the contract suite builds fixtures through the harness');
  },
});

const USER = {
  id: 1001,
  login: 'octo-user',
  name: 'Octo User',
  avatar_url: 'https://gitee.example.invalid/avatars/octo-user.png',
  url: 'https://gitee.example.invalid/octo-user',
};

const REVIEWER = {
  id: 1002,
  login: 'octo-reviewer',
  name: 'Octo Reviewer',
  avatar_url: 'https://gitee.example.invalid/avatars/octo-reviewer.png',
  url: 'https://gitee.example.invalid/octo-reviewer',
};

function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1234567,
    name: 'demo-project',
    path: 'demo-project',
    human_name: 'Demo Project',
    full_name: 'octo-org/demo-project',
    private: true,
    public: false,
    internal: false,
    owner: {
      id: 42,
      login: 'octo-org',
      name: 'Fixture Org',
      type: 'Organization',
      url: 'https://gitee.example.invalid/octo-org',
    },
    html_url: 'https://gitee.example.invalid/octo-org/demo-project',
    default_branch: 'main',
    description: 'Fixture repository',
    has_issues: true,
    has_wiki: false,
    pull_requests_enabled: true,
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
    state: 'progressing',
    draft: false,
    user: USER,
    assignees: [],
    testers: [],
    labels: [{ id: 7001, name: 'bug', color: 'FF0000' }],
    milestone: null,
    head: {
      ref: 'feature/gitee',
      sha: '1111111111111111111111111111111111111111',
      label: 'octo-user:feature/gitee',
      repo: {
        id: 1234567,
        name: 'demo-project',
        full_name: 'octo-org/demo-project',
        html_url: 'https://gitee.example.invalid/octo-org/demo-project',
      },
    },
    base: {
      ref: 'main',
      sha: '2222222222222222222222222222222222222222',
      label: 'octo-org:main',
      repo: {
        id: 1234567,
        name: 'demo-project',
        full_name: 'octo-org/demo-project',
        html_url: 'https://gitee.example.invalid/octo-org/demo-project',
      },
    },
    created_at: '2026-11-18T09:00:00+08:00',
    updated_at: '2026-11-18T10:00:00+08:00',
    merged_at: null,
    closed_at: null,
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/41',
    ...overrides,
  };
}

function issueDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 142042,
    number: '42',
    title: 'Add Gitee fixture',
    body: 'Fixture issue body',
    state: 'progressing',
    user: USER,
    assignee: null,
    labels: [{ id: 7001, name: 'bug', color: 'FF0000' }],
    milestone: null,
    deadline: null,
    created_at: '2026-11-18T09:00:00+08:00',
    updated_at: '2026-11-18T10:00:00+08:00',
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/issues/42',
    comments: 2,
    security_hole: false,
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
    ...overrides,
  };
}

function labelDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 7003, name: 'triage', color: 'FF0000', ...overrides };
}

function exchanges(responses: InlineResponse[]) {
  return responses.map(jsonExchange);
}

const REPO_GET = { path: `/repos/${REPOSITORY}`, body: repoDto() };

/**
 * Host-specific rows outside the universal scenario catalogue. Each case supplies explicit
 * inline exchanges (never fixtures) and asserts the documented Gitee semantics.
 */
const GITEE_CAPABILITY_CASES: readonly CapabilityContractCase[] = [
  {
    capability: 'repos.update',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'PATCH',
          path: `/repos/${REPOSITORY}`,
          body: repoDto({ description: 'Updated', homepage: 'https://gitee.example.invalid/docs' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const repo = await provider.repos.update(REPOSITORY, {
        description: 'Updated',
        homepage: 'https://gitee.example.invalid/docs',
      });
      assert.equal(repo.description, 'Updated');
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /PATCH requires name/i);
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
            private: false,
            public: false,
            internal: true,
            html_url: 'https://gitee.example.invalid/octo-org/internal-project',
          }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const repo = await provider.repos.create({
        name: 'internal-project',
        visibility: 'internal',
      });
      assert.equal(repo.visibility, 'internal');
      assert.equal(calls.length, 1);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /internal/i);
    },
  },
  {
    capability: 'pullRequests.update',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'PATCH',
          path: `/repos/${REPOSITORY}/pulls/41`,
          body: {},
        },
        {
          path: `/repos/${REPOSITORY}/pulls/41`,
          body: prDto({ title: 'Updated title' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.update(REPOSITORY, 41, { title: 'Updated title' });
      assert.equal(pr.title, 'Updated title');
      assert.equal(calls.length, 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /PATCH lacks/i);
    },
  },
  {
    capability: 'pullRequests.requestReviewers',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `/repos/${REPOSITORY}/pulls/41/assignees`,
          status: 201,
          body: {},
        },
        {
          path: `/repos/${REPOSITORY}/pulls/41`,
          body: prDto({ assignees: [REVIEWER] }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.requestReviewers(REPOSITORY, 41, [
        { login: 'octo-reviewer' },
      ]);
      assert.deepEqual(
        pr.reviewers.map((reviewer) => reviewer.login),
        ['octo-reviewer'],
      );
      assert.equal(calls.length, 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /\/pulls\/\{n\}\/assignees/);
    },
  },
  {
    capability: 'pullRequests.draft',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        {
          method: 'POST',
          path: `/repos/${REPOSITORY}/pulls`,
          status: 201,
          body: prDto({ draft: true }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.create(REPOSITORY, {
        title: 'Draft pull request',
        sourceRef: 'feature/gitee',
        targetRef: 'main',
        isDraft: true,
      });
      assert.equal(pr.isDraft, true);
      assert.equal(calls.length, 1);
    },
  },
  {
    capability: 'pullRequests.mergeSquash',
    scenario: 'inline',
    options: {
      allowDestructive: true,
      exchanges: exchanges([
        { method: 'PUT', path: `/repos/${REPOSITORY}/pulls/41/merge`, body: {} },
        {
          path: `/repos/${REPOSITORY}/pulls/41`,
          body: prDto({ state: 'merged', merged_at: '2026-11-18T11:00:00+08:00' }),
        },
      ]),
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
      allowDestructive: true,
      exchanges: exchanges([
        { method: 'PUT', path: `/repos/${REPOSITORY}/pulls/41/merge`, body: {} },
        {
          path: `/repos/${REPOSITORY}/pulls/41`,
          body: prDto({ state: 'merged', merged_at: '2026-11-18T11:00:00+08:00' }),
        },
      ]),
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
        { method: 'PATCH', path: `/repos/${REPOSITORY}/pulls/41`, body: {} },
        { path: `/repos/${REPOSITORY}/pulls/41`, body: prDto({ state: 'rejected' }) },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.close(REPOSITORY, 41);
      assert.equal(pr.state, 'closed');
      assert.equal(calls.length, 2);
    },
  },
  {
    capability: 'pullRequests.reopen',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        { method: 'PATCH', path: `/repos/${REPOSITORY}/pulls/41`, body: {} },
        { path: `/repos/${REPOSITORY}/pulls/41`, body: prDto({ state: 'progressing' }) },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const pr = await provider.pullRequests.reopen(REPOSITORY, 41);
      assert.equal(pr.state, 'open');
      assert.equal(calls.length, 2);
    },
  },
  {
    capability: 'issues.update',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        REPO_GET,
        { method: 'PATCH', path: '/repos/octo-org/issues/42', body: {} },
        {
          path: `/repos/${REPOSITORY}/issues/42`,
          body: issueDto({ title: 'Updated issue' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.update(REPOSITORY, issueNumberFor('gitee', 42), {
        title: 'Updated issue',
      });
      assert.equal(issue.title, 'Updated issue');
      assert.equal(calls.length, 3);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /create-only/i);
    },
  },
  {
    capability: 'issues.lock',
    preflight: async ({ provider }) => {
      await provider.issues.lock(REPOSITORY, issueNumberFor('gitee', 42), true);
    },
  },
  {
    capability: 'issues.transfer',
    preflight: async ({ provider }) => {
      await provider.issues.transfer(REPOSITORY, issueNumberFor('gitee', 42), 'octo-org/other');
    },
  },
  {
    capability: 'issues.closeReason',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        REPO_GET,
        { method: 'PATCH', path: '/repos/octo-org/issues/42', body: {} },
        {
          path: `/repos/${REPOSITORY}/issues/42`,
          body: issueDto({ state: 'closed' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.close(
        REPOSITORY,
        issueNumberFor('gitee', 42),
        'completed',
      );
      assert.equal(issue.state, 'closed');
      assert.equal(calls.length, 3);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /dropped with a warning/i);
    },
  },
  {
    capability: 'issues.dueDate',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        REPO_GET,
        { method: 'PATCH', path: '/repos/octo-org/issues/42', body: {} },
        {
          path: `/repos/${REPOSITORY}/issues/42`,
          body: issueDto({ deadline: '2026-12-01T17:00:00+08:00' }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.update(REPOSITORY, issueNumberFor('gitee', 42), {
        dueOn: '2026-12-01',
      });
      assert.equal(issue.dueOn, '2026-12-01');
      assert.equal(calls.length, 3);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /dropped with a warning/i);
    },
  },
  {
    capability: 'issues.internal',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        REPO_GET,
        {
          method: 'POST',
          path: '/repos/octo-org/issues',
          status: 201,
          body: issueDto({ number: 'IL430Z', security_hole: true }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.create(REPOSITORY, {
        title: 'Private issue',
        isInternal: true,
      });
      assert.equal(issue.isInternal, true);
      assert.equal(calls.length, 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /security_hole maps at create/);
    },
  },
  {
    capability: 'issues.types',
    scenario: 'inline',
    options: {
      includeRaw: true,
      exchanges: exchanges([
        REPO_GET,
        {
          path: `/repos/${REPOSITORY}/issues/42`,
          body: issueDto({ issue_type_detail: { id: 1, title: 'Bug', name: 'bug' } }),
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitee', 42));
      assert.equal(issue.raw?.source, 'gitee.rest');
      const payload = issue.raw?.payload as Record<string, unknown> | undefined;
      assert.ok(payload?.issue_type_detail !== undefined);
      assert.equal(calls.length, 2);
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /create-only/i);
    },
  },
  {
    capability: 'issues.priority',
    name: 'issues.priority (raw-only)',
    rawOnly: {
      scenario: 'inline',
      options: {
        exchanges: exchanges([
          REPO_GET,
          { path: `/repos/${REPOSITORY}/issues/42`, body: issueDto({ priority: 2 }) },
        ]),
      },
      step: async ({ provider }) => {
        const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitee', 42));
        assert.equal(issue.raw?.source, 'gitee.rest');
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
        exchanges: exchanges([
          REPO_GET,
          { path: `/repos/${REPOSITORY}/issues/42`, body: issueDto() },
        ]),
      },
      step: async ({ provider }) => {
        const issue = await provider.issues.get(REPOSITORY, issueNumberFor('gitee', 42));
        const payload = issue.raw?.payload as Record<string, unknown> | undefined;
        assert.equal(payload?.weight, undefined);
        assert.equal((issue as unknown as Record<string, unknown>).weight, undefined);
      },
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
        { kind: 'issue', number: issueNumberFor('gitee', 42) },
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
        { kind: 'issue', number: issueNumberFor('gitee', 42) },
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
          number: issueNumberFor('gitee', 42),
        });
        assert.ok(page.items.length > 0);
        assert.ok(page.items.every((comment) => comment.raw?.source === 'gitee.rest'));
      },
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
        color: 'ff0000',
        description: 'Dropped on Gitee',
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
        color: 'ff0000',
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
      await provider.pullRequests.update(REPOSITORY, 41, {
        assignees: [{ login: 'octo-user' }],
      });
    },
  },
  {
    capability: 'hostSideSearch',
    scenario: 'inline',
    options: {
      exchanges: exchanges([
        REPO_GET,
        {
          path: `/repos/${REPOSITORY}/issues`,
          body: [issueDto()],
        },
      ]),
    },
    positive: async ({ provider, calls }) => {
      const page = await provider.issues.list(REPOSITORY, { search: 'alphanumeric' });
      assert.ok(page.items.length > 0);
      assert.equal(calls.length, 2);
      assert.equal(calls[1]?.query?.q, 'alphanumeric');
    },
    degrade: ({ descriptor }) => {
      assertDegradeDescriptor(descriptor);
      assert.match(descriptor.note ?? '', /no pull request search/i);
    },
  },
];

runCapabilityContract({ host: 'gitee' }, GITEE_CAPABILITY_CASES);
