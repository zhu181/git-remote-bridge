import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { USER_EMAIL } from '../../support/identities.js';
import type { FixtureFile } from '../../support/fixture-loader.js';
import {
  CREDENTIAL_FIELD_NAMES,
  HOST_REPLACEMENTS,
  REDACTED,
  SECRET_PATTERNS,
  findFixtureCredentialViolations,
  findSecretViolations,
  isCredentialField,
  isFormUrlEncodedBody,
  redactTokenShapes,
  sanitizeFixture,
  sanitizeFixtureText,
  sanitizeHeaders,
  sanitizeQueryRecord,
  sanitizeText,
} from '../../support/sanitize.js';

function fixture(body = '{}', headers: Record<string, string> = {}): FixtureFile {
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
    exchanges: [
      {
        method: 'POST',
        path: '/repos/octo-org/demo-project/issues',
        status: 201,
        headers,
        body,
      },
    ],
  };
}

describe('fixture sanitizer — chapter 07 §7.3', () => {
  it('rewrites every host API and web domain to .example.invalid while keeping paths', () => {
    for (const [from, to] of HOST_REPLACEMENTS) {
      const sanitized = sanitizeText(`https://${from}/repos/octo-org/demo-project?page=1`);
      assert.ok(sanitized.includes(`https://${to}/repos/octo-org/demo-project?page=1`));
      assert.ok(!sanitized.includes(`//${from}/`));
    }
    assert.ok(
      sanitizeText('https://api.cnb.cool/octo-org/demo-project').includes(
        'https://api.cnb.example.invalid/octo-org/demo-project',
      ),
    );
    assert.ok(
      sanitizeText('https://codeberg.org/octo-org/demo-project').includes(
        'https://codeberg.example.invalid/octo-org/demo-project',
      ),
    );
  });

  it('redacts token-shaped values and real e-mail addresses while preserving canonical ones', () => {
    const raw = [
      'ghp_abcdefghijklmnop1234',
      'github_pat_abcdefghijklmnop1234',
      'glsoat-abcdefghijklmnop1234',
      'real-user@corp.example.com',
      USER_EMAIL,
    ].join(' ');
    assert.ok(findSecretViolations(raw).length >= 3);
    const sanitized = sanitizeText(raw);
    assert.ok(!findSecretViolations(sanitized).some((item) => item === 'ghp_ token'));
    assert.ok(!sanitized.includes('ghp_abcdefghijklmnop1234'));
    assert.ok(sanitized.includes('<redacted>'));
    assert.ok(sanitized.includes(USER_EMAIL));
    assert.ok(!sanitized.includes('real-user@corp.example.com'));
    assert.equal(redactTokenShapes('glsoat-abcdefghijklmnop1234'), REDACTED);
    assert.ok(SECRET_PATTERNS.some(({ label }) => label === 'private key block'));
  });

  it('recognises all credential field spellings and ignores ordinary fields', () => {
    for (const field of CREDENTIAL_FIELD_NAMES) {
      assert.equal(isCredentialField(field.toUpperCase().replaceAll('_', '-')), true);
    }
    assert.equal(isCredentialField('page'), false);
    assert.equal(isCredentialField('body'), false);
  });

  it('strips credentials from query strings and form-urlencoded bodies', () => {
    const raw = fixture('access_token=gitee-secret&title=hello&body=plain');
    raw.exchanges[0]!.query = {
      access_token: 'gitee-secret',
      private_token: 'another-secret',
      page: '1',
    };
    raw.exchanges[0]!.headers = {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Bearer secret',
      'x-auth-token': 'secret',
      'x-ratelimit-remaining': '10',
    };
    const sanitized = sanitizeFixture(raw);
    const exchange = sanitized.exchanges[0]!;
    assert.deepEqual(exchange.query, { page: '1' });
    assert.equal(exchange.body, 'title=hello&body=plain');
    assert.deepEqual(exchange.headers, {
      'content-type': 'application/x-www-form-urlencoded',
      'x-ratelimit-remaining': '10',
    });
    assert.deepEqual(findFixtureCredentialViolations(sanitized), []);
  });

  it('drops an empty query object instead of leaving a credential shell', () => {
    const raw = fixture();
    raw.exchanges[0]!.query = { private_token: 'secret' };
    const sanitized = sanitizeFixture(raw);
    assert.equal('query' in sanitized.exchanges[0]!, false);
    assert.equal(sanitizeQueryRecord({ private_token: 'secret' }), undefined);
  });

  it('redacts token-shaped query and form values that are not under credential keys', () => {
    const raw = fixture('q=ghp_abcdefghijklmnop1234&page=2');
    raw.exchanges[0]!.query = { q: 'ghp_abcdefghijklmnop1234' };
    const sanitized = sanitizeFixture(raw);
    assert.deepEqual(sanitized.exchanges[0]!.query, { q: REDACTED });
    assert.equal(sanitized.exchanges[0]!.body, `q=${encodeURIComponent(REDACTED)}&page=2`);
  });

  it('detects auth headers, credential query/form fields and nested JSON secret keys', () => {
    const raw = fixture('{"access_token":"secret","safe":1}');
    raw.exchanges[0]!.headers = { Authorization: 'Bearer secret' };
    raw.exchanges[0]!.query = { access_token: 'secret' };
    assert.deepEqual(findFixtureCredentialViolations(raw), [
      'exchange 0: auth header Authorization',
      'exchange 0: credential query parameter access_token',
      'exchange 0.body.access_token',
    ]);
    const form = fixture('access_token=secret&title=ok', {
      'content-type': 'application/x-www-form-urlencoded',
    });
    assert.deepEqual(findFixtureCredentialViolations(form), [
      'exchange 0: credential form field access_token',
    ]);
  });

  it('keeps response headers that are not auth, and sanitizes their values', () => {
    assert.deepEqual(
      sanitizeHeaders({
        'x-request-id': 'req-1',
        'x-login': 'real-user@corp.example.com',
        'set-cookie': 'session=secret',
      }),
      { 'x-request-id': 'req-1', 'x-login': USER_EMAIL },
    );
  });

  it('is idempotent and only treats form-shaped or form-typed bodies as form bodies', () => {
    assert.equal(isFormUrlEncodedBody('a=b&c=d', undefined), true);
    assert.equal(isFormUrlEncodedBody('{"a":1}', undefined), false);
    assert.equal(isFormUrlEncodedBody('a legal sentence', undefined), false);
    assert.equal(
      isFormUrlEncodedBody('title = not form', 'application/x-www-form-urlencoded'),
      true,
    );
    const raw = JSON.stringify(
      fixture('access_token=gitee-secret&title=hello', {
        'content-type': 'application/x-www-form-urlencoded',
      }),
    );
    const first = sanitizeFixtureText(raw);
    const second = sanitizeFixtureText(first);
    assert.equal(second, first);
    assert.ok(!first.includes('gitee-secret'));
  });
});
