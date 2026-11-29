/**
 * The pagination of the comments and labels routes — spec chapter 08 §6.2 and §7.5/§7.6.
 *
 * The routes forward `limit` and `cursor` to the Provider (amendment 33). The tests drive the
 * route handlers with a Provider that records what it was given, so the forwarding is observed
 * at the Provider's boundary and not through the host.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Page, Provider } from '@git-remote-bridge/core';

import { listCommentsRoute, listIssueCommentsRoute } from '../src/routes/comments.js';
import { listLabelsRoute } from '../src/routes/labels.js';
import type {
  CommentListOptions,
  LabelListOptions,
  RequestContext,
  ServerSettings,
} from '../src/routes/types.js';

/** The settings a route needs — no remote is configured in these tests. */
const settings: ServerSettings = {
  config: { version: 1, remotes: {} },
  remoteNames: [],
  defaultRemote: undefined,
  allowedRemotes: [],
  timeoutMs: undefined,
};

/** What a recording Provider was given. */
interface Recorded {
  commentOptions: CommentListOptions | undefined;
  commentArguments: number;
  labelOptions: LabelListOptions | undefined;
  labelArguments: number;
}

/** A Provider that records the options of the list calls and answers empty pages. */
function recordingProvider(recorded: Recorded): Provider {
  return {
    comments: {
      list: (...args: unknown[]): Promise<Page<never>> => {
        recorded.commentArguments = args.length;
        recorded.commentOptions = args[2] as CommentListOptions | undefined;
        return Promise.resolve({ items: [] });
      },
    },
    labels: {
      list: (...args: unknown[]): Promise<Page<never>> => {
        recorded.labelArguments = args.length;
        recorded.labelOptions = args[1] as LabelListOptions | undefined;
        return Promise.resolve({ items: [] });
      },
    },
  } as unknown as Provider;
}

/** A context for one list request. */
function contextOf(query: string, provider: Provider): RequestContext {
  return {
    requestId: 'req-1',
    method: 'GET',
    path: '/v1/repos/octo/demo/comments',
    params: { owner: 'octo', repo: 'demo' },
    query: new URLSearchParams(query),
    headers: {},
    body: undefined,
    settings,
    remote: undefined,
    provider,
  };
}

test('the comments route forwards limit and cursor to the provider (spec 08 §7.5)', async () => {
  const recorded: Recorded = {
    commentOptions: undefined,
    commentArguments: 0,
    labelOptions: undefined,
    labelArguments: 0,
  };
  const provider = recordingProvider(recorded);

  await listCommentsRoute.handler(contextOf('kind=issue&number=42&limit=10&cursor=abc', provider));

  assert.deepEqual(recorded.commentOptions, { limit: 10, cursor: 'abc' });
});

test('the comments route omits the options when the request carries none (spec 08 §7.5)', async () => {
  const recorded: Recorded = {
    commentOptions: undefined,
    commentArguments: 0,
    labelOptions: undefined,
    labelArguments: 0,
  };
  const provider = recordingProvider(recorded);

  await listCommentsRoute.handler(contextOf('kind=issue&number=42', provider));

  assert.equal(recorded.commentOptions, undefined);
  assert.equal(recorded.commentArguments, 2);
});

test('the issue comments alias forwards limit and cursor to the provider (spec 08 §7.5)', async () => {
  const recorded: Recorded = {
    commentOptions: undefined,
    commentArguments: 0,
    labelOptions: undefined,
    labelArguments: 0,
  };
  const provider = recordingProvider(recorded);

  await listIssueCommentsRoute.handler({
    ...contextOf('limit=5&cursor=xyz', provider),
    path: '/v1/repos/octo/demo/issues/42/comments',
    params: { owner: 'octo', repo: 'demo', number: '42' },
  });

  assert.deepEqual(recorded.commentOptions, { limit: 5, cursor: 'xyz' });
});

test('the labels route forwards limit and cursor to the provider (spec 08 §7.6)', async () => {
  const recorded: Recorded = {
    commentOptions: undefined,
    commentArguments: 0,
    labelOptions: undefined,
    labelArguments: 0,
  };
  const provider = recordingProvider(recorded);

  await listLabelsRoute.handler(contextOf('limit=7&cursor=next', provider));

  assert.deepEqual(recorded.labelOptions, { limit: 7, cursor: 'next' });
});

test('the labels route omits the options when the request carries none (spec 08 §7.6)', async () => {
  const recorded: Recorded = {
    commentOptions: undefined,
    commentArguments: 0,
    labelOptions: undefined,
    labelArguments: 0,
  };
  const provider = recordingProvider(recorded);

  await listLabelsRoute.handler(contextOf('', provider));

  assert.equal(recorded.labelOptions, undefined);
  assert.equal(recorded.labelArguments, 1);
});
