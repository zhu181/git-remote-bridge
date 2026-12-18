/**
 * The compatibility facade — spec chapter 11.
 *
 * Hermetic, in-process tests: the server runs on an ephemeral loopback port and the host API is
 * answered by the recorded-fixture stub (no network, no TLS, no port 443). The query documents
 * are the ones `gh` 2.105.0 sends — see `compat-queries.ts`.
 */

import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { after, before, test } from 'node:test';

import type { BridgeConfig } from '@git-remote-bridge/core';

import {
  ISSUE_CLOSE_MUTATION,
  ISSUE_COMMENT_MUTATION,
  ISSUE_CREATE_MUTATION,
  ISSUE_LIST_QUERY,
  ISSUE_NODE_ID_QUERY,
  ISSUE_STATUS_QUERY,
  LABEL_LIST_QUERY,
  PR_CREATE_MUTATION,
  PR_LIST_JSON_QUERY,
  PR_LIST_QUERY,
  PR_MERGE_MUTATION,
  PR_MERGE_TEXT_QUERY,
  PR_VIEW_QUERY,
  REPO_VIEW_JSON_QUERY,
  REPO_VIEW_QUERY,
} from './compat-queries.js';
import {
  installRecordedFetch,
  loadFixtures,
  type RecordedExchange,
  type RecordedFetch,
  type RecordedFixture,
} from './support/recorded-fetch.js';
import { startTestServer, TEST_TOKEN, testConfig, type TestServer } from './support/harness.js';
import { encodeNodeId, decodeNodeId } from '../src/compat/node-ids.js';
import { GRB_TEST_SUFFIX, selectCompatRemoteName } from '../src/compat/host-selection.js';

/* -------------------------------------------------------------------------- */
/* harness                                                                     */
/* -------------------------------------------------------------------------- */

/** The corpus fixtures that answer the host API of the GraphQL and REST tests. */
const CORPUS_FIXTURES = loadFixtures(
  'github-repos',
  'github-pulls',
  'github-issues',
  'github-comments',
  'github-labels',
);

/** The recorded exchanges that let the tests exercise the host error mapping. */
const ERROR_FIXTURES: RecordedFixture[] = [
  {
    version: 1,
    host: 'github',
    scenario: 'compat-error-mapping',
    exchanges: [
      {
        method: 'GET',
        path: '/repos/missing/demo',
        status: 404,
        body: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' },
      },
      {
        method: 'GET',
        path: '/repos/forbidden/demo',
        status: 403,
        body: { message: 'Forbidden' },
      },
      {
        method: 'GET',
        path: '/repos/broken/demo',
        status: 422,
        body: { message: 'Validation Failed', errors: [] },
      },
      {
        // The host stamps its own request id on the failure — the facade must ride it in the
        // REST body as `request_id` (chapter 11 §6), not its own.
        method: 'POST',
        path: '/repos/broken/demo/labels',
        status: 422,
        headers: { 'X-GitHub-Request-Id': 'host-req-123' },
        body: { message: 'Validation Failed', errors: [] },
      },
    ] as RecordedExchange[],
  },
];

let server: TestServer;
let recorded: RecordedFetch;

before(async () => {
  recorded = installRecordedFetch([...CORPUS_FIXTURES, ...ERROR_FIXTURES]);
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

/* -------------------------------------------------------------------------- */
/* helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** The synthetic global node id of issue #3 in octo/demo (chapter 11 §5). */
const ISSUE_3_ID = encodeNodeId({
  kind: 'issue',
  host: 'github',
  owner: 'octo',
  repo: 'demo',
  number: 3,
});

/** The synthetic global node id of pull request #7 in octo/demo (chapter 11 §5). */
const PR_7_ID = encodeNodeId({
  kind: 'pull_request',
  host: 'github',
  owner: 'octo',
  repo: 'demo',
  number: 7,
});

/** The synthetic global node id of the octo/demo repository (chapter 11 §5). */
const REPO_ID = encodeNodeId({
  kind: 'repository',
  host: 'github',
  owner: 'octo',
  repo: 'demo',
  id: '1296269',
});

/** The wire shape of the facade's GraphQL envelope. */
interface GraphqlResponse {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; type?: string; path?: (string | number)[] }>;
}

/** Run one GraphQL document against the facade. */
async function graphql(
  source: string,
  variables?: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<GraphqlResponse> {
  const response = await server.request('POST', '/api/graphql', {
    body: { query: source, ...(variables === undefined ? {} : { variables }) },
    ...(headers === undefined ? {} : { headers }),
  });
  assert.equal(response.status, 200);
  return response.json() as GraphqlResponse;
}

/** Run one GraphQL document through a raw socket request carrying a custom Host header. */
function graphqlWithHost(
  path: string,
  host: string,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const payload = JSON.stringify({
    query: ISSUE_NODE_ID_QUERY,
    variables: { owner: 'octo', name: 'demo', number: 3 },
  });
  return rawRequest(path, host, payload, extraHeaders);
}

/** A raw socket request — for cases the in-process client cannot express (bad URLs, hosts). */
function rawRequest(
  path: string,
  host: string,
  payload: string,
  extraHeaders: Record<string, string> = {},
  token: string | null = TEST_TOKEN,
): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: server.server.port,
        path,
        method: 'POST',
        headers: {
          Host: host,
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (typeof value === 'string') headers[name] = value;
          }
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers,
          });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

/* -------------------------------------------------------------------------- */
/* gh pr list / pr view — the queries of chapter 11 §2                          */
/* -------------------------------------------------------------------------- */

