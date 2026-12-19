import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  gitcodeDateOnly,
  gitcodeRaw,
  gitcodeRepoRef,
  gitcodeTimestamp,
  gitcodeWebUrl,
  mapGitCodeActor,
  mapGitCodeActorKind,
  mapGitCodeMilestone,
  mapGitCodeOwner,
  mapGitCodeVisibility,
  mapRepository,
  type GitCodeRepositoryDto,
} from '../../../../src/mapping/gitcode/map-repository.js';

const CONTEXT = {
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
};

type RepoOverrides = {
  [K in keyof GitCodeRepositoryDto]?: GitCodeRepositoryDto[K] | undefined;
};

function repo(overrides: RepoOverrides = {}): GitCodeRepositoryDto {
  return {
    id: 1234567,
    name: 'demo-project',
    path: 'demo-project',
    full_name: 'octo-org/demo-project',
    path_with_namespace: 'octo-org/demo-project',
    visibility: 'private',
    private: true,
    public: false,
    internal: false,
    default_branch: 'main',
    fork: false,
    archived: false,
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
    html_url: 'https://gitcode.example.invalid/octo-org/demo-project',
    http_url_to_repo: 'https://gitcode.example.invalid/octo-org/demo-project.git',
    ssh_url_to_repo: 'git@gitcode.example.invalid:octo-org/demo-project.git',
    homepage: 'https://docs.gitcode.example.invalid',
    language: 'TypeScript',
    license: 'MIT License',
    stargazers_count: 12,
    forks_count: 3,
    watchers_count: 5,
    open_issues_count: 4,
    created_at: '2024-03-01T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    pushed_at: '2026-11-19T09:00:00+08:00',
    owner: {
      id: 42,
      login: 'octo-org',
      name: 'Fixture Org',
      avatar_url: 'https://gitcode.example.invalid/avatars/42.png',
      url: 'https://gitcode.example.invalid/octo-org',
      type: 'Organization',
    },
    ...overrides,
  } as unknown as GitCodeRepositoryDto;
}

test('mapRepository maps a full GitCode repository DTO', () => {
  const mapped = mapRepository(
    repo({
      tags: ['bridge', 'git'],
      license: 'MIT License',
    }),
    CONTEXT,
    { includeRaw: true, fetchedAt: '2026-11-20T09:41:00.000Z' },
  );

  assert.equal(mapped.id, '1234567');
  assert.equal(mapped.uid, 'octo-org/demo-project');
  assert.equal(mapped.host, 'gitcode');
  assert.equal(mapped.name, 'demo-project');
  assert.equal(mapped.fullName, 'octo-org/demo-project');
  assert.equal(mapped.owner.id, '42');
  assert.equal(mapped.owner.login, 'octo-org');
  assert.equal(mapped.owner.kind, 'organization');
  assert.equal(mapped.visibility, 'private');
  assert.equal(mapped.defaultBranch, 'main');
  assert.equal(mapped.url, 'https://gitcode.example.invalid/octo-org/demo-project');
  assert.equal(mapped.cloneUrl, 'https://gitcode.example.invalid/octo-org/demo-project.git');
  assert.equal(mapped.sshUrl, 'git@gitcode.example.invalid:octo-org/demo-project.git');
  assert.deepEqual(mapped.topics, []);
  assert.equal(mapped.stars, 12);
  assert.equal(mapped.forks, 3);
  assert.equal(mapped.watchers, 5);
  assert.equal(mapped.openIssues, 4);
  assert.deepEqual(mapped.license, { key: '', name: 'MIT License', spdxId: null });
  assert.equal(mapped.isFork, false);
  assert.equal(mapped.isArchived, false);
  assert.equal(mapped.defaultBranchProtected, null);
  assert.equal(mapped.createdAt, '2024-03-01T10:00:00.000Z');
  assert.equal(mapped.updatedAt, '2026-11-18T08:12:00.000Z');
  assert.equal(mapped.pushedAt, '2026-11-19T01:00:00.000Z');
  assert.deepEqual(mapped.raw, {
    host: 'gitcode',
    source: 'gitcode.rest',
    fetchedAt: '2026-11-20T09:41:00.000Z',
    payload: {
      id: 1234567,
      name: 'demo-project',
      path: 'demo-project',
      full_name: 'octo-org/demo-project',
      path_with_namespace: 'octo-org/demo-project',
      visibility: 'private',
      private: true,
      public: false,
      internal: false,
      default_branch: 'main',
      fork: false,
      archived: false,
      web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      html_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      http_url_to_repo: 'https://gitcode.example.invalid/octo-org/demo-project.git',
      ssh_url_to_repo: 'git@gitcode.example.invalid:octo-org/demo-project.git',
      homepage: 'https://docs.gitcode.example.invalid',
      language: 'TypeScript',
      license: 'MIT License',
      stargazers_count: 12,
      forks_count: 3,
      watchers_count: 5,
      open_issues_count: 4,
      created_at: '2024-03-01T18:00:00+08:00',
      updated_at: '2026-11-18T16:12:00+08:00',
      pushed_at: '2026-11-19T09:00:00+08:00',
      tags: ['bridge', 'git'],
      owner: {
        id: 42,
        login: 'octo-org',
        name: 'Fixture Org',
        avatar_url: 'https://gitcode.example.invalid/avatars/42.png',
        url: 'https://gitcode.example.invalid/octo-org',
        type: 'Organization',
      },
    },
  });
  assert.equal('raw' in mapRepository(repo(), CONTEXT), false);
});

