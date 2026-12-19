import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Issue, Provider, ResolvedRemote } from '@git-remote-bridge/core';

import { decodeNodeId, encodeNodeId } from '../src/compat/node-ids.js';
import { executeCompatGraphql } from '../src/compat/schema.js';
import { issueNumberParam, numberParam } from '../src/routes/params.js';
import { getIssueRoute } from '../src/routes/issues.js';
import type { RequestContext, ServerSettings } from '../src/routes/types.js';

const giteeRemote: ResolvedRemote = {
  name: 'gt-main',
  host: 'gitee',
  account: 'acme',
  credential: { host: 'gitee', token: 'token', kind: 'pat' },
  apiBaseUrl: 'https://gitee.com/api/v5',
  apiVersion: '',
};

const issue: Issue = {
  id: 'I_1',
  uid: 'I_1',
  host: 'gitee',
  repo: {
    host: 'gitee',
    id: 'R_1',
    uid: 'R_1',
    fullName: 'acme/demo',
    url: 'https://gitee.com/acme/demo',
  },
  number: 'I8ABC',
  title: 'Host-native issue number',
  body: null,
  state: 'open',
  author: {
    id: '1',
    uid: 'acme',
    login: 'acme',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  },
  assignees: [],
  labels: [],
  milestone: null,
  dueOn: '2026-12-31',
  isInternal: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  closedAt: null,
  url: 'https://gitee.com/acme/demo/issues/I8ABC',
  commentsCount: 0,
  locked: false,
};

const settings: ServerSettings = {
  config: { version: 1, remotes: {} },
  remoteNames: [],
  defaultRemote: undefined,
  allowedRemotes: [],
  timeoutMs: undefined,
};

test('issue route params preserve host-native strings and normalize numbers', () => {
  assert.equal(issueNumberParam({ number: 'I8ABC' }), 'I8ABC');
  assert.equal(issueNumberParam({ number: '42' }), 42);
  assert.throws(() => issueNumberParam({ number: '0' }), /invalid number/);
  assert.throws(() => issueNumberParam({ number: 'bad!number' }), /invalid number/);
  assert.throws(() => numberParam({ number: 'I8ABC' }), /invalid number/);
  assert.equal(numberParam({ number: '42' }), 42);
});

test('GET issue route forwards and serializes a string issue number', async () => {
  let seenNumber: number | string | undefined;
  const provider = {
    issues: {
      get: async (_repo: string, number: number | string) => {
        seenNumber = number;
        return issue;
      },
    },
  } as unknown as Provider;
  const ctx: RequestContext = {
    requestId: 'req-1',
    method: 'GET',
    path: '/v1/repos/acme/demo/issues/I8ABC',
    params: { owner: 'acme', name: 'demo', number: 'I8ABC' },
    query: new URLSearchParams(),
    headers: {},
    body: undefined,
    settings,
    remote: giteeRemote,
    provider,
  };

  const result = await getIssueRoute.handler(ctx);
  assert.equal(seenNumber, 'I8ABC');
  assert.equal(result.status, 200);
  const body = JSON.parse(JSON.stringify(result.body)) as {
    number: unknown;
    dueOn: unknown;
    isInternal: unknown;
  };
  assert.equal(body.number, 'I8ABC');
  assert.equal(body.dueOn, '2026-12-31');
  assert.equal(body.isInternal, true);
});

test('compat node ids carry string issue numbers but keep pull request numbers numeric', () => {
  const issueId = encodeNodeId({
    kind: 'issue',
    host: 'gitee',
    owner: 'acme',
    repo: 'demo',
    number: 'I8ABC',
  });
  assert.equal(decodeNodeId(issueId).number, 'I8ABC');

  const numericIssueId = encodeNodeId({
    kind: 'issue',
    host: 'gitee',
    owner: 'acme',
    repo: 'demo',
    number: '0042',
  });
  assert.equal(decodeNodeId(numericIssueId).number, '0042');

  const pullRequestId = encodeNodeId({
    kind: 'pull_request',
    host: 'gitee',
    owner: 'acme',
    repo: 'demo',
    number: 'I8ABC',
  });
  assert.throws(() => decodeNodeId(pullRequestId), /could not resolve to a node/);
});

test('compat GraphQL node lookup passes host-native string issue numbers to the provider', async () => {
  const seen: Array<number | string> = [];
  const provider = {
    issues: {
      get: async (_repo: string, number: number | string) => {
        seen.push(number);
        return { ...issue, number };
      },
    },
  } as unknown as Provider;
  const context = { provider, remote: giteeRemote, allowDestructive: false };
  const source = `query ($id: ID!) { node(id: $id) { ... on Issue { number title } } }`;

  const numericLooking = await executeCompatGraphql({
    source,
    variables: {
      id: encodeNodeId({
        kind: 'issue',
        host: 'gitee',
        owner: 'acme',
        repo: 'demo',
        number: '0042',
      }),
    },
    context,
  });
  assert.equal(numericLooking.errors, undefined);
  const node = (numericLooking.data as { node: { number: number; title: string } }).node;
  assert.equal(node.number, 42);
  assert.equal(node.title, issue.title);
  assert.equal(seen[0], '0042');

  const nonNumeric = await executeCompatGraphql({
    source,
    variables: {
      id: encodeNodeId({
        kind: 'issue',
        host: 'gitee',
        owner: 'acme',
        repo: 'demo',
        number: 'I8ABC',
      }),
    },
    context,
  });
  assert.ok((nonNumeric.errors?.length ?? 0) > 0);
  assert.equal(seen[1], 'I8ABC');
});