test('gh pr list: PullRequestSearch answers the connection gh renders (spec 11 §2)', async () => {
  const result = await graphql(PR_LIST_QUERY, {
    q: 'repo:octo/demo state:open is:pr',
    type: 'ISSUE',
    limit: 30,
  });

  assert.equal(result.errors, undefined);
  const search = result.data?.['search'] as Record<string, unknown>;
  assert.equal(search['issueCount'], 2);
  const nodes = search['nodes'] as Array<Record<string, unknown>>;
  assert.equal(nodes.length, 2);
  const first = nodes[0] as Record<string, unknown>;
  // The verbatim `gh pr list` fragment does not select `id` — gh works off the wire fields.
  assert.equal(first['number'], 7);
  assert.equal(first['title'], 'Add the server');
  assert.equal(first['state'], 'OPEN');
  assert.equal(first['isDraft'], false);
  assert.equal(first['headRefName'], 'feature');
  assert.equal(first['isCrossRepository'], false);
  const headRepositoryOwner = first['headRepositoryOwner'] as Record<string, unknown>;
  assert.equal(headRepositoryOwner['login'], 'octo');
  assert.ok(typeof first['createdAt'] === 'string');
  const pageInfo = search['pageInfo'] as Record<string, unknown>;
  assert.equal(typeof pageInfo['hasNextPage'], 'boolean');
});

test('gh pr list --json: the representative expansion of the same wrapper (spec 11 §2)', async () => {
  const result = await graphql(PR_LIST_JSON_QUERY, {
    q: 'repo:octo/demo state:open is:pr',
    type: 'ISSUE',
    limit: 30,
  });

  assert.equal(result.errors, undefined);
  const nodes = (result.data?.['search'] as Record<string, unknown>)['nodes'] as Array<
    Record<string, unknown>
  >;
  const first = nodes[0] as Record<string, unknown>;
  const author = first['author'] as Record<string, unknown>;
  assert.equal(author['login'], 'alice');
  const assignees = first['assignees'] as Record<string, unknown>;
  assert.equal(assignees['totalCount'], 0);
  const reviews = first['reviews'] as Record<string, unknown>;
  assert.equal(reviews['totalCount'], 0);
  const reviewRequests = first['reviewRequests'] as Record<string, unknown>;
  assert.equal((reviewRequests['nodes'] as unknown[]).length, 0);
  const headRepository = first['headRepository'] as Record<string, unknown>;
  assert.equal(headRepository['nameWithOwner'], 'octo/demo');
  const milestone = first['milestone'] as Record<string, unknown>;
  assert.equal(milestone['title'], 'v1');
});

test('gh pr view: PullRequestView answers the pull request gh renders (spec 11 §2)', async () => {
  const result = await graphql(PR_VIEW_QUERY, {
    q: 'repo:octo/demo is:pr',
    type: 'ISSUE',
    limit: 30,
  });

  assert.equal(result.errors, undefined);
  const nodes = (result.data?.['search'] as Record<string, unknown>)['nodes'] as Array<
    Record<string, unknown>
  >;
  const pullRequest = nodes[0] as Record<string, unknown>;
  assert.equal(pullRequest['number'], 7);
  assert.equal(pullRequest['title'], 'Add the server');
  assert.equal(pullRequest['state'], 'OPEN');
  assert.equal(pullRequest['body'], 'The body of the pull request');
  const author = pullRequest['author'] as Record<string, unknown>;
  assert.equal(author['login'], 'alice');
  assert.equal(pullRequest['autoMergeRequest'], null);
  assert.equal(pullRequest['maintainerCanModify'], false);
  assert.equal(pullRequest['mergeable'], 'MERGEABLE');
  assert.equal(pullRequest['additions'], null);
  const commits = pullRequest['commits'] as Record<string, unknown>;
  assert.equal(commits['totalCount'], 1);
  assert.equal(pullRequest['baseRefName'], 'main');
  assert.equal(pullRequest['headRefName'], 'feature');
  const headRepositoryOwner = pullRequest['headRepositoryOwner'] as Record<string, unknown>;
  assert.equal(headRepositoryOwner['login'], 'octo');
  const headRepository = pullRequest['headRepository'] as Record<string, unknown>;
  assert.equal(headRepository['nameWithOwner'], 'octo/demo');
  assert.equal(pullRequest['isCrossRepository'], false);
  const reviewRequests = pullRequest['reviewRequests'] as Record<string, unknown>;
  assert.equal((reviewRequests['nodes'] as unknown[]).length, 0);
  const reviews = pullRequest['reviews'] as Record<string, unknown>;
  assert.equal(reviews['totalCount'], 0);
  const labels = pullRequest['labels'] as Record<string, unknown>;
  assert.deepEqual(
    (labels['nodes'] as Array<Record<string, unknown>>).map((label) => label['name']),
    ['enhancement'],
  );
  const projectCards = pullRequest['projectCards'] as Record<string, unknown>;
  assert.equal(projectCards['totalCount'], 0);
  const projectItems = pullRequest['projectItems'] as Record<string, unknown>;
  assert.equal(projectItems['totalCount'], 0);
  const milestone = pullRequest['milestone'] as Record<string, unknown> | null;
  assert.equal(milestone?.['title'], 'v1');
  const comments = pullRequest['comments'] as Record<string, unknown>;
  assert.equal(comments['totalCount'], 0);
  assert.deepEqual(pullRequest['reactionGroups'], []);
  const statusCheckRollup = pullRequest['statusCheckRollup'] as Record<string, unknown>;
  const commitNodes = statusCheckRollup['nodes'] as Array<Record<string, unknown>>;
  const commit = (commitNodes[0]?.['commit'] as Record<string, unknown>) ?? {};
  assert.equal(commit['statusCheckRollup'], null);
});

test('gh pr merge: the merge-text lookup answers the headline gh shows (spec 11 §2)', async () => {
  const result = await graphql(PR_MERGE_TEXT_QUERY, { prID: PR_7_ID, method: 'MERGE' });
  assert.equal(result.errors, undefined);
  const node = result.data?.['node'] as Record<string, unknown>;
  assert.equal(node['__typename'], 'PullRequest');
  assert.equal(node['viewerMergeHeadlineText'], 'Merge pull request #7 from octo/feature');
  assert.equal(node['viewerMergeBodyText'], 'The body of the pull request');
});

/* -------------------------------------------------------------------------- */
/* gh issue status / comment / create / close                                   */
/* -------------------------------------------------------------------------- */

