/**
 * The test harness of the CLI — spec chapter 06 §12.
 *
 * The CLI is run in-process. A fake provider stands in for the host, so the golden files assert
 * the exact standard output of every command without touching the network.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  Actor,
  ActorSelector,
  BridgeError,
  Comment,
  HostId,
  Issue,
  IssueNumber,
  Label,
  MilestoneRef,
  MilestoneSelector,
  Page,
  PullRequest,
  Provider,
  Repo,
  RepoRef,
  StateReason,
} from '@git-remote-bridge/core';

// oxlint-disable-next-line no-restricted-imports -- the cli test may import the cli source
import { runCli, type CliDeps, type CliIo } from '../../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));

/** The directory of the golden files. */
export const goldenDir = join(here, '..', '__golden__');

/** The result of one CLI run. */
export interface CliRun {
  /** The exit code of the run. */
  readonly code: number;
  /** Everything the CLI wrote to standard output, without the trailing newline. */
  readonly stdout: string;
  /** Everything the CLI wrote to standard error, without the trailing newline. */
  readonly stderr: string;
}

/** An I/O that collects the output. */
export function captureIo(): CliIo & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    isTTY: false,
    stdout(text: string): void {
      out.push(`${text}\n`);
    },
    stderr(text: string): void {
      err.push(`${text}\n`);
    },
  };
}

/** Run the CLI and collect its output. */
export async function run(argv: readonly string[], deps: CliDeps = {}): Promise<CliRun> {
  const io = captureIo();
  const code = await runCli(argv, { env: {}, ...deps, io });
  return {
    code,
    stdout: io.out.join(''),
    stderr: io.err.join(''),
  };
}

/* -------------------------------------------------------------------------- */
/* the fake host                                                               */
/* -------------------------------------------------------------------------- */

/** The actor of every fixture. */
export const actor: Actor = {
  id: '1',
  uid: 'U_1',
  login: 'zhu181',
  name: 'Leo',
  avatarUrl: null,
  kind: 'user',
  url: 'https://github.com/zhu181',
};

/** The label of every fixture. */
export const label: Label = {
  id: 'L_1',
  uid: 'L_1',
  name: 'bug',
  color: 'd73a4a',
  description: 'Something is not working',
  default: false,
};

/** The repository reference of every fixture. */
export const repoRef: RepoRef = {
  host: 'github',
  id: 'R_1',
  uid: 'R_1',
  fullName: 'zhu181/git-remote-bridge',
  url: 'https://github.com/zhu181/git-remote-bridge',
};

/** The repository fixture. */
export const repo: Repo = {
  id: 'R_1',
  uid: 'R_1',
  host: 'github',
  name: 'git-remote-bridge',
  fullName: 'zhu181/git-remote-bridge',
  owner: actor,
  description: 'A bridge between git hosting services',
  visibility: 'public',
  defaultBranch: 'main',
  isFork: false,
  isArchived: false,
  isDisabled: false,
  isTemplate: false,
  url: 'https://github.com/zhu181/git-remote-bridge',
  homepage: null,
  cloneUrl: 'https://github.com/zhu181/git-remote-bridge.git',
  sshUrl: 'git@github.com:zhu181/git-remote-bridge.git',
  language: 'TypeScript',
  topics: ['git', 'bridge'],
  stars: 42,
  forks: 3,
  watchers: null,
  openIssues: 5,
  license: null,
  createdAt: '2026-01-02T03:04:05Z',
  updatedAt: '2026-02-03T04:05:06Z',
  pushedAt: '2026-02-03T04:05:06Z',
  defaultBranchProtected: null,
};

/** The pull request fixture. */
export const pullRequest: PullRequest = {
  id: 'PR_1',
  uid: 'PR_1',
  host: 'github',
  repo: repoRef,
  number: 12,
  title: 'Add the CLI',
  body: 'The CLI slice.',
  state: 'open',
  isDraft: false,
  author: actor,
  assignees: [actor],
  reviewers: [],
  labels: [label],
  milestone: null,
  sourceRef: 'feature/cli',
  sourceSha: 'a1b2c3d',
  sourceRepo: repoRef,
  targetRef: 'main',
  targetSha: 'e4f5a6b',
  createdAt: '2026-02-01T10:00:00Z',
  updatedAt: '2026-02-02T11:00:00Z',
  closedAt: null,
  mergedAt: null,
  mergedBy: null,
  mergeCommitSha: null,
  url: 'https://github.com/zhu181/git-remote-bridge/pull/12',
  commentsCount: 2,
  locked: false,
};

