import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  GITEA_WEB_BASE_URLS,
  giteaDateOnly,
  giteaRaw,
  giteaRepoRef,
  giteaTimestamp,
  giteaWebUrl,
  mapGiteaActor,
  mapGiteaMilestone,
  mapGiteaOwner,
  mapGiteaVisibility,
  mapRepository,
  type GiteaRepositoryDto,
} from '../../../../src/mapping/gitea/map-repository.js';

const OWNER = {
  id: 42,
  login: 'octo-org',
  full_name: 'Octo Organization',
  email: 'octo-org@example.invalid',
  avatar_url: 'https://gitea.example.invalid/avatars/42',
  html_url: 'https://gitea.example.invalid/octo-org',
};

const REPO: GiteaRepositoryDto = {
  id: 731,
  name: 'demo-project',
  full_name: 'octo-org/demo-project',
  description: 'a demo project',
  private: true,
  fork: false,
  template: false,
  archived: false,
  html_url: 'https://gitea.example.invalid/octo-org/demo-project',
  ssh_url: 'git@gitea.example.invalid:octo-org/demo-project.git',
  clone_url: 'https://gitea.example.invalid/octo-org/demo-project.git',
  website: 'https://demo.example.invalid',
  language: 'TypeScript',
  default_branch: 'main',
  topics: ['git', 'bridge'],
  stars_count: 12,
  forks_count: 3,
  watchers_count: 9,
  open_issues_count: 2,
  has_issues: true,
  has_pull_requests: true,
  has_wiki: false,
  created_at: '2024-03-01T10:00:00Z',
  updated_at: '2024-06-01T12:30:00+02:00',
  owner: OWNER,
};

test('mapRepository maps a Gitea payload to the canonical Repo', () => {
  assert.deepEqual(mapRepository(REPO, { host: 'gitea' }), {
    id: '731',
    uid: 'octo-org/demo-project',
    host: 'gitea',
    name: 'demo-project',
    fullName: 'octo-org/demo-project',
    owner: {
      id: '42',
      uid: 'octo-org',
      login: 'octo-org',
      name: 'Octo Organization',
      avatarUrl: 'https://gitea.example.invalid/avatars/42',
      kind: 'user',
      url: 'https://gitea.example.invalid/octo-org',
    },
    description: 'a demo project',
    visibility: 'private',
    defaultBranch: 'main',
    isFork: false,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url: 'https://gitea.example.invalid/octo-org/demo-project',
    homepage: 'https://demo.example.invalid',
    cloneUrl: 'https://gitea.example.invalid/octo-org/demo-project.git',
    sshUrl: 'git@gitea.example.invalid:octo-org/demo-project.git',
    language: 'TypeScript',
    topics: ['git', 'bridge'],
    stars: 12,
    forks: 3,
    watchers: 9,
    openIssues: 2,
    license: null,
    createdAt: '2024-03-01T10:00:00.000Z',
    updatedAt: '2024-06-01T10:30:00.000Z',
    pushedAt: null,
    defaultBranchProtected: null,
  });
});

test('mapRepository applies the documented defaults to a sparse payload', () => {
  assert.deepEqual(mapRepository({}, { host: 'forgejo' }), {
    id: '',
    uid: '',
    host: 'forgejo',
    name: '',
    fullName: '',
    owner: { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null },
    description: null,
    visibility: 'public',
    defaultBranch: null,
    isFork: false,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url: 'https://codeberg.org/',
    homepage: null,
    cloneUrl: null,
    sshUrl: null,
    language: null,
    topics: [],
    stars: 0,
    forks: 0,
    watchers: null,
    openIssues: 0,
    license: null,
    createdAt: '',
    updatedAt: '',
    pushedAt: null,
    defaultBranchProtected: null,
  });
});

test('mapRepository normalizes empty strings to null and keeps the fork/archive flags', () => {
  const repo = mapRepository(
    {
      id: '900',
      full_name: 'octo-org/forked',
      name: 'forked',
      description: '',
      website: '',
      language: '',
      fork: true,
      archived: true,
      template: true,
      topics: null,
      html_url: 'https://codeberg.org/octo-org/forked.git',
    },
    { host: 'forgejo', defaultBranchProtected: true },
  );
  assert.equal(repo.description, null);
  assert.equal(repo.homepage, null);
  assert.equal(repo.language, null);
  assert.equal(repo.isFork, true);
  assert.equal(repo.isArchived, true);
  assert.equal(repo.isTemplate, true);
  assert.deepEqual(repo.topics, []);
  assert.equal(repo.url, 'https://codeberg.org/octo-org/forked');
  assert.equal(repo.defaultBranchProtected, true);
  assert.equal(repo.host, 'forgejo');
});