test('gh issue status: IssueStatus answers the three filtered connections gh renders (spec 11 §2)', async () => {
  const result = await graphql(ISSUE_STATUS_QUERY, {
    owner: 'octo',
    repo: 'demo',
    viewer: 'alice',
    per_page: 10,
  });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  assert.equal(repository['hasIssuesEnabled'], true);

  const assigned = repository['assigned'] as Record<string, unknown>;
  const assignedNodes = assigned['nodes'] as Array<Record<string, unknown>>;
  assert.ok(assignedNodes.length > 0);
  const issue = assignedNodes[0] as Record<string, unknown>;
  assert.equal(issue['number'], 3);
  assert.equal(issue['title'], 'A bug');
  assert.equal(issue['state'], 'OPEN');
  assert.equal(issue['stateReason'], null);
  assert.equal(issue['issueType'], null);
  const author = issue['author'] as Record<string, unknown>;
  assert.equal(author['login'], 'alice');
  const labels = issue['labels'] as Record<string, unknown>;
  assert.deepEqual(
    (labels['nodes'] as Array<Record<string, unknown>>).map((label) => label['name']),
    ['bug'],
  );
  const subIssuesSummary = issue['subIssuesSummary'] as Record<string, unknown>;
  assert.deepEqual(subIssuesSummary, { total: 0, completed: 0, percentCompleted: 0 });
  const blockedBy = issue['blockedBy'] as Record<string, unknown>;
  assert.equal(blockedBy['totalCount'], 0);
  const comments = issue['comments'] as Record<string, unknown>;
  assert.ok(Number(comments['totalCount']) >= 1);
  // The fragment requests `repository { nameWithOwner }` only nested under parent/blockedBy
  // nodes — those resolve as faithful empties here, so nothing to assert at the top level.

  // `mentioned` is not populated by the Provider — it resolves to an empty connection, not an
  // error (a field gh reads but the bridge cannot answer stays null/empty, never fails).
  const mentioned = repository['mentioned'] as Record<string, unknown>;
  assert.equal(mentioned['totalCount'], 0);
  assert.equal((mentioned['nodes'] as unknown[]).length, 0);
});

test('gh issue comment: CommentCreate creates the comment through comments.create (spec 11 §2)', async () => {
  const result = await graphql(ISSUE_COMMENT_MUTATION, {
    input: { subjectId: ISSUE_3_ID, body: 'A new comment', clientMutationId: 'm1' },
  });

  assert.equal(result.errors, undefined);
  const payload = result.data?.['addComment'] as Record<string, unknown>;
  const commentEdge = payload['commentEdge'] as Record<string, unknown>;
  const comment = commentEdge['node'] as Record<string, unknown>;
  assert.ok(String(comment['url']).includes('/issues/3#issuecomment-'));
});

test('gh issue create: IssueNodeID resolves the node id, IssueCreate creates the issue (spec 11 §2)', async () => {
  const idResult = await graphql(ISSUE_NODE_ID_QUERY, {
    owner: 'octo',
    name: 'demo',
    number: 3,
  });
  const repository = idResult.data?.['repository'] as Record<string, unknown>;
  const lookedUp = repository['issue'] as Record<string, unknown>;
  assert.equal(lookedUp['id'], ISSUE_3_ID);

  const result = await graphql(ISSUE_CREATE_MUTATION, {
    input: {
      repositoryId: REPO_ID,
      title: 'A fresh issue',
      body: 'Reported through the server',
      clientMutationId: 'm2',
    },
  });
  assert.equal(result.errors, undefined);
  const payload = result.data?.['createIssue'] as Record<string, unknown>;
  const issue = payload['issue'] as Record<string, unknown>;
  assert.ok(String(issue['id']).startsWith('grb_'));
  assert.ok(String(issue['url']).includes('/issues/5'));
});

test('gh issue list: IssueList answers the connection gh renders (amendment 50)', async () => {
  const result = await graphql(ISSUE_LIST_QUERY, { owner: 'octo', repo: 'demo', limit: 2 });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  assert.equal(repository['hasIssuesEnabled'], true);
  const issues = repository['issues'] as Record<string, unknown>;
  assert.equal(issues['totalCount'], 2);
  const nodes = issues['nodes'] as Array<Record<string, unknown>>;
  assert.deepEqual(
    nodes.map((node) => node['number']),
    [3, 4],
  );
  assert.equal(nodes[0]?.['title'], 'A bug');
  assert.equal(nodes[0]?.['url'], 'https://github.com/octo/demo/issues/3');
  assert.equal(nodes[0]?.['state'], 'OPEN');
  assert.equal(nodes[0]?.['stateReason'], null);
  assert.equal(nodes[0]?.['updatedAt'], '2024-01-02T00:00:00Z');
  const labels = nodes[0]?.['labels'] as Record<string, unknown>;
  assert.equal(labels['totalCount'], 1);
  const label = (labels['nodes'] as Array<Record<string, unknown>>)[0];
  assert.equal(label?.['name'], 'bug');
  assert.equal(label?.['color'], 'd73a4a');
  assert.equal(label?.['description'], null);
  assert.ok(String(label?.['id']).startsWith('grb_'));
  const pageInfo = issues['pageInfo'] as Record<string, unknown>;
  assert.equal(pageInfo['hasNextPage'], true);
});

test('gh issue close: IssueClose is gated like the /v1 destructive operations (spec 11 §2, §1 C7)', async () => {
  const gated = await graphql(ISSUE_CLOSE_MUTATION, {
    input: { issueId: ISSUE_3_ID },
  });
  assert.ok(Array.isArray(gated.errors) && gated.errors.length > 0);
  assert.match(String(gated.errors[0]?.message), /X-GitRemote-Allow-Destructive/);
  assert.equal(gated.errors[0]?.type, 'UNPROCESSABLE');

  const allowed = await graphql(
    ISSUE_CLOSE_MUTATION,
    { input: { issueId: ISSUE_3_ID } },
    { 'X-GitRemote-Allow-Destructive': 'true' },
  );
  assert.equal(allowed.errors, undefined);
  const payload = allowed.data?.['closeIssue'] as Record<string, unknown>;
  const issue = payload['issue'] as Record<string, unknown>;
  assert.ok(String(issue['id']).startsWith('grb_'));
});

