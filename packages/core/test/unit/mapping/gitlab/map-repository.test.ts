import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  gitlabRaw,
  gitlabTimestamp,
  gitlabVisibility,
  mapGitLabActor,
  mapGitLabOwner,
  mapRepository,
  type GitLabRepositoryDto,
} from '../../../../src/mapping/gitlab/map-repository.js';

const PROJECT: GitLabRepositoryDto = {
  id: 4219,
  path: 'platform',
  path_with_namespace: 'acme/platform',
  description: 'The platform',
  visibility: 'private',
  default_branch: 'main',
  archived: false,
  web_url: 'https://gitlab.com/acme/platform',
  http_url_to_repo: 'https://gitlab.com/acme/platform.git',
  ssh_url_to_repo: 'git@gitlab.com:acme/platform.git',
  language: 'TypeScript',
  topics: ['web', 'api'],
  star_count: 3,
  forks_count: 1,
  open_issues_count: 12,
  license: { key: 'mit', name: 'MIT License', spdx_id: 'MIT' },
  created_at: '2026-03-01T09:00:00.000Z',
  last_activity_at: '2026-03-05T10:00:00.000Z',
  default_branch_protected: true,
  namespace: {
    id: 77,
    path: 'acme',
    full_path: 'acme',
    kind: 'group',
    name: 'Acme',
    web_url: 'https://gitlab.com/acme',
  },
};

test('mapRepository maps the full project (spec 02 §5.1)', () => {
  assert.deepEqual(mapRepository(PROJECT), {
    id: '4219',
    uid: 'acme/platform',
    host: 'gitlab',
    name: 'platform',
    fullName: 'acme/platform',
    owner: {
      id: '77',
      uid: 'acme',
      login: 'acme',
      name: 'Acme',
      avatarUrl: null,
      kind: 'group',
      url: 'https://gitlab.com/acme',
    },
    description: 'The platform',
    visibility: 'private',
    defaultBranch: 'main',
    isFork: false,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url: 'https://gitlab.com/acme/platform',
    homepage: 'https://gitlab.com/acme/platform',
    cloneUrl: 'https://gitlab.com/acme/platform.git',
    sshUrl: 'git@gitlab.com:acme/platform.git',
    language: 'TypeScript',
    topics: ['web', 'api'],
    stars: 3,
    forks: 1,
    watchers: null,
    openIssues: 12,
    license: { key: 'mit', name: 'MIT License', spdxId: 'MIT' },
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-05T10:00:00.000Z',
    pushedAt: '2026-03-05T10:00:00.000Z',
    defaultBranchProtected: true,
  });
});

test('mapRepository falls back to tag_list and reports forks', () => {
  const dto: GitLabRepositoryDto = {
    ...PROJECT,
    tag_list: ['legacy'],
    forked_from_project: { id: 1, path_with_namespace: 'up/stream' },
    archived: true,
    visibility: 'public',
    license: null,
  };
  delete dto.topics;
  const repo = mapRepository(dto);
  assert.equal(repo.topics[0], 'legacy');
  assert.equal(repo.isFork, true);
  assert.equal(repo.isArchived, true);
  assert.equal(repo.visibility, 'public');
  assert.equal(repo.license, null);
});

test('mapRepository attaches the untouched payload when includeRaw', () => {
  const fetchedAt = '2026-03-06T00:00:00.000Z';
  const repo = mapRepository(PROJECT, { includeRaw: true, fetchedAt });
  assert.deepEqual(repo.raw, {
    host: 'gitlab',
    source: 'gitlab.rest',
    payload: PROJECT,
    fetchedAt,
  });
  assert.deepEqual(mapRepository(PROJECT).raw, undefined);
});

test('mapRepository maps a minimal project without inventing values', () => {
  const repo = mapRepository({ id: 9, path_with_namespace: 'a/b', path: 'b' });
  assert.equal(repo.owner.login, '');
  assert.equal(repo.description, null);
  assert.equal(repo.defaultBranch, null);
  assert.deepEqual(repo.topics, []);
  assert.equal(repo.stars, 0);
  assert.equal(repo.license, null);
  assert.equal(repo.createdAt, '');
  assert.equal(repo.pushedAt, null);
  assert.equal(repo.defaultBranchProtected, null);
});

test('mapRepository maps a user namespace owner', () => {
  const repo = mapRepository({
    path_with_namespace: 'ada/gem',
    path: 'gem',
    namespace: { id: 5, path: 'ada', full_path: 'ada', kind: 'user', name: 'Ada' },
  });
  assert.equal(repo.owner.kind, 'user');
  assert.equal(repo.owner.login, 'ada');
});

test('mapGitLabActor maps users and bots, null to an empty actor', () => {
  assert.deepEqual(
    mapGitLabActor({ id: 1, username: 'ada', name: 'Ada', avatar_url: 'a.png', web_url: 'u' }),
    {
      id: '1',
      uid: 'ada',
      login: 'ada',
      name: 'Ada',
      avatarUrl: 'a.png',
      kind: 'user',
      url: 'u',
    },
  );
  assert.equal(mapGitLabActor({ id: 2, username: 'ci', state: 'bot' }).kind, 'bot');
  assert.deepEqual(mapGitLabActor(null), {
    id: '',
    uid: '',
    login: '',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
});

test('mapGitLabOwner falls back to the owner user when namespace is absent', () => {
  const owner = mapGitLabOwner({ path_with_namespace: 'a/b', owner: { id: 3, username: 'a' } });
  assert.equal(owner.login, 'a');
});

test('mapGitLabOwner maps an unknown namespace kind to service', () => {
  const owner = mapGitLabOwner({
    path_with_namespace: 'a/b',
    namespace: { id: 4, path: 'svc', kind: 'somethingelse' },
  });
  assert.equal(owner.kind, 'service');
});

test('gitlabTimestamp normalizes and nulls', () => {
  assert.equal(gitlabTimestamp('2026-03-01T09:00:00Z'), '2026-03-01T09:00:00.000Z');
  assert.equal(gitlabTimestamp(null), null);
  assert.equal(gitlabTimestamp(''), null);
  assert.equal(gitlabTimestamp('not-a-date'), 'not-a-date');
});

test('gitlabVisibility maps the canonical values', () => {
  assert.equal(gitlabVisibility('public'), 'public');
  assert.equal(gitlabVisibility('private'), 'private');
  assert.equal(gitlabVisibility('internal'), 'internal');
  assert.equal(gitlabVisibility(undefined), 'internal');
});

test('gitlabRaw is undefined unless includeRaw', () => {
  const payload = { id: 1 };
  assert.equal(gitlabRaw(payload, undefined), undefined);
  assert.equal(gitlabRaw(payload, { includeRaw: false }), undefined);
  assert.deepEqual(gitlabRaw(payload, { includeRaw: true }), {
    host: 'gitlab',
    source: 'gitlab.rest',
    payload,
    fetchedAt: '',
  });
});
