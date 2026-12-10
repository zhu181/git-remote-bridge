/**
 * The GraphQL surface of the compatibility facade — spec chapter 11 §1 (C2) and §2.
 *
 * A hand-written `graphql-js` schema whose resolvers map onto the same Provider operations the
 * `/v1` routes use. Every response object is derived from the canonical model at request time
 * (C9) — the facade never replays recorded host bodies.
 *
 * The schema covers the fields `gh` 2.105.0's in-scope queries touch (chapter 11 §2): the
 * `repository`/`issue`/`pullRequest`/`pullRequests`/`search`/`node`/`viewer` queries and the
 * `addComment`/`closeIssue`/`createIssue`/`mergePullRequest` mutations. Resolvers return plain
 * objects (with `__typename` set) whose argument-taking fields are functions — graphql-js's
 * default field resolver calls them with the field arguments.
 */

import { buildSchema, graphql, type GraphQLError } from 'graphql';

import {
  CapabilityUnsupportedError,
  isBridgeError,
  type Comment,
  type Issue,
  type Label,
  type MilestoneRef,
  type Page,
  type Provider,
  type PullRequest,
  type PullRequestListOptions,
  type Repo,
} from '@git-remote-bridge/core';

import { destructiveGateError } from '../destructive-policy.js';
import type { ResolvedRemote } from '@git-remote-bridge/core';
import { graphqlErrorTypeOf } from './errors.js';
import { decodeNodeId, encodeNodeId, type CompatNodeIdPayload } from './node-ids.js';

/** The context every resolver receives. */
export interface CompatGraphqlContext {
  readonly provider: Provider;
  readonly remote: ResolvedRemote;
  /** True when the request carries `X-GitRemote-Allow-Destructive: true` (chapter 08 §6.3). */
  readonly allowDestructive: boolean;
}

/** The wire shape of a facade GraphQL error — chapter 11 §6. */
export interface CompatGraphqlError {
  readonly message: string;
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly path?: readonly (string | number)[];
  readonly type?: string;
}

/** The result of one facade GraphQL execution. */
export interface CompatGraphqlResult {
  readonly data: unknown;
  readonly errors?: readonly CompatGraphqlError[];
}

