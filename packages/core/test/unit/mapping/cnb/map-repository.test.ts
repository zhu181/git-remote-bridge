import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  cnbTopics,
  mapActor,
  mapLabel,
  mapRepository,
  type CnbRepositoryDto,
} from '../../../../src/mapping/cnb/index.js';
// Register the CNB adapter for inline harness mapping checks.
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../../../src/adapters/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { RawEnvelope } from '../../../../src/model/index.js';
import { REPOSITORY } from '../../../support/harness.js';
import { buildMappingHarness } from '../../../support/mapping.js';

describe('CNB repository mapping (pure DTOs)', () => {
  it('maps a full repository DTO to the canonical model', () => {
    const dto: CnbRepositoryDto = {
      id: 101,
      path: REPOSITORY,
      name: 'demo-project',
      description: 'Demo repository',
      visibility: 'Private',
      status: 2,
      web_url: 'https://cnb.example.invalid/octo-org/demo-project',
      site: 'https://demo.example.invalid',
      license: 'MIT',
      language: 'TypeScript',
      topics: 'fixtures, cnb',
      star_count: 5,
      fork_count: 2,
      open_issue_count: 7,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
      owner: {
        username: 'octo-org',
        nickname: 'Octo Organization',
        type: 'Organization',
        avatar: 'https://cnb.example.invalid/avatar.png',
      },
    };
    const repo = mapRepository(dto, { fullName: REPOSITORY });
    assert.equal(repo.host, 'cnb');
    assert.equal(repo.id, '101');
    assert.equal(repo.uid, REPOSITORY);
    assert.equal(repo.fullName, REPOSITORY);
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.isArchived, false);
    assert.equal(repo.isFork, false);
    assert.equal(repo.isDisabled, false);
    assert.equal(repo.isTemplate, false);
    assert.equal(repo.url, 'https://cnb.example.invalid/octo-org/demo-project');
    assert.equal(repo.cloneUrl, repo.url);
    assert.equal(repo.sshUrl, null);
    assert.equal(repo.homepage, 'https://demo.example.invalid');
    assert.equal(repo.language, 'TypeScript');
    assert.deepEqual(repo.topics, ['fixtures', 'cnb']);
    assert.equal(repo.stars, 5);
    assert.equal(repo.forks, 2);
    assert.equal(repo.watchers, null);
    assert.equal(repo.openIssues, 7);
    assert.deepEqual(repo.license, { key: 'MIT', name: 'MIT', spdxId: null });
    assert.equal(repo.pushedAt, null);
    assert.equal(repo.defaultBranch, null);
    assert.equal(repo.defaultBranchProtected, null);
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.owner.kind, 'organization');
    assert.equal(repo.owner.url, null);
    assert.equal('raw' in repo, false);
  });

  it('treats status 1 as archived and maps public visibility/array topics/object license', () => {
    const repo = mapRepository(
      {
        path: REPOSITORY,
        visibility_level: 'Public',
        status: 1,
        topics: ['one', 'two'],
        license: { key: 'apache-2.0', name: 'Apache License 2.0', spdx_id: 'Apache-2.0' },
        default_branch: 'main',
        default_branch_protected: true,
      },
      { fullName: REPOSITORY },
    );
    assert.equal(repo.visibility, 'public');
    assert.equal(repo.isArchived, true);
    assert.deepEqual(repo.topics, ['one', 'two']);
    assert.deepEqual(repo.license, {
      key: 'apache-2.0',
      name: 'Apache License 2.0',
      spdxId: null,
    });
    assert.equal(repo.defaultBranch, 'main');
    assert.equal(repo.defaultBranchProtected, true);
  });

  it('degrades Secret visibility to private and preserves the original payload in raw', () => {
    const payload = { path: REPOSITORY, visibility: 'Secret' };
    const raw: RawEnvelope = {
      host: 'cnb',
      source: 'cnb.rest',
      payload,
      fetchedAt: '2026-12-18T12:00:00Z',
    };
    const repo = mapRepository(payload, { fullName: REPOSITORY, raw });
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.raw?.source, 'cnb.rest');
    assert.deepEqual(repo.raw?.payload, payload);
  });

  it('merges /git/head context over repository DTO branch fields', () => {
    const repo = mapRepository(
      {
        path: REPOSITORY,
        visibility: 'Public',
        default_branch: 'main',
        default_branch_protected: false,
      },
      {
        fullName: REPOSITORY,
        defaultBranch: 'develop',
        defaultBranchProtected: true,
      },
    );
    assert.equal(repo.defaultBranch, 'develop');
    assert.equal(repo.defaultBranchProtected, true);
  });

  it('fills absent and null repository fields without fabricating values', () => {
    const repo = mapRepository(
      { path: REPOSITORY, visibility: null as unknown as string, license: null },
      { fullName: REPOSITORY },
    );
    assert.equal(repo.id, REPOSITORY);
    assert.equal(repo.name, 'demo-project');
    assert.equal(repo.owner.login, 'octo-org');
    assert.equal(repo.owner.kind, 'user');
    assert.equal(repo.description, null);
    assert.equal(repo.visibility, 'private');
    assert.equal(repo.homepage, null);
    assert.equal(repo.language, null);
    assert.deepEqual(repo.topics, []);
    assert.equal(repo.stars, 0);
    assert.equal(repo.forks, 0);
    assert.equal(repo.openIssues, 0);
    assert.equal(repo.license, null);
    assert.equal(repo.createdAt, '');
    assert.equal(repo.updatedAt, '');
    assert.equal(repo.url, `https://cnb.cool/${REPOSITORY}`);
  });

  it('parses comma-separated and array topics and drops empty entries', () => {
    assert.deepEqual(cnbTopics(' a, b ,, c '), ['a', 'b', 'c']);
    assert.deepEqual(cnbTopics(['x', 'y']), ['x', 'y']);
    assert.deepEqual(cnbTopics(null), []);
    assert.deepEqual(cnbTopics(undefined), []);
  });
});