test('mapGiteaVisibility reports internal before private and public otherwise', () => {
  assert.equal(mapGiteaVisibility({ internal: true, private: true }), 'internal');
  assert.equal(mapGiteaVisibility({ private: true }), 'private');
  assert.equal(mapGiteaVisibility({ internal: false, private: false }), 'public');
  assert.equal(mapGiteaVisibility({}), 'public');
});

test('mapGiteaActor reads the host login aliases and never invents an account kind', () => {
  assert.deepEqual(mapGiteaActor({ id: 7, username: 'octo-user', full_name: 'Octo User' }), {
    id: '7',
    uid: 'octo-user',
    login: 'octo-user',
    name: 'Octo User',
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.deepEqual(mapGiteaActor({ login_name: 'bot-user', type: 'Bot' }), {
    id: '',
    uid: 'bot-user',
    login: 'bot-user',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.deepEqual(mapGiteaActor(null), {
    id: '',
    uid: '',
    login: '',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.deepEqual(mapGiteaOwner({ owner: null }), mapGiteaActor(null));
});

test('giteaRaw attaches the product-specific envelope only when includeRaw is on', () => {
  assert.equal(giteaRaw(REPO, { host: 'gitea' }), undefined);
  assert.equal(giteaRaw(REPO, undefined), undefined);
  assert.deepEqual(giteaRaw(REPO, { host: 'gitea', includeRaw: true }), {
    host: 'gitea',
    source: 'gitea.rest',
    payload: REPO,
    fetchedAt: '',
  });
  assert.deepEqual(
    giteaRaw(
      { id: 1 },
      { host: 'forgejo', includeRaw: true, fetchedAt: '2024-06-01T00:00:00.000Z' },
    ),
    {
      host: 'forgejo',
      source: 'forgejo.rest',
      payload: { id: 1 },
      fetchedAt: '2024-06-01T00:00:00.000Z',
    },
  );
  const mapped = mapRepository(REPO, { host: 'gitea', includeRaw: true });
  assert.equal(mapped.raw?.source, 'gitea.rest');
});

test('giteaTimestamp and giteaDateOnly normalize host timestamps', () => {
  assert.equal(giteaTimestamp('2024-03-01T10:00:00Z'), '2024-03-01T10:00:00.000Z');
  assert.equal(giteaTimestamp('2024-06-01T12:30:00+02:00'), '2024-06-01T10:30:00.000Z');
  assert.equal(giteaTimestamp('not-a-date'), 'not-a-date');
  assert.equal(giteaTimestamp(''), null);
  assert.equal(giteaTimestamp(null), null);
  assert.equal(giteaDateOnly('2024-06-30T23:59:59Z'), '2024-06-30');
  assert.equal(giteaDateOnly('2024-06-30'), '2024-06-30');
  assert.equal(giteaDateOnly('30.06.2024'), '30.06.2024');
  assert.equal(giteaDateOnly(''), null);
});

test('giteaWebUrl strips the clone suffix and giteaRepoRef falls back to the product web base', () => {
  assert.equal(
    giteaWebUrl('https://gitea.example.invalid/octo-org/demo-project.git'),
    'https://gitea.example.invalid/octo-org/demo-project',
  );
  assert.equal(giteaWebUrl(''), null);
  assert.deepEqual(
    giteaRepoRef({
      host: 'forgejo',
      owner: 'octo-org',
      name: 'demo-project',
      fullName: 'octo-org/demo-project',
    }),
    {
      host: 'forgejo',
      id: null,
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://codeberg.org/octo-org/demo-project',
    },
  );
  assert.deepEqual(
    giteaRepoRef({
      host: 'gitea',
      owner: 'octo-org',
      name: 'demo-project',
      fullName: 'octo-org/demo-project',
      id: '731',
      webUrl: 'https://gitea.example.invalid/octo-org/demo-project',
    }),
    {
      host: 'gitea',
      id: '731',
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://gitea.example.invalid/octo-org/demo-project',
    },
  );
  assert.equal(GITEA_WEB_BASE_URLS.gitea, 'https://gitea.com');
  assert.equal(GITEA_WEB_BASE_URLS.forgejo, 'https://codeberg.org');
});

test('mapGiteaMilestone maps the host id into the canonical milestone reference', () => {
  assert.equal(mapGiteaMilestone(null, 'octo-org/demo-project'), null);
  assert.deepEqual(
    mapGiteaMilestone(
      { id: 501, title: 'v0.2', description: '', due_on: '2024-07-31T23:59:59Z', state: 'closed' },
      'octo-org/demo-project',
    ),
    {
      id: '501',
      uid: 'octo-org/demo-project#milestones/501',
      title: 'v0.2',
      description: null,
      dueOn: '2024-07-31',
      state: 'closed',
    },
  );
  assert.deepEqual(mapGiteaMilestone({}, 'a/b'), {
    id: '',
    uid: 'a/b#milestones/',
    title: '',
    description: null,
    dueOn: null,
    state: 'open',
  });
});