/** The SDL of the facade — the fields `gh`'s in-scope queries touch (chapter 11 §2). */
const SCHEMA_SDL = /* GraphQL */ `
  scalar URI
  scalar DateTime
  scalar GitObjectID

  enum IssueState {
    OPEN
    CLOSED
  }
  enum IssueStateReason {
    COMPLETED
    NOT_PLANNED
    REOPENED
  }
  enum IssueCloseState {
    COMPLETED
    NOT_PLANNED
    REOPENED
  }
  enum PullRequestState {
    OPEN
    CLOSED
    MERGED
  }
  enum PullRequestMergeMethod {
    MERGE
    REBASE
    SQUASH
  }
  enum IssueOrderField {
    CREATED_AT
    UPDATED_AT
    COMMENTS
  }
  enum OrderDirection {
    ASC
    DESC
  }
  enum Mergeable {
    MERGEABLE
    CONFLICTING
    UNKNOWN
  }
  enum MergeStateStatus {
    BEHIND
    BLOCKED
    CLEAN
    DRAFT
    DIRTY
    HAS_HOOKS
    MERGED
    UNSTABLE
    UNKNOWN
  }
  enum MilestoneState {
    OPEN
    CLOSED
  }
  enum SearchType {
    ISSUE
    REPOSITORY
    USER
  }

  input IssueOrder {
    field: IssueOrderField!
    direction: OrderDirection!
  }
  input AddCommentInput {
    subjectId: ID!
    body: String!
    clientMutationId: String
  }
  input CloseIssueInput {
    issueId: ID!
    stateReason: IssueCloseState
    clientMutationId: String
  }
  input CreateIssueInput {
    repositoryId: ID!
    title: String!
    body: String
    assigneeIds: [ID!]
    labelIds: [ID!]
    milestoneId: ID
    clientMutationId: String
  }
  input MergePullRequestInput {
    pullRequestId: ID!
    mergeMethod: PullRequestMergeMethod
    commitHeadline: String
    commitBody: String
    clientMutationId: String
  }

  type PageInfo {
    hasNextPage: Boolean!
    endCursor: String
  }
  type User {
    login: String!
    name: String
    url: URI
    avatarUrl: URI
  }
  type Ref {
    name: String!
  }
  type ActorConnection {
    totalCount: Int!
    nodes: [User!]
  }
  type Label {
    id: ID!
    name: String!
    color: String
    description: String
    isDefault: Boolean!
    url: URI
  }
  type LabelConnection {
    totalCount: Int!
    nodes: [Label!]!
    pageInfo: PageInfo!
  }
  type Milestone {
    id: ID!
    number: Int!
    title: String!
    description: String
    state: MilestoneState!
    dueOn: DateTime
  }
  type IssueComment {
    id: ID!
    body: String!
    author: User
    createdAt: DateTime!
    updatedAt: DateTime
    url: URI
    replyTo: IssueComment
  }
  type IssueCommentConnection {
    totalCount: Int!
    nodes: [IssueComment!]!
    pageInfo: PageInfo!
  }
  type Commit {
    oid: GitObjectID!
  }
  type PullRequestCommit {
    commit: Commit!
  }
  type PullRequestCommitConnection {
    totalCount: Int!
    nodes: [PullRequestCommit!]!
    pageInfo: PageInfo!
  }
  type Issue {
    id: ID!
    number: Int!
    title: String!
    body: String
    state: IssueState!
    stateReason: IssueStateReason
    author: User
    assignees(first: Int, after: String): ActorConnection!
    labels(first: Int, after: String): LabelConnection!
    milestone: Milestone
    comments(first: Int, last: Int, after: String, before: String): IssueCommentConnection!
    createdAt: DateTime!
    updatedAt: DateTime!
    closedAt: DateTime
    url: URI
  }
  type PullRequest {
    id: ID!
    number: Int!
    title: String!
    body: String
    state: PullRequestState!
    isDraft: Boolean!
    author: User
    assignees(first: Int, after: String): ActorConnection!
    labels(first: Int, after: String): LabelConnection!
    milestone: Milestone
    comments(first: Int, last: Int, after: String, before: String): IssueCommentConnection!
    createdAt: DateTime!
    updatedAt: DateTime!
    closedAt: DateTime
    mergedAt: DateTime
    url: URI
    baseRefName: String!
    headRefName: String!
    baseRefOid: GitObjectID
    headRefOid: GitObjectID
    baseRepository: Repository
    mergeable: Mergeable
    mergeStateStatus: MergeStateStatus
    commits(first: Int, last: Int): PullRequestCommitConnection!
    mergedBy: User
    viewerMergeHeadlineText: String
    viewerMergeBodyText: String
  }
  type PullRequestConnection {
    totalCount: Int!
    nodes: [PullRequest!]!
    pageInfo: PageInfo!
  }
  type Repository {
    id: ID!
    databaseId: Int
    name: String!
    nameWithOwner: String!
    owner: User!
    description: String
    url: URI
    hasIssuesEnabled: Boolean!
    isFork: Boolean!
    defaultBranchRef: Ref
    labels(first: Int, after: String): LabelConnection!
    issue(number: Int!): Issue
    pullRequest(number: Int!): PullRequest
    issueOrPullRequest(number: Int!): IssueOrPullRequest
    pullRequests(
      states: [PullRequestState!]
      labels: [String!]
      headRefName: String
      baseRefName: String
      first: Int
      after: String
      last: Int
      before: String
      orderBy: IssueOrder
    ): PullRequestConnection!
  }
  union IssueOrPullRequest = Issue | PullRequest
  union SearchResultItem = Issue | PullRequest
  union Node = Repository | Issue | PullRequest
  type SearchResultItemConnection {
    issueCount: Int!
    nodes: [SearchResultItem!]!
    pageInfo: PageInfo!
  }
  type Query {
    viewer: User!
    repository(owner: String!, name: String!): Repository
    node(id: ID!): Node
    search(
      query: String!
      type: SearchType!
      first: Int
      after: String
      last: Int
      before: String
    ): SearchResultItemConnection!
  }
  type AddCommentPayload {
    clientMutationId: String
    comment: IssueComment
  }
  type CloseIssuePayload {
    clientMutationId: String
    issue: Issue
  }
  type CreateIssuePayload {
    clientMutationId: String
    issue: Issue
  }
  type MergePullRequestPayload {
    clientMutationId: String
    pullRequest: PullRequest
  }
  type Mutation {
    addComment(input: AddCommentInput!): AddCommentPayload!
    closeIssue(input: CloseIssueInput!): CloseIssuePayload!
    createIssue(input: CreateIssueInput!): CreateIssuePayload!
    mergePullRequest(input: MergePullRequestInput!): MergePullRequestPayload!
  }
`;

const schema = buildSchema(SCHEMA_SDL);

/** The `owner/name` reference of a repository object. */
function repoRefOf(repo: Repo): string {
  return repo.fullName;
}

