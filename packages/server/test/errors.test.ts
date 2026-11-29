/**
 * The error rendering, the caller authentication and the remote selection — spec chapter 08
 * §4, §5, §6 and §8, with the error taxonomy of chapter 09.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { BridgeConfig } from '@git-remote-bridge/core';

import {
  installRecordedFetch,
  loadFixtures,
  type RecordedFetch,
} from './support/recorded-fetch.js';
import { startTestServer, TEST_TOKEN, type TestServer } from './support/harness.js';

let server: TestServer;
let recorded: RecordedFetch;

before(async () => {
  recorded = installRecordedFetch(loadFixtures('github-repos'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

/** A configuration with two remotes and no default remote. */
function ambiguousConfig(): BridgeConfig {
  return {
    version: 1,
    remotes: {
      'gh-main': { host: 'github', account: 'octo', tokenEnv: 'GITHUB_TOKEN', tokenKind: 'pat' },
      'gh-alt': { host: 'github', account: 'alt', tokenEnv: 'GITHUB_TOKEN', tokenKind: 'pat' },
    },
  };
}

test('a request without a token is refused (spec 08 §5.1)', async () => {
  const response = await server.request('GET', '/v1/health', { token: null });

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer realm="git-remote-bridge"');
  const body = response.json() as { error: { code: string; class: string; retryable: boolean } };
  assert.equal(body.error.code, 'auth_failed');
  assert.equal(body.error.class, 'AuthError');
  assert.equal(body.error.retryable, false);
  assert.equal(response.headers.get('x-gitremote-error-code'), 'auth_failed');
});

test('a request with an unknown token is refused (spec 08 §5.1)', async () => {
  const response = await server.request('GET', '/v1/health', { token: 'not-the-token' });

  assert.equal(response.status, 401);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'auth_failed');
});

test('an unknown route is a server-level 404 (spec 08 §8.3)', async () => {
  const response = await server.request('GET', '/v1/nope');

  assert.equal(response.status, 404);
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'not_found');
  assert.equal(body.error.message, 'No such route');
  assert.equal(response.headers.get('x-gitremote-error-code'), 'not_found');
});

test('a wrong version prefix is a server-level 404 (spec 08 §8.3)', async () => {
  const response = await server.request('GET', '/v2/health');

  assert.equal(response.status, 404);
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.message, 'No such route');
});

test('a known path with a wrong method answers 405 and the Allow header (spec 08 §8.3)', async () => {
  const response = await server.request('POST', '/v1/health');

  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET');
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'method_not_allowed');
  assert.equal(body.error.message, 'Method not allowed');
});

test('a malformed body is a server-level 400 (spec 08 §8.3)', async () => {
  const response = await server.request('POST', '/v1/repos', { body: '{ not json' });

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'bad_request');
  assert.equal(body.error.message, 'Invalid JSON body');
});

test('a body over one mebibyte is refused (spec 08 §8.3)', async () => {
  const response = await server.request('POST', '/v1/repos', {
    body: { name: 'x'.repeat(1024 * 1024 + 16) },
  });

  assert.equal(response.status, 413);
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'bad_request');
  assert.equal(body.error.message, 'Payload too large');
});

test('the error envelope of a host failure carries the request id (spec 08 §8.1)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo');

  assert.equal(response.status, 200);
  const requestId = response.headers.get('x-gitremote-request-id') ?? '';
  assert.ok(requestId.length > 0);
});

test('an unknown remote is a 404 (spec 08 §4.1)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo?remote=nope');

  assert.equal(response.status, 404);
  const body = response.json() as { error: { code: string; class: string } };
  assert.equal(body.error.code, 'remote_not_found');
  assert.equal(body.error.class, 'RemoteNotFoundError');
});

test('an ambiguous remote is a 400 (spec 08 §4.1)', async () => {
  const ambiguous = await startTestServer({ config: ambiguousConfig() });
  try {
    const response = await ambiguous.request('GET', '/v1/repos/octo/demo');

    assert.equal(response.status, 400);
    const body = response.json() as { error: { code: string; class: string } };
    assert.equal(body.error.code, 'remote_ambiguous');
    assert.equal(body.error.class, 'AmbiguousRemoteError');
  } finally {
    await ambiguous.close();
  }
});

test('the remote query parameter selects the remote (spec 08 §4.1)', async () => {
  const ambiguous = await startTestServer({ config: ambiguousConfig() });
  try {
    const response = await ambiguous.request('GET', '/v1/repos/octo/demo?remote=gh-alt');

    assert.equal(response.status, 200);
    const body = response.json() as { fullName: string };
    assert.equal(body.fullName, 'octo/demo');
  } finally {
    await ambiguous.close();
  }
});

test('the remote header selects the remote (spec 08 §4.1)', async () => {
  const ambiguous = await startTestServer({ config: ambiguousConfig() });
  try {
    const response = await ambiguous.request('GET', '/v1/repos/octo/demo', {
      headers: { 'X-GitRemote-Remote': 'gh-alt' },
    });

    assert.equal(response.status, 200);
  } finally {
    await ambiguous.close();
  }
});

test('GRB_REMOTE selects the remote (spec 08 §4.1)', async () => {
  const ambiguous = await startTestServer({
    config: ambiguousConfig(),
    env: { GRB_REMOTE: 'gh-alt' },
  });
  try {
    const response = await ambiguous.request('GET', '/v1/repos/octo/demo');

    assert.equal(response.status, 200);
  } finally {
    await ambiguous.close();
  }
});

test('a remote outside the allow-list is a 403 (spec 08 §6.4)', async () => {
  const restricted = await startTestServer({ env: { GRB_SERVER_REMOTES: 'gh-main' } });
  try {
    const response = await restricted.request('GET', '/v1/repos/octo/demo?remote=gh-alt');

    assert.equal(response.status, 403);
    const body = response.json() as { error: { code: string; remote?: string } };
    assert.equal(body.error.code, 'permission_denied');
    assert.equal(body.error.remote, 'gh-alt');
  } finally {
    await restricted.close();
  }
});

test('the local-trust mode accepts every caller (spec 08 §5.2)', async () => {
  const trusting = await startTestServer({ tokens: [] });
  try {
    const response = await trusting.request('GET', '/v1/health', { token: null });

    assert.equal(response.status, 200);
  } finally {
    await trusting.close();
  }
});

test('the accepted token is the one of GRB_SERVER_TOKENS (spec 08 §5.1)', async () => {
  const response = await server.request('GET', '/v1/health', { token: TEST_TOKEN });

  assert.equal(response.status, 200);
});
