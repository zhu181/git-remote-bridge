import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  giteeDateOnly,
  giteeRaw,
  giteeRepoRef,
  giteeTimestamp,
  giteeWebUrl,
  mapGiteeActor,
  mapGiteeActorKind,
  mapGiteeMilestone,
  mapGiteeOwner,
  mapGiteeVisibility,
  mapRepository,
  type GiteeRepositoryDto,
} from '../../../../src/mapping/gitee/map-repository.js';

const REPO: GiteeRepositoryDto = {
  id: 1234567,
  full_name: 'gitee-org/demo-project',
  path: 'demo-project',
  name: 'demo-project',
  human_name: 'Demo Project',
  description: 'The demo project',
  private: true,
  public: false,
  internal: false,
  fork: false,
  html_url: 'https://gitee.com/gitee-org/demo-project.git',
  ssh_url: 'git@gitee.com:gitee-org/demo-project.git',
  default_branch: 'main',
  homepage: 'https://gitee.com/gitee-org/demo-project',
  language: 'TypeScript',
  license: 'MIT License',
  stargazers_count: 3,
  forks_count: 1,
  watchers_count: 5,
  open_issues_count: 12,
  created_at: '2026-03-01T09:00:00+08:00',
  updated_at: '2026-03-05T18:00:00+08:00',
  pushed_at: '2026-03-05T19:00:00+08:00',
  has_issues: true,
  owner: {
    id: 77,
    login: 'gitee-org',
    name: 'Gitee Org',
    avatar_url: 'https://gitee.com/avatars/gitee-org.png',
    html_url: 'https://gitee.com/gitee-org',
    type: 'Organization',
  },
};

test('mapRepository maps the full Gitee repository payload (spec 3.2.3)', () => {
  assert.deepEqual(mapRepository(REPO, { defaultBranchProtected: true }), {
    id: '1234567',
    uid: 'gitee-org/demo-project',
    host: 'gitee',
    name: 'demo-project',
    fullName: 'gitee-org/demo-project',
    owner: {
      id: '77',
      uid: 'gitee-org',
      login: 'gitee-org',
      name: 'Gitee Org',
      avatarUrl: 'https://gitee.com/avatars/gitee-org.png',
      kind: 'organization',
      url: 'https://gitee.com/gitee-org',
    },
    description: 'The demo project',
    visibility: 'private',
    defaultBranch: 'main',
    isFork: false,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url: 'https://gitee.com/gitee-org/demo-project',
    homepage: 'https://gitee.com/gitee-org/demo-project',
    cloneUrl: 'https://gitee.com/gitee-org/demo-project.git',
    sshUrl: 'git@gitee.com:gitee-org/demo-project.git',
    language: 'TypeScript',
    topics: [],
    stars: 3,
    forks: 1,
    watchers: 5,
    openIssues: 12,
    license: { key: '', name: 'MIT License', spdxId: null },
    createdAt: '2026-03-01T01:00:00.000Z',
    updatedAt: '2026-03-05T10:00:00.000Z',
    pushedAt: '2026-03-05T11:00:00.000Z',
    defaultBranchProtected: true,
  });
});