test('mapRepository handles legacy visibility, archived status and object licenses', () => {
  const archived = mapRepository(
    repo({
      visibility: undefined,
      private: undefined,
      public: undefined,
      internal: false,
      status: 2,
      license: { key: 'mit', name: 'MIT', spdx_id: 'MIT' },
      fork: true,
      tags: ['host-only'],
    }),
    CONTEXT,
  );
  assert.equal(archived.isArchived, true);
  assert.equal(archived.isFork, true);
  assert.deepEqual(archived.license, { key: 'mit', name: 'MIT', spdxId: 'MIT' });
  assert.equal(archived.visibility, 'public');

  assert.equal(mapGitCodeVisibility(repo({ visibility: 'public', private: true })), 'public');
  assert.equal(mapGitCodeVisibility(repo({ visibility: 'internal', private: true })), 'internal');
  assert.equal(mapGitCodeVisibility(repo({ visibility: 'secret', public: true })), 'private');
  assert.equal(
    mapGitCodeVisibility(repo({ visibility: undefined, internal: true, public: true })),
    'internal',
  );
  assert.equal(mapGitCodeVisibility(repo({ visibility: undefined, private: 1 })), 'private');
  assert.equal(mapGitCodeVisibility(repo({ visibility: undefined, public: '0' })), 'private');
  assert.equal(
    mapGitCodeVisibility(repo({ visibility: undefined, public: false, private: false })),
    'private',
  );
});

test('mapRepository tolerates missing fields and maps fallback identities', () => {
  const mapped = mapRepository(
    {
      id: null,
      full_name: undefined,
      path_with_namespace: undefined,
      web_url: 'https://gitcode.example.invalid/team/project.git',
      license: '',
      status: '2',
    } as unknown as GitCodeRepositoryDto,
    { owner: 'team', name: 'project', fullName: 'team/project' },
    { defaultBranchProtected: true },
  );
  assert.equal(mapped.id, '');
  assert.equal(mapped.fullName, 'team/project');
  assert.equal(mapped.owner.login, 'team');
  assert.equal(mapped.owner.kind, 'user');
  assert.equal(mapped.url, 'https://gitcode.example.invalid/team/project');
  assert.equal(mapped.license, null);
  assert.equal(mapped.isArchived, true);
  assert.equal(mapped.defaultBranch, null);
  assert.equal(mapped.defaultBranchProtected, true);
  assert.equal(mapped.stars, 0);
  assert.equal(mapped.forks, 0);
  assert.equal(mapped.watchers, null);
  assert.equal(mapped.openIssues, 0);
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.pushedAt, null);
});

