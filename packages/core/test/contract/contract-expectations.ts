/**
 * The canonical-shape expectations of the provider contract — spec chapter 02 and chapter 06 §9.2.
 *
 * The expectations are keyed by scenario id and written ONCE: `runProviderContract` enforces the
 * same entry for the GitHub and the GitLab host, so a shape that drifts on one host fails the
 * contract of the other.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  hostRequiresNumericIssueNumber,
  type Comment,
  type HostId,
  type Issue,
  type Label,
  type Page,
  type PullRequest,
  type Repo,
  type Provider,
} from '../../src/index.js';

import { ISSUE_NUMBER, PULL_REQUEST_NUMBER, REPOSITORY } from '../support/harness.js';
import { issueNumberFor } from '../support/mapping.js';

export type HostName = HostId;

/** The canonical states — spec chapter 02 §5. */
export const VISIBILITIES = ['public', 'private', 'internal'] as const;
export const PULL_REQUEST_STATES = ['open', 'closed', 'merged'] as const;
export const ISSUE_STATES = ['open', 'closed'] as const;
export const LABEL_COLOUR = /^[0-9a-fA-F]{6}$/;
export const ACTOR_KINDS = ['user', 'organization', 'group', 'bot', 'service'] as const;

/** The repository the whole fixture corpus records. */
export const CONTRACT_REPOSITORY = REPOSITORY;

/** Assert that a repo carries the canonical `Repo` shape of chapter 02. */
export function expectRepository(host: HostName, repo: Repo): void {
  assert.equal(repo.host, host);
  assert.equal(repo.fullName, CONTRACT_REPOSITORY);
  assert.equal(repo.name, 'demo-project');
  assert.ok(repo.id.length > 0, 'the repo id may not be empty');
  assert.ok(repo.uid.length > 0, 'the repo uid may not be empty');
  // A `Repo` has an `Actor` owner — chapter 02 §2.
  assert.equal(typeof repo.owner.login, 'string');
  assert.ok(repo.owner.login.length > 0, 'the owner login may not be empty');
  assert.ok(ACTOR_KINDS.includes(repo.owner.kind), `unexpected actor kind ${repo.owner.kind}`);
  assert.ok(
    VISIBILITIES.includes(repo.visibility as (typeof VISIBILITIES)[number]),
    `unexpected visibility ${String(repo.visibility)}`,
  );
  assert.ok(
    repo.defaultBranch !== null && repo.defaultBranch.length > 0,
    'the default branch may not be empty',
  );
  assert.ok(repo.url.length > 0, 'the url may not be empty');
}

/** Assert that a pull request carries the canonical `PullRequest` shape of chapter 02. */
export function expectPullRequest(host: HostName, pull: PullRequest): void {
  assert.equal(pull.host, host);
  assert.ok(
    Number.isInteger(pull.number) && pull.number > 0,
    'the pull-request number must be a positive integer',
  );
  assert.equal(typeof pull.title, 'string');
  // The canonical state vocabulary is closed — chapter 02.
  assert.ok(
    PULL_REQUEST_STATES.includes(pull.state as (typeof PULL_REQUEST_STATES)[number]),
    `unexpected pull-request state ${String(pull.state)}`,
  );
  // A `PullRequest` has `Label`s — chapter 02 §5.
  assert.ok(Array.isArray(pull.labels), 'the labels must be an array');
  for (const label of pull.labels) expectLabel(label);
  assert.ok(ACTOR_KINDS.includes(pull.author.kind), `unexpected actor kind ${pull.author.kind}`);
}

/** Assert that a label carries the canonical `Label` shape of chapter 02. */
export function expectLabel(label: Label): void {
  assert.ok(
    typeof label.name === 'string' && label.name.length > 0,
    'the label name may not be empty',
  );
  assert.ok(typeof label.id === 'string' && label.id.length > 0, 'the label id may not be empty');
  if (label.color !== null) {
    // A label colour is a bare 6-digit hex value — chapter 02 §7.
    assert.ok(
      LABEL_COLOUR.test(label.color),
      `the label colour must be bare 6-digit hex, got ${label.color}`,
    );
  }
}

/** Assert that an issue carries the canonical `Issue` shape of chapter 02. */
export function expectIssue(host: HostName, issue: Issue): void {
  assert.equal(issue.host, host);
  assert.ok(
    typeof issue.number === 'string'
      ? !hostRequiresNumericIssueNumber(host) && issue.number.length > 0
      : Number.isInteger(issue.number) && issue.number > 0,
    'the issue number must be an integer, or an alphanumeric host-native string',
  );
  assert.equal(typeof issue.title, 'string');
  assert.ok(
    ISSUE_STATES.includes(issue.state as (typeof ISSUE_STATES)[number]),
    `unexpected issue state ${String(issue.state)}`,
  );
  assert.ok(
    issue.commentsCount === null || typeof issue.commentsCount === 'number',
    'the comment count must be a number or null',
  );
  assert.ok(Array.isArray(issue.labels), 'the labels must be an array');
  for (const label of issue.labels) expectLabel(label);
}

/** Assert that a comment carries the canonical `Comment` shape of chapter 02. */
export function expectComment(host: HostName, comment: Comment): void {
  assert.equal(comment.host, host);
  assert.equal(typeof comment.body, 'string');
  assert.ok(
    ACTOR_KINDS.includes(comment.author.kind),
    `unexpected actor kind ${comment.author.kind}`,
  );
  assert.ok(comment.author.login.length > 0, 'the author login may not be empty');
  assert.ok(
    ['issue', 'pull_request'].includes(comment.parent.kind),
    'the parent kind is canonical',
  );
  assert.ok(
    comment.parent.kind === 'pull_request'
      ? typeof comment.parent.number === 'number' &&
          Number.isInteger(comment.parent.number) &&
          comment.parent.number > 0
      : typeof comment.parent.number === 'string'
        ? !hostRequiresNumericIssueNumber(host) && comment.parent.number.length > 0
        : Number.isInteger(comment.parent.number) && comment.parent.number > 0,
    'the parent number must be an integer (or a widened issue-number string)',
  );
}

