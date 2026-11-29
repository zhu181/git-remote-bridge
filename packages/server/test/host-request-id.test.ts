/**
 * The host request id in the error envelope — spec chapter 08 §8.1.
 *
 * A host failure records the id the host put in its response (`details.hostRequestId`,
 * amendment 35). This file renders such an error the way the server renders every provider
 * failure, so the envelope — and the `X-GitRemote-Error-Code` header that goes with it — is
 * checked at the HTTP boundary.
 *
 * The error itself is built from a host response that carries a request-id header, the same
 * shape the adapters hand to `fromHostError`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fromHostError } from '@git-remote-bridge/core';

import { renderError } from '../src/errors.js';

/** The request id of the server itself — chapter 08 §8.1 puts it in the same `details` object. */
const SERVER_REQUEST_ID = 'req-1';

/** The request-id header the host answered with. */
const HOST_REQUEST_ID = 'gh-req-4711';

/** A 404 host response, redacted the way the transport hands it over. */
const hostBody = { message: 'Not Found' };

/** The error a rising host failure carries — the adapter's translation of the response above. */
function hostNotFoundError(): ReturnType<typeof fromHostError> {
  return fromHostError({
    host: 'github',
    remote: 'gh-main',
    operation: 'repos.get',
    method: 'GET',
    path: '/repos/octo/demo',
    status: 404,
    body: hostBody,
    requestId: HOST_REQUEST_ID,
  });
}

test('a host failure reaches the client with the host request id in the envelope (spec 08 §8.1)', () => {
  const rendered = renderError(hostNotFoundError(), SERVER_REQUEST_ID);

  assert.equal(rendered.status, 404);
  const body = rendered.body as { error: { code: string; details?: Record<string, unknown> } };
  assert.equal(body.error.code, 'not_found');
  assert.deepEqual(body.error.details, {
    hostRequestId: HOST_REQUEST_ID,
    requestId: SERVER_REQUEST_ID,
  });
  assert.equal(rendered.headers['X-GitRemote-Error-Code'], 'not_found');
});

test('a host failure without a request id carries the server request id alone (spec 08 §8.1)', () => {
  const error = fromHostError({
    host: 'github',
    remote: 'gh-main',
    operation: 'repos.get',
    method: 'GET',
    path: '/repos/octo/demo',
    status: 404,
    body: hostBody,
  });
  const rendered = renderError(error, SERVER_REQUEST_ID);

  assert.equal(rendered.status, 404);
  const body = rendered.body as { error: { code: string; details?: Record<string, unknown> } };
  assert.equal(body.error.code, 'not_found');
  assert.deepEqual(body.error.details, { requestId: SERVER_REQUEST_ID });
  assert.equal(rendered.headers['X-GitRemote-Error-Code'], 'not_found');
});
