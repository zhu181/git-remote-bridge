import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  bitbucketRaw,
  bitbucketRepoRef,
  bitbucketTimestamp,
  bitbucketVisibility,
  mapBitbucketActor,
  mapRepository,
  repositoryContext,
  type BitbucketRepositoryDto,
} from '../../../../src/mapping/bitbucket/map-repository.js';

const REPO: BitbucketRepositoryDto = {
  scm: 'git',
  uuid: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
  full_name: 'octo-org/demo-project',
  slug: 'demo-project',
  name: 'demo-project',
  is_private: false,
  description: 'A demo project for the bridge.',
  language: 'typescript',
  created_on: '2026-03-01T09:00:00+00:00',
  updated_on: '2026-03-02T10:30:00+00:00',
  mainbranch: { type: 'branch', name: 'main' },
  owner: {
    uuid: '{a9c8e7d6-1111-2222-3333-444455556666}',
    nickname: 'octo-org',
    display_name: 'Octo Org',
    links: {
      html: { href: 'https://bitbucket.org/octo-org/' },
      avatar: { href: 'https://bitbucket.example.invalid/account/octo-org/avatar/32/' },
    },
    type: 'team',
  },
  parent: null,
  links: {
    html: { href: 'https://bitbucket.org/octo-org/demo-project' },
    clone: [
      { name: 'https', href: 'https://bitbucket.org/octo-org/demo-project.git' },
      { name: 'ssh', href: 'git@bitbucket.org:octo-org/demo-project.git' },
    ],
  },
};

test('mapRepository maps the full Bitbucket repository payload (spec 3.2.2)', () => {
  const repo = mapRepository(REPO);
  assert.equal(repo.id, '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}');
  assert.equal(repo.uid, 'octo-org/demo-project');
  assert.equal(repo.fullName, 'octo-org/demo-project');
  assert.equal(repo.host, 'bitbucket');
  assert.equal(repo.name, 'demo-project');
  assert.deepEqual(repo.owner, {
    id: '{a9c8e7d6-1111-2222-3333-444455556666}',
    uid: '{a9c8e7d6-1111-2222-3333-444455556666}',
    login: 'octo-org',
    name: 'Octo Org',
    avatarUrl: 'https://bitbucket.example.invalid/account/octo-org/avatar/32/',
    kind: 'user',
    url: 'https://bitbucket.org/octo-org/',
  });
  assert.equal(repo.description, 'A demo project for the bridge.');
  assert.equal(repo.visibility, 'public');
  assert.equal(repo.defaultBranch, 'main');
  assert.equal(repo.isFork, false);
  assert.equal(repo.isArchived, false);
  assert.equal(repo.isDisabled, false);
  assert.equal(repo.isTemplate, false);
  assert.equal(repo.url, 'https://bitbucket.org/octo-org/demo-project');
  assert.equal(repo.homepage, null);
  assert.equal(repo.cloneUrl, 'https://bitbucket.org/octo-org/demo-project.git');
  assert.equal(repo.sshUrl, 'git@bitbucket.org:octo-org/demo-project.git');
  assert.equal(repo.language, 'typescript');
  assert.deepEqual(repo.topics, []);
  assert.equal(repo.stars, 0);
  assert.equal(repo.forks, 0);
  assert.equal(repo.watchers, null);
  assert.equal(repo.openIssues, 0);
  assert.equal(repo.license, null);
  assert.equal(repo.createdAt, '2026-03-01T09:00:00.000Z');
  assert.equal(repo.updatedAt, '2026-03-02T10:30:00.000Z');
  assert.equal(repo.pushedAt, null);
  assert.equal(repo.defaultBranchProtected, null);
  assert.equal(repo.raw, undefined);
});

test('mapRepository normalizes visibility, forks, and timestamps', () => {
  const dto: BitbucketRepositoryDto = {
    ...REPO,
    is_private: true,
    parent: {
      type: 'repository',
      full_name: 'octo-org/upstream',
      links: { html: { href: 'https://bitbucket.org/octo-org/upstream' } },
    },
  };
  const repo = mapRepository(dto);
  assert.equal(bitbucketVisibility(dto), 'private');
  assert.equal(repo.visibility, 'private');
  assert.equal(repo.isFork, true);
});

test('mapRepository collapses absent or empty strings into nulls', () => {
  const repo = mapRepository({
    uuid: '{2}',
    slug: 'demo-project',
    full_name: 'octo-org/demo-project',
    name: 'demo-project',
    description: '',
    mainbranch: { name: null },
  });
  assert.equal(repo.description, null);
  assert.equal(repo.defaultBranch, null);
  assert.equal(repo.url, '');
  assert.equal(repo.cloneUrl, null);
  assert.equal(repo.sshUrl, null);
  assert.equal(repo.language, null);
  assert.equal(repo.createdAt, '');
  assert.equal(repo.updatedAt, '');
});

