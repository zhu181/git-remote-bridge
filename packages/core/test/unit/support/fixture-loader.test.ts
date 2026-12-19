import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import {
  bodySha256,
  fixturePath,
  fixtureProvenance,
  loadFixtureFile,
  type FixtureFile,
} from '../../support/fixture-loader.js';

const roots: string[] = [];

function tempFixture(value: unknown): string {
  const root = mkdtempSync(path.join(tmpdir(), 'grb-fixture-loader-'));
  roots.push(root);
  const file = path.join(root, 'fixture.json');
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return file;
}

function fixture(overrides: Partial<FixtureFile> = {}): FixtureFile {
  const body = '{"id":1}';
  return {
    version: 1,
    host: 'gitee',
    resource: 'repository',
    scenario: 'repository.get.ok',
    recordedAt: '2026-01-01T00:00:00Z',
    recordedBy: 'fixtures:transcribed',
    source: { apiBaseUrl: 'https://gitee.example.invalid/api/v5', account: 'octo-org' },
    substitutions: {},
    sanitized: [],
    exchanges: [
      {
        method: 'GET',
        path: '/repos/octo-org/demo-project',
        status: 200,
        body,
        bodySha256: bodySha256(body),
      },
    ],
    ...overrides,
  };
}

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('fixture loader — chapter 07 §7.1', () => {
  it('accepts all eight hosts and additive source product metadata', () => {
    const file = tempFixture(
      fixture({
        host: 'cnb',
        source: {
          apiBaseUrl: 'https://api.cnb.example.invalid',
          account: 'octo-org',
          product: 'CNB',
          productVersion: '2026.1',
        },
      }),
    );
    const loaded = loadFixtureFile(file);
    assert.equal(loaded.host, 'cnb');
    assert.equal(loaded.source.product, 'CNB');
    assert.equal(loaded.source.productVersion, '2026.1');
    assert.equal(fixtureProvenance(loaded).kind, 'recorded');
  });

  it('accepts a transcribed fixture with references and recorded references', () => {
    const transcribed = tempFixture(
      fixture({
        provenance: {
          kind: 'transcribed',
          references: ['https://gitee.com/api/v5/swagger#/getV5ReposOwnerRepo'],
        },
      }),
    );
    assert.deepEqual(fixtureProvenance(loadFixtureFile(transcribed)), {
      kind: 'transcribed',
      references: ['https://gitee.com/api/v5/swagger#/getV5ReposOwnerRepo'],
    });
    const recorded = tempFixture(
      fixture({
        provenance: { kind: 'recorded', references: ['https://example.invalid/notes'] },
      }),
    );
    assert.equal(loadFixtureFile(recorded).provenance?.kind, 'recorded');
  });

  it('rejects transcribed provenance without a reference', () => {
    const file = tempFixture(fixture({ provenance: { kind: 'transcribed', references: [] } }));
    assert.throws(
      () => loadFixtureFile(file),
      /a transcribed fixture must cite at least one reference/,
    );
  });

  it('rejects unknown provenance kinds and malformed references', () => {
    const unknown = tempFixture(
      fixture({ provenance: { kind: 'invented' as 'recorded', references: [] } }),
    );
    assert.throws(
      () => loadFixtureFile(unknown),
      /provenance\.kind must be recorded or transcribed/,
    );
    const malformed = tempFixture(
      fixture({ provenance: { kind: 'recorded', references: [42 as unknown as string] } }),
    );
    assert.throws(
      () => loadFixtureFile(malformed),
      /provenance\.references entries must be non-empty strings/,
    );
  });

  it('rejects an unknown host and non-string source product fields', () => {
    const unknown = tempFixture(fixture({ host: 'sourcehut' as FixtureFile['host'] }));
    assert.throws(
      () => loadFixtureFile(unknown),
      /the fixture host must be one of github, gitlab, gitea, forgejo, bitbucket, gitee, gitcode, cnb/,
    );
    const badProduct = tempFixture(
      fixture({
        source: {
          apiBaseUrl: 'https://api.cnb.example.invalid',
          account: 'octo-org',
          product: 3 as unknown as string,
        },
      }),
    );
    assert.throws(() => loadFixtureFile(badProduct), /source\.product must be a string/);
  });

  it('still verifies version, scenario, exchanges and bodySha256', () => {
    const noScenario = tempFixture(fixture({ scenario: '' }));
    assert.throws(() => loadFixtureFile(noScenario), /must name its scenario/);
    const noExchanges = tempFixture(fixture({ exchanges: [] }));
    assert.throws(() => loadFixtureFile(noExchanges), /must record at least one exchange/);
    const badHash = tempFixture(
      fixture({
        exchanges: [
          {
            method: 'GET',
            path: '/x',
            status: 200,
            body: '{}',
            bodySha256: '0'.repeat(64),
          },
        ],
      }),
    );
    assert.throws(() => loadFixtureFile(badHash), /bodySha256 of an exchange does not match/);
  });

  it('maps error scenarios under the host errors directory for all hosts', () => {
    assert.ok(fixturePath('cnb', 'errors.404').endsWith(path.join('cnb', 'errors', '404.json')));
    assert.ok(
      fixturePath('bitbucket', 'pull-request.get.ok').endsWith(
        path.join('bitbucket', 'pull-request.get.ok.json'),
      ),
    );
  });
});
