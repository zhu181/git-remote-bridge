/**
 * The service routes — spec chapter 08 §7.1.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import {
  installRecordedFetch,
  loadFixtures,
  type RecordedFetch,
} from './support/recorded-fetch.js';
import { startTestServer, type TestServer } from './support/harness.js';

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

test('GET /v1/health answers the status of the server (spec 08 §7.1)', async () => {
  const response = await server.request('GET', '/v1/health');

  assert.equal(response.status, 200);
  const body = response.json() as {
    status: string;
    apiVersion: number;
    remotes: string[];
    defaultRemote?: string;
  };
  assert.equal(body.status, 'ok');
  assert.equal(body.apiVersion, 1);
  assert.deepEqual(body.remotes, ['gh-main', 'gh-alt']);
  assert.equal(body.defaultRemote, 'gh-main');
});

test('the responses carry the request id and the API version (spec 08 §6.1)', async () => {
  const response = await server.request('GET', '/v1/health');

  assert.equal(response.headers.get('x-gitremote-api-version'), '1');
  assert.ok((response.headers.get('x-gitremote-request-id') ?? '').length > 0);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
});

test('GET /v1/capabilities answers the capabilities of the provider (spec 08 §7.1)', async () => {
  const response = await server.request('GET', '/v1/capabilities');

  assert.equal(response.status, 200);
  const body = response.json() as { host: string; features: Record<string, unknown> };
  assert.equal(body.host, 'github');
  assert.equal(typeof body.features['repos.list'], 'object');
});

test('GET /v1/capabilities?repo=owner/repo asks the repository features (spec 08 §7.1)', async () => {
  const response = await server.request('GET', '/v1/capabilities?repo=octo/demo');

  assert.equal(response.status, 200);
  const body = response.json() as {
    host: string;
    repo: string;
    features: Record<string, boolean>;
    unavailable: unknown[];
  };
  assert.equal(body.host, 'github');
  assert.equal(body.repo, 'octo/demo');
  assert.equal(body.features['issues'], true);
});

test('GET /v1/capabilities?repo=broken is a validation error (spec 08 §8.2)', async () => {
  const response = await server.request('GET', '/v1/capabilities?repo=broken');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'invalid_input');
});

test('GET /v1/rate-limit answers the last observed rate limit (spec 08 §7.1)', async () => {
  const response = await server.request('GET', '/v1/rate-limit');

  assert.equal(response.status, 200);
  assert.equal(typeof response.json(), 'object');
});
