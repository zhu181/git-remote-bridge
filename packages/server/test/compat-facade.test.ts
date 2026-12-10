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
  ISSUE_VIEW_QUERY,
  PR_LIST_QUERY,
  PR_MERGE_MUTATION,
  PR_VIEW_QUERY,
  REPOSITORY_ID_QUERY,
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
    query: REPOSITORY_ID_QUERY,
    variables: { owner: 'octo', name: 'demo' },
  });
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: server.server.port,
        path,
        method: 'POST',
        headers: {
          Host: host,
          Authorization: `Bearer ${TEST_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

/* -------------------------------------------------------------------------- */
/* gh pr list / pr view — the queries of chapter 11 §2                          */
/* -------------------------------------------------------------------------- */

test('gh pr list: PullRequestList answers the connection gh renders (spec 11 §2)', async () => {
  const result = await graphql(PR_LIST_QUERY, {
    owner: 'octo',
    name: 'demo',
    first: 30,
    states: ['OPEN'],
  });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  const connection = repository['pullRequests'] as Record<string, unknown>;
  assert.equal(connection['totalCount'], 2);
  const nodes = connection['nodes'] as Array<Record<string, unknown>>;
  assert.equal(nodes.length, 2);
  const first = nodes[0] as Record<string, unknown>;
  assert.equal(typeof first['id'], 'string');
  assert.ok(String(first['id']).startsWith('grb_'));
  assert.equal(first['number'], 7);
  assert.equal(first['title'], 'Add the server');
  assert.equal(first['state'], 'OPEN');
  assert.equal(first['isDraft'], false);
  assert.equal(first['headRefName'], 'feature');
  assert.equal(first['baseRefName'], 'main');
  const pageInfo = connection['pageInfo'] as Record<string, unknown>;
  assert.equal(typeof pageInfo['hasNextPage'], 'boolean');
});

test('gh pr view: PullRequestView answers the pull request gh renders (spec 11 §2)', async () => {
  const result = await graphql(PR_VIEW_QUERY, { owner: 'octo', name: 'demo', number: 7 });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  const pullRequest = repository['pullRequest'] as Record<string, unknown>;
  assert.equal(pullRequest['number'], 7);
  assert.equal(pullRequest['title'], 'Add the server');
  assert.equal(pullRequest['state'], 'OPEN');
  const author = pullRequest['author'] as Record<string, unknown>;
  assert.equal(author['login'], 'alice');
  const labels = pullRequest['labels'] as Record<string, unknown>;
  const labelNodes = labels['nodes'] as Array<Record<string, unknown>>;
  assert.deepEqual(labelNodes.map((label) => label['name']).sort(), ['enhancement']);
});

/* -------------------------------------------------------------------------- */
/* gh issue view / comment / create / close                                     */
/* -------------------------------------------------------------------------- */

test('gh issue view: IssueView answers the issue gh renders (spec 11 §2)', async () => {
  const result = await graphql(ISSUE_VIEW_QUERY, { owner: 'octo', name: 'demo', number: 3 });

  assert.equal(result.errors, undefined);
  const repository = result.data?.['repository'] as Record<string, unknown>;
  const issue = repository['issue'] as Record<string, unknown>;
  assert.equal(issue['number'], 3);
  assert.equal(issue['title'], 'A bug');
  assert.equal(issue['state'], 'OPEN');
  assert.equal(issue['stateReason'], null);
  const author = issue['author'] as Record<string, unknown>;
  assert.equal(author['login'], 'alice');
  const labels = issue['labels'] as Record<string, unknown>;
  const labelNodes = labels['nodes'] as Array<Record<string, unknown>>;
  assert.deepEqual(
    labelNodes.map((label) => label['name']),
    ['bug'],
  );
});

test('gh issue comment: AddComment creates the comment through comments.create (spec 11 §2)', async () => {
  const result = await graphql(ISSUE_COMMENT_MUTATION, {
    input: { subjectId: ISSUE_3_ID, body: 'A new comment', clientMutationId: 'm1' },
  });

  assert.equal(result.errors, undefined);
  const payload = result.data?.['addComment'] as Record<string, unknown>;
  assert.equal(payload['clientMutationId'], 'm1');
  const comment = payload['comment'] as Record<string, unknown>;
  assert.equal(comment['body'], 'A new comment');
  assert.ok(String(comment['id']).startsWith('grb_'));
});

test('gh issue create: RepositoryID resolves the node id, CreateIssue creates the issue (spec 11 §2)', async () => {
  const idResult = await graphql(REPOSITORY_ID_QUERY, { owner: 'octo', name: 'demo' });
  const repository = idResult.data?.['repository'] as Record<string, unknown>;
  assert.equal(repository['id'], REPO_ID);

  const result = await graphql(ISSUE_CREATE_MUTATION, {
    input: {
      repositoryId: repository['id'],
      title: 'A fresh issue',
      body: 'Reported through the server',
      clientMutationId: 'm2',
    },
  });
  assert.equal(result.errors, undefined);
  const payload = result.data?.['createIssue'] as Record<string, unknown>;
  assert.equal(payload['clientMutationId'], 'm2');
  const issue = payload['issue'] as Record<string, unknown>;
  assert.equal(issue['number'], 5);
  assert.ok(String(issue['url']).includes('/issues/5'));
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
  assert.equal(issue['state'], 'OPEN');
});

/* -------------------------------------------------------------------------- */
/* gh pr merge — the destructive mutation (chapter 11 §1 C7)                     */
/* -------------------------------------------------------------------------- */

test('gh pr merge: MergePullRequest is gated and answers the merged pull request (spec 11 §1 C7)', async () => {
  const gated = await graphql(PR_MERGE_MUTATION, {
    input: { pullRequestId: PR_7_ID, mergeMethod: 'MERGE' },
  });
  assert.ok(Array.isArray(gated.errors) && gated.errors.length > 0);
  assert.match(String(gated.errors[0]?.message), /X-GitRemote-Allow-Destructive/);
  assert.equal(gated.errors[0]?.type, 'UNPROCESSABLE');

  const allowed = await graphql(
    PR_MERGE_MUTATION,
    { input: { pullRequestId: PR_7_ID, mergeMethod: 'MERGE', commitHeadline: 'Merge it' } },
    { 'X-GitRemote-Allow-Destructive': 'true' },
  );
  assert.equal(allowed.errors, undefined);
  const payload = allowed.data?.['mergePullRequest'] as Record<string, unknown>;
  const pullRequest = payload['pullRequest'] as Record<string, unknown>;
  assert.equal(pullRequest['number'], 7);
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

test('a malformed global id is NOT_FOUND; a well-formed but unaddressable kind is not (spec 11 §5, §6)', async () => {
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
  // A well-formed id of a kind the facade does not address through `node` is a capability
  // failure, not a lookup miss.
  const labelId = encodeNodeId({
    kind: 'label',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    id: '5',
  });
  const unaddressable = await graphql(
    `
      query Node($id: ID!) {
        node(id: $id) {
          __typename
        }
      }
    `,
    { id: labelId },
  );
  assert.ok(Array.isArray(unaddressable.errors));
  assert.equal(unaddressable.errors[0]?.type, 'UNPROCESSABLE');

  // The encoded form round-trips through the decoder.
  assert.deepEqual(decodeNodeId(ISSUE_3_ID), {
    kind: 'issue',
    host: 'github',
    owner: 'octo',
    repo: 'demo',
    number: 3,
  });
});

test('host failures map onto the gh error types (spec 11 §6)', async () => {
  const notFound = await graphql(REPOSITORY_ID_QUERY, { owner: 'missing', name: 'demo' });
  assert.equal(notFound.errors?.[0]?.type, 'NOT_FOUND');

  const forbidden = await graphql(REPOSITORY_ID_QUERY, { owner: 'forbidden', name: 'demo' });
  assert.equal(forbidden.errors?.[0]?.type, 'FORBIDDEN');

  const unprocessable = await graphql(REPOSITORY_ID_QUERY, { owner: 'broken', name: 'demo' });
  assert.equal(unprocessable.errors?.[0]?.type, 'UNPROCESSABLE');
});

test('a request without a query attribute is rejected in the GraphQL envelope (spec 11 §2)', async () => {
  const response = await server.request('POST', '/api/graphql', { body: {} });
  assert.equal(response.status, 200);
  const body = response.json() as GraphqlResponse;
  assert.equal(body.data, null);
  assert.match(String(body.errors?.[0]?.message), /query attribute/);
});

test('the facade accepts any non-empty token and rejects missing ones (spec 11 §6, C6)', async () => {
  const missing = await server.request('POST', '/api/graphql', {
    body: { query: REPOSITORY_ID_QUERY },
    token: null,
  });
  assert.equal(missing.status, 401);
  assert.equal((missing.json() as { message: string })['message'], 'Requires authentication');

  const malformed = await server.request('POST', '/api/graphql', {
    body: { query: REPOSITORY_ID_QUERY },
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

test('the facade echoes X-GitHub-Api-Version and stamps the request id (spec 11 C10)', async () => {
  const response = await server.request('POST', '/api/graphql', {
    body: { query: REPOSITORY_ID_QUERY, variables: { owner: 'octo', name: 'demo' } },
    headers: { 'X-GitHub-Api-Version': '2022-11-28' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-github-api-version'), '2022-11-28');
  assert.ok(response.headers.get('x-github-request-id') !== null);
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
/* Host-header remote selection (chapter 11 §3)                                 */
/* -------------------------------------------------------------------------- */

test('the host header selects the remote (spec 11 §3)', async () => {
  const response = await graphqlWithHost('/api/graphql', `gh-alt${GRB_TEST_SUFFIX}`);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body) as GraphqlResponse;
  assert.equal(body.errors, undefined);
  assert.equal(((body.data?.['repository'] as Record<string, unknown>) ?? {})['id'], REPO_ID);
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