/* -------------------------------------------------------------------------- */
/* gh pr merge — the destructive mutation (chapter 11 §1 C7)                     */
/* -------------------------------------------------------------------------- */

test('gh pr merge: MergePullRequest is gated and echoes the client mutation id (spec 11 §1 C7)', async () => {
  const gated = await graphql(PR_MERGE_MUTATION, {
    input: { pullRequestId: PR_7_ID, mergeMethod: 'MERGE' },
  });
  assert.ok(Array.isArray(gated.errors) && gated.errors.length > 0);
  assert.match(String(gated.errors[0]?.message), /X-GitRemote-Allow-Destructive/);
  assert.equal(gated.errors[0]?.type, 'UNPROCESSABLE');

  const allowed = await graphql(
    PR_MERGE_MUTATION,
    {
      input: {
        pullRequestId: PR_7_ID,
        mergeMethod: 'MERGE',
        commitHeadline: 'Merge it',
        clientMutationId: 'm3',
      },
    },
    { 'X-GitRemote-Allow-Destructive': 'true' },
  );
  assert.equal(allowed.errors, undefined);
  // The document selects exactly `clientMutationId` — nothing else is on the wire.
  const payload = allowed.data?.['mergePullRequest'] as Record<string, unknown>;
  assert.equal(payload['clientMutationId'], 'm3');
  assert.equal(payload['pullRequest'], undefined);
});

/* -------------------------------------------------------------------------- */
/* gh pr create — the pull request mutation (amendment 50)                      */
/* -------------------------------------------------------------------------- */

test('gh pr create: PullRequestCreate opens the pull request (amendment 50)', async () => {
  const before = recorded.requests.length;
  const result = await graphql(PR_CREATE_MUTATION, {
    input: {
      repositoryId: REPO_ID,
      title: 'A fresh pull request',
      body: 'Opened through the server',
      headRefName: 'feature-x',
      baseRefName: 'main',
    },
  });

  assert.equal(result.errors, undefined);
  const payload = result.data?.['createPullRequest'] as Record<string, unknown>;
  const pullRequest = payload['pullRequest'] as Record<string, unknown>;
  assert.ok(String(pullRequest['id']).startsWith('grb_'));
  assert.equal(pullRequest['url'], 'https://github.com/octo/demo/pull/9');

  // The canonical input is written as the GitHub pull request body (chapter 04 §5).
  const calls = recorded.requests.slice(before);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.path, '/repos/octo/demo/pulls');
  assert.deepEqual(JSON.parse(String(calls[0]?.body)), {
    title: 'A fresh pull request',
    body: 'Opened through the server',
    head: 'feature-x',
    base: 'main',
  });
});

test('gh pr create: a repositoryId of the wrong node kind is NOT_FOUND (amendment 50)', async () => {
  const result = await graphql(PR_CREATE_MUTATION, {
    input: {
      repositoryId: ISSUE_3_ID,
      title: 'A fresh pull request',
      headRefName: 'feature-x',
    },
  });

  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
  assert.equal(result.errors[0]?.type, 'NOT_FOUND');
  assert.match(String(result.errors[0]?.message), /could not resolve to a node/);
});

/* -------------------------------------------------------------------------- */
/* gh label list — the label connection (chapter 11 §4, S14 scope)              */
/* -------------------------------------------------------------------------- */

test('gh label list: LabelList answers the connection gh renders (spec 11 §4)', async () => {
  const result = await graphql(LABEL_LIST_QUERY, { owner: 'octo', repo: 'demo', limit: 30 });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  const labels = repository['labels'] as Record<string, unknown>;
  assert.equal(labels['totalCount'], 2);
  const nodes = labels['nodes'] as Array<Record<string, unknown>>;
  assert.deepEqual(nodes, [
    { color: 'd73a4a', description: 'Something is not working', name: 'bug' },
    { color: 'a2eeef', description: 'A new feature', name: 'enhancement' },
  ]);
  const pageInfo = labels['pageInfo'] as Record<string, unknown>;
  assert.equal(pageInfo['hasNextPage'], false);
});

test('labels totalCount is the full collection size, not the page size (spec 11 §4)', async () => {
  const result = await graphql(`
    query {
      repository(owner: "octo", name: "demo") {
        labels(first: 1) {
          totalCount
          nodes {
            name
          }
          pageInfo {
            hasNextPage
          }
        }
      }
    }
  `);
  assert.equal(result.errors, undefined);
  const labels = ((result.data?.['repository'] as Record<string, unknown>)['labels'] ??
    null) as Record<string, unknown>;
  assert.equal(labels['totalCount'], 2);
  assert.equal((labels['nodes'] as unknown[]).length, 1);
  assert.equal((labels['pageInfo'] as Record<string, unknown>)['hasNextPage'], true);
});

/* -------------------------------------------------------------------------- */
/* node ids, error mapping, auth (chapter 11 §5, §6, C6)                        */
/* -------------------------------------------------------------------------- */

test('node(id:) resolves the synthetic global ids back to the node (spec 11 §5)', async () => {
  const result = await graphql(
    `
      query Node($id: ID!) {
        node(id: $id) {
          __typename
          ... on Issue {
            number
            title
          }
        }
      }
    `,
    { id: ISSUE_3_ID },
  );
  assert.equal(result.errors, undefined);
  const node = result.data?.['node'] as Record<string, unknown>;
  assert.equal(node['__typename'], 'Issue');
  assert.equal(node['number'], 3);
});

