/**
 * The TLS facade tests — spec chapter 11 §3 and C5: the server binds the compat port with
 * TLS only when certificates are provisioned, serves the same dispatch, and the setup
 * toolchain (CA, host certificates, chain verification) works end to end.
 *
 * Every test gets its own temporary directory — node:test may run these concurrently and the
 * provisioning must not collide.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import https from 'node:https';

import {
  compatPortOf,
  DEFAULT_COMPAT_PORT,
  loadCompatCerts,
  provisionCompatCerts,
  verifyCompatChain,
} from '@git-remote-bridge/server';

import { startServer } from '../src/index.js';
import {
  installRecordedFetch,
  loadFixtures,
  type RecordedFixture,
} from './support/recorded-fetch.js';
import { HOST_TOKEN, testConfig } from './support/harness.js';

const remotes = ['gh-main', 'gh-alt'];

/** A one-exchange fixture for the gh-alt remote — the host-header dispatch test. */
const ALT_FIXTURE: RecordedFixture = {
  version: 1,
  host: 'github',
  scenario: 'compat-tls-alt',
  exchanges: [
    {
      method: 'POST',
      path: '/repos/alt/demo/labels',
      status: 201,
      body: { id: 7, name: 'docs', color: '0075ca', description: null, default: false },
    },
  ],
};

/** The compat directory of a temp dir — where `grb compat setup` provisions. */
const compatDir = (dir: string): string => join(dir, 'compat');

/** A fresh temporary directory for one test, removed when the test body is done. */
function tempDir(): { dir: string; done(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'grb-compat-tls-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('provisionCompatCerts mints the CA once and a certificate per remote', async () => {
  const { dir, done } = tempDir();
  try {
    const first = await provisionCompatCerts({ dir: compatDir(dir), remoteNames: remotes });
    assert.equal(first.caReused, false);
    assert.deepEqual(
      first.hosts.map((entry) => entry.remote),
      remotes,
    );
    assert.ok(first.hosts.every((entry) => entry.host.endsWith('.grb.test')));

    const second = await provisionCompatCerts({ dir: compatDir(dir), remoteNames: remotes });
    assert.equal(second.caReused, true);
    assert.ok(second.hosts.every((entry) => entry.reused));
    assert.equal(second.caCertPath, first.caCertPath);
  } finally {
    done();
  }
});

test('provisionCompatCerts rejects invalid and empty remote names before touching disk (spec 11 §3)', async () => {
  const { dir, done } = tempDir();
  try {
    await assert.rejects(() =>
      provisionCompatCerts({ dir: compatDir(dir), remoteNames: ['../escape'] }),
    );
    await assert.rejects(() =>
      provisionCompatCerts({ dir: compatDir(dir), remoteNames: ['not_a_label'] }),
    );
    await assert.rejects(() => provisionCompatCerts({ dir: compatDir(dir), remoteNames: [] }));
  } finally {
    done();
  }
});

test('verifyCompatChain fails without the CA and passes with it', async () => {
  const { dir, done } = tempDir();
  try {
    const provisioned = await provisionCompatCerts({
      dir: compatDir(dir),
      remoteNames: ['gh-main'],
    });
    const host = provisioned.hosts[0]!;
    const keyPath = host.certPath.replace(/\.pem$/, '-key.pem');
    const withoutTrust = await verifyCompatChain({
      certPath: host.certPath,
      keyPath,
      host: host.host,
    });
    assert.equal(withoutTrust.ok, false);

    const withTrust = await verifyCompatChain({
      certPath: host.certPath,
      keyPath,
      host: host.host,
      caPath: provisioned.caCertPath,
    });
    assert.equal(withTrust.ok, true, withTrust.message);
  } finally {
    done();
  }
});

test('loadCompatCerts reads the provisioned directory and the env override', async () => {
  const { dir, done } = tempDir();
  try {
    await provisionCompatCerts({ dir: compatDir(dir), remoteNames: ['gh-main'] });
    const fromDir = loadCompatCerts({}, join(dir, 'config.json'));
    assert.deepEqual(
      fromDir.map((entry) => entry.host),
      ['gh-main.grb.test'],
    );

    const envPair = {
      GRB_COMPAT_CERT: join(compatDir(dir), 'gh-main.grb.test.pem'),
      GRB_COMPAT_KEY: join(compatDir(dir), 'gh-main.grb.test-key.pem'),
    };
    const fromEnv = loadCompatCerts(envPair, join(dir, 'config.json'));
    assert.equal(fromEnv.length, 1);
    assert.equal(fromEnv[0]!.host, '');

    assert.throws(() => loadCompatCerts({ GRB_COMPAT_CERT: join(compatDir(dir), 'absent.pem') }));
    assert.deepEqual(loadCompatCerts({}, join(dir, 'absent-parent', 'config.json')), []);
  } finally {
    done();
  }
});