test('mapRepository defaults missing/null fields without fabricating values', () => {
  const minimal: GiteeRepositoryDto = {
    full_name: 'gitee-org/minimal',
    html_url: 'https://gitee.com/gitee-org/minimal.git',
    description: null,
    default_branch: null,
    homepage: null,
    license: '',
    fork: null,
    owner: null,
  };
  const mapped = mapRepository(minimal);
  assert.equal(mapped.id, '');
  assert.equal(mapped.uid, 'gitee-org/minimal');
  assert.equal(mapped.name, '');
  assert.deepEqual(mapped.owner, {
    id: '',
    uid: '',
    login: '',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.equal(mapped.description, null);
  assert.equal(mapped.visibility, 'public');
  assert.equal(mapped.defaultBranch, null);
  assert.equal(mapped.isFork, false);
  assert.equal(mapped.isArchived, false);
  assert.equal(mapped.isDisabled, false);
  assert.equal(mapped.isTemplate, false);
  assert.equal(mapped.url, 'https://gitee.com/gitee-org/minimal');
  assert.equal(mapped.cloneUrl, 'https://gitee.com/gitee-org/minimal.git');
  assert.equal(mapped.homepage, null);
  assert.equal(mapped.language, null);
  assert.equal(mapped.sshUrl, null);
  assert.deepEqual(mapped.topics, []);
  assert.equal(mapped.stars, 0);
  assert.equal(mapped.forks, 0);
  assert.equal(mapped.watchers, null);
  assert.equal(mapped.openIssues, 0);
  assert.equal(mapped.license, null);
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.pushedAt, null);
  assert.equal(mapped.defaultBranchProtected, null);
  assert.equal('raw' in mapped, false);
});

test('mapGiteeVisibility resolves internal/private/public booleans', () => {
  assert.equal(mapGiteeVisibility({ internal: true, private: true, public: false }), 'internal');
  assert.equal(mapGiteeVisibility({ internal: false, private: true }), 'private');
  assert.equal(mapGiteeVisibility({ public: false }), 'private');
  assert.equal(mapGiteeVisibility({ public: true, private: false }), 'public');
  assert.equal(mapGiteeVisibility({}), 'public');
});

test('mapGiteeOwner falls back to namespace and maps actor kinds', () => {
  const owner = mapGiteeOwner({
    owner: null,
    namespace: {
      id: 9,
      path: 'namespace-org',
      name: 'Namespace',
      full_name: 'namespace-org',
      type: 'enterprise',
      html_url: 'https://gitee.com/namespace-org',
    },
  });
  assert.deepEqual(owner, {
    id: '9',
    uid: 'namespace-org',
    login: 'namespace-org',
    name: 'Namespace',
    avatarUrl: null,
    kind: 'organization',
    url: 'https://gitee.com/namespace-org',
  });
  assert.equal(mapGiteeActorKind('team'), 'group');
  assert.equal(mapGiteeActorKind('bot'), 'bot');
  assert.equal(mapGiteeActorKind('service'), 'service');
  assert.equal(mapGiteeActorKind(null), 'user');
  assert.deepEqual(mapGiteeActor(null), {
    id: '',
    uid: '',
    login: '',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
});

test('mapRepository attaches the gitee.rest raw envelope only when includeRaw is true', () => {
  const mapped = mapRepository(REPO, {
    includeRaw: true,
    fetchedAt: '2026-03-05T11:00:00.000Z',
  });
  assert.deepEqual(mapped.raw, {
    host: 'gitee',
    source: 'gitee.rest',
    payload: REPO,
    fetchedAt: '2026-03-05T11:00:00.000Z',
  });
  assert.equal(giteeRaw(REPO, undefined), undefined);
  assert.equal(giteeRaw(REPO, { includeRaw: false }), undefined);
});

test('Gitee date and URL helpers normalize while preserving unparseable values', () => {
  assert.equal(giteeTimestamp('2026-03-01T09:00:00+08:00'), '2026-03-01T01:00:00.000Z');
  assert.equal(giteeTimestamp(null), null);
  assert.equal(giteeTimestamp(''), null);
  assert.equal(giteeTimestamp('not-a-date'), 'not-a-date');
  assert.equal(giteeDateOnly('2026-12-31T23:59:59+08:00'), '2026-12-31');
  assert.equal(giteeDateOnly('2026-12-31'), '2026-12-31');
  assert.equal(giteeDateOnly(null), null);
  assert.equal(giteeWebUrl('https://gitee.com/a/b.git'), 'https://gitee.com/a/b');
  assert.equal(giteeWebUrl(null), null);
  assert.deepEqual(giteeRepoRef({ owner: 'a', name: 'b', fullName: 'a/b' }), {
    host: 'gitee',
    id: null,
    uid: 'a/b',
    fullName: 'a/b',
    url: 'https://gitee.com/a/b',
  });
});

test('mapGiteeMilestone uses host number as id and truncates due_on', () => {
  assert.deepEqual(
    mapGiteeMilestone(
      {
        id: 55,
        number: 7,
        title: 'v1.0',
        description: 'First',
        due_on: '2026-12-31T00:00:00+08:00',
        state: 'closed',
      },
      'gitee-org/demo-project',
    ),
    {
      id: '7',
      uid: 'gitee-org/demo-project#milestones/7',
      title: 'v1.0',
      description: 'First',
      dueOn: '2026-12-31',
      state: 'closed',
    },
  );
  assert.deepEqual(mapGiteeMilestone({ id: 55 }, 'gitee-org/demo-project'), {
    id: '55',
    uid: 'gitee-org/demo-project#milestones/55',
    title: '',
    description: null,
    dueOn: null,
    state: 'open',
  });
  assert.equal(mapGiteeMilestone(null, 'gitee-org/demo-project'), null);
});
