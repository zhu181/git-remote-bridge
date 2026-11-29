/**
 * The repository routes — spec chapter 08 §7.2.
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

test('GET /v1/repos lists the repositories (spec 08 §7.2)', async () => {
  const response = await server.request('GET', '/v1/repos');

  assert.equal(response.status, 200);
  const body = response.json() as { items: Array<{ name: string; fullName: string }> };
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0]?.name, 'demo');
  assert.equal(body.items[0]?.fullName, 'octo/demo');
});

test('GET /v1/repos?limit=2 paginates with an opaque cursor (spec 08 §6.2)', async () => {
  const first = await server.request('GET', '/v1/repos?limit=2');
  assert.equal(first.status, 200);
  const firstBody = first.json() as { items: unknown[]; cursor?: string };
  assert.equal(firstBody.items.length, 2);
  assert.equal(typeof firstBody.cursor, 'string');

  const second = await server.request('GET', `/v1/repos?limit=2&cursor=${firstBody.cursor ?? ''}`);
  assert.equal(second.status, 200);
  const secondBody = second.json() as { items: unknown[]; cursor?: string };
  assert.equal(secondBody.items.length, 1);
  assert.equal(secondBody.cursor, undefined);
});

test('GET /v1/repos?limit=0 is a validation error (spec 08 §6.2)', async () => {
  const response = await server.request('GET', '/v1/repos?limit=0');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'invalid_input');
});

test('GET /v1/repos?limit=101 is a validation error (spec 08 §6.2)', async () => {
  const response = await server.request('GET', '/v1/repos?limit=101');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'invalid_input');
});

test('GET /v1/repos/{owner}/{repo} answers one repository (spec 08 §7.2)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo');

  assert.equal(response.status, 200);
  const body = response.json() as {
    name: string;
    fullName: string;
    owner: { login: string };
    defaultBranch: string;
    stars: number;
  };
  assert.equal(body.name, 'demo');
  assert.equal(body.fullName, 'octo/demo');
  assert.equal(body.owner.login, 'octo');
  assert.equal(body.defaultBranch, 'main');
  assert.equal(body.stars, 42);
});

test('POST /v1/repos creates a repository (spec 08 §7.2)', async () => {
  const response = await server.request('POST', '/v1/repos', {
    body: { name: 'fresh', description: 'A fresh repository' },
  });

  assert.equal(response.status, 201);
  const body = response.json() as { name: string; fullName: string };
  assert.equal(body.name, 'fresh');
  assert.equal(body.fullName, 'octo/fresh');
});

test('PATCH /v1/repos/{owner}/{repo} updates a repository (spec 08 §7.2)', async () => {
  const response = await server.request('PATCH', '/v1/repos/octo/demo', {
    body: { description: 'An updated description' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { description: string };
  assert.equal(body.description, 'An updated description');
});

test('DELETE /v1/repos/{owner}/{repo} is gated (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo');

  assert.equal(response.status, 501);
  const body = response.json() as {
    error: { code: string; details?: { reason?: string } };
  };
  assert.equal(body.error.code, 'unsupported_capability');
  assert.equal(body.error.details?.reason, 'disabled');
});

test('DELETE /v1/repos/{owner}/{repo} runs with the destructive header (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo', {
    headers: { 'X-GitRemote-Allow-Destructive': 'true' },
  });

  assert.equal(response.status, 204);
  assert.equal(response.text, '');
});
