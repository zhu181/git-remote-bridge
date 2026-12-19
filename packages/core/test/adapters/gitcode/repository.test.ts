import assert from 'node:assert/strict';
import { test } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  NotFoundError,
  RepoRefInvalidError,
  UpstreamError,
  ValidationError,
  type Repo,
} from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import {
  assertGitCodeHeaders,
  assertJsonCall,
  gitcodeHarness,
  gitcodeScenario,
  parseJsonBody,
  repoDto,
  REPO,
  REPO_PATH,
} from './helpers.js';

test('repos.get maps the recorded repository fixture and sends Bearer auth', async () => {
  const h = gitcodeScenario('repository.get.ok');
  const repo: Repo = await h.provider.repos.get(REPO);

  assert.equal(repo.host, 'gitcode');
  assert.equal(repo.id, '1234567');
  assert.equal(repo.uid, REPO);
  assert.equal(repo.fullName, REPO);
  assert.equal(repo.name, 'demo-project');
  assert.equal(repo.owner.login, 'octo-org');
  assert.equal(repo.owner.kind, 'organization');
  assert.equal(repo.visibility, 'private');
  assert.equal(repo.defaultBranch, 'main');
  assert.equal(repo.url, 'https://gitcode.example.invalid/octo-org/demo-project');
  assert.deepEqual(repo.topics, []);
  assert.deepEqual(repo.license, { key: '', name: 'MIT License', spdxId: null });
  assert.equal(h.calls.length, 1);
  const call = h.calls[0];
  assert.equal(call?.method, 'GET');
  assert.equal(call?.path, REPO_PATH);
  assert.equal(call?.query, undefined);
  assertGitCodeHeaders(call);
});

test('repositoryCapabilities GETs the repository once and caches the flags', async () => {
  const h = gitcodeHarness([{ path: REPO_PATH, body: repoDto() }]);
  const provider = h.provider;
  const caps = await provider.repositoryCapabilities(REPO);
  const again = await provider.repositoryCapabilities(REPO);
  assert.equal(caps.host, 'gitcode');
  assert.equal(caps.repo, REPO);
  assert.equal(caps.features.issues, true);
  assert.equal(caps.features.pullRequests, true);
  assert.equal(caps.features.labels, true);
  assert.equal(caps.features.milestones, true);
  assert.equal(caps.features.discussions, false);
  assert.equal(caps.features.wiki, false);
  assert.equal(again, caps);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.operation, 'provider.repositoryCapabilities');
  assert.equal(provider.capabilities().host, 'gitcode');
  assert.equal(provider.rateLimit().host, 'gitcode');
});

test('repos.get includeRaw attaches the gitcode.rest raw envelope and request id', async () => {
  const h = gitcodeScenario('repository.get.ok', { includeRaw: true });
  const repo = await h.provider.repos.get(REPO);
  assert.equal(repo.raw?.host, 'gitcode');
  assert.equal(repo.raw?.source, 'gitcode.rest');
  assert.ok((repo.raw?.fetchedAt ?? '').length > 0);
  assert.equal((repo.raw?.payload as Record<string, unknown>)['id'], 1234567);
  assert.equal(h.calls.length, 1);
});