/** The `owner` part of a `owner/name` reference. */
function ownerOf(fullName: string): string {
  return fullName.split('/')[0] ?? '';
}

/** The `name` part of a `owner/name` reference. */
function nameOf(fullName: string): string {
  return fullName.split('/')[1] ?? '';
}

/** The `repo` part of a `owner/name` reference. */
function repoNameOf(repoRef: string): string {
  return repoRef.split('/')[1] ?? '';
}

/** The host-native decimal id as a GraphQL `Int`, when it is numeric. */
function numericIdOf(id: string | null | undefined): number | null {
  if (id === undefined || id === null) return null;
  const value = Number(id);
  return Number.isSafeInteger(value) ? value : null;
}

/** The upper-snake form of a canonical enum value (`not_planned` → `NOT_PLANNED`). */
function upperEnum(value: string): string {
  return value.toUpperCase();
}

/** The actor node of the canonical model, as a GraphQL `User`. */
function userOf(
  actor: {
    login: string;
    name: string | null;
    url: string | null;
    avatarUrl: string | null;
  } | null,
): {
  __typename: 'User';
  login: string;
  name: string | null;
  url: string | null;
  avatarUrl: string | null;
} | null {
  if (actor === null) return null;
  return {
    __typename: 'User',
    login: actor.login,
    name: actor.name,
    url: actor.url,
    avatarUrl: actor.avatarUrl,
  };
}

/** The global node id of a repository — chapter 11 §5. */
function repositoryNodeId(repo: Repo): string {
  return encodeNodeId({
    kind: 'repository',
    host: repo.host,
    owner: repo.owner.login,
    repo: repo.name,
    ...(repo.id !== null && repo.id !== undefined ? { id: repo.id } : {}),
  });
}

/** A page of anything, as a GraphQL `PageInfo`. */
function pageInfoOf<T>(page: Page<T>): {
  __typename: 'PageInfo';
  hasNextPage: boolean;
  endCursor: string | null;
} {
  return {
    __typename: 'PageInfo',
    hasNextPage: page.cursor !== undefined,
    endCursor: page.cursor ?? null,
  };
}

/** A label list, as a GraphQL `LabelConnection`. */
function labelConnectionOf(
  labels: readonly Label[],
  args: { first?: number | null; after?: string | null },
  host: string,
  repoRef: string,
): { __typename: 'LabelConnection'; totalCount: number; nodes: unknown[]; pageInfo: unknown } {
  const limit = typeof args.first === 'number' && args.first > 0 ? args.first : labels.length;
  const start = typeof args.after === 'string' && args.after !== '' ? Number(args.after) : 0;
  const offset = Number.isSafeInteger(start) && start > 0 ? start : 0;
  const slice = labels.slice(offset, offset + limit);
  return {
    __typename: 'LabelConnection',
    totalCount: labels.length,
    nodes: slice.map((label) => labelOf(label, host, repoRef)),
    pageInfo: {
      __typename: 'PageInfo',
      hasNextPage: offset + slice.length < labels.length,
      endCursor: offset + slice.length < labels.length ? String(offset + slice.length) : null,
    },
  };
}

/** A label of the canonical model, as a GraphQL `Label`. */
function labelOf(
  label: Label,
  host: string,
  repoRef: string,
): {
  __typename: 'Label';
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  isDefault: boolean;
  url: string | null;
} {
  return {
    __typename: 'Label',
    id: encodeNodeId({
      kind: 'label',
      host,
      owner: ownerOf(repoRef),
      repo: repoNameOf(repoRef),
      ...(label.id !== null && label.id !== undefined ? { id: label.id } : {}),
    }),
    name: label.name,
    color: label.color,
    description: label.description,
    isDefault: label.default,
    url: null,
  };
}

/** A milestone of the canonical model, as a GraphQL `Milestone`. */
function milestoneOf(
  milestone: MilestoneRef | null,
  host: string,
  repoRef: string,
): {
  __typename: 'Milestone';
  id: string;
  number: number | null;
  title: string;
  description: string | null;
  state: string;
  dueOn: string | null;
} | null {
  if (milestone === null) return null;
  return {
    __typename: 'Milestone',
    id: encodeNodeId({
      kind: 'milestone',
      host,
      owner: ownerOf(repoRef),
      repo: repoNameOf(repoRef),
      ...(milestone.id !== null && milestone.id !== undefined ? { id: milestone.id } : {}),
    }),
    number: numericIdOf(milestone.id),
    title: milestone.title,
    description: milestone.description,
    state: upperEnum(milestone.state),
    dueOn: milestone.dueOn === null ? null : `${milestone.dueOn}T00:00:00Z`,
  };
}