describe('CNB actor resolution', () => {
  it('falls back to id=login and url=null when no lookup is available', () => {
    const actor = mapActor({
      username: 'octo-user',
      nickname: 'Octo User',
      avatar: 'https://cnb.example.invalid/avatar.png',
    });
    assert.deepEqual(actor, {
      id: 'octo-user',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: 'https://cnb.example.invalid/avatar.png',
      kind: 'user',
      url: null,
    });
  });

  it('uses the /users lookup id, kind and url while keeping UserInfo profile data', () => {
    const actor = mapActor(
      { username: 'octo-org', nickname: 'Octo Org' },
      {
        id: 'org-9',
        username: 'octo-org',
        type: 'organization',
        web_url: 'https://cnb.example.invalid/octo-org',
      },
    );
    assert.equal(actor.id, 'org-9');
    assert.equal(actor.login, 'octo-org');
    assert.equal(actor.kind, 'organization');
    assert.equal(actor.url, 'https://cnb.example.invalid/octo-org');
  });

  it('maps group, bot and service actor kinds', () => {
    assert.equal(mapActor({ username: 'g', type: 'group' }).kind, 'group');
    assert.equal(mapActor({ username: 'b', type: 'bot' }).kind, 'bot');
    assert.equal(mapActor({ username: 's', type: 'service' }).kind, 'service');
  });
});

describe('CNB label mapping', () => {
  it('strips # from colours and names and always reports default=false', () => {
    const label = mapLabel(
      {
        id: 'label-1',
        name: '#fixture',
        color: '#C5DEF5',
        description: 'Fixture label',
        default: true,
      },
      REPOSITORY,
    );
    assert.deepEqual(label, {
      id: 'label-1',
      uid: `${REPOSITORY}#labels/fixture`,
      name: 'fixture',
      color: 'C5DEF5',
      description: 'Fixture label',
      default: false,
    });
  });

  it('fills missing label fields with empty/null defaults', () => {
    const label = mapLabel({ name: 'bug', color: null }, REPOSITORY);
    assert.equal(label.id, 'bug');
    assert.equal(label.uid, `${REPOSITORY}#labels/bug`);
    assert.equal(label.color, null);
    assert.equal(label.description, null);
    assert.equal(label.default, false);
  });
});

describe('CNB repository mapping through the adapter', () => {
  it('merges /git/head and resolves the owner via /users/{username}', async () => {
    const harness = buildMappingHarness(
      'cnb',
      [
        {
          path: `/${REPOSITORY}`,
          body: {
            id: 101,
            path: REPOSITORY,
            name: 'demo-project',
            visibility: 'Public',
            owner: { username: 'octo-org', type: 'organization' },
          },
        },
        {
          path: `/${REPOSITORY}/-/git/head`,
          body: { name: 'develop', protected: true },
        },
        {
          path: '/users/octo-org',
          body: {
            id: 'org-9',
            username: 'octo-org',
            nickname: 'Octo Organization',
            web_url: 'https://cnb.example.invalid/octo-org',
          },
        },
      ],
      { includeRaw: true },
    );
    const repo = await harness.provider.repos.get(REPOSITORY);
    assert.deepEqual(
      harness.calls.map((call) => `${call.method} ${call.path}`),
      [`GET /${REPOSITORY}`, `GET /${REPOSITORY}/-/git/head`, 'GET /users/octo-org'],
    );
    assert.equal(repo.defaultBranch, 'develop');
    assert.equal(repo.defaultBranchProtected, true);
    assert.equal(repo.owner.id, 'org-9');
    assert.equal(repo.owner.url, 'https://cnb.example.invalid/octo-org');
    assert.equal(repo.raw?.source, 'cnb.rest');
    assert.ok(repo.raw);
    assert.equal((repo.raw.payload as Record<string, unknown>).id, 101);
  });
});