test('repos.get maps the recorded 404 fixture to NotFoundError', async () => {
  const h = gitcodeScenario('repository.get.not-found');
  await assert.rejects(h.provider.repos.get(REPO), (err: unknown) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, 'not_found');
    assert.equal(err.host, 'gitcode');
    assert.equal(err.status, 404);
    assert.equal(err.details?.hostRequestId, 'req-gitcode-repo-not-found-1');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('repos.list uses account, search and order query parameters', async () => {
  const h = gitcodeHarness([
    { path: '/user/repos', body: [repoDto()] },
    {
      path: '/users/other-user/repos',
      body: [repoDto({ full_name: 'other-user/other', name: 'other', path: 'other' })],
    },
    {
      path: '/search/repositories',
      query: { q: 'bridge', page: '1', per_page: '30' },
      body: [repoDto()],
    },
  ]);
  const provider = h.provider;
  const own = await provider.repos.list({
    limit: 10,
    order: { field: 'created', direction: 'asc' },
  });
  assert.equal(own.items.length, 1);
  assert.equal(own.cursor, undefined);
  assert.equal(h.calls[0]?.path, '/user/repos');
  assert.deepEqual(h.calls[0]?.query, {
    page: '1',
    per_page: '10',
    sort: 'created_at',
    direction: 'asc',
  });

  await provider.repos.list({ account: 'other-user' });
  assert.equal(h.calls[1]?.path, '/users/other-user/repos');
  assert.deepEqual(h.calls[1]?.query, { page: '1', per_page: '30' });

  const searched = await provider.repos.list({ query: 'bridge' });
  assert.equal(searched.items[0]?.fullName, REPO);
  assert.equal(h.calls[2]?.path, '/search/repositories');
  assert.deepEqual(h.calls[2]?.query, { page: '1', per_page: '30', q: 'bridge' });
  assert.equal(h.calls.length, 3);
});

test('repos.list cursor pagination encodes the next page and decodes it', async () => {
  const items = [
    repoDto(),
    repoDto({ id: 2, full_name: 'octo-org/two', name: 'two', path: 'two' }),
  ];
  const h = gitcodeHarness([
    { path: '/user/repos', query: { page: '1', per_page: '2' }, body: items },
    { path: '/user/repos', query: { page: '2', per_page: '2' }, body: [items[0]] },
  ]);
  const first = await h.provider.repos.list({ limit: 2 });
  assert.equal(first.items.length, 2);
  assert.ok(first.cursor?.startsWith('grb_'));
  const decoded = decodePageCursor(first.cursor ?? '', 'gitcode');
  assert.equal(decoded.page, 2);
  assert.equal(decoded.perPage, 2);
  const second = await h.provider.repos.list({
    limit: 2,
    ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
  });
  assert.equal(second.items.length, 1);
  assert.equal(second.cursor, undefined);
  assert.deepEqual(h.calls[1]?.query, { page: '2', per_page: '2' });
});

test('repos.create posts JSON to user or org endpoints with required defaults', async () => {
  const h = gitcodeHarness([
    { method: 'POST', path: '/user/repos', status: 201, body: repoDto() },
    {
      method: 'POST',
      path: '/orgs/octo-org/repos',
      status: 201,
      body: repoDto({ full_name: 'octo-org/new-project', name: 'new-project' }),
    },
  ]);
  const provider = h.provider;
  const created = await provider.repos.create({
    name: 'demo-project',
    description: 'Created from test',
    visibility: 'private',
  });
  assert.equal(created.fullName, REPO);
  assertJsonCall(h.calls[0]);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    name: 'demo-project',
    default_branch: 'main',
    repository_type: 'code',
    description: 'Created from test',
    private: true,
    public: false,
  });

  const orgRepo = await provider.repos.create({
    name: 'new-project',
    owner: 'octo-org',
    visibility: 'public',
  });
  assert.equal(orgRepo.fullName, 'octo-org/new-project');
  assert.equal(h.calls[1]?.path, '/orgs/octo-org/repos');
  assert.deepEqual(parseJsonBody(h.calls[1]), {
    name: 'new-project',
    default_branch: 'main',
    repository_type: 'code',
    private: false,
    public: true,
  });

  await assert.rejects(provider.repos.create({ name: '   ' }), (err: unknown) => {
    assert.ok(err instanceof ValidationError);
    return true;
  });
  assert.equal(h.calls.length, 2);
});

test('repos.update patches JSON, marks name, re-fetches partial responses and degrades internal', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: REPO_PATH, body: repoDto({ description: 'Updated' }) },
    { path: REPO_PATH, body: repoDto({ description: 'Updated' }) },
    { method: 'PATCH', path: REPO_PATH, body: { name: 'demo-project' } },
  ]);
  const provider = h.provider;
  const updated = await provider.repos.update(REPO, {
    description: 'Updated',
    defaultBranch: 'trunk',
    topics: ['bridge', 'git'],
    visibility: 'internal',
    homepage: 'https://docs.example.invalid',
  });
  assert.equal(updated.description, 'Updated');
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    name: 'demo-project',
    description: 'Updated',
    homepage: 'https://docs.example.invalid',
    default_branch: 'trunk',
    tags: ['bridge', 'git'],
    visibility: 'private',
    private: true,
  });
  assert.equal(h.calls.length, 1);

  // A partial PATCH body triggers a follow-up GET.
  const refreshed = await provider.repos.update(REPO, { description: 'Updated' });
  assert.equal(refreshed.description, 'Updated');
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[1]?.method, 'PATCH');
  assert.equal(h.calls[1]?.path, REPO_PATH);
  assert.equal(h.calls[2]?.method, 'GET');
  assert.equal(h.calls[2]?.path, REPO_PATH);
});