/** A comment list, as a GraphQL `IssueCommentConnection` — the ids stay synthetic. */
function commentOf(
  comment: Comment,
  host: string,
  repoRef: string,
): {
  __typename: 'IssueComment';
  id: string;
  body: string;
  author: unknown;
  createdAt: string;
  updatedAt: string | null;
  url: string | null;
  replyTo: null;
} {
  return {
    __typename: 'IssueComment',
    id: encodeNodeId({
      kind: 'comment',
      host,
      owner: ownerOf(repoRef),
      repo: repoNameOf(repoRef),
      ...(comment.id !== null && comment.id !== undefined ? { id: comment.id } : {}),
    }),
    body: comment.body,
    author: userOf(comment.author),
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    url: comment.url,
    replyTo: null,
  };
}

/**
 * The destructive-operation gate inside the facade — chapter 11 C7.
 *
 * The message mirrors `/v1`'s gate (`destructive-policy.ts`): the same
 * `X-GitRemote-Allow-Destructive` header is the only way through, because `gh` has no flag
 * equivalent.
 */
function gateDestructive(operation: string, context: CompatGraphqlContext): void {
  if (!context.allowDestructive) {
    throw destructiveGateError(operation, context.remote);
  }
}

/** An issue of the canonical model, as a GraphQL `Issue`. */
function issueOf(issue: Issue, context: CompatGraphqlContext): Record<string, unknown> {
  const repoRef = issue.repo.uid;
  const host = issue.host;
  const nodePayload: CompatNodeIdPayload = {
    kind: 'issue',
    host,
    owner: ownerOf(repoRef),
    repo: repoNameOf(repoRef),
    number: issue.number,
  };
  return {
    __typename: 'Issue',
    id: encodeNodeId(nodePayload),
    number: issue.number,
    title: issue.title,
    body: issue.body,
    state: upperEnum(issue.state),
    stateReason: issue.stateReason === undefined ? null : upperEnum(issue.stateReason),
    author: userOf(issue.author),
    assignees: {
      __typename: 'ActorConnection',
      totalCount: issue.assignees.length,
      nodes: issue.assignees
        .map((actor) => userOf(actor))
        .filter((user): user is NonNullable<typeof user> => user !== null),
    },
    labels: (args: { first?: number | null; after?: string | null }) =>
      labelConnectionOf(issue.labels, args, host, repoRef),
    milestone: milestoneOf(issue.milestone, host, repoRef),
    comments: async (args: { first?: number | null; last?: number | null }) => {
      // The facade serves comments from the Provider on demand (chapter 11 C9); `gh` reads the
      // recent ones with `last: N`, which maps onto the Provider's `limit`.
      const limit =
        typeof args.first === 'number' && args.first > 0
          ? args.first
          : typeof args.last === 'number' && args.last > 0
            ? args.last
            : undefined;
      const page = await context.provider.comments.list(
        repoRef,
        { kind: 'issue', number: issue.number },
        limit === undefined ? undefined : { limit },
      );
      return {
        __typename: 'IssueCommentConnection',
        totalCount: issue.commentsCount ?? page.items.length,
        nodes: page.items.map((comment) => commentOf(comment, host, repoRef)),
        pageInfo: pageInfoOf(page),
      };
    },
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    closedAt: issue.closedAt ?? null,
    url: issue.url,
  };
}

