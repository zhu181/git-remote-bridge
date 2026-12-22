/**
 * CNB repository adapter tests — spec chapter 06 §6.5 repository rows.
 *
 * Covers companion `/git/head` reads, actor lookup caching, list/account/search routing,
 * write bodies and dropped fields, the two-step delete ticket handshake, capability preflights,
 * and the repository-capabilities cache.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, UpstreamError, ValidationError } from '../../../src/index.js';
import {
  REPO,
  REPO_PATH,
  assertCnbCall,
  assertCnbHeaders,
  cnbHarness,
  cnbScenario,
  headDto,
  repoDto,
  userDto,
} from './helpers.js';
import { bodyOf as recordedBody } from '../../support/harness.js';

function response(path: string, body?: unknown, init: Record<string, unknown> = {}) {
  return { path, ...(body === undefined ? {} : { body }), ...init };
}

test('repository.get fixture replays the repo, /git/head, and owner lookup', async () => {
  const h = cnbScenario('repository.get.ok');
  const repo = await h.provider.repos.get(REPO);

  assert.equal(repo.id, 'repo-1');
  assert.equal(repo.uid, REPO);
  assert.equal(repo.host, 'cnb');
  assert.equal(repo.fullName, REPO);
  assert.equal(repo.visibility, 'private');
  assert.equal(repo.isArchived, false);
  assert.equal(repo.defaultBranch, 'main');
  assert.equal(repo.defaultBranchProtected, true);
  assert.equal(repo.cloneUrl, 'https://cnb.example.invalid/octo-org/demo-project');
  assert.deepEqual(repo.topics, ['fixtures', 'cnb']);
  assert.equal(repo.language, 'TypeScript');
  assert.equal(repo.stars, 12);
  assert.equal(repo.forks, 3);
  assert.equal(repo.openIssues, 4);
  assert.deepEqual(repo.owner, {
    id: 'org-1',
    uid: 'octo-org',
    login: 'octo-org',
    name: 'Octo Org',
    avatarUrl: 'https://cnb.example.invalid/avatars/octo-org.png',
    kind: 'organization',
    url: 'https://cnb.example.invalid/octo-org',
  });

  assert.equal(h.calls.length, 3);
  assertCnbCall(h.calls[0], 'GET', REPO_PATH);
  assertCnbCall(h.calls[1], 'GET', `${REPO_PATH}/-/git/head`);
  assertCnbCall(h.calls[2], 'GET', '/users/octo-org');
});

test('repository.get attaches the raw envelope only with includeRaw', async () => {
  const responses = [
    response(REPO_PATH, repoDto()),
    response(`${REPO_PATH}/-/git/head`, headDto()),
    response(
      '/users/octo-org',
      userDto({ id: 'org-1', username: 'octo-org', type: 'organization' }),
    ),
  ];
  const plain = await cnbHarness(responses).provider.repos.get(REPO);
  assert.equal(plain.raw, undefined);

  const h = cnbHarness(responses, { includeRaw: true });
  const repo = await h.provider.repos.get(REPO);
  assert.equal(repo.raw?.host, 'cnb');
  assert.equal(repo.raw?.source, 'cnb.rest');
  assert.deepEqual(repo.raw?.payload, repoDto());
});

test('repository.get tolerates a missing owner lookup by falling back to the username', async () => {
  const h = cnbHarness([
    response(REPO_PATH, repoDto({ owner: undefined })),
    response(`${REPO_PATH}/-/git/head`, headDto({ name: 'trunk', protected: false })),
    response('/users/octo-org', { errcode: 3, errmsg: 'user not found' }, { status: 404 }),
  ]);

  const repo = await h.provider.repos.get(REPO);
  assert.equal(repo.defaultBranch, 'trunk');
  assert.equal(repo.defaultBranchProtected, false);
  assert.equal(repo.owner.id, 'octo-org');
  assert.equal(repo.owner.login, 'octo-org');
  assert.equal(repo.owner.url, null);
  assert.equal(h.calls.length, 3);
});

test('repos.list defaults to /user/repos and never performs per-item actor lookups', async () => {
  const h = cnbHarness([
    response(
      '/user/repos',
      [repoDto(), repoDto({ id: 'repo-2', path: 'octo-org/other', name: 'other' })],
      {
        query: { page: '1', page_size: '2', order_by: 'updated_at' },
      },
    ),
  ]);

  const page = await h.provider.repos.list({
    limit: 2,
    order: { field: 'updated', direction: 'asc' },
  });

  assert.equal(page.items.length, 2);
  assert.equal(page.items[0]?.fullName, REPO);
  assert.equal(page.items[1]?.fullName, 'octo-org/other');
  assert.equal(page.items[0]?.owner.login, 'octo-org');
  assert.equal(page.items[0]?.owner.url, null);
  assert.equal(h.calls.length, 1);
  assertCnbCall(h.calls[0], 'GET', '/user/repos', {
    page: 1,
    page_size: 2,
    order_by: 'updated_at',
  });
});

test('repos.list routes explicit accounts to owned user repos and group slugs otherwise', async () => {
  const owned = cnbHarness([
    response('/users/octo-org/repos', [repoDto()], {
      query: { page: '1', page_size: '30' },
    }),
  ]);
  await owned.provider.repos.list({ scope: 'owned', account: 'octo-org' });
  assertCnbCall(owned.calls[0], 'GET', '/users/octo-org/repos');
  assert.equal(owned.calls[0]?.query?.page, 1);
  assert.equal(owned.calls[0]?.query?.page_size, 30);

  const group = cnbHarness([
    response('/octo-org/-/repos', [repoDto()], { query: { page: '1', page_size: '30' } }),
  ]);
  await group.provider.repos.list({ account: 'octo-org' });
  assertCnbCall(group.calls[0], 'GET', '/octo-org/-/repos');
});

test('repos.list search uses /search/public-repos and slices locally without actor lookups', async () => {
  const h = cnbHarness([
    response(
      '/search/public-repos',
      [repoDto(), repoDto({ id: 'repo-2', path: 'octo-org/two', name: 'two' })],
      {
        query: { key: 'demo', topN: '1' },
      },
    ),
    response(
      '/search/public-repos',
      [repoDto(), repoDto({ id: 'repo-2', path: 'octo-org/two', name: 'two' })],
      {
        query: { key: 'demo', topN: '2' },
      },
    ),
  ]);

  const first = await h.provider.repos.list({ query: 'demo', limit: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0]?.fullName, REPO);
  assert.ok(first.cursor, 'expected a local cursor when a full page is sliced');

  const second = await h.provider.repos.list({ query: 'demo', limit: 1, cursor: first.cursor });
  assert.equal(second.items.length, 1);
  assert.equal(second.items[0]?.fullName, 'octo-org/two');
  assert.equal(second.cursor, undefined);

  assert.equal(h.calls.length, 2);
  assertCnbCall(h.calls[0], 'GET', '/search/public-repos', { key: 'demo', topN: 1 });
  assertCnbCall(h.calls[1], 'GET', '/search/public-repos', { key: 'demo', topN: 2 });
  assert.equal(
    h.calls.some((call) => call.path.startsWith('/users/')),
    false,
  );
});

test('repos.create posts the supported body and drops template/README inputs', async () => {
  const h = cnbHarness([
    response('/octo-org/-/repos', repoDto({ name: 'new-repo', path: 'octo-org/new-repo' }), {
      method: 'POST',
      status: 201,
    }),
    response(
      '/users/octo-org',
      userDto({ id: 'org-1', username: 'octo-org', type: 'organization' }),
    ),
  ]);

  const repo = await h.provider.repos.create({
    name: 'new-repo',
    owner: 'octo-org',
    description: 'Fresh repository',
    visibility: 'private',
    isTemplate: true,
    initializeWithReadme: true,
  });

  assert.equal(repo.fullName, 'octo-org/new-repo');
  assert.equal(h.calls.length, 2);
  assertCnbCall(h.calls[0], 'POST', '/octo-org/-/repos');
  assert.deepEqual(recordedBody(h.calls[0]), {
    name: 'new-repo',
    description: 'Fresh repository',
    visibility: 'private',
  });
  assert.equal((h.calls[0]?.headers?.['content-type'] ?? '').startsWith('application/json'), true);
});

test('repos.create falls back to GET repo + /git/head on a bodyless 201', async () => {
  const h = cnbHarness([
    response('/octo-org/-/repos', undefined, { method: 'POST', status: 201, rawBody: '' }),
    response(REPO_PATH, repoDto({ description: 'Fresh repository' })),
    response(`${REPO_PATH}/-/git/head`, headDto()),
    response(
      '/users/octo-org',
      userDto({ id: 'org-1', username: 'octo-org', type: 'organization' }),
    ),
  ]);

  const repo = await h.provider.repos.create({
    name: 'demo-project',
    description: 'Fresh repository',
  });

  assert.equal(repo.fullName, REPO);
  assert.equal(repo.defaultBranch, 'main');
  assert.deepEqual(
    h.calls.map((call) => `${call.method} ${call.path}`),
    [
      'POST /octo-org/-/repos',
      `GET ${REPO_PATH}`,
      `GET ${REPO_PATH}/-/git/head`,
      'GET /users/octo-org',
    ],
  );
});

test('repos.create rejects internal visibility before any HTTP request', async () => {
  const h = cnbHarness([]);
  await assert.rejects(
    h.provider.repos.create({ name: 'demo', owner: 'octo-org', visibility: 'internal' }),
    (err: unknown) => {
      assert.ok(err instanceof CapabilityUnsupportedError);
      assert.equal(err.capability, 'repos.internalVisibility');
      assert.equal(err.reason, 'unsupported');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test('repos.create requires an owner slug when no account is configured', async () => {
  const h = cnbHarness([]);
  // The harness remote always carries an account; a blank owner overrides it to an invalid slug.
  await assert.rejects(h.provider.repos.create({ name: 'demo', owner: '' }), (err: unknown) => {
    assert.ok(err instanceof ValidationError);
    return true;
  });
  assert.equal(h.calls.length, 0);
});

test('repos.update PATCHes description/site/topics and re-reads repo + head', async () => {
  const h = cnbHarness([
    response(REPO_PATH, repoDto(), {
      method: 'PATCH',
      body: repoDto({
        description: 'Updated',
        site: 'https://docs.example.invalid',
        topics: 'a,b',
      }),
    }),
    response(
      REPO_PATH,
      repoDto({ description: 'Updated', site: 'https://docs.example.invalid', topics: 'a,b' }),
    ),
    response(`${REPO_PATH}/-/git/head`, headDto()),
    response(
      '/users/octo-org',
      userDto({ id: 'org-1', username: 'octo-org', type: 'organization' }),
    ),
  ]);

  const repo = await h.provider.repos.update(REPO, {
    description: 'Updated',
    homepage: 'https://docs.example.invalid',
    topics: ['a', 'b'],
    visibility: 'public',
    defaultBranch: 'develop',
  });

  assert.equal(repo.description, 'Updated');
  assert.equal(repo.homepage, 'https://docs.example.invalid');
  assert.deepEqual(repo.topics, ['a', 'b']);
  assert.equal(h.calls.length, 4);
  assertCnbCall(h.calls[0], 'PATCH', REPO_PATH);
  assert.deepEqual(recordedBody(h.calls[0]), {
    description: 'Updated',
    site: 'https://docs.example.invalid',
    topics: ['a', 'b'],
  });
});

test('repos.archive and repos.unarchive POST settings actions and re-read repo + head', async () => {
  for (const [method, action, archived] of [
    ['archive', 'archive', true],
    ['unarchive', 'unarchive', false],
  ] as const) {
    const h = cnbHarness(
      [
        response(`${REPO_PATH}/-/settings/${action}`, {}, { method: 'POST' }),
        response(REPO_PATH, repoDto({ status: archived ? 1 : 0 })),
        response(`${REPO_PATH}/-/git/head`, headDto()),
        response(
          '/users/octo-org',
          userDto({ id: 'org-1', username: 'octo-org', type: 'organization' }),
        ),
      ],
      { includeRaw: true },
    );
    const repo = await h.provider.repos[method](REPO);
    assert.equal(repo.isArchived, archived);
    assert.equal(h.calls.length, 4);
    assertCnbCall(h.calls[0], 'POST', `${REPO_PATH}/-/settings/${action}`);
    assert.deepEqual(recordedBody(h.calls[0]), {});
  }
});

test('repos.delete is destructive-gated before any request', async () => {
  const h = cnbHarness([]);
  await assert.rejects(h.provider.repos.delete(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.delete');
    assert.equal(err.reason, 'disabled');
    return true;
  });
  assert.equal(h.calls.length, 0);
});

test('repos.delete performs the two-step x-cnb-identity-ticket handshake', async () => {
  const h = cnbHarness(
    [
      response(REPO_PATH, undefined, {
        method: 'DELETE',
        rawBody: '',
        headers: { 'content-type': 'application/json', 'x-cnb-identity-ticket': 'ticket-1' },
      }),
      response(REPO_PATH, undefined, { method: 'DELETE', rawBody: '', status: 204 }),
    ],
    { allowDestructive: true },
  );

  await h.provider.repos.delete(REPO);

  assert.equal(h.calls.length, 2);
  assertCnbCall(h.calls[0], 'DELETE', REPO_PATH);
  assert.equal(h.calls[0]?.headers?.['x-cnb-identity-ticket'], undefined);
  assertCnbCall(h.calls[1], 'DELETE', REPO_PATH);
  assertCnbHeaders(h.calls[1], 'ticket-1');
});

test('repos.delete accepts a ticket from a JSON response body alias', async () => {
  const h = cnbHarness(
    [
      response(REPO_PATH, { data: { identity_ticket: 'ticket-from-body' } }, { method: 'DELETE' }),
      response(REPO_PATH, undefined, { method: 'DELETE', rawBody: '', status: 204 }),
    ],
    { allowDestructive: true },
  );

  await h.provider.repos.delete(REPO);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1]?.headers?.['x-cnb-identity-ticket'], 'ticket-from-body');
});

test('repos.delete fails without blind retry when the first DELETE returns no ticket', async () => {
  const h = cnbHarness(
    [
      response(
        REPO_PATH,
        { ok: true },
        {
          method: 'DELETE',
          headers: { 'content-type': 'application/json', 'x-request-id': 'req-no-ticket' },
        },
      ),
      response(REPO_PATH, { ok: true }, { method: 'DELETE' }),
    ],
    { allowDestructive: true },
  );

  await assert.rejects(h.provider.repos.delete(REPO), (err: unknown) => {
    assert.ok(err instanceof UpstreamError);
    assert.match(err.message, /x-cnb-identity-ticket/);
    assert.equal(err.operation, 'repos.delete');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('repos.readme rejects as unsupported before any HTTP request', async () => {
  const h = cnbHarness([]);
  await assert.rejects(h.provider.repos.readme(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.readme');
    assert.equal(err.reason, 'unsupported');
    return true;
  });
  assert.equal(h.calls.length, 0);
});

test('repositoryCapabilities fetches only the repository DTO and caches the result', async () => {
  const h = cnbHarness([response(REPO_PATH, repoDto())]);

  const first = await h.provider.repositoryCapabilities(REPO);
  const second = await h.provider.repositoryCapabilities(REPO);

  assert.deepEqual(first, second);
  assert.equal(first.host, 'cnb');
  assert.equal(first.repo, REPO);
  assert.equal(first.features.issues, true);
  assert.equal(first.features.pullRequests, true);
  assert.equal(first.features.labels, true);
  assert.equal(first.features.milestones, false);
  assert.equal(first.features.discussions, false);
  assert.equal(first.features.wiki, false);
  assert.equal(h.calls.length, 1);
  assertCnbCall(h.calls[0], 'GET', REPO_PATH);
});

test('repos.get fixture with an includeRaw raw envelope keeps canonical fields intact', async () => {
  const h = cnbScenario('repository.get.ok', { includeRaw: true });
  const repo = await h.provider.repos.get(REPO);
  assert.equal(repo.raw?.host, 'cnb');
  assert.equal((repo.raw?.payload as { id?: string } | undefined)?.id, 'repo-1');
});
