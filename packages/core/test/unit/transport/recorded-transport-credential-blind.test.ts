// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { RecordedTransport } from '../../../src/index.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('credential-blind fixture replay — chapter 07 §7.3', () => {
  it('ignores credential-bearing query parameters on both fixture and request', async () => {
    const wire = new RecordedTransport([
      {
        method: 'GET',
        path: '/repos/octo-org/demo-project',
        query: { access_token: 'recorded-secret', page: '1' },
        status: 200,
        body: '{"id":1}',
      },
      {
        method: 'GET',
        path: '/repos/octo-org/demo-project',
        query: { private_token: 'recorded-secret' },
        status: 200,
        body: '{"id":2}',
      },
      {
        method: 'GET',
        path: '/repos/octo-org/demo-project',
        query: { access_token: 'recorded-secret', token: 'recorded-secret' },
        status: 200,
        body: '{"id":3}',
      },
    ]);
    await wire.request({
      method: 'GET',
      path: '/repos/octo-org/demo-project',
      query: { access_token: 'synthetic-token', page: '1' },
    });
    await wire.request({
      method: 'GET',
      path: '/repos/octo-org/demo-project',
      query: { private_token: 'synthetic-token' },
    });
    await wire.request({ method: 'GET', path: '/repos/octo-org/demo-project' });

    // The transport matches credential-blind, but it still records the request as sent.
    assert.deepEqual(wire.calls[0]?.query, {
      access_token: 'synthetic-token',
      page: '1',
    });
    assert.equal(wire.calls.length, 3);
  });

  it('matches a fixture without query even when the synthetic request carries a token', async () => {
    const wire = new RecordedTransport([
      { method: 'GET', path: '/repos/octo-org/demo-project', status: 200, body: '{}' },
    ]);
    await wire.request({
      method: 'GET',
      path: '/repos/octo-org/demo-project',
      query: { private_token: 'synthetic-token' },
    });
    assert.equal(wire.calls.length, 1);
  });

  it('ignores headers and form bodies when matching, so Gitee form tokens replay', async () => {
    const wire = new RecordedTransport([
      {
        method: 'POST',
        path: '/repos/octo-org/demo-project/issues',
        status: 201,
        body: '{"number":"I123"}',
      },
    ]);
    const response = await wire.request({
      method: 'POST',
      path: '/repos/octo-org/demo-project/issues',
      headers: { authorization: 'Bearer synthetic-token' },
      encoding: 'form',
      body: 'access_token=synthetic-token&title=hello',
    });
    assert.equal(response.status, 201);
    assert.equal(response.json<{ number: string }>().number, 'I123');
    assert.equal(wire.calls[0]?.body, 'access_token=synthetic-token&title=hello');
  });

  it('still rejects a genuine non-credential query mismatch with ENOMATCH', async () => {
    const wire = new RecordedTransport([
      {
        method: 'GET',
        path: '/repos/octo-org/demo-project/pulls',
        query: { state: 'open' },
        status: 200,
        body: '[]',
      },
    ]);
    await assert.rejects(
      () =>
        wire.request({
          method: 'GET',
          path: '/repos/octo-org/demo-project/pulls',
          query: { state: 'closed' },
        }),
      (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOMATCH',
    );
  });
});