/** A pull request of the canonical model, as a GraphQL `PullRequest`. */
function pullRequestOf(
  pullRequest: PullRequest,
  context: CompatGraphqlContext,
): Record<string, unknown> {
  const repoRef = pullRequest.repo.uid;
  const host = pullRequest.host;
  return {
    __typename: 'PullRequest',
    id: encodeNodeId({
      kind: 'pull_request',
      host,
      owner: ownerOf(repoRef),
      repo: repoNameOf(repoRef),
      number: pullRequest.number,
    }),
    number: pullRequest.number,
    title: pullRequest.title,
    body: pullRequest.body,
    state: upperEnum(pullRequest.state),
    isDraft: pullRequest.isDraft,
    author: userOf(pullRequest.author),
    assignees: {
      __typename: 'ActorConnection',
      totalCount: pullRequest.assignees.length,
      nodes: pullRequest.assignees
        .map((actor) => userOf(actor))
        .filter((user): user is NonNullable<typeof user> => user !== null),
    },
    labels: (args: { first?: number | null; after?: string | null }) =>
      labelConnectionOf(pullRequest.labels, args, host, repoRef),
    milestone: milestoneOf(pullRequest.milestone, host, repoRef),
    comments: async (args: { first?: number | null; last?: number | null }) => {
      const limit =
        typeof args.first === 'number' && args.first > 0
          ? args.first
          : typeof args.last === 'number' && args.last > 0
            ? args.last
            : undefined;
      const page = await context.provider.comments.list(
        repoRef,
        { kind: 'pull_request', number: pullRequest.number },
        limit === undefined ? undefined : { limit },
      );
      return {
        __typename: 'IssueCommentConnection',
        totalCount: pullRequest.commentsCount ?? page.items.length,
        nodes: page.items.map((comment) => commentOf(comment, host, repoRef)),
        pageInfo: pageInfoOf(page),
      };
    },
    createdAt: pullRequest.createdAt,
    updatedAt: pullRequest.updatedAt,
    closedAt: pullRequest.closedAt ?? null,
    mergedAt: pullRequest.mergedAt ?? null,
    url: pullRequest.url,
    baseRefName: pullRequest.targetRef,
    headRefName: pullRequest.sourceRef,
    baseRefOid: pullRequest.targetSha,
    headRefOid: pullRequest.sourceSha,
    baseRepository: pullRequest.sourceRepo === null ? null : baseRepositoryOf(pullRequest),
    mergeable: 'MERGEABLE',
    mergeStateStatus: pullRequest.state === 'merged' ? 'MERGED' : 'CLEAN',
    commits: () => ({
      __typename: 'PullRequestCommitConnection',
      totalCount: pullRequest.sourceSha === null ? 0 : 1,
      nodes:
        pullRequest.sourceSha === null
          ? []
          : [
              {
                __typename: 'PullRequestCommit',
                commit: { __typename: 'Commit', oid: pullRequest.sourceSha },
              },
            ],
      pageInfo: { __typename: 'PageInfo', hasNextPage: false, endCursor: null },
    }),
    mergedBy: userOf(pullRequest.mergedBy),
    viewerMergeHeadlineText:
      pullRequest.state === 'merged'
        ? null
        : `Merge pull request #${pullRequest.number} from ${headLabelOf(pullRequest)}`,
    viewerMergeBodyText: pullRequest.body ?? '',
  };
}

/** The `owner/branch` label of a pull request's head, as GitHub renders it in merge messages. */
function headLabelOf(pullRequest: PullRequest): string {
  if (pullRequest.sourceRepo !== null)
    return `${pullRequest.sourceRepo.uid}/${pullRequest.sourceRef}`;
  return pullRequest.sourceRef;
}

/** The head repository of a pull request, as a GraphQL `Repository` stub. */
function baseRepositoryOf(pullRequest: PullRequest): Record<string, unknown> | null {
  const source = pullRequest.sourceRepo;
  if (source === null) return null;
  return {
    __typename: 'Repository',
    id: encodeNodeId({
      kind: 'repository',
      host: source.host,
      owner: ownerOf(source.fullName),
      repo: nameOf(source.fullName),
      ...(source.id !== null && source.id !== undefined ? { id: source.id } : {}),
    }),
    name: nameOf(source.fullName),
    nameWithOwner: source.fullName,
    owner: userOf({ login: ownerOf(source.fullName), name: null, url: null, avatarUrl: null }),
  };
}

/** A repository of the canonical model, as a GraphQL `Repository` with live resolvers. */
function repositoryOf(repo: Repo, context: CompatGraphqlContext): Record<string, unknown> {
  const repoRef = repoRefOf(repo);
  return {
    __typename: 'Repository',
    id: repositoryNodeId(repo),
    databaseId: numericIdOf(repo.id),
    name: repo.name,
    nameWithOwner: repo.fullName,
    owner: userOf(repo.owner),
    description: repo.description,
    url: repo.url,
    // The canonical model has no "issues disabled" state; the facade reports the repository as
    // issue-enabled (documented deviation, see the slice report).
    hasIssuesEnabled: true,
    isFork: repo.isFork,
    defaultBranchRef:
      repo.defaultBranch === null ? null : { __typename: 'Ref', name: repo.defaultBranch },
    labels: async (args: { first?: number | null; after?: string | null }) => {
      const page = await context.provider.labels.list(repoRef, {
        ...(typeof args.first === 'number' && args.first > 0 ? { limit: args.first } : {}),
        ...(typeof args.after === 'string' && args.after !== '' ? { cursor: args.after } : {}),
      });
      return {
        __typename: 'LabelConnection',
        totalCount: page.items.length,
        nodes: page.items.map((label) => labelOf(label, repo.host, repoRef)),
        pageInfo: pageInfoOf(page),
      };
    },
    issue: async (args: { number: number }) =>
      issueOf(await context.provider.issues.get(repoRef, args.number), context),
    pullRequest: async (args: { number: number }) =>
      pullRequestOf(await context.provider.pullRequests.get(repoRef, args.number), context),
    issueOrPullRequest: async (args: { number: number }) => {
      try {
        return issueOf(await context.provider.issues.get(repoRef, args.number), context);
      } catch (error) {
        if (!isBridgeError(error) || error.code !== 'not_found') throw error;
        return pullRequestOf(
          await context.provider.pullRequests.get(repoRef, args.number),
          context,
        );
      }
    },
    pullRequests: async (args: {
      states?: readonly string[] | null;
      labels?: readonly string[] | null;
      headRefName?: string | null;
      baseRefName?: string | null;
      first?: number | null;
      after?: string | null;
      orderBy?: { field?: string | null; direction?: string | null } | null;
    }) => pullRequestConnectionOf(context, repoRef, args),
  };
}

