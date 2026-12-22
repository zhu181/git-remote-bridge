/**
 * Error normalization for the shared Gitea/Forgejo adapter — host-expansion spec chapter 6.1.
 *
 * Both products answer with the Gitea message style, map 412/423 onto `conflict`, and Forgejo maps
 * its 413 storage-quota status onto `rate_limited`; the transport profile owns retries and auth.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  AuthError,
  CapabilityUnsupportedError,
  ConflictError,
  HostUnavailableError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  TimeoutError,
  UpstreamError,
  ValidationError,
  type BridgeError,
  type ErrorCode,
} from '../../../src/index.js';

import { buildScenarioHarness, REPOSITORY } from '../../support/harness.js';
import { GITEA_HOSTS, harnessFor, json, withAdapter } from './helpers.js';

interface ErrorCase {
  readonly scenario: string;
  readonly status: number;
  readonly code: ErrorCode;
  readonly calls: number;
}

const ERROR_CASES: readonly ErrorCase[] = [
  { scenario: 'errors.401', status: 401, code: 'auth_failed', calls: 1 },
  { scenario: 'errors.403', status: 403, code: 'permission_denied', calls: 1 },
  { scenario: 'errors.403-rate-limit', status: 403, code: 'rate_limited', calls: 1 },
  { scenario: 'errors.404', status: 404, code: 'not_found', calls: 1 },
  { scenario: 'errors.409', status: 409, code: 'conflict', calls: 1 },
  { scenario: 'errors.418', status: 418, code: 'upstream_error', calls: 1 },
  { scenario: 'errors.422', status: 422, code: 'invalid_input', calls: 1 },
  { scenario: 'errors.500', status: 500, code: 'host_unavailable', calls: 4 },
  { scenario: 'errors.network', status: 0, code: 'network_error', calls: 4 },
  { scenario: 'errors.timeout', status: 0, code: 'timeout', calls: 1 },
];

describe('the Gitea error profile', () => {
  for (const host of GITEA_HOSTS) {
    describe(host, () => {
      for (const testCase of ERROR_CASES) {
        it(`normalizes ${testCase.scenario}`, async () => {
          const { provider, calls } = buildScenarioHarness(
            host,
            testCase.scenario,
            withAdapter(host),
          );

          await assert.rejects(
            () => provider.repos.get(REPOSITORY),
            (error: unknown) => {
              assert.ok(error instanceof Error);
              const bridgeError = error as BridgeError;
              assert.equal(bridgeError.code, testCase.code);
              if (testCase.status !== 0) {
                assert.equal(bridgeError.status, testCase.status);
              }
              return true;
            },
          );
          assert.equal(calls.length, testCase.calls);
        });
      }

      it('reports the host message of a missing repository', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.404', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof NotFoundError);
            assert.equal(error.hostCode, 'repository does not exist');
            return true;
          },
        );
      });

      it('reports a rejected token as an auth failure', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.401', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof AuthError);
            assert.equal(error.hostCode, 'token is required');
            return true;
          },
        );
      });

      it('reports a forbidden repository as a permission failure', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.403', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof PermissionError);
            assert.equal(error.hostCode, 'user does not have permission to read this repository');
            return true;
          },
        );
      });

      it('reports a throttled 403 as a rate limit', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.403-rate-limit', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof RateLimitError);
            assert.equal(error.status, 403);
            return true;
          },
        );
      });

      it('reports a conflicting write as a conflict', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.409', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof ConflictError);
            assert.equal(
              error.hostCode,
              'the repository is already being processed by another request',
            );
            return true;
          },
        );
      });

      it('reports an unrecognized client status as upstream', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.418', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof UpstreamError);
            assert.equal(error.hostCode, 'teapot');
            return true;
          },
        );
      });

      it('reports a rejected payload as invalid input', async () => {
        const { provider } = buildScenarioHarness(host, 'errors.422', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof ValidationError);
            assert.equal(error.hostCode, 'repo name is invalid');
            return true;
          },
        );
      });

      it('retries a 500 and reports the host as unavailable', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'errors.500', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof HostUnavailableError);
            assert.equal(error.retryable, true);
            assert.equal(error.details?.attempts, 4);
            return true;
          },
        );
        assert.equal(calls.length, 4);
      });

      it('retries a dropped connection and reports the socket code', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'errors.network', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof NetworkError);
            assert.equal(error.details?.code, 'ECONNRESET');
            return true;
          },
        );
        assert.equal(calls.length, 4);
      });

      it('reports a timeout without retrying it', async () => {
        const { provider, calls } = buildScenarioHarness(host, 'errors.timeout', withAdapter(host));

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof TimeoutError);
            assert.equal(error.details?.timeoutMs, 30_000);
            return true;
          },
        );
        assert.equal(calls.length, 1);
      });

      it('normalizes a host-specific 412 as a conflict', async () => {
        const { provider } = harnessFor(host, [
          json(
            'GET',
            '/repos/octo-org/demo-project',
            { message: 'precondition failed' },
            {
              status: 412,
            },
          ),
        ]);

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof ConflictError);
            return true;
          },
        );
      });

      it('normalizes a host-specific 423 as a conflict', async () => {
        const { provider } = harnessFor(host, [
          json(
            'GET',
            '/repos/octo-org/demo-project',
            { message: 'repository is archived' },
            {
              status: 423,
            },
          ),
        ]);

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof ConflictError);
            return true;
          },
        );
      });

      it('maps a Forgejo 413 quota rejection onto a rate limit', async () => {
        const { provider } = harnessFor(host, [
          json(
            'GET',
            '/repos/octo-org/demo-project',
            { message: 'storage quota exceeded' },
            {
              status: 413,
            },
          ),
        ]);

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            if (host === 'forgejo') {
              assert.ok(error instanceof RateLimitError);
            } else {
              // Gitea documents 413 as a plain payload-too-large status, not a quota signal.
              assert.ok(error instanceof UpstreamError);
            }
            return true;
          },
        );
      });

      it('refuses destructive writes before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.delete(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'repos.delete');
            assert.equal(error.reason, 'disabled');
            assert.equal(error.scope, 'host');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('refuses to transfer an issue before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.issues.transfer(REPOSITORY, 42, 'octo-org/other-project'),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'issues.transfer');
            assert.equal(error.reason, 'unsupported');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('refuses to read a readme before any request', async () => {
        const { provider, calls } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.readme(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof CapabilityUnsupportedError);
            assert.equal(error.capability, 'repos.readme');
            assert.equal(error.reason, 'unsupported');
            return true;
          },
        );
        assert.equal(calls.length, 0);
      });

      it('reports an unexpected request as a dropped exchange', async () => {
        const { provider } = harnessFor(host, []);

        await assert.rejects(
          () => provider.repos.get(REPOSITORY),
          (error: unknown) => {
            assert.ok(error instanceof NetworkError);
            assert.equal(error.code, 'network_error');
            assert.equal(error.details?.code, 'ENOMATCH');
            return true;
          },
        );
      });
    });
  }
});