test('repos.archive PUTs the org status endpoint then verifies the read-back', async () => {
  const h = gitcodeHarness([
    { method: 'PUT', path: '/org/octo-org/repo/demo-project/status', body: { status: 2 } },
    { path: REPO_PATH, body: repoDto({ archived: true, status: 2 }) },
    { method: 'PUT', path: '/org/octo-org/repo/demo-project/status', body: { status: 0 } },
    { path: REPO_PATH, body: repoDto({ archived: false, status: 0 }) },
  ]);
  const archived = await h.provider.repos.archive(REPO);
  assert.equal(archived.isArchived, true);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'PUT');
  assert.equal(h.calls[0]?.path, '/org/octo-org/repo/demo-project/status');
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), { status: 2 });

  const unarchived = await h.provider.repos.unarchive(REPO);
  assert.equal(unarchived.isArchived, false);
  assert.deepEqual(parseJsonBody(h.calls[2]), { status: 0 });
});

test('repos.archive rejects a known personal owner before HTTP', async () => {
  const h = gitcodeHarness([
    {
      path: REPO_PATH,
      body: repoDto({ owner: { id: 43, login: 'octo-org', type: 'User' } }),
    },
  ]);
  await h.provider.repos.get(REPO);
  assert.equal(h.calls.length, 1);
  await assert.rejects(h.provider.repos.archive(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.archive');
    assert.equal(err.reason, 'unsupported');
    assert.equal(err.scope, 'repository');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('repos.archive fails when the read-back does not show the archived state', async () => {
  const h = gitcodeHarness([
    { method: 'PUT', path: '/org/octo-org/repo/demo-project/status', body: { status: 2 } },
    { path: REPO_PATH, body: repoDto({ archived: false, status: 0 }) },
  ]);
  await assert.rejects(h.provider.repos.archive(REPO), (err: unknown) => {
    assert.ok(err instanceof UpstreamError);
    assert.match(err.message, /repos\.archive read back isArchived=false instead of true/);
    return true;
  });
});

test('repos.delete and repos.readme enforce destructive and unsupported capabilities', async () => {
  const blocked = gitcodeHarness([]);
  await assert.rejects(blocked.provider.repos.delete(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.delete');
    assert.equal(err.reason, 'disabled');
    return true;
  });
  assert.equal(blocked.calls.length, 0);

  const allowed = gitcodeHarness([{ method: 'DELETE', path: REPO_PATH, status: 204 }], {
    allowDestructive: true,
  });
  await allowed.provider.repos.delete(REPO);
  assert.equal(allowed.calls.length, 1);
  assert.equal(allowed.calls[0]?.path, REPO_PATH);

  const readme = gitcodeHarness([]);
  await assert.rejects(readme.provider.repos.readme(REPO), (err: unknown) => {
    assert.ok(err instanceof CapabilityUnsupportedError);
    assert.equal(err.capability, 'repos.readme');
    assert.equal(err.reason, 'unsupported');
    return true;
  });
  assert.equal(readme.calls.length, 0);
});

test('repository references reject malformed paths before any HTTP', async () => {
  const h = gitcodeHarness([]);
  for (const bad of ['', 'owner/repo/extra', 'owner/../repo', 'own er/repo']) {
    await assert.rejects(h.provider.repos.get(bad), (err: unknown) => {
      assert.ok(err instanceof RepoRefInvalidError || err instanceof ValidationError);
      return true;
    });
  }
  assert.equal(h.calls.length, 0);
});
