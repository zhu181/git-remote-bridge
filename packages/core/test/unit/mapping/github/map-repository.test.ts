import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapActor, mapRepository, type GithubRepositoryDto } from '../../../../src/index.js';

const dto: GithubRepositoryDto = {
  id: 999,
  name: 'git-remote-bridge',
  full_name: 'zhu181/git-remote-bridge',
  owner: {
    login: 'zhu181',
    id: 42,
    type: 'User',
    avatar_url: 'https://avatars.githubusercontent.com/u/42',
    html_url: 'https://github.com/zhu181',
  },
  description: 'One API for every git host',
  visibility: 'public',
  default_branch: 'main',
  fork: false,
  archived: false,
  disabled: false,
  is_template: false,
  html_url: 'https://github.com/zhu181/git-remote-bridge',
  homepage: 'https://git-remote-bridge.dev',
  clone_url: 'https://github.com/zhu181/git-remote-bridge.git',
  ssh_url: 'git@github.com:zhu181/git-remote-bridge.git',
  language: 'TypeScript',
  topics: ['git', 'api'],
  stargazers_count: 12,
  forks_count: 3,
  watchers_count: 12,
  open_issues_count: 4,
  license: { key: 'mit', name: 'MIT License', spdx_id: 'MIT' },
  created_at: '2026-01-02T03:04:05Z',
  updated_at: '2026-02-03T04:05:06Z',
  pushed_at: '2026-03-04T05:06:07Z',
  has_issues: true,
  has_wiki: false,
  has_discussions: true,
};

describe('mapRepository — chapter 02 §5.1', () => {
  it('maps the full repository DTO to the canonical resource', () => {
    assert.deepStrictEqual(mapRepository(dto), {
      id: '999',
      uid: 'zhu181/git-remote-bridge',
      host: 'github',
      name: 'git-remote-bridge',
      fullName: 'zhu181/git-remote-bridge',
      owner: {
        id: '42',
        uid: 'zhu181',
        login: 'zhu181',
        name: null,
        avatarUrl: 'https://avatars.githubusercontent.com/u/42',
        kind: 'user',
        url: 'https://github.com/zhu181',
      },
      description: 'One API for every git host',
      visibility: 'public',
      defaultBranch: 'main',
      isFork: false,
      isArchived: false,
      isDisabled: false,
      isTemplate: false,
      url: 'https://github.com/zhu181/git-remote-bridge',
      homepage: 'https://git-remote-bridge.dev',
      cloneUrl: 'https://github.com/zhu181/git-remote-bridge.git',
      sshUrl: 'git@github.com:zhu181/git-remote-bridge.git',
      language: 'TypeScript',
      topics: ['git', 'api'],
      stars: 12,
      forks: 3,
      watchers: 12,
      openIssues: 4,
      license: { key: 'mit', name: 'MIT License', spdxId: 'MIT' },
      createdAt: '2026-01-02T03:04:05Z',
      updatedAt: '2026-02-03T04:05:06Z',
      pushedAt: '2026-03-04T05:06:07Z',
      defaultBranchProtected: null,
    });
  });

  it('defaults the absent counters and flags, and leaves pushedAt null', () => {
    const partial = mapRepository({
      id: 1,
      name: 'r',
      full_name: 'o/r',
      owner: { login: 'o' },
      html_url: 'https://github.com/o/r',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    assert.equal(partial.description, null);
    assert.equal(partial.visibility, 'public');
    assert.equal(partial.defaultBranch, null);
    assert.equal(partial.pushedAt, null);
    assert.equal(partial.topics.length, 0);
    assert.equal(partial.license, null);
    assert.equal(partial.stars, 0);
    assert.equal(partial.openIssues, 0);
  });

  it('maps an organization owner to the organization kind', () => {
    const actor = mapActor({ login: 'acme', id: 7, type: 'Organization' });
    assert.equal(actor.kind, 'organization');
    assert.equal(actor.name, null);
  });

  it('keeps defaultBranchProtected null unless the caller opts in (§9 assumption 5)', () => {
    const opted = mapRepository(dto, { defaultBranchProtected: true });
    assert.equal(opted.defaultBranchProtected, true);
  });

  it('attaches the raw envelope only when the caller passes one', () => {
    const withRaw = mapRepository(dto, {
      raw: {
        host: 'github',
        source: 'github.rest',
        payload: { ...dto },
        fetchedAt: '2026-01-01T00:00:00Z',
      },
    });
    assert.deepEqual(withRaw.raw?.payload, { ...dto });
    assert.equal(mapRepository(dto).raw, undefined);
  });
});
