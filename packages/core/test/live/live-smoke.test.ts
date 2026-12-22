/**
 * Live smoke tests — spec chapter 07 §7.7.
 *
 * `npm run test:live` runs this file only when `GRB_LIVE=1` is set in the environment. When the
 * flag is absent (the default for `npm test` / `npm run check`), every test below is skipped by
 * the runner without executing a request. Each host additionally needs its token,
 * `GRB_<HOST>_TARGET`, and a registered adapter; missing pieces skip the host cleanly.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  HOST_PROFILES,
  capabilitiesFor,
  providerFor,
  type HostId,
  type ResolvedRemote,
} from '../../src/index.js';

import { isHostAdapterAvailable } from '../support/harness.js';
import {
  liveHostConfig,
  liveSkipReason,
  parseLiveTarget,
  selectedLiveHosts,
  writeSmokeSkipReason,
  type LiveHostConfig,
} from '../support/live-env.js';

function liveRemote(config: LiveHostConfig, owner: string): ResolvedRemote {
  return {
    name: `${config.host}-live`,
    host: config.host,
    account: owner,
    credential: { host: config.host, token: config.token, kind: 'pat' },
    apiBaseUrl: config.apiBaseUrl,
    apiVersion: config.host === 'github' ? '' : HOST_PROFILES[config.host].apiVersion,
  };
}

function adapterSkip(host: HostId): string | undefined {
  return isHostAdapterAvailable(host)
    ? undefined
    : `the ${host} adapter has not landed yet (S5–S9)`;
}

describe('live smoke (read-only)', () => {
  for (const host of selectedLiveHosts()) {
    const envSkip = liveSkipReason(host);
    const skip = envSkip ?? adapterSkip(host);
    it(`reads the configured repository from ${host}`, { skip: skip ?? false }, async () => {
      const config = liveHostConfig(host);
      assert.ok(config !== undefined, `no live configuration for ${host}`);
      const target = parseLiveTarget(host, config.target);
      const provider = providerFor(liveRemote(config, target.owner), { timeoutMs: 30_000 });
      const repository = await provider.repos.get(target.fullName);
      assert.equal(repository.host, host);
      assert.equal(repository.name, target.repo);
      assert.ok(repository.id !== undefined && repository.id !== '', 'repository id is present');
      assert.ok(repository.owner.login !== '');
      assert.equal(provider.capabilities().host, host);
    });
  }
});

describe('live smoke (writes, manual opt-in)', () => {
  for (const host of selectedLiveHosts()) {
    const envSkip = writeSmokeSkipReason(host);
    const capabilities = capabilitiesFor(host);
    const capabilitySkip =
      capabilities.features['labels.create'].support === 'supported' &&
      capabilities.features['labels.delete'].support === 'supported'
        ? undefined
        : `labels.create/delete is not supported on ${host}; the write smoke must be extended for this host`;
    const skip = envSkip ?? adapterSkip(host) ?? capabilitySkip;
    it(`creates and deletes a smoke label on ${host}`, { skip: skip ?? false }, async () => {
      assert.equal(
        capabilities.features['labels.create'].support,
        'supported',
        `labels.create is not supported on ${host}; the write smoke must be extended for this host`,
      );
      assert.equal(capabilities.features['labels.delete'].support, 'supported');
      const config = liveHostConfig(host);
      assert.ok(config !== undefined, `no live configuration for ${host}`);
      const target = parseLiveTarget(host, config.target);
      const provider = providerFor(liveRemote(config, target.owner), {
        allowDestructive: true,
        timeoutMs: 30_000,
      });
      const name = `grb-live-smoke-${Date.now()}`;
      const label = await provider.labels.create(target.fullName, { name, color: 'abcdef' });
      assert.equal(label.name, name);
      await provider.labels.delete(target.fullName, name);
    });
  }
});