test('compatPortOf applies GRB_COMPAT_PORT over the default 443', () => {
  assert.equal(compatPortOf({}), DEFAULT_COMPAT_PORT);
  assert.equal(compatPortOf({ GRB_COMPAT_PORT: '8443' }), 8443);
  assert.equal(compatPortOf({}, 9999), 9999);
  assert.equal(compatPortOf({ GRB_COMPAT_PORT: 'not-a-port' }), DEFAULT_COMPAT_PORT);
});

test('the server has no TLS facade bind without certificates', async () => {
  const { dir, done } = tempDir();
  try {
    const server = await startServer({
      host: '127.0.0.1',
      port: 0,
      config: testConfig(),
      env: { GITHUB_TOKEN: HOST_TOKEN, GRB_CONFIG: join(dir, 'config.json') },
      compatPort: 0,
      tokens: [],
    });
    try {
      assert.equal(server.compat, undefined);
    } finally {
      await server.close();
    }
  } finally {
    done();
  }
});

test('the server binds the TLS facade and serves the compat dispatch over it', async () => {
  const { dir, done } = tempDir();
  const recorded = installRecordedFetch([
    ...loadFixtures('github-repos', 'github-labels'),
    ALT_FIXTURE,
  ]);
  try {
    await provisionCompatCerts({ dir: compatDir(dir), remoteNames: ['gh-main', 'gh-alt'] });
    const configPath = join(dir, 'config.json');
    const server = await startServer({
      host: '127.0.0.1',
      port: 0,
      config: testConfig(),
      env: { GITHUB_TOKEN: HOST_TOKEN, GRB_CONFIG: configPath },
      compatPort: 0,
      tokens: [],
    });
    try {
      const compat = server.compat;
      assert.ok(compat !== undefined);
      assert.equal(compat.host, '127.0.0.1');
      assert.ok(compat.port > 0);
      assert.equal(compat.url, `https://127.0.0.1:${compat.port}`);

      const ca = readFileSync(join(compatDir(dir), 'ca.pem'), 'utf8');

      // The GraphQL dispatch over the TLS bind, SNI + Host = gh-main.grb.test.
      const body = await compatRequest(
        compat.port,
        ca,
        'POST',
        '/api/graphql',
        JSON.stringify({
          query:
            'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){description}}',
          variables: { owner: 'octo', name: 'demo' },
        }),
      );
      const payload = JSON.parse(body) as {
        data?: { repository?: { description?: string } };
        errors?: { message: string }[];
      };
      assert.equal(payload.errors, undefined);
      assert.ok(
        typeof payload.data?.repository?.description === 'string' &&
          payload.data.repository.description.length > 0,
      );

      // The REST dispatch over the TLS bind, Host = gh-alt.grb.test (host selects remote).
      const rest = await compatRequest(
        compat.port,
        ca,
        'POST',
        '/api/v3/repos/alt/demo/labels',
        JSON.stringify({ name: 'docs', color: '0075ca' }),
        'gh-alt.grb.test',
      );
      const restPayload = JSON.parse(rest) as { name?: string };
      assert.equal(restPayload.name, 'docs');
    } finally {
      await server.close();
    }
  } finally {
    recorded.restore();
    done();
  }
});

test('the compat dispatch does not answer on the /v1 port without the dev fallback gate', async () => {
  const { dir, done } = tempDir();
  try {
    await provisionCompatCerts({ dir: compatDir(dir), remoteNames: ['gh-main'] });
    const server = await startServer({
      host: '127.0.0.1',
      port: 0,
      config: testConfig(),
      env: { GITHUB_TOKEN: HOST_TOKEN, GRB_CONFIG: join(dir, 'config.json') },
      compatPort: 0,
      tokens: [],
    });
    try {
      const response = await fetch(`${server.url}/api/v3/repos/octo/hello`);
      assert.equal(response.status, 404);
      const payload = (await response.json()) as { error?: { code?: string } };
      assert.equal(payload.error?.code, 'not_found');
    } finally {
      await server.close();
    }
  } finally {
    done();
  }
});

/** One https request against the TLS facade, trusting only the test CA. */
function compatRequest(
  port: number,
  ca: string,
  method: string,
  path: string,
  body: string | undefined,
  servername = 'gh-main.grb.test',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        servername,
        ca,
        agent: false,
        headers: {
          Host: servername,
          Authorization: 'Bearer compat-token',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => resolve(text));
      },
    );
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}
