import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's test may exercise the sanitizer CLI module
import {
  createSanitizeState,
  sanitizeFile,
  sanitizeFixtureDocument,
  sanitizeString,
  serializeFixture,
} from '../../../../../scripts/sanitize-fixtures.js';
import { sanitizeFixtureText } from '../../support/sanitize.js';

const roots: string[] = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tempDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'grb-sanitize-'));
  roots.push(root);
  return root;
}

function giteeDocument(): Record<string, unknown> {
  return {
    version: 1,
    host: 'gitee',
    resource: 'issue',
    scenario: 'issue.create.ok',
    recordedAt: '2026-01-01T00:00:00Z',
    recordedBy: 'scripts/record-fixtures.ts',
    source: { apiBaseUrl: 'https://gitee.example.invalid/api/v5', account: 'octo-org' },
    substitutions: {},
    sanitized: [],
    provenance: { kind: 'recorded', references: [] },
    exchanges: [
      {
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/issues',
        query: { access_token: 'gitee-secret', private_token: 'gitee-secret', page: '1' },
        status: 201,
        headers: {
          authorization: 'Bearer gitee-secret',
          'x-auth-token': 'gitee-secret',
          'content-type': 'application/x-www-form-urlencoded',
          'x-request-id': 'req-1',
        },
        body: 'access_token=secret&title=hello+world&name=ghp_irvnwxjzxvuxapan4276',
        bodySha256: 'f'.repeat(64),
      },
    ],
  };
}

describe('sanitizer CLI module — eight-host hardening', () => {
  it('sanitizes Gitee query/form credentials, auth headers, token shapes and identities', () => {
    const result = sanitizeFixtureDocument(giteeDocument());
    const fixture = result.fixture as {
      exchanges: Array<{
        path: string;
        query?: Record<string, string>;
        headers?: Record<string, string>;
        body?: string;
      }>;
      sanitized: string[];
    };
    const exchange = fixture.exchanges[0]!;
    assert.equal(exchange.path, '/repos/octo-org/demo-project/issues');
    assert.deepEqual(exchange.query, { page: '1' });
    assert.deepEqual(exchange.headers, {
      'content-type': 'application/x-www-form-urlencoded',
      'x-request-id': 'req-1',
    });
    assert.equal(exchange.body, 'title=hello+world&name=%3Credacted%3E');
    for (const rule of [
      'query.token',
      'body.token',
      'headers.authorization',
      'headers.x-auth-token',
    ]) {
      assert.ok(result.fired.includes(rule), rule);
    }
    assert.ok(fixture.sanitized.includes('query.token'));
    assert.ok(!JSON.stringify(fixture).includes('gitee-secret'));
    assert.ok(!JSON.stringify(fixture).includes('ghp_'));
  });

  it('maps distinct real emails to canonical identities in order of appearance', () => {
    const state = createSanitizeState();
    assert.equal(
      sanitizeString(
        'first@corp.example.com second@corp.example.com first@corp.example.com',
        'body',
        state,
      ),
      'octo-user@example.invalid octo-user-2@example.invalid octo-user@example.invalid',
    );
    assert.deepEqual(Object.fromEntries(state.emails), {
      'first@corp.example.com': 'octo-user@example.invalid',
      'second@corp.example.com': 'octo-user-2@example.invalid',
    });
    assert.ok(state.fired.has('body.email'));
  });

  it('matches the shared sanitizer so script output passes fixture lint idempotency', () => {
    const first = serializeFixture(sanitizeFixtureDocument(giteeDocument()).fixture);
    assert.equal(sanitizeFixtureText(first), first);
    const second = sanitizeFixtureDocument(JSON.parse(first) as Record<string, unknown>);
    assert.deepEqual(second.fired, []);
    assert.equal(serializeFixture(second.fixture), first);
  });

  it('sanitizeFile reports changes, writes only when told, and never leaves structured secrets', async () => {
    const root = tempDir();
    const file = path.join(root, 'fixture.json');
    writeFileSync(file, `${JSON.stringify(giteeDocument(), null, 2)}\n`, 'utf8');
    const check = await sanitizeFile(file, { write: false });
    assert.equal(check.changed, true);
    assert.deepEqual(check.violations, []);
    assert.ok(readFileSync(file, 'utf8').includes('gitee-secret'));

    const written = await sanitizeFile(file, { write: true });
    assert.equal(written.changed, true);
    assert.deepEqual(written.violations, []);
    const afterWrite = readFileSync(file, 'utf8');
    assert.ok(!afterWrite.includes('gitee-secret'));
    const clean = await sanitizeFile(file, { write: false });
    assert.equal(clean.changed, false);
    assert.deepEqual(clean.fired, []);
    assert.deepEqual(clean.violations, []);
  });
});