/** The `pullRequests` connection — the `gh pr list` path (chapter 11 §2). */
async function pullRequestConnectionOf(
  context: CompatGraphqlContext,
  repoRef: string,
  args: {
    states?: readonly string[] | null;
    labels?: readonly string[] | null;
    headRefName?: string | null;
    baseRefName?: string | null;
    first?: number | null;
    after?: string | null;
    orderBy?: { field?: string | null; direction?: string | null } | null;
  },
): Promise<Record<string, unknown>> {
  const options: PullRequestListOptions = {};
  const states = args.states === undefined || args.states === null ? [] : args.states;
  const lowerStates = states.map((state) => state.toLowerCase());
  const state = lowerStates.length === 1 ? lowerStates[0] : undefined;
  if (state !== undefined && state !== 'all') {
    options.state = state as 'open' | 'closed' | 'merged' | 'all';
  }
  if (args.labels !== undefined && args.labels !== null && args.labels.length > 0) {
    options.labels = [...args.labels];
  }
  if (args.headRefName !== undefined && args.headRefName !== null && args.headRefName !== '') {
    options.head = args.headRefName;
  }
  if (args.baseRefName !== undefined && args.baseRefName !== null && args.baseRefName !== '') {
    options.base = args.baseRefName;
  }
  if (typeof args.first === 'number' && args.first > 0) options.limit = args.first;
  if (typeof args.after === 'string' && args.after !== '') options.cursor = args.after;
  if (args.orderBy !== undefined && args.orderBy !== null) {
    const field = args.orderBy.field ?? 'CREATED_AT';
    const direction = args.orderBy.direction ?? 'DESC';
    options.order = {
      field: field === 'UPDATED_AT' ? 'updated' : 'created',
      ...(direction === 'ASC' ? { direction: 'asc' as const } : { direction: 'desc' as const }),
    };
  }
  const page = await context.provider.pullRequests.list(repoRef, options);
  return {
    __typename: 'PullRequestConnection',
    totalCount: page.items.length,
    nodes: page.items.map((pullRequest) => pullRequestOf(pullRequest, context)),
    pageInfo: pageInfoOf(page),
  };
}

/** The `search` root field — the `gh pr list --search` path (chapter 11 §2). */
async function searchOf(
  context: CompatGraphqlContext,
  args: { query: string; first?: number | null; after?: string | null },
): Promise<Record<string, unknown>> {
  // `gh pr list --search <terms>` sends its flags as a GitHub search query string. Parse the
  // tokens the in-scope commands produce; anything else (issues, repositories, users) is out of
  // scope (chapter 11 §2) and answers an empty connection like an unknown endpoint.
  const tokens = args.query.split(/\s+/).filter((token) => token.length > 0);
  let isPr = false;
  let repoRef: string | undefined;
  const options: PullRequestListOptions = {};
  for (const token of tokens) {
    const [key, ...rest] = token.split(':');
    const value = rest.join(':');
    switch (key) {
      case 'is':
      case 'type':
        if (value === 'pr' || value === 'pull-request') isPr = true;
        break;
      case 'repo':
        if (value !== '') repoRef = value;
        break;
      case 'state':
        if (value === 'open' || value === 'closed' || value === 'merged') options.state = value;
        break;
      case 'author':
        if (value !== '') options.author = value;
        break;
      case 'label':
        if (value !== '') {
          options.labels = options.labels === undefined ? [value] : [...options.labels, value];
        }
        break;
      case 'base':
        if (value !== '') options.base = value;
        break;
      case 'head':
        if (value !== '') options.head = value;
        break;
      case 'draft':
        options.draft = value === 'true';
        break;
      default:
        break;
    }
  }
  if (typeof args.first === 'number' && args.first > 0) options.limit = args.first;
  if (typeof args.after === 'string' && args.after !== '') options.cursor = args.after;
  if (!isPr || repoRef === undefined) {
    return {
      __typename: 'SearchResultItemConnection',
      issueCount: 0,
      nodes: [],
      pageInfo: { __typename: 'PageInfo', hasNextPage: false, endCursor: null },
    };
  }
  const page = await context.provider.pullRequests.list(repoRef, options);
  return {
    __typename: 'SearchResultItemConnection',
    issueCount: page.items.length,
    nodes: page.items.map((pullRequest) => pullRequestOf(pullRequest, context)),
    pageInfo: pageInfoOf(page),
  };
}