test('malformed ids and well-formed ids of the wrong kind are NOT_FOUND (spec 11 §5, §6, §8)', async () => {
  for (const bad of ['not-grb', 'grb_!!!']) {
    const result = await graphql(
      `
        query Node($id: ID!) {
          node(id: $id) {
            __typename
          }
        }
      `,
      { id: bad },
    );
    assert.ok(Array.isArray(result.errors), `expected errors for ${bad}`);
    assert.equal(result.errors[0]?.type, 'NOT_FOUND');
  }
  // A well-formed id of a kind the facade does not address through `node` is a lookup miss
  // too — chapter 11 §8: the unknown answers host-natively as NOT_FOUND, never a validation
  // or capability error.
  const labelId = encodeNodeId({
    kind: 'label',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    id: '5',
  });
  const wrongKind = await graphql(
    `
      query Node($id: ID!) {
        node(id: $id) {
          __typename
        }
      }
    `,
    { id: labelId },
  );
  assert.ok(Array.isArray(wrongKind.errors));
  assert.equal(wrongKind.errors[0]?.type, 'NOT_FOUND');

  // The encoded form round-trips through the decoder.
  assert.deepEqual(decodeNodeId(ISSUE_3_ID), {
    kind: 'issue',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    number: 3,
  });
});

test('unknown queries fail validation as host-native NOT_FOUND (spec 11 §8)', async () => {
  const unknownField = await graphql(`
    query {
      repository(owner: "octo", name: "demo") {
        nope
      }
    }
  `);
  assert.ok(Array.isArray(unknownField.errors));
  assert.equal(unknownField.errors[0]?.type, 'NOT_FOUND');

  const unknownType = await graphql(`
    query {
      repository(owner: "octo", name: "demo") {
        labels(first: 1) {
          nodes {
            nope
          }
        }
      }
    }
  `);
  assert.ok(Array.isArray(unknownType.errors));
  assert.equal(unknownType.errors[0]?.type, 'NOT_FOUND');

  const syntax = await graphql('query {');
  assert.ok(Array.isArray(syntax.errors));
  assert.equal(syntax.errors[0]?.type, 'NOT_FOUND');
});

test('host failures map onto the gh error types (spec 11 §6)', async () => {
  const notFound = await graphql(ISSUE_NODE_ID_QUERY, {
    owner: 'missing',
    name: 'demo',
    number: 3,
  });
  assert.equal(notFound.errors?.[0]?.type, 'NOT_FOUND');

  const forbidden = await graphql(ISSUE_NODE_ID_QUERY, {
    owner: 'forbidden',
    name: 'demo',
    number: 3,
  });
  assert.equal(forbidden.errors?.[0]?.type, 'FORBIDDEN');

  const unprocessable = await graphql(ISSUE_NODE_ID_QUERY, {
    owner: 'broken',
    name: 'demo',
    number: 3,
  });
  assert.equal(unprocessable.errors?.[0]?.type, 'UNPROCESSABLE');
});

test('the overlapping-enum-fields rule is relaxed and Repository fields gh needs exist (live gh 2.106)', async () => {
  // gh 2.106+'s IssueByNumber selects `state` under both inline fragments of `issueOrPullRequest`;
  // GitHub's production API relaxes the spec's overlapping-fields rule for enums, so the same
  // document must validate here instead of returning the conflict error (documented deviation).
  const relaxed = await graphql(
    `
      query IssueByNumber($owner: String!, $repo: String!, $number: Int!) {
        repository(owner: $owner, name: $repo) {
          issue: issueOrPullRequest(number: $number) {
            __typename
            ... on Issue {
              state
            }
            ... on PullRequest {
              state
            }
          }
        }
      }
    `,
    { owner: 'octo', repo: 'demo', number: 3 },
  );
  assert.equal(relaxed.errors, undefined);
  const issue = relaxed.data?.['repository'] as Record<string, unknown>;
  assert.deepEqual(issue?.['issue'], { __typename: 'Issue', state: 'OPEN' });

  // IssueRepoInfo's prerequisite fields, including viewerPermission, resolve on Repository.
  const repoInfo = await graphql(
    `
      query IssueRepositoryInfo($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          id
          databaseId
          name
          owner {
            login
          }
          hasIssuesEnabled
          viewerPermission
          sshUrl
          hasWikiEnabled
          isPrivate
          parent {
            id
          }
        }
      }
    `,
    { owner: 'octo', name: 'demo' },
  );
  assert.equal(repoInfo.errors, undefined);
  const repo = repoInfo.data?.['repository'] as Record<string, unknown>;
  assert.equal(repo?.['viewerPermission'], 'WRITE');
  assert.equal(repo?.['hasIssuesEnabled'], true);
  assert.equal(repo?.['sshUrl'], 'git@github.com:octo/demo.git');
  assert.equal(repo?.['parent'], null);
});

/* -------------------------------------------------------------------------- */
/* gh repo view — RepositoryInfo (amendment 50)                                */
/* -------------------------------------------------------------------------- */

test('gh repo view: RepositoryInfo answers the repository gh renders (amendment 50)', async () => {
  const result = await graphql(REPO_VIEW_QUERY, { owner: 'octo', name: 'demo' });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  assert.equal(repository['name'], 'demo');
  assert.deepEqual(repository['owner'], { login: 'octo' });
  // The corpus holds the same repository twice (before and after a description edit); which
  // exchange answers depends on what the tests above already replayed.
  assert.equal(typeof repository['description'], 'string');
});

test('gh repo view --json: RepositoryInfo answers the fields gh prints (amendment 50)', async () => {
  const result = await graphql(REPO_VIEW_JSON_QUERY, { owner: 'octo', name: 'demo' });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  assert.equal(repository['name'], 'demo');
  assert.equal(typeof repository['description'], 'string');
  assert.equal(repository['sshUrl'], 'git@github.com:octo/demo.git');
  assert.equal(repository['isPrivate'], false);
  assert.equal(repository['visibility'], 'PUBLIC');
  assert.equal(repository['homepageUrl'], null);
  assert.equal(repository['stargazerCount'], 42);
  assert.equal(repository['forkCount'], 7);
  assert.equal(repository['isArchived'], false);
  assert.equal(repository['isTemplate'], false);
  assert.equal(repository['createdAt'], '2024-01-02T03:04:05Z');
  assert.equal(repository['updatedAt'], '2024-05-06T07:08:09Z');
  assert.equal(repository['pushedAt'], '2024-06-07T08:09:10Z');
  assert.deepEqual(repository['repositoryTopics'], {
    totalCount: 1,
    nodes: [{ topic: { name: 'cli' } }],
  });
  assert.deepEqual(repository['primaryLanguage'], { name: 'TypeScript' });
  assert.deepEqual(repository['licenseInfo'], {
    key: 'mit',
    name: 'MIT License',
    // gh's `--json licenseInfo` selects `nickname`; it mirrors the canonical display name.
    nickname: 'MIT License',
    spdxId: 'MIT',
  });
  assert.deepEqual(repository['watchers'], { totalCount: 42 });
  // The merge settings are constant: the canonical model carries no branch-protection detail.
  assert.equal(repository['mergeCommitAllowed'], true);
  assert.equal(repository['rebaseMergeAllowed'], true);
  assert.equal(repository['squashMergeAllowed'], true);
});