test('mapRepository keeps feature flags out of canonical state (CHANGE-3401)', () => {
  // has_issues/has_wiki are legacy remnants and must not influence the canonical Repo shape.
  const repo = mapRepository({ ...REPO, has_issues: true, has_wiki: true });
  assert.equal('hasIssues' in repo, false);
  assert.equal(repo.openIssues, 0);
});

test('mapRepository retains the raw envelope when requested', () => {
  const options = { includeRaw: true, fetchedAt: '2026-12-18T00:00:00.000Z' };
  const repo = mapRepository(REPO, options);
  assert.ok(repo.raw);
  assert.equal(repo.raw.host, 'bitbucket');
  assert.equal(repo.raw.source, 'bitbucket.rest');
  assert.equal(repo.raw.fetchedAt, '2026-12-18T00:00:00.000Z');
  assert.equal(repo.raw.payload.uuid, REPO.uuid);
  assert.equal(bitbucketRaw(REPO, { includeRaw: false }), undefined);
  assert.equal(bitbucketRaw(REPO), undefined);
});

test('mapRepository falls back to slug and name when full_name is absent', () => {
  assert.equal(mapRepository({ slug: 'fallback-slug' }).fullName, 'fallback-slug');
  assert.equal(mapRepository({ name: 'fallback-name' }).fullName, 'fallback-name');
  assert.equal(mapRepository({ slug: 'both' }).name, 'both');
});

test('mapBitbucketActor prefers uuid and nickname with legacy username fallback', () => {
  assert.equal(mapBitbucketActor(undefined).id, '');
  assert.equal(mapBitbucketActor(null).login, '');
  const byUuid = mapBitbucketActor({ uuid: '{u1}', nickname: 'octo-user', display_name: 'Octo' });
  assert.equal(byUuid.id, '{u1}');
  assert.equal(byUuid.login, 'octo-user');
  const legacy = mapBitbucketActor({ account_id: '557058:legacy', username: 'legacy-user' });
  assert.equal(legacy.id, '557058:legacy');
  assert.equal(legacy.uid, '557058:legacy');
  assert.equal(legacy.login, 'legacy-user');
  const bare = mapBitbucketActor({});
  assert.equal(bare.id, '');
  assert.equal(bare.name, null);
  assert.equal(bare.kind, 'user');
});

test('bitbucketTimestamp normalizes offsets to UTC and keeps unparsable values', () => {
  assert.equal(bitbucketTimestamp(undefined), null);
  assert.equal(bitbucketTimestamp(null), null);
  assert.equal(bitbucketTimestamp(''), null);
  assert.equal(bitbucketTimestamp('2026-03-01T09:00:00+00:00'), '2026-03-01T09:00:00.000Z');
  assert.equal(bitbucketTimestamp('2026-03-01T09:00:00+07:00'), '2026-03-01T02:00:00.000Z');
  assert.equal(bitbucketTimestamp('not-a-date'), 'not-a-date');
});

test('bitbucketRepoRef maps contexts and payloads and tolerates absence', () => {
  assert.deepEqual(bitbucketRepoRef(undefined), {
    host: 'bitbucket',
    id: null,
    uid: '',
    fullName: '',
    url: '',
  });
  const dtoRef = bitbucketRepoRef(REPO);
  assert.equal(dtoRef.host, 'bitbucket');
  assert.equal(dtoRef.id, REPO.uuid);
  assert.equal(dtoRef.uid, 'octo-org/demo-project');
  assert.equal(dtoRef.fullName, 'octo-org/demo-project');
  assert.equal(dtoRef.url, 'https://bitbucket.org/octo-org/demo-project');
  const contextRef = bitbucketRepoRef({
    id: '{ctx}',
    fullName: 'octo-org/demo-project',
    url: null,
  });
  assert.deepEqual(contextRef, {
    host: 'bitbucket',
    id: '{ctx}',
    uid: 'octo-org/demo-project',
    fullName: 'octo-org/demo-project',
    url: '',
  });
});

test('repositoryContext condenses a repository payload', () => {
  assert.deepEqual(repositoryContext(REPO), {
    id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
    fullName: 'octo-org/demo-project',
    url: 'https://bitbucket.org/octo-org/demo-project',
  });
  assert.deepEqual(repositoryContext({ full_name: 'octo-org/demo-project' }), {
    id: null,
    fullName: 'octo-org/demo-project',
    url: null,
  });
});