test('mapGitCodeActor, owner and kind helpers normalize users and namespaces', () => {
  assert.equal(mapGitCodeActorKind('Organization'), 'organization');
  assert.equal(mapGitCodeActorKind('org'), 'organization');
  assert.equal(mapGitCodeActorKind('group'), 'group');
  assert.equal(mapGitCodeActorKind('team'), 'group');
  assert.equal(mapGitCodeActorKind('bot'), 'bot');
  assert.equal(mapGitCodeActorKind('service'), 'service');
  assert.equal(mapGitCodeActorKind('User'), 'user');
  assert.equal(mapGitCodeActorKind(null), 'user');

  assert.deepEqual(mapGitCodeActor({ login: 'octo-user', name: 'Octo', type: 'user' }), {
    id: 'octo-user',
    uid: 'octo-user',
    login: 'octo-user',
    name: 'Octo',
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.deepEqual(mapGitCodeActor({ id: 43, username: 'u', html_url: 'https://x/u' }), {
    id: '43',
    uid: 'u',
    login: 'u',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: 'https://x/u',
  });
  assert.equal(mapGitCodeActor(null).id, '');

  const fromNamespace = mapGitCodeOwner(
    repo({
      owner: undefined,
      namespace: { id: 9, path: 'octo-org', name: 'Org', type: 'group' },
    }),
    'fallback',
  );
  assert.equal(fromNamespace.login, 'octo-org');
  assert.equal(fromNamespace.id, '9');
  assert.equal(fromNamespace.kind, 'group');
});

test('timestamp, date-only and URL helpers normalize host values without inventing dates', () => {
  assert.equal(gitcodeTimestamp('2026-11-18T16:12:00+08:00'), '2026-11-18T08:12:00.000Z');
  assert.equal(gitcodeTimestamp('not-a-date'), 'not-a-date');
  assert.equal(gitcodeTimestamp(null), null);
  assert.equal(gitcodeTimestamp(undefined), null);
  assert.equal(gitcodeDateOnly('2026-12-01T18:00:00+08:00'), '2026-12-01');
  assert.equal(gitcodeDateOnly('not-a-date'), 'not-a-date');
  assert.equal(gitcodeDateOnly(null), null);
  assert.equal(
    gitcodeWebUrl('https://gitcode.example.invalid/a/b.git'),
    'https://gitcode.example.invalid/a/b',
  );
  assert.equal(gitcodeWebUrl(''), null);
  assert.equal(gitcodeWebUrl(null), null);
});

test('gitcodeRaw and reference helpers preserve the REST raw envelope', () => {
  assert.equal(gitcodeRaw({ id: 1 }, undefined), undefined);
  assert.deepEqual(gitcodeRaw({ id: 1 }, { includeRaw: true }), {
    host: 'gitcode',
    source: 'gitcode.rest',
    payload: { id: 1 },
    fetchedAt: '',
  });
  assert.deepEqual(
    gitcodeRepoRef({ owner: 'team', name: 'project', fullName: 'team/project', id: '9' }),
    {
      host: 'gitcode',
      id: '9',
      uid: 'team/project',
      fullName: 'team/project',
      url: 'https://gitcode.com/team/project',
    },
  );
  assert.deepEqual(
    gitcodeRepoRef({
      owner: 'team',
      name: 'project',
      fullName: 'team/project',
      webUrl: 'https://gitcode.example.invalid/team/project',
    }),
    {
      host: 'gitcode',
      id: null,
      uid: 'team/project',
      fullName: 'team/project',
      url: 'https://gitcode.example.invalid/team/project',
    },
  );
});

test('mapGitCodeMilestone normalizes dates and states', () => {
  assert.equal(mapGitCodeMilestone(null, 'a/b'), null);
  assert.deepEqual(
    mapGitCodeMilestone(
      {
        id: 7,
        number: 7,
        title: 'v1',
        description: 'Release one',
        due_on: '2026-12-01T00:00:00+08:00',
        state: 'closed',
      },
      'a/b',
    ),
    {
      id: '7',
      uid: 'a/b#milestones/7',
      title: 'v1',
      description: 'Release one',
      dueOn: '2026-12-01',
      state: 'closed',
    },
  );
  assert.equal(mapGitCodeMilestone({ title: 'v2', state: 'active' }, 'a/b')?.state, 'open');
});