test('a request without a query attribute is rejected in the GraphQL envelope (spec 11 §2)', async () => {
  const response = await server.request('POST', '/api/graphql', { body: {} });
  assert.equal(response.status, 200);
  const body = response.json() as GraphqlResponse;
  assert.equal(body.data, null);
  assert.match(String(body.errors?.[0]?.message), /query attribute/);
});

test('variables that are not a plain object are an UNPROCESSABLE envelope (spec 11 §6)', async () => {
  for (const variables of [['nope'], 'nope', 42]) {
    const response = await server.request('POST', '/api/graphql', {
      body: { query: 'query { viewer { login } }', variables },
    });
    assert.equal(response.status, 200);
    const body = response.json() as GraphqlResponse;
    assert.equal(body.data, null);
    assert.equal(body.errors?.[0]?.type, 'UNPROCESSABLE');
    assert.match(String(body.errors?.[0]?.message), /Variables must be an object/);
  }
});

test('the facade accepts any non-empty token and rejects missing ones (spec 11 §6, C6)', async () => {
  const missing = await server.request('POST', '/api/graphql', {
    body: { query: ISSUE_NODE_ID_QUERY },
    token: null,
  });
  assert.equal(missing.status, 401);
  assert.equal((missing.json() as { message: string })['message'], 'Requires authentication');

  const malformed = await server.request('POST', '/api/graphql', {
    body: { query: ISSUE_NODE_ID_QUERY },
    headers: { Authorization: 'Basic c29tZXRoaW5n' },
    token: null,
  });
  assert.equal(malformed.status, 401);
  assert.equal((malformed.json() as { message: string })['message'], 'Bad credentials');

  // Any non-empty token is accepted, without validation against the Remote's credential.
  const anyToken = await server.request('POST', '/api/graphql', {
    body: { query: 'query { viewer { login } }' },
    headers: { Authorization: 'token not-a-real-credential' },
    token: null,
  });
  assert.equal(anyToken.status, 200);
  assert.equal((anyToken.json() as GraphqlResponse).errors, undefined);
});

test('an unparseable /v1 URL without credentials is 401, not 500 (spec 08 §6)', async () => {
  // An absolute-form URL with an invalid host makes `new URL` throw; authentication runs
  // first, as it did before the compatibility facade was extracted.
  const response = await rawRequest('http://[bad', '127.0.0.1', '{}', {}, null);
  assert.equal(response.status, 401);
  const body = JSON.parse(response.body) as { error: { message: string } };
  assert.equal(body.error.message, 'missing or malformed Authorization header');
});

test('the facade echoes X-GitHub-Api-Version and stamps the request id (spec 11 C10)', async () => {
  const response = await server.request('POST', '/api/graphql', {
    body: {
      query: ISSUE_NODE_ID_QUERY,
      variables: { owner: 'octo', name: 'demo', number: 3 },
    },
    headers: { 'X-GitHub-Api-Version': '2022-11-28' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-github-api-version'), '2022-11-28');
  assert.ok(response.headers.get('x-github-request-id') !== null);
});

test('REST request_id rides the host request id when the error carries one (spec 11 §6)', async () => {
  const response = await server.request('POST', '/api/v3/repos/broken/demo/labels', {
    body: { name: 'docs' },
  });
  // The adapter wraps the host's 422 in a validation error; the facade renders it with the
  // host's request id in `request_id` (chapter 11 §6).
  assert.equal(response.status, 400, response.text);
  const body = response.json() as { request_id: string };
  // The host stamped `X-GitHub-Request-Id: host-req-123` on the failure — the facade must
  // forward it instead of its own request id.
  assert.equal(body.request_id, 'host-req-123');
});

/* -------------------------------------------------------------------------- */
/* the REST shim — POST /repos/{owner}/{repo}/labels (chapter 11 §4, S14 scope) */
/* -------------------------------------------------------------------------- */

test('POST /api/v3/repos/{owner}/{repo}/labels creates the label in the GitHub shape (spec 11 §4)', async () => {
  const response = await server.request('POST', '/api/v3/repos/octo/demo/labels', {
    body: { name: 'docs', color: '#0075ca', description: 'Documentation only' },
  });

  assert.equal(response.status, 201);
  assert.equal(response.headers.get('x-github-api-version'), '2022-11-28');
  const label = response.json() as Record<string, unknown>;
  assert.equal(label['name'], 'docs');
  assert.equal(label['color'], '0075ca');
  assert.equal(label['default'], false);
  assert.equal(label['description'], 'Documentation only');
  assert.equal(typeof label['id'], 'number');
  const nodeId = String(label['node_id']);
  assert.ok(nodeId.startsWith('grb_'));
  assert.deepEqual(decodeNodeId(nodeId), {
    kind: 'label',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    id: '7',
  });
  // The url echoes the request origin, GitHub-style (in-process that is the loopback host).
  assert.ok(String(label['url']).endsWith('/repos/octo/demo/labels/docs'));
});

test('POST /repos/{owner}/{repo}/labels (without the /api/v3 prefix) works the same (spec 11 §4)', async () => {
  const response = await server.request('POST', '/repos/octo/demo/labels', {
    body: { name: 'docs' },
  });
  assert.equal(response.status, 201);
  assert.equal((response.json() as Record<string, unknown>)['name'], 'docs');
});

test('a label create without a name is a GitHub-shaped error (spec 11 §6)', async () => {
  const response = await server.request('POST', '/repos/octo/demo/labels', {
    body: { color: 'ff0000' },
  });
  assert.equal(response.status, 400);
  const body = response.json() as {
    message: string;
    documentation_url: string;
    request_id: string;
  };
  assert.equal(body.message, 'the label name is required');
  assert.equal(body.documentation_url, 'https://docs.github.com/rest');
  assert.ok(body.request_id.length > 0);
});

test('unknown REST paths answer the host-native 404 (spec 11 §6)', async () => {
  const response = await server.request('GET', '/repos/octo/demo/nope');
  assert.equal(response.status, 404);
  const body = response.json() as {
    message: string;
    documentation_url: string;
    request_id: string;
  };
  assert.equal(body.message, 'Not Found');
  assert.equal(body.documentation_url, 'https://docs.github.com/rest');
  assert.ok(body.request_id.length > 0);
});

/* -------------------------------------------------------------------------- */
/* the REST shim — PATCH /repos/{owner}/{repo}/labels/{name} (chapter 11 §4)    */
/* -------------------------------------------------------------------------- */

test('PATCH /api/v3/repos/{owner}/{repo}/labels/{name} updates the label (spec 11 §4)', async () => {
  const before = recorded.requests.length;
  const response = await server.request('PATCH', '/api/v3/repos/octo/demo/labels/bug', {
    body: { description: 'A changed description' },
  });

  assert.equal(response.status, 200, response.text);
  const label = response.json() as Record<string, unknown>;
  assert.equal(label['name'], 'bug');
  assert.equal(label['color'], 'd73a4a');
  assert.equal(label['id'], 5);
  assert.ok(String(label['url']).endsWith('/repos/octo/demo/labels/bug'));
  // The GitHub field names go to `labels.update` unchanged (chapter 11 §4).
  const calls = recorded.requests.slice(before);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.method, 'PATCH');
  assert.equal(calls[0]?.path, '/repos/octo/demo/labels/bug');
  assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), {
    description: 'A changed description',
  });
  // …and the answer is the re-read label, not the PATCH echo.
  assert.equal(calls[1]?.method, 'GET');
  assert.equal(calls[1]?.path, '/repos/octo/demo/labels/bug');
});