/** The node payload of a decoded id that must reference a numbered item. */
function itemPayloadOf(
  payload: CompatNodeIdPayload,
  expected: readonly string[],
  context: CompatGraphqlContext,
): CompatNodeIdPayload & { readonly number: number } {
  if (!expected.includes(payload.kind) || payload.number === undefined) {
    throw new CapabilityUnsupportedError(
      `global id does not reference a ${expected.join(' or ')}`,
      { host: context.remote.host, capability: 'node-id', reason: 'unsupported', scope: 'host' },
    );
  }
  return { ...payload, number: payload.number };
}

/** The root resolvers of the facade — Query and Mutation (chapter 11 §2). */
function rootValueOf(context: CompatGraphqlContext): Record<string, unknown> {
  return {
    viewer: () => {
      // The presented token is never validated (chapter 11 C6); the facade has no notion of a
      // caller identity, so `viewer` is the bridge itself.
      return { __typename: 'User', login: 'grb', name: null, url: null, avatarUrl: null };
    },
    repository: async (args: { owner: string; name: string }) => {
      const repo = await context.provider.repos.get(`${args.owner}/${args.name}`);
      return repositoryOf(repo, context);
    },
    node: async (args: { id: string }) => {
      const payload = decodeNodeId(args.id);
      switch (payload.kind) {
        case 'repository':
          return repositoryOf(
            await context.provider.repos.get(`${payload.owner}/${payload.repo}`),
            context,
          );
        case 'issue': {
          const payload = itemPayloadOf(decodeNodeId(args.id), ['issue'], context);
          return issueOf(
            await context.provider.issues.get(`${payload.owner}/${payload.repo}`, payload.number),
            context,
          );
        }
        case 'pull_request': {
          const payload = itemPayloadOf(decodeNodeId(args.id), ['pull_request'], context);
          return pullRequestOf(
            await context.provider.pullRequests.get(
              `${payload.owner}/${payload.repo}`,
              payload.number,
            ),
            context,
          );
        }
        default:
          // comment, label, milestone, user nodes are not resolvable through `node` (chapter 11 §2).
          throw new CapabilityUnsupportedError(`node kind '${payload.kind}' is not addressable`, {
            host: context.remote.host,
            capability: 'node-id',
            reason: 'unsupported',
            scope: 'host',
          });
      }
    },
    search: async (args: { query: string; first?: number | null; after?: string | null }) =>
      searchOf(context, args),
    addComment: async (args: {
      input: { subjectId: string; body: string; clientMutationId?: string | null };
    }) => {
      const payload = itemPayloadOf(
        decodeNodeId(args.input.subjectId),
        ['issue', 'pull_request'],
        context,
      );
      const repoRef = `${payload.owner}/${payload.repo}`;
      const comment = await context.provider.comments.create(
        repoRef,
        {
          kind: payload.kind === 'pull_request' ? 'pull_request' : 'issue',
          number: payload.number,
        },
        { body: args.input.body },
      );
      return {
        __typename: 'AddCommentPayload',
        clientMutationId: args.input.clientMutationId ?? null,
        comment: commentOf(comment, payload.host, repoRef),
      };
    },
    closeIssue: async (args: {
      input: { issueId: string; stateReason?: string | null; clientMutationId?: string | null };
    }) => {
      const payload = itemPayloadOf(decodeNodeId(args.input.issueId), ['issue'], context);
      const repoRef = `${payload.owner}/${payload.repo}`;
      gateDestructive('issues.close', context);
      await context.provider.issues.close(
        repoRef,
        payload.number,
        args.input.stateReason === undefined || args.input.stateReason === null
          ? undefined
          : (args.input.stateReason.toLowerCase() as 'completed' | 'not_planned' | 'reopened'),
      );
      const issue = await context.provider.issues.get(repoRef, payload.number);
      return {
        __typename: 'CloseIssuePayload',
        clientMutationId: args.input.clientMutationId ?? null,
        issue: issueOf(issue, context),
      };
    },
    createIssue: async (args: {
      input: {
        repositoryId: string;
        title: string;
        body?: string | null;
        assigneeIds?: readonly string[] | null;
        labelIds?: readonly string[] | null;
        milestoneId?: string | null;
        clientMutationId?: string | null;
      };
    }) => {
      const payload = decodeNodeId(args.input.repositoryId);
      if (payload.kind !== 'repository') {
        throw new CapabilityUnsupportedError('repositoryId does not reference a repository', {
          host: context.remote.host,
          capability: 'node-id',
          reason: 'unsupported',
          scope: 'host',
        });
      }
      const repoRef = `${payload.owner}/${payload.repo}`;
      const issue = await context.provider.issues.create(repoRef, {
        title: args.input.title,
        ...(args.input.body === undefined || args.input.body === null
          ? {}
          : { body: args.input.body }),
        ...(args.input.assigneeIds === undefined || args.input.assigneeIds === null
          ? {}
          : {
              assignees: args.input.assigneeIds.map((id) => {
                const decoded = decodeNodeId(id);
                return decoded.id === undefined
                  ? { id: String(decoded.number ?? '') }
                  : { id: decoded.id };
              }),
            }),
        ...(args.input.labelIds === undefined || args.input.labelIds === null
          ? {}
          : { labels: args.input.labelIds.map((id) => decodeNodeId(id).id ?? '') }),
        ...(args.input.milestoneId === undefined || args.input.milestoneId === null
          ? {}
          : { milestone: { id: decodeNodeId(args.input.milestoneId).id ?? '' } }),
      });
      return {
        __typename: 'CreateIssuePayload',
        clientMutationId: args.input.clientMutationId ?? null,
        issue: issueOf(issue, context),
      };
    },
    mergePullRequest: async (args: {
      input: {
        pullRequestId: string;
        mergeMethod?: string | null;
        commitHeadline?: string | null;
        commitBody?: string | null;
        clientMutationId?: string | null;
      };
    }) => {
      const payload = itemPayloadOf(
        decodeNodeId(args.input.pullRequestId),
        ['pull_request'],
        context,
      );
      const repoRef = `${payload.owner}/${payload.repo}`;
      gateDestructive('pullRequests.merge', context);
      const parts: string[] = [];
      if (args.input.commitHeadline !== undefined && args.input.commitHeadline !== null) {
        parts.push(args.input.commitHeadline);
      }
      if (args.input.commitBody !== undefined && args.input.commitBody !== null) {
        parts.push(args.input.commitBody);
      }
      await context.provider.pullRequests.merge(repoRef, payload.number, {
        ...(parts.length > 0 ? { commitMessage: parts.join('\n\n') } : {}),
        ...(args.input.mergeMethod === undefined || args.input.mergeMethod === null
          ? {}
          : { method: args.input.mergeMethod.toLowerCase() as 'merge' | 'rebase' | 'squash' }),
      });
      const merged = await context.provider.pullRequests.get(repoRef, payload.number);
      return {
        __typename: 'MergePullRequestPayload',
        clientMutationId: args.input.clientMutationId ?? null,
        pullRequest: pullRequestOf(merged, context),
      };
    },
  };
}