/** The issue fixture. */
export const issue: Issue = {
  id: 'I_1',
  uid: 'I_1',
  host: 'github',
  repo: repoRef,
  number: 7,
  title: 'The CLI does not print the token',
  body: 'It must not.',
  state: 'open',
  author: actor,
  assignees: [actor],
  labels: [label],
  milestone: null,
  dueOn: null,
  isInternal: false,
  createdAt: '2026-02-01T10:00:00Z',
  updatedAt: '2026-02-02T11:00:00Z',
  closedAt: null,
  url: 'https://github.com/zhu181/git-remote-bridge/issues/7',
  commentsCount: 1,
  locked: false,
};

/** The comment fixture. */
export const comment: Comment = {
  id: 'C_1',
  uid: 'C_1',
  host: 'github',
  repo: repoRef,
  parent: { kind: 'issue', number: 7, uid: 'I_1' },
  author: actor,
  body: 'The first line of the comment.',
  createdAt: '2026-02-02T12:00:00Z',
  updatedAt: '2026-02-02T12:00:00Z',
  url: 'https://github.com/zhu181/git-remote-bridge/issues/7#issuecomment-1',
  isSystem: false,
  isInternal: false,
  inReplyToId: null,
};

/** The provider calls the fake host has seen. */
export interface CallLog {
  readonly calls: string[];
}

/** The options of the fake provider. */
export interface FakeProviderOptions {
  /** The host the provider speaks to. */
  host?: HostId;
  /** The calls the provider records. */
  log?: CallLog;
  /** The error one call of the host fails with. */
  failure?: { readonly call: string; readonly error: BridgeError };
  /** The host-native issue number of the issue fixture. */
  issueNumber?: IssueNumber;
}

/**
 * A provider that answers with the fixtures and records the calls it has seen.
 */
