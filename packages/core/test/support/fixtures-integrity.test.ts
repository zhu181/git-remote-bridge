/**
 * The fixture integrity test — spec chapter 06 §7.
 *
 * The corpus is only trustworthy when its integrity is asserted, so this test
 * pins every mechanism the spec names:
 *
 *   1. manifest pinning      — every fixture file is listed in the manifest with its sha256;
 *   2. per-body checksums    — every exchange carries the checksum of its body;
 *   3. secret scan           — no token, no private key, no real e-mail address;
 *   4. sanitizer idempotency — sanitizing a committed fixture reproduces it byte for byte;
 *   5. scenario coverage     — every declared scenario exists for both hosts;
 *   6. no silent passes      — a request without a recorded exchange fails with ENOMATCH.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { FIXTURES_DIR, bodySha256, fixturePath, loadFixtureFile } from './fixture-loader.js';
import { sanitizeFixtureText } from './sanitize.js';

interface Manifest {
  version?: number;
  fixtures?: Array<{
    path: string;
    host: string;
    resource: string;
    scenario: string;
    sha256: string;
  }>;
}

const SECRET_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9]{16,}/,
  /github_pat_/,
  /gho_[A-Za-z0-9]{16,}/,
  /ghu_[A-Za-z0-9]{16,}/,
  /glpat-[A-Za-z0-9_-]{16,}/,
  /glsoat-[A-Za-z0-9_-]{16,}/,
  /-----BEGIN/,
];

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g;

function listJsonFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...listJsonFiles(full));
    } else if (entry.name.endsWith('.json')) {
      found.push(full);
    }
  }
  return found;
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

const manifestPath = path.join(FIXTURES_DIR, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
const pins = new Map((manifest.fixtures ?? []).map((entry) => [entry.path, entry.sha256]));
const fixtureFiles = listJsonFiles(FIXTURES_DIR).filter((file) => file !== manifestPath);

describe('the fixture corpus', () => {
  it('pins every fixture file in the fixtures array of the manifest', () => {
    assert.ok(fixtureFiles.length > 0, 'the corpus must not be empty');
    assert.ok(pins.size > 0, 'manifest.json must pin every fixture in its fixtures array');
    for (const file of fixtureFiles) {
      const relative = path.relative(FIXTURES_DIR, file).split(path.sep).join('/');
      const expected = pins.get(relative);
      assert.ok(expected !== undefined, `${relative} is not listed in manifest.json`);
      assert.equal(
        sha256(readFileSync(file, 'utf8')),
        expected,
        `${relative} does not match its hash`,
      );
    }
    for (const relative of pins.keys()) {
      assert.ok(
        listJsonFiles(FIXTURES_DIR).includes(path.join(FIXTURES_DIR, relative)),
        `manifest.json lists ${relative}, which does not exist`,
      );
    }
  });

  it('lists every fixture in the manifest of chapter 06 §4.2', () => {
    for (const entry of manifest.fixtures ?? []) {
      const file = path.join(FIXTURES_DIR, entry.path);
      assert.equal(
        sha256(readFileSync(file, 'utf8')),
        entry.sha256,
        `${entry.path} does not match its hash`,
      );
      assert.equal(entry.host, JSON.parse(readFileSync(file, 'utf8')).host);
      assert.equal(entry.scenario, JSON.parse(readFileSync(file, 'utf8')).scenario);
    }
  });

  it('carries the checksum of every recorded body', () => {
    for (const file of fixtureFiles) {
      const fixture = loadFixtureFile(file);
      for (const exchange of fixture.exchanges) {
        if (exchange.body === undefined) continue;
        assert.equal(
          exchange.bodySha256,
          bodySha256(exchange.body),
          `${path.basename(file)} carries a bodySha256 that does not match its body`,
        );
      }
    }
  });

  it('contains no secret and no real e-mail address', () => {
    for (const file of fixtureFiles) {
      const raw = readFileSync(file, 'utf8');
      for (const pattern of SECRET_PATTERNS) {
        assert.equal(pattern.test(raw), false, `${path.basename(file)} contains a secret`);
      }
      for (const match of raw.match(EMAIL_PATTERN) ?? []) {
        const [local, domain] = match.split('@');
        if (local === 'git') continue;
        if (domain === undefined) continue;
        if (!/^[A-Za-z]{2,}$/.test(domain.split('.').pop() ?? '')) continue;
        assert.ok(
          match.endsWith('@example.invalid'),
          `${path.basename(file)} contains the e-mail address ${match}`,
        );
      }
    }
  });

  it('is idempotent under the sanitizer of chapter 06 §6', () => {
    for (const file of fixtureFiles) {
      const raw = readFileSync(file, 'utf8');
      assert.equal(
        sanitizeFixtureText(raw),
        raw,
        `${path.basename(file)} is not the result of a sanitizer run`,
      );
    }
  });

  it('records every declared scenario for both hosts', () => {
    const declared = [
      ...readFileSync(path.join(FIXTURES_DIR, 'scenarios.ts'), 'utf8').matchAll(/id:\s*'([^']+)'/g),
    ].map((match) => match[1] ?? '');
    assert.ok(declared.length > 0, 'the scenario catalogue must not be empty');
    const present = new Set<string>();
    for (const file of fixtureFiles) {
      const fixture = loadFixtureFile(file);
      present.add(`${fixture.host}:${fixture.scenario}`);
    }
    for (const scenario of declared) {
      for (const host of ['github', 'gitlab']) {
        assert.ok(
          present.has(`${host}:${scenario}`),
          `${host}:${scenario} is declared but has no fixture`,
        );
      }
    }
    for (const entry of present) {
      const scenario = entry.slice(entry.indexOf(':') + 1);
      assert.ok(declared.includes(scenario), `${entry} is not declared by any scenario`);
    }
  });

  it('loads every fixture through the loader of chapter 06 §4.1', () => {
    for (const host of ['github', 'gitlab'] as const) {
      const fixture = loadFixtureFile(fixturePath(host, 'repository.get.ok'));
      assert.equal(fixture.version, 1);
      assert.equal(fixture.host, host);
      assert.ok(fixture.exchanges.length > 0);
    }
  });
});

describe('the recorded transport', () => {
  it('fails with ENOMATCH instead of passing silently', async () => {
    // eslint-disable-next-line no-restricted-imports -- asserting the source entry point, not the package
    const { RecordedTransport, TransportError } = await import('../../src/index.js');
    const transport = new RecordedTransport([], { host: 'github' });
    await assert.rejects(
      () =>
        transport.request({
          method: 'GET',
          path: '/repos/octo-org/demo-project',
          headers: {},
        }),
      (error: unknown) => {
        assert.ok(error instanceof TransportError);
        assert.equal(error.code, 'ENOMATCH');
        return true;
      },
    );
  });
});
