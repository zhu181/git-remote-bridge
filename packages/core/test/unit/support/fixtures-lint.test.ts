import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's test may exercise the fixture lint CLI module
import { lintFixtures } from '../../../../../scripts/fixtures-lint.js';

const roots: string[] = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

interface WrittenCorpus {
  root: string;
  fixturesDir: string;
}

function fixture(
  host: string,
  scenario: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const body = '{}';
  const resource = scenario.startsWith('errors.')
    ? 'error'
    : scenario.startsWith('pull-request.')
      ? 'pull-request'
      : scenario.startsWith('issue.')
        ? 'issue'
        : 'repository';
  return {
    version: 1,
    host,
    resource,
    scenario,
    recordedAt: '2026-01-01T00:00:00Z',
    recordedBy: 'fixtures:test',
    source: { apiBaseUrl: `https://${host}.example.invalid`, account: 'octo-org' },
    substitutions: {},
    sanitized: [],
    provenance: {
      kind: 'transcribed',
      references: ['https://docs.example.invalid/api'],
    },
    exchanges: [
      {
        method: 'GET',
        path: '/x',
        status: 200,
        body,
        bodySha256: sha256(body),
      },
    ],
    ...extra,
  };
}

function writeCorpus(
  files: Array<[relative: string, value: Record<string, unknown>]>,
  scenarioIds: string[],
  options: { manifestOmit?: readonly string[]; noScenarios?: boolean } = {},
): WrittenCorpus {
  const root = mkdtempSync(path.join(tmpdir(), 'grb-fixtures-lint-'));
  roots.push(root);
  const fixturesDir = path.join(root, 'packages', 'core', 'test', 'fixtures');
  mkdirSync(fixturesDir, { recursive: true });
  if (options.noScenarios !== true) {
    const source = scenarioIds.map((id) => `  { id: '${id}', host: 'github' },`).join('\n');
    writeFileSync(
      path.join(fixturesDir, 'scenarios.ts'),
      `export const SCENARIOS = [\n${source}\n];\n`,
      'utf8',
    );
  }
  const manifestEntries: Array<Record<string, unknown>> = [];
  for (const [relative, value] of files) {
    const file = path.join(fixturesDir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    const raw = `${JSON.stringify(value, null, 2)}\n`;
    writeFileSync(file, raw, 'utf8');
    if (!options.manifestOmit?.includes(relative)) {
      manifestEntries.push({
        path: relative,
        sha256: sha256(raw),
        host: value['host'],
        resource: value['resource'],
        scenario: value['scenario'],
        recordedAt: value['recordedAt'],
      });
    }
  }
  writeFileSync(
    path.join(fixturesDir, 'manifest.json'),
    `${JSON.stringify({ version: 1, fixtures: manifestEntries }, null, 2)}\n`,
    'utf8',
  );
  return { root, fixturesDir };
}

describe('fixtures:lint — eight-host capability-aware integrity gates', () => {
  it('stays green with only GitHub present and does not require absent host directories', async () => {
    const { root } = writeCorpus(
      [['github/repository.get.ok.json', fixture('github', 'repository.get.ok')]],
      ['repository.get.ok'],
    );
    const result = await lintFixtures({ root });
    assert.deepEqual(result.failures, []);
    assert.equal(result.fixtureDirs.length, 1);
  });

  it('reports no corpus when no fixture directory exists', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'grb-fixtures-empty-'));
    roots.push(root);
    const result = await lintFixtures({ root });
    assert.deepEqual(result.failures, []);
    assert.deepEqual(result.fixtureDirs, []);
  });

  it('validates a new-host directory with provenance and source product metadata', async () => {
    const gitea = fixture('gitea', 'repository.get.ok', {
      source: {
        apiBaseUrl: 'https://gitea.example.invalid',
        account: 'octo-org',
        product: 'Gitea',
        productVersion: '1.22',
      },
    });
    const { root } = writeCorpus([['gitea/repository.get.ok.json', gitea]], ['repository.get.ok']);
    const result = await lintFixtures({ root });
    assert.deepEqual(result.failures, []);
  });

  it('requires provenance on new-host fixtures and references on transcribed ones', async () => {
    const missing = fixture('gitea', 'repository.get.ok') as Record<string, unknown>;
    delete missing['provenance'];
    const first = writeCorpus([['gitea/repository.get.ok.json', missing]], ['repository.get.ok']);
    const firstResult = await lintFixtures({ root: first.root });
    assert.ok(
      firstResult.failures.some((failure) =>
        /schema: .* is a new-host fixture and must declare provenance/.test(failure),
      ),
    );
    const noRefs = fixture('cnb', 'repository.get.ok', {
      provenance: { kind: 'transcribed', references: [] },
    });
    const second = writeCorpus([['cnb/repository.get.ok.json', noRefs]], ['repository.get.ok']);
    const secondResult = await lintFixtures({ root: second.root });
    assert.ok(
      secondResult.failures.some((failure) =>
        /is transcribed and must cite at least one reference/.test(failure),
      ),
    );
  });

  it('rejects unknown host directories while accepting all eight host names', async () => {
    const { root, fixturesDir } = writeCorpus([], []);
    mkdirSync(path.join(fixturesDir, 'sourcehut'), { recursive: true });
    const result = await lintFixtures({ root });
    assert.ok(
      result.failures.some((failure) => /host directory: .*sourcehut is not one of/.test(failure)),
    );
  });

  it('scans query/form credentials (including Gitee access_token) and auth headers', async () => {
    const giteeBody = 'access_token=gitee-secret&title=hello';
    const gitee = fixture('gitee', 'repository.get.ok', {
      exchanges: [
        {
          method: 'GET',
          path: '/repos/octo-org/demo-project',
          query: { access_token: 'gitee-secret' },
          status: 200,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            authorization: 'Bearer gitee-secret',
          },
          body: giteeBody,
          bodySha256: sha256(giteeBody),
        },
      ],
    });
    const { root } = writeCorpus([['gitee/repository.get.ok.json', gitee]], ['repository.get.ok']);
    const result = await lintFixtures({ root });
    assert.ok(
      result.failures.some((failure) =>
        /secret scan: .* credential query parameter access_token/.test(failure),
      ),
    );
    assert.ok(
      result.failures.some((failure) => /secret scan: .* auth header authorization/.test(failure)),
    );
    assert.ok(
      result.failures.some((failure) =>
        /secret scan: .* credential form field access_token/.test(failure),
      ),
    );
  });

  it('scans token-shaped values and real e-mail addresses anywhere in the file', async () => {
    const body = JSON.stringify({
      email: 'real-user@corp.example.com',
      tokenLike: 'ghp_abcdefghijklmnop1234',
    });
    const value = fixture('github', 'repository.get.ok', {
      exchanges: [
        {
          method: 'GET',
          path: '/repos/octo-org/demo-project',
          status: 200,
          body,
          bodySha256: sha256(body),
        },
      ],
    });
    delete value['provenance'];
    const { root } = writeCorpus([['github/repository.get.ok.json', value]], ['repository.get.ok']);
    const result = await lintFixtures({ root });
    assert.ok(result.failures.some((failure) => /contains ghp_ token/.test(failure)));
    assert.ok(
      result.failures.some((failure) => /contains real-user@corp\.example\.com/.test(failure)),
    );
  });

  it('checks manifest pinning, unlisted files, missing pins and bodySha256', async () => {
    const { root } = writeCorpus(
      [['github/repository.get.ok.json', fixture('github', 'repository.get.ok')]],
      ['repository.get.ok'],
      { manifestOmit: ['github/repository.get.ok.json'] },
    );
    const unlisted = await lintFixtures({ root });
    assert.ok(
      unlisted.failures.some((failure) =>
        /manifest pinning: .* is not listed in the fixtures array of manifest\.json/.test(failure),
      ),
    );

    const second = writeCorpus(
      [['github/repository.get.ok.json', fixture('github', 'repository.get.ok')]],
      ['repository.get.ok'],
    );
    const manifestFile = path.join(second.fixturesDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as {
      version: number;
      fixtures: Array<Record<string, unknown>>;
    };
    manifest.fixtures.push({
      path: 'github/missing.json',
      sha256: '0'.repeat(64),
      host: 'github',
      scenario: 'repository.get.ok',
    });
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    const missing = await lintFixtures({ root: second.root });
    assert.ok(
      missing.failures.some((failure) =>
        /lists github\/missing\.json, which does not exist/.test(failure),
      ),
    );

    const third = writeCorpus(
      [
        [
          'github/repository.get.ok.json',
          fixture('github', 'repository.get.ok', {
            exchanges: [
              {
                method: 'GET',
                path: '/x',
                status: 200,
                body: '{"different":true}',
                bodySha256: sha256('{}'),
              },
            ],
          }),
        ],
      ],
      ['repository.get.ok'],
    );
    const checksum = await lintFixtures({ root: third.root });
    assert.ok(
      checksum.failures.some((failure) => /per-body checksum: .* has bodySha256/.test(failure)),
    );

    // Tamper with the committed file after pinning to prove the manifest hash is enforced.
    const fourth = writeCorpus(
      [['github/repository.get.ok.json', fixture('github', 'repository.get.ok')]],
      ['repository.get.ok'],
    );
    const pinnedFile = path.join(fourth.fixturesDir, 'github', 'repository.get.ok.json');
    const original = readFileSync(pinnedFile, 'utf8');
    writeFileSync(pinnedFile, original.replace('fixtures:test', 'fixtures:tampered'), 'utf8');
    const tampered = await lintFixtures({ root: fourth.root });
    assert.ok(
      tampered.failures.some((failure) =>
        /manifest pinning: .* has sha256 .* manifest says/.test(failure),
      ),
    );
  });

  it('enforces sanitizer idempotency', async () => {
    const body = '{"node_id":"real-node-id"}';
    const value = fixture('github', 'repository.get.ok', {
      provenance: { kind: 'recorded', references: [] },
      exchanges: [{ method: 'GET', path: '/x', status: 200, body, bodySha256: sha256(body) }],
    });
    const { root } = writeCorpus([['github/repository.get.ok.json', value]], ['repository.get.ok']);
    const result = await lintFixtures({ root });
    assert.ok(
      result.failures.some((failure) => /sanitizer idempotency: .* is not sanitized/.test(failure)),
    );
  });

  it('is capability-aware for scenario coverage and orphan detection', async () => {
    const declared = ['repository.get.ok', 'pull-request.get.ok', 'issue.get.ok', 'errors.404'];
    const valid = writeCorpus(
      [
        ['bitbucket/repository.get.ok.json', fixture('bitbucket', 'repository.get.ok')],
        ['bitbucket/pull-request.get.ok.json', fixture('bitbucket', 'pull-request.get.ok')],
        ['bitbucket/errors/404.json', fixture('bitbucket', 'errors.404')],
      ],
      declared,
    );
    const validResult = await lintFixtures({ root: valid.root });
    assert.deepEqual(validResult.failures, []);

    const incomplete = writeCorpus(
      [['bitbucket/repository.get.ok.json', fixture('bitbucket', 'repository.get.ok')]],
      declared,
    );
    const incompleteResult = await lintFixtures({ root: incomplete.root });
    assert.ok(
      incompleteResult.failures.some((failure) =>
        /scenario coverage: bitbucket:pull-request\.get\.ok is required/.test(failure),
      ),
    );
    assert.ok(
      incompleteResult.failures.some((failure) =>
        /scenario coverage: bitbucket:errors\.404 is required/.test(failure),
      ),
    );
    assert.ok(
      !incompleteResult.failures.some((failure) => failure.includes('bitbucket:issue.get.ok')),
    );

    const orphan = writeCorpus(
      [
        ['bitbucket/repository.get.ok.json', fixture('bitbucket', 'repository.get.ok')],
        ['bitbucket/pull-request.get.ok.json', fixture('bitbucket', 'pull-request.get.ok')],
        ['bitbucket/errors/404.json', fixture('bitbucket', 'errors.404')],
        ['bitbucket/issue.get.ok.json', fixture('bitbucket', 'issue.get.ok')],
      ],
      declared,
    );
    const orphanResult = await lintFixtures({ root: orphan.root });
    assert.ok(
      orphanResult.failures.some((failure) =>
        /orphan detection: bitbucket:issue\.get\.ok is not applicable/.test(failure),
      ),
    );
  });
});