export function fakeProvider(options: FakeProviderOptions = {}): Provider {
  const host = options.host ?? 'github';
  const log = options.log ?? { calls: [] };
  const record = (call: string): void => {
    log.calls.push(call);
    if (options.failure !== undefined && options.failure.call === call) throw options.failure.error;
  };
  const page = <T>(items: T[]): Page<T> => ({ items });

  // The fake host keeps the state of every resource, so a command that writes and then reads
  // back sees its own write — exactly like a real host.
  let currentRepo: Repo = repo;
  let currentPullRequest: PullRequest = pullRequest;
  let currentIssue: Issue =
    options.issueNumber === undefined ? issue : { ...issue, number: options.issueNumber };
  let currentComment: Comment = comment;
  let currentLabel: Label = label;

  const provider: Provider = {
    host,
    remote: 'gh-main',
    capabilities() {
      record('capabilities');
      return {
        host,
        features: {
          'repos.list': { support: 'supported', whenUnsupported: 'error' },
          'repos.get': { support: 'supported', whenUnsupported: 'error' },
        },
      } as unknown as ReturnType<Provider['capabilities']>;
    },
    async repositoryCapabilities(repoName: string) {
      record(`repositoryCapabilities:${repoName}`);
      return {
        host,
        repo: repoName,
        features: {
          issues: true,
          pullRequests: true,
          labels: true,
          milestones: true,
          discussions: false,
          wiki: false,
        },
        unavailable: [{ feature: 'discussions', reason: 'not enabled' }],
      };
    },
    rateLimit() {
      record('rateLimit');
      return {
        host,
        limit: 5000,
        remaining: 4999,
        used: 1,
        resource: 'core',
        resetAt: 1770076800000,
        exhausted: false,
        observedAt: 1769990400000,
      };
    },
    repos: {
      async get(name: string) {
        record(`repos.get:${name}`);
        return currentRepo;
      },
      async list() {
        record('repos.list');
        return page([currentRepo]);
      },
      async create(input) {
        record(`repos.create:${input.name}`);
        const owner = input.owner ?? currentRepo.owner.login;
        currentRepo = {
          ...currentRepo,
          name: input.name,
          fullName: `${owner}/${input.name}`,
          owner: { ...currentRepo.owner, login: owner },
          description: input.description ?? currentRepo.description,
          visibility: input.visibility ?? currentRepo.visibility,
          isTemplate: input.isTemplate ?? currentRepo.isTemplate,
        };
        return currentRepo;
      },
      async update(name: string, input) {
        record(`repos.update:${name}`);
        currentRepo = {
          ...currentRepo,
          description:
            input.description === undefined ? currentRepo.description : input.description,
          visibility: input.visibility ?? currentRepo.visibility,
          defaultBranch: input.defaultBranch ?? currentRepo.defaultBranch,
          homepage: input.homepage === undefined ? currentRepo.homepage : input.homepage,
          topics: input.topics ?? currentRepo.topics,
        };
        return currentRepo;
      },
      async archive(name: string) {
        record(`repos.archive:${name}`);
        currentRepo = { ...currentRepo, isArchived: true };
        return currentRepo;
      },
      async unarchive(name: string) {
        record(`repos.unarchive:${name}`);
        currentRepo = { ...currentRepo, isArchived: false };
        return currentRepo;
      },
      async delete(name: string): Promise<void> {
        record(`repos.delete:${name}`);
      },
      async readme(name: string) {
        record(`repos.readme:${name}`);
        return {
          content: 'IyBkZW1vIHJlcG9zaXRvcnkK',
          encoding: 'base64' as const,
          htmlUrl: `https://github.com/${name}/blob/main/README.md`,
          name: 'README.md',
          path: 'README.md',
          sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
        };
      },
    },
    pullRequests: {
      async get(name: string, number: IssueNumber) {
        record(`pullRequests.get:${name}:${number}`);
        return currentPullRequest;
      },
      async list(name: string) {
        record(`pullRequests.list:${name}`);
        return page([currentPullRequest]);
      },
      async create(name: string, input) {
        record(`pullRequests.create:${name}`);
        currentPullRequest = {
          ...currentPullRequest,
          title: input.title ?? currentPullRequest.title,
          body: input.body ?? currentPullRequest.body,
          sourceRef: input.sourceRef ?? currentPullRequest.sourceRef,
          targetRef: input.targetRef ?? currentPullRequest.targetRef,
          isDraft: input.isDraft ?? false,
          assignees: asActor(input.assignees ?? currentPullRequest.assignees),
          reviewers: asActor(input.reviewers ?? currentPullRequest.reviewers),
          labels: asLabels(input.labels ?? currentPullRequest.labels),
          milestone: asMilestone(input.milestone ?? null),
          state: 'open',
          createdAt: '2026-02-04T09:00:00Z',
        };
        return currentPullRequest;
      },
      async update(name: string, number: IssueNumber, input) {
        record(`pullRequests.update:${name}:${number}`);
        currentPullRequest = {
          ...currentPullRequest,
          title: input.title ?? currentPullRequest.title,
          body: input.body ?? currentPullRequest.body,
          targetRef: input.targetRef ?? currentPullRequest.targetRef,
          isDraft: input.isDraft ?? currentPullRequest.isDraft,
          state: input.state ?? currentPullRequest.state,
          assignees: asActor(input.assignees ?? currentPullRequest.assignees),
          labels: asLabels(input.labels ?? currentPullRequest.labels),
          milestone:
            input.milestone === undefined || input.milestone === null
              ? null
              : asMilestone(input.milestone),
        };
        return currentPullRequest;
      },
      async merge(name: string, number: number) {
        record(`pullRequests.merge:${name}:${number}`);
        currentPullRequest = {
          ...currentPullRequest,
          state: 'merged',
          mergedAt: '2026-02-03T00:00:00Z',
          mergedBy: actor,
          mergeCommitSha: '0a1b2c3',
        };
        return currentPullRequest;
      },
      async close(name: string, number: IssueNumber) {
        record(`pullRequests.close:${name}:${number}`);
        currentPullRequest = {
          ...currentPullRequest,
          state: 'closed',
          closedAt: '2026-02-03T00:00:00Z',
        };
        return currentPullRequest;
      },
      async reopen(name: string, number: IssueNumber) {
        record(`pullRequests.reopen:${name}:${number}`);
        currentPullRequest = { ...currentPullRequest, state: 'open', closedAt: null };
        return currentPullRequest;
      },
      async requestReviewers(name: string, number: number, reviewers) {
        record(`pullRequests.requestReviewers:${name}:${number}`);
        currentPullRequest = {
          ...currentPullRequest,
          reviewers: asActor(reviewers),
        };
        return currentPullRequest;
      },
      async setLabels(name: string, number: number, labels) {
        record(`pullRequests.setLabels:${name}:${number}`);
        currentPullRequest = { ...currentPullRequest, labels: asLabels(labels) };
        return currentPullRequest;
      },
      async setAssignees(name: string, number: number, assignees) {
        record(`pullRequests.setAssignees:${name}:${number}`);
        currentPullRequest = {
          ...currentPullRequest,
          assignees: asActor(assignees),
        };
        return currentPullRequest;
      },
      async setMilestone(name: string, number: number, milestone) {
        record(`pullRequests.setMilestone:${name}:${number}`);
        currentPullRequest = { ...currentPullRequest, milestone: asMilestone(milestone) };
        return currentPullRequest;
      },
    },
    issues: {
      async get(name: string, number: number) {
        record(`issues.get:${name}:${number}`);
        return currentIssue;
      },
      async list(name: string) {
        record(`issues.list:${name}`);
        return page([currentIssue]);
      },
      async create(name: string, input) {
        record(`issues.create:${name}`);
        currentIssue = {
          ...currentIssue,
          title: input.title ?? currentIssue.title,
          body: input.body ?? currentIssue.body,
          assignees: asActor(input.assignees ?? currentIssue.assignees),
          labels: asLabels(input.labels ?? currentIssue.labels),
          milestone: asMilestone(input.milestone ?? null),
          state: 'open',
          createdAt: '2026-02-04T09:00:00Z',
        };
        return currentIssue;
      },
      async update(name: string, number: number, input) {
        record(`issues.update:${name}:${number}`);
        currentIssue = {
          ...currentIssue,
          title: input.title ?? currentIssue.title,
          body: input.body ?? currentIssue.body,
          state: input.state ?? currentIssue.state,
          ...withStateReason(currentIssue, input.stateReason),
          assignees: asActor(input.assignees ?? currentIssue.assignees),
          labels: asLabels(input.labels ?? currentIssue.labels),
          milestone:
            input.milestone === undefined || input.milestone === null
              ? null
              : asMilestone(input.milestone),
        };
        return currentIssue;
      },
      async close(name: string, number: number) {
        record(`issues.close:${name}:${number}`);
        currentIssue = {
          ...currentIssue,
          state: 'closed',
          stateReason: 'completed',
          closedAt: '2026-02-03T00:00:00Z',
        };
        return currentIssue;
      },
      async reopen(name: string, number: number) {
        record(`issues.reopen:${name}:${number}`);
        currentIssue = { ...currentIssue, state: 'open', closedAt: null };
        return currentIssue;
      },
      async lock(name: string, number: IssueNumber) {
        record(`issues.lock:${name}:${number}`);
        currentIssue = { ...currentIssue, locked: true };
        return currentIssue;
      },
      async transfer(name: string, number: IssueNumber) {
        record(`issues.transfer:${name}:${number}`);
        currentIssue = { ...currentIssue, repo: { ...repoRef, fullName: 'zhu181/other-repo' } };
        return currentIssue;
      },
      async setLabels(name: string, number: IssueNumber, labels) {
        record(`issues.setLabels:${name}:${number}`);
        currentIssue = { ...currentIssue, labels: asLabels(labels) };
        return currentIssue;
      },
      async setAssignees(name: string, number: IssueNumber, assignees) {
        record(`issues.setAssignees:${name}:${number}`);
        currentIssue = {
          ...currentIssue,
          assignees: asActor(assignees),
        };
        return currentIssue;
      },
      async setMilestone(name: string, number: IssueNumber, milestone) {
        record(`issues.setMilestone:${name}:${number}`);
        currentIssue = { ...currentIssue, milestone: asMilestone(milestone) };
        return currentIssue;
      },
    },
    comments: {
      async list(name: string) {
        record(`comments.list:${name}`);
        return page([currentComment]);
      },
      async get(name: string, id: string) {
        record(`comments.get:${name}:${id}`);
        return currentComment;
      },
      async create(name: string, _parent, input) {
        record(`comments.create:${name}`);
        currentComment = {
          ...currentComment,
          id: 'C_2',
          uid: 'C_2',
          body: input.body,
          createdAt: '2026-02-04T09:00:00Z',
          updatedAt: '2026-02-04T09:00:00Z',
          inReplyToId: input.inReplyToId ?? null,
          isInternal: input.isInternal ?? false,
        };
        return currentComment;
      },
      async update(name: string, id: string, input) {
        record(`comments.update:${name}:${id}`);
        currentComment = {
          ...currentComment,
          body: input.body,
          updatedAt: '2026-02-04T09:00:00Z',
        };
        return currentComment;
      },
      async delete(name: string, id: string): Promise<void> {
        record(`comments.delete:${name}:${id}`);
      },
    },
    labels: {
      async list(name: string) {
        record(`labels.list:${name}`);
        return page([currentLabel]);
      },
      async get(name: string, labelName: string) {
        record(`labels.get:${name}:${labelName}`);
        return currentLabel;
      },
      async create(name: string, input) {
        record(`labels.create:${name}:${input.name}:default=${input.default === true}`);
        currentLabel = {
          id: 'L_2',
          uid: 'L_2',
          name: input.name,
          color: input.color ?? null,
          description: input.description ?? null,
          // amendment 42 — GitHub is the only host with default labels, so the fake is GitHub-shaped
          default: input.default === true,
        };
        return currentLabel;
      },
      async update(name: string, labelName: string, input) {
        record(`labels.update:${name}:${labelName}`);
        currentLabel = {
          ...currentLabel,
          name: input.name ?? currentLabel.name,
          color: input.color ?? currentLabel.color,
          description:
            input.description === undefined ? currentLabel.description : input.description,
        };
        return currentLabel;
      },
      async delete(name: string, labelName: string): Promise<void> {
        record(`labels.delete:${name}:${labelName}`);
      },
    },
  };

  return provider;
}