test('PATCH /repos/{owner}/{repo}/labels/{name} (without the prefix) renames the label (spec 11 §4)', async () => {
  // The rename must re-read the label under its *new* name: the fixture answers the old name
  // with the pre-rename body, so a stale re-fetch would answer `bug` here.
  const response = await server.request('PATCH', '/repos/octo/demo/labels/bug', {
    body: { new_name: 'docs' },
  });

  assert.equal(response.status, 200, response.text);
  const label = response.json() as Record<string, unknown>;
  assert.equal(label['name'], 'docs');
  assert.equal(label['color'], '0075ca');
  assert.ok(String(label['url']).endsWith('/repos/octo/demo/labels/docs'));
});

test('PATCH accepts a hex color with the leading # (spec 11 §4)', async () => {
  const response = await server.request('PATCH', '/api/v3/repos/octo/demo/labels/bug', {
    body: { color: '#FF0000' },
  });
  assert.equal(response.status, 200, response.text);
  assert.equal((response.json() as Record<string, unknown>)['color'], 'd73a4a');
});

test('an empty label PATCH is a GitHub-shaped validation error (spec 11 §6)', async () => {
  const response = await server.request('PATCH', '/api/v3/repos/octo/demo/labels/bug', {
    body: {},
  });
  assert.equal(response.status, 400, response.text);
  const body = response.json() as {
    message: string;
    documentation_url: string;
    request_id: string;
  };
  assert.equal(body.message, 'at least one of new_name, color or description is required');
  assert.equal(body.documentation_url, 'https://docs.github.com/rest');
  assert.ok(body.request_id.length > 0);
});

test('an invalid label color is a GitHub-shaped validation error (spec 11 §6)', async () => {
  const response = await server.request('PATCH', '/api/v3/repos/octo/demo/labels/bug', {
    body: { color: 'zzz' },
  });
  assert.equal(response.status, 400, response.text);
  const body = response.json() as { message: string };
  assert.equal(body.message, 'the color must be a 6-digit hex color');
});

/* -------------------------------------------------------------------------- */
/* the REST shim — GET /repos/{owner}/{repo}/readme (chapter 11 §4)             */
/* -------------------------------------------------------------------------- */

test('GET /repos/{owner}/{repo}/readme answers the GitHub README DTO (spec 11 §4)', async () => {
  const response = await server.request('GET', '/api/v3/repos/octo/demo/readme');

  assert.equal(response.status, 200, response.text);
  const readme = response.json() as Record<string, unknown>;
  assert.equal(readme['name'], 'README.md');
  assert.equal(readme['path'], 'README.md');
  assert.equal(readme['encoding'], 'base64');
  // `# demo repository\n` — base64, exactly as the contents API returns it.
  assert.equal(readme['content'], 'IyBkZW1vIHJlcG9zaXRvcnkK');
  assert.equal(readme['html_url'], 'https://github.com/octo/demo/blob/main/README.md');
  assert.equal(readme['sha'], '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7');
  assert.equal(Object.keys(readme).length, 6);
});

test('GET /repos/{owner}/{repo}/readme?ref= reads that branch (amendment 50)', async () => {
  const before = recorded.requests.length;
  const response = await server.request('GET', '/api/v3/repos/octo/demo/readme?ref=feature-x');

  assert.equal(response.status, 200, response.text);
  const calls = recorded.requests.slice(before);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.path, '/repos/octo/demo/readme');
  assert.deepEqual(calls[0]?.query, { ref: 'feature-x' });
});

