import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's test may import core's own source
import {
  HOST_IDS,
  HOST_PROFILES,
  capabilitiesFor,
  type AdapterFactory,
  type HostId,
  type Provider,
} from '../../../src/index.js';

import {
  adapterFactoryFor,
  buildHarnessWithExchanges,
  isHostAdapterAvailable,
  remoteFor,
} from '../../support/harness.js';
import { jsonExchange } from '../../support/mapping.js';

function syntheticReposFactory(host: HostId): AdapterFactory {
  return {
    host,
    capabilities: () => capabilitiesFor(host),
    create: (_remote, transport) =>
      ({
        host,
        remote: `${host}-main`,
        capabilities: () => capabilitiesFor(host),
        repos: {
          get: async () => {
            await transport.request({ method: 'GET', path: '/synthetic', query: { page: '1' } });
            return { raw: { host, source: `${host}.rest`, payload: {}, fetchedAt: 'x' } };
          },
        },
      }) as unknown as Provider,
  };
}

describe('capability-aware test harness', () => {
  it('builds a remote from the Host profile for every host', () => {
    for (const host of HOST_IDS) {
      const remote = remoteFor(host);
      assert.equal(remote.host, host);
      assert.equal(remote.name, `${host}-main`);
      assert.equal(remote.apiBaseUrl, HOST_PROFILES[host].apiBaseUrl);
      assert.equal(remote.apiVersion, host === 'github' ? '' : HOST_PROFILES[host].apiVersion);
      assert.equal(remote.credential.host, host);
      assert.equal(remote.credential.kind, 'pat');
    }
  });

  it('exposes the registered adapter factory of landed hosts', () => {
    assert.ok(adapterFactoryFor('github') !== undefined);
    assert.equal(isHostAdapterAvailable('github'), true);
    assert.equal(isHostAdapterAvailable('gitlab'), true);
    assert.equal(adapterFactoryFor('github')?.host, 'github');
  });

  it('routes the synthetic credential through AuthTransport and replays credential-blind', async () => {
    const host: HostId = 'gitee';
    const { provider, calls } = buildHarnessWithExchanges(
      host,
      [jsonExchange({ path: '/synthetic', body: { ok: true } })],
      { adapter: syntheticReposFactory(host) },
    );
    await provider.repos.get('octo-org/demo-project');
    assert.equal(calls.length, 1);
    const call = calls[0]!;
    // Gitee carries its token in the query, and the recorded exchange did not need one.
    assert.equal(call.query?.['access_token'] !== undefined, true);
    assert.equal(call.query?.['page'], '1');
    assert.equal(call.headers?.['authorization'], undefined);
  });
});