/**
 * A partial Issue applying a state reason.
 *
 * `undefined` is not a legal value of the optional `stateReason`, so the field is omitted instead.
 */
function withStateReason(issue: Issue, stateReason: string | null | undefined): Partial<Issue> {
  if (stateReason === undefined) {
    return issue.stateReason === undefined ? {} : { stateReason: issue.stateReason };
  }
  if (stateReason === null) return {};
  const next: Partial<Issue> = {};
  next.stateReason = stateReason as StateReason;
  return next;
}

/**
 * An actor selector as an Actor — the fake host answers with the known actor.
 */
function asActor(selectors: readonly ActorSelector[]): Actor[] {
  return selectors.map((selector) => ({ ...actor, ...selector }));
}

/**
 * Label selectors as labels.
 */
function asLabels(selectors: readonly (string | Label)[]): Label[] {
  return selectors.map((selector) =>
    typeof selector === 'string' ? { ...label, name: selector } : selector,
  );
}

/**
 * A milestone selector as a MilestoneRef.
 */
function asMilestone(milestone: MilestoneSelector | null): MilestoneRef | null {
  if (milestone === null) return null;
  return {
    id: milestone.id ?? 'M_1',
    uid: milestone.id ?? 'M_1',
    title: milestone.title ?? 'M1',
    description: 'The first milestone',
    dueOn: null,
    state: 'open',
  };
}

/* -------------------------------------------------------------------------- */
/* the golden files                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Compare the output of a run with its golden file. When `UPDATE_GOLDEN=1` is set the golden
 * file is written instead; that is how the files are created in the first place.
 */
export function assertGolden(name: string, actual: string): void {
  const path = join(goldenDir, `${name}.txt`);
  if (process.env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual, 'utf8');
    return;
  }
  if (!existsSync(path)) {
    throw new Error(`the golden file ${name}.txt is missing — run the tests with UPDATE_GOLDEN=1`);
  }
  const expected = readFileSync(path, 'utf8');
  if (expected !== actual) {
    throw new Error(
      `the output of ${name} does not match the golden file\n--- expected ---\n${expected}\n--- actual ---\n${actual}`,
    );
  }
}