test('a README read on a GitLab-backed Remote is the GitHub-shaped unsupported error (spec 11 §6)', async () => {
  const gitlab = await startTestServer({
    config: {
      version: 1,
      defaultRemote: 'gl-main',
      remotes: {
        'gl-main': {
          host: 'gitlab',
          account: 'acme',
          tokenEnv: 'GITLAB_TOKEN',
          tokenKind: 'pat',
        },
      },
    },
    env: { GITLAB_TOKEN: 'glpat-test-token' },
  });
  try {
    const response = await gitlab.request('GET', '/repos/acme/platform/readme');
    // `repos.readme` is unsupported on GitLab (chapter 04 §6): the facade raises the capability
    // error before any host call, so the recorded stub never sees a request.
    assert.equal(response.status, 501, response.text);
    const body = response.json() as {
      message: string;
      documentation_url: string;
      request_id: string;
    };
    assert.equal(body.message, 'GitLab does not support repos.readme');
    assert.equal(body.documentation_url, 'https://docs.github.com/rest');
    assert.ok(body.request_id.length > 0);
  } finally {
    await gitlab.close();
  }
});

/* -------------------------------------------------------------------------- */
/* the REST shim — GET /repos/{owner}/{repo} (chapter 11 §4)                    */
/* -------------------------------------------------------------------------- */

test('GET /repos/{owner}/{repo} answers the GitHub repository DTO (spec 11 §4)', async () => {
  const response = await server.request('GET', '/api/v3/repos/octo/demo');

  assert.equal(response.status, 200, response.text);
  const repo = response.json() as Record<string, unknown>;
  assert.equal(repo['id'], 1296269);
  assert.equal(repo['name'], 'demo');
  assert.equal(repo['full_name'], 'octo/demo');
  assert.equal(repo['private'], false);
  assert.equal(repo['visibility'], 'public');
  assert.equal(repo['default_branch'], 'main');
  assert.equal(repo['fork'], false);
  assert.equal(repo['archived'], false);
  assert.equal(repo['html_url'], 'https://github.com/octo/demo');
  // The corpus holds the same repository twice (before and after a description edit); which
  // exchange answers depends on what the `/v1` tests above already replayed.
  assert.equal(typeof repo['description'], 'string');
  assert.deepEqual(repo['owner'], { login: 'octo', id: 1, type: 'Organization' });
  // The id gh would send back as `node_id`: the facade's own synthetic id, not the host's.
  const nodeId = repo['node_id'];
  assert.equal(typeof nodeId, 'string');
  assert.deepEqual(decodeNodeId(nodeId as string), {
    kind: 'repository',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    id: '1296269',
  });
  assert.deepEqual(repo['permissions'], {
    admin: false,
    maintain: false,
    push: true,
    triage: false,
    pull: true,
  });
});

test('the repository row is reached with and without the /api/v3 prefix (spec 11 §4)', async () => {
  const prefixed = await server.request('GET', '/repos/octo/demo');
  const bare = await server.request('GET', '/api/v3/repos/octo/demo');

  assert.equal(prefixed.status, 200, prefixed.text);
  assert.equal(bare.status, 200, bare.text);
  assert.equal((prefixed.json() as { full_name: string }).full_name, 'octo/demo');
  assert.equal((bare.json() as { full_name: string }).full_name, 'octo/demo');
});

test('a repository the Remote does not have is the GitHub-shaped 404 (spec 11 §6)', async () => {
  const response = await server.request('GET', '/repos/missing/demo');

  assert.equal(response.status, 404);
  const body = response.json() as {
    message: string;
    documentation_url: string;
    request_id: string;
  };
  assert.match(body.message, /repos\/missing\/demo/);
  assert.equal(body.documentation_url, 'https://docs.github.com/rest');
  assert.ok(body.request_id.length > 0);
});

test('a path below the repository answers the router 404, not a repository read (spec 11 §8)', async () => {
  const response = await server.request('GET', '/repos/octo/demo/branches');

  assert.equal(response.status, 404);
  assert.equal((response.json() as { message: string }).message, 'Not Found');
});

/* -------------------------------------------------------------------------- */
/* Host-header remote selection (chapter 11 §3)                                 */
/* -------------------------------------------------------------------------- */

test('the host header selects the remote (spec 11 §3)', async () => {
  const response = await graphqlWithHost('/api/graphql', `gh-alt${GRB_TEST_SUFFIX}`);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body) as GraphqlResponse;
  assert.equal(body.errors, undefined);
  const repository = (body.data?.['repository'] ?? {}) as Record<string, unknown>;
  const issue = repository['issue'] as Record<string, unknown> | undefined;
  assert.equal(issue?.['id'], ISSUE_3_ID);
});

test('an unknown .grb.test host falls back to the default remote (spec 11 §3)', async () => {
  const response = await graphqlWithHost('/api/graphql', `nobody${GRB_TEST_SUFFIX}`);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body) as GraphqlResponse;
  assert.equal(body.errors, undefined);
});

test('X-GitRemote-Remote wins over the host header (spec 11 §3)', async () => {
  const response = await graphqlWithHost('/api/graphql', `gh-alt${GRB_TEST_SUFFIX}`, {
    'X-GitRemote-Remote': 'gh-main',
  });
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body) as GraphqlResponse;
  assert.equal(body.errors, undefined);
});

test('selectCompatRemoteName maps hosts and headers onto remotes (spec 11 §3)', () => {
  const config: BridgeConfig = testConfig();
  const settings = {
    config,
    remoteNames: ['gh-main', 'gh-alt'],
    defaultRemote: 'gh-main',
    allowedRemotes: [],
    timeoutMs: undefined,
  };
  const fallback = () => 'gh-main';

  assert.equal(selectCompatRemoteName(settings, undefined, 'gh-alt.grb.test', fallback), 'gh-alt');
  assert.equal(
    selectCompatRemoteName(settings, undefined, 'gh-alt.grb.test:8443', fallback),
    'gh-alt',
  );
  assert.equal(
    selectCompatRemoteName(settings, undefined, 'unknown.grb.test', fallback),
    'gh-main',
  );
  assert.equal(selectCompatRemoteName(settings, undefined, 'grb.test', fallback), 'gh-main');
  assert.equal(selectCompatRemoteName(settings, 'gh-main', 'gh-alt.grb.test', fallback), 'gh-main');
});