/** Assert that a page carries the canonical `Page<T>` shape of chapter 02. */
export function expectPage<T>(items: Page<T>, assertItem: (item: T) => void): void {
  assert.ok(Array.isArray(items.items), 'a page must carry its items as an array');
  for (const item of items.items) assertItem(item);
}

/**
 * The comment parent a host's `comment.*` fixture scenarios record.
 *
 * Bitbucket supports pull-request comments only, so its comment scenarios are recorded against
 * the pull request; every other host records an issue-parent comment. GitCode's supported
 * portion is issue comments, and its pull-request-comment rejection is a preflight test.
 */
export function commentParentForHost(host: HostName): {
  kind: 'issue' | 'pull_request';
  number: number | string;
} {
  return host === 'bitbucket'
    ? { kind: 'pull_request', number: PULL_REQUEST_NUMBER }
    : { kind: 'issue', number: issueNumberFor(host, ISSUE_NUMBER) };
}

/** The comment parent a host with P·e comment support rejects before HTTP. */
export function unsupportedCommentParentForHost(host: HostName): {
  kind: 'issue' | 'pull_request';
  number: number | string;
} {
  return host === 'bitbucket'
    ? { kind: 'issue', number: issueNumberFor(host, ISSUE_NUMBER) }
    : { kind: 'pull_request', number: PULL_REQUEST_NUMBER };
}

export interface ContractContext {
  host: HostName;
  provider: Provider;
}

export type ContractExpectation = (context: ContractContext) => Promise<void> | void;

/**
 * The expectations of every scenario id, written once and enforced for both hosts.
 *
 * The keys are the scenario ids of `packages/core/test/fixtures/scenarios.ts`.
 */
export const CONTRACT_EXPECTATIONS: Record<string, ContractExpectation> = {
  'repository.get.ok': async ({ host, provider }) => {
    const repo = await provider.repos.get(CONTRACT_REPOSITORY);
    expectRepository(host, repo);
  },

  'repository.get.not-found': ({ host, provider }) =>
    assert.rejects(
      () => provider.repos.get(CONTRACT_REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'not_found');
        assert.equal((error as { host?: string }).host, host);
        return true;
      },
    ),

  'pull-request.list.page1': async ({ host, provider }) => {
    // The recorded page lists the open pull requests of both hosts.
    const page = await provider.pullRequests.list(CONTRACT_REPOSITORY, { state: 'open', limit: 2 });
    expectPage<PullRequest>(page, (item) => expectPullRequest(host, item));
    assert.ok(page.items.length > 0, 'the recorded page must carry items');
  },

  'pull-request.get.ok': async ({ host, provider }) => {
    const pull = await provider.pullRequests.get(CONTRACT_REPOSITORY, PULL_REQUEST_NUMBER);
    expectPullRequest(host, pull);
    assert.equal(pull.number, PULL_REQUEST_NUMBER);
  },

  'issue.get.ok': async ({ host, provider }) => {
    const issue = await provider.issues.get(
      CONTRACT_REPOSITORY,
      issueNumberFor(host, ISSUE_NUMBER),
    );
    expectIssue(host, issue);
  },

  'comment.list.page1': async ({ host, provider }) => {
    const page = await provider.comments.list(CONTRACT_REPOSITORY, commentParentForHost(host));
    expectPage<Comment>(page, (item) => expectComment(host, item));
    assert.ok(page.items.length > 0, 'the recorded page must carry comments');
  },

  'label.list.ok': async ({ provider }) => {
    const page = await provider.labels.list(CONTRACT_REPOSITORY);
    expectPage<Label>(page, (label) => expectLabel(label));
    assert.ok(page.items.length > 0, 'the recorded page must carry labels');
  },

  'errors.401': ({ host, provider }) =>
    assert.rejects(
      () => provider.repos.get(CONTRACT_REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'auth_failed');
        assert.equal((error as { host?: string }).host, host);
        return true;
      },
    ),

  'errors.500': ({ host, provider }) =>
    assert.rejects(
      () => provider.repos.get(CONTRACT_REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'host_unavailable');
        assert.equal((error as { host?: string }).host, host);
        return true;
      },
    ),

  'errors.404': ({ host, provider }) =>
    assert.rejects(
      () => provider.repos.get(CONTRACT_REPOSITORY),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'not_found');
        assert.equal((error as { host?: string }).host, host);
        return true;
      },
    ),
};

/**
 * The scenario ids the contract suite runs on both hosts — chapter 06 §9.2.
 */
export const CONTRACT_SCENARIOS = [
  'repository.get.ok',
  'repository.get.not-found',
  'pull-request.list.page1',
  'pull-request.get.ok',
  'issue.get.ok',
  'comment.list.page1',
  'label.list.ok',
  'errors.404',
  'errors.401',
  'errors.500',
] as const;

/**
 * The scenarios of the fixed table minus the cursor and error expectations, which are covered by
 * the dedicated assertions of `provider-contract.ts`.
 */
export const CONTRACT_EXPECTATION_IDS = [
  'repository.get.ok',
  'repository.get.not-found',
  'pull-request.list.page1',
  'pull-request.get.ok',
  'issue.get.ok',
  'comment.list.page1',
  'label.list.ok',
  'errors.404',
] as const;
