import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's test may import core's own source
import {
  CAPABILITY_IDS,
  HOST_IDS,
  capabilitiesFor,
  type AdapterFactory,
  type CapabilityDescriptor,
  type HostId,
  type HttpTransport,
  type Provider,
} from '../../../src/index.js';

import {
  assertDegradeDescriptor,
  capabilityModeFor,
  expectDegradeFixture,
  expectPreflightFailure,
  expectRawEnvelope,
  expectRawEscapeHatch,
  expectRepositoryFeatureDetection,
  expectRepositoryFeaturePreflightRejection,
} from '../../contract/capability-contract.js';
import { REPOSITORY } from '../../support/harness.js';
import { jsonExchange } from '../../support/mapping.js';

function syntheticFactory(
  host: HostId,
  run: (transport: HttpTransport) => Promise<void>,
): AdapterFactory {
  return {
    host,
    capabilities: () => capabilitiesFor(host),
    create: (_remote, transport) =>
      ({
        host,
        remote: `${host}-main`,
        capabilities: () => capabilitiesFor(host),
        issues: {
          create: async () => {
            await run(transport);
            return { number: 1, title: 'synthetic' };
          },
        },
      }) as unknown as Provider,
  };
}

describe('capability-aware contract helpers', () => {
  it('derives every capability mode from its descriptor, never from a host name', () => {
    for (const host of HOST_IDS) {
      const capabilities = capabilitiesFor(host);
      for (const capability of CAPABILITY_IDS) {
        const descriptor = capabilities.features[capability];
        const mode = capabilityModeFor(host, capability);
        if (descriptor.support === 'supported') {
          assert.equal(mode, 'supported', `${host}/${capability}`);
        } else if (descriptor.support === 'partial' && descriptor.whenUnsupported === 'degrade') {
          assert.equal(mode, 'degrade', `${host}/${capability}`);
          assert.doesNotThrow(() => assertDegradeDescriptor(descriptor), `${host}/${capability}`);
        } else {
          assert.equal(mode, 'preflight', `${host}/${capability}`);
          assert.throws(
            () => assertDegradeDescriptor(descriptor),
            `${host}/${capability} must not claim a documented degrade`,
          );
        }
      }
    }
  });

  it('rejects a malformed degrade descriptor', () => {
    const partial = capabilitiesFor('cnb').features['issues.create'];
    assert.equal(capabilityModeFor('cnb', 'issues.create'), 'degrade');
    assert.throws(() =>
      assertDegradeDescriptor({
        ...partial,
        whenUnsupported: 'error',
      } satisfies CapabilityDescriptor),
    );
    assert.throws(() => assertDegradeDescriptor({ ...partial, note: '  ' }));
    assert.throws(() =>
      assertDegradeDescriptor({ support: 'supported', whenUnsupported: 'error' }),
    );
  });

  it('exposes the known P·d, P·e/U and raw-only rows through descriptors', () => {
    assert.equal(capabilityModeFor('github', 'issues.get'), 'supported');
    assert.equal(capabilityModeFor('bitbucket', 'issues.get'), 'preflight');
    assert.equal(capabilityModeFor('bitbucket', 'labels.list'), 'preflight');
    const bitbucketIssues = capabilitiesFor('bitbucket').features['issues.get'];
    assert.equal(bitbucketIssues.support, 'unsupported');
    assert.equal(bitbucketIssues.whenUnsupported, 'error');

    const gitcodeComments = capabilitiesFor('gitcode').features['comments.list'];
    assert.equal(gitcodeComments.support, 'partial');
    assert.equal(gitcodeComments.whenUnsupported, 'error');
    assert.equal(capabilityModeFor('gitcode', 'comments.list'), 'preflight');

    const bitbucketComments = capabilitiesFor('bitbucket').features['comments.list'];
    assert.equal(bitbucketComments.support, 'partial');
    assert.equal(bitbucketComments.whenUnsupported, 'error');
  });

  it('asserts P·e/U operations reject preflight with zero transport requests', async () => {
    const operation = async ({ provider }: { provider: Provider }): Promise<void> => {
      await provider.repos.readme(REPOSITORY);
    };
    const error = await expectPreflightFailure('gitlab', 'repos.readme', operation);
    assert.equal((error as { code?: string }).code, 'unsupported_capability');
    const withAccepted = await expectPreflightFailure('gitlab', 'repos.readme', operation, {
      acceptedCodes: ['unsupported_capability'],
    });
    assert.equal((withAccepted as { code?: string }).code, 'unsupported_capability');
    await assert.rejects(
      expectPreflightFailure('gitlab', 'repos.readme', operation, {
        acceptedCodes: ['invalid_input'],
      }),
      /must fail with one of invalid_input/,
    );
  });

  it('asserts a P·d degraded operation succeeds with a documented note and warning step', async () => {
    const host: HostId = 'cnb';
    const descriptor = capabilitiesFor(host).features['issues.create'];
    let degraded = false;
    await expectDegradeFixture(
      host,
      'issues.create',
      'synthetic',
      async ({ provider }) => {
        await provider.issues.create(REPOSITORY, { title: 'degraded' });
      },
      () => {
        assert.match(descriptor.note ?? '', /warn|drop/i);
        assert.ok((descriptor.unrepresentableFields ?? []).length > 0);
        degraded = true;
      },
      {
        exchanges: [jsonExchange({ path: '/synthetic', body: { id: 1 } })],
        adapter: syntheticFactory(host, (transport) =>
          transport.request({ method: 'GET', path: '/synthetic' }).then(() => undefined),
        ),
      },
    );
    assert.equal(degraded, true);
  });

  it('validates the raw envelope shape and the raw escape hatch', async () => {
    assert.doesNotThrow(() =>
      expectRawEnvelope('github', {
        host: 'github',
        source: 'github.rest',
        payload: { id: 1 },
        fetchedAt: '2026-01-01T00:00:00Z',
      }),
    );
    assert.throws(() => expectRawEnvelope('github', undefined));
    assert.throws(() =>
      expectRawEnvelope('github', {
        host: 'gitlab',
        source: 'gitlab.rest',
        payload: {},
        fetchedAt: 'x',
      }),
    );
    assert.throws(() =>
      expectRawEnvelope('github', {
        host: 'github',
        source: 'gitlab.rest',
        payload: {},
        fetchedAt: 'x',
      }),
    );
    assert.throws(() =>
      expectRawEnvelope('github', {
        host: 'github',
        source: 'github.rest',
        payload: null,
        fetchedAt: 'x',
      }),
    );
    await expectRawEscapeHatch('github', 'repository.get.ok', async ({ host, provider }) => {
      const repo = await provider.repos.get(REPOSITORY);
      expectRawEnvelope(host, repo.raw);
    });
  });

  it('resolves repository features and rejects disabled-feature operations with zero extra calls', async () => {
    await expectRepositoryFeatureDetection('github', 'repository.get.ok', true);
    const caught = await expectRepositoryFeaturePreflightRejection(
      'github',
      'issues.list',
      'repository.get.issues-disabled',
      async ({ provider }) => {
        await provider.issues.list(REPOSITORY);
      },
    );
    assert.equal((caught as { code?: string }).code, 'unsupported_capability');
  });
});