/** Format one graphql-js error as the facade's wire shape (chapter 11 §6). */
function formatCompatError(error: GraphQLError): CompatGraphqlError {
  const formatted: {
    message: string;
    locations?: { line: number; column: number }[];
    path?: (string | number)[];
    type?: string;
  } = { message: error.message };
  if (error.locations !== undefined) {
    formatted.locations = error.locations.map((location) => ({
      line: location.line,
      column: location.column,
    }));
  }
  if (error.path !== undefined) formatted.path = [...error.path];
  const original = error.originalError;
  if (isBridgeError(original)) formatted.type = graphqlErrorTypeOf(original.code);
  return formatted;
}

/** Execute one facade GraphQL request — chapter 11 §1 (C2). */
export async function executeCompatGraphql(options: {
  source: string;
  variables?: Record<string, unknown> | null;
  operationName?: string | null;
  context: CompatGraphqlContext;
}): Promise<CompatGraphqlResult> {
  const result = await graphql({
    schema,
    source: options.source,
    rootValue: rootValueOf(options.context),
    contextValue: options.context,
    variableValues: options.variables ?? undefined,
    operationName: options.operationName ?? undefined,
  });
  if (result.errors === undefined || result.errors.length === 0) {
    return { data: result.data ?? null };
  }
  return { data: result.data ?? null, errors: result.errors.map(formatCompatError) };
}
