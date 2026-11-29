/**
 * Error rendering and exit codes — spec chapter 09 §7.1/§7.2 and chapter 07 §6.
 *
 * Every error class is mapped to exactly one exit code through `exit-codes.ts`; the golden files
 * lock the text form (chapter 09 §7.1) and the JSON envelope (chapter 09 §9.2) on standard error.
 */

import { test } from 'node:test';

import {
  AmbiguousRemoteError,
  AuthError,
  CapabilityUnsupportedError,
  ConflictError,
  ConfigInvalidError,
  CredentialNotFoundError,
  HostUnavailableError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  RemoteNotFoundError,
  TimeoutError,
  UpstreamError,
  ValidationError,
  type BridgeError,
} from '@git-remote-bridge/core';

import { EXIT_CODES, exitCodeFor } from '../src/exit-codes.js';
import { renderErrorJson, renderErrorText } from '../src/errors.js';
import { assertGolden } from './support/harness.js';

interface Case {
  readonly name: string;
  readonly error: BridgeError;
  readonly exit: number;
}

const CASES: readonly Case[] = [
  {
    name: 'validation',
    error: new ValidationError('--limit must be at least 1', {
      details: { fields: { limit: '--limit must be at least 1' } },
    }),
    exit: EXIT_CODES.invalidInput,
  },
  {
    name: 'not-found',
    error: new NotFoundError('pull request 12 not found on github', {
      host: 'github',
      remote: 'gh-main',
      operation: 'pullRequests.get',
      status: 404,
      details: { resource: 'pull_request', uid: 'zhu181/git-remote-bridge!12' },
    }),
    exit: EXIT_CODES.notFound,
  },
  {
    name: 'conflict',
    error: new ConflictError('label bug already exists', {
      host: 'github',
      remote: 'gh-main',
      operation: 'labels.create',
      status: 422,
      details: { reason: 'a label named bug already exists' },
    }),
    exit: EXIT_CODES.conflict,
  },
  {
    name: 'remote-not-found',
    error: new RemoteNotFoundError("no remote named 'nope'", {
      remote: 'nope',
      details: { requested: 'nope', configured: ['gh-main', 'gl-main'] },
    }),
    exit: EXIT_CODES.usageError,
  },
  {
    name: 'ambiguous-remote',
    error: new AmbiguousRemoteError("several remotes use host 'github'", {
      details: {
        candidates: [
          { name: 'gh-main', host: 'github', account: 'zhu181' },
          { name: 'gh-other', host: 'github', account: 'other' },
        ],
      },
    }),
    exit: EXIT_CODES.usageError,
  },
  {
    name: 'config-invalid',
    error: new ConfigInvalidError('the config file is not valid JSON', {
      details: { path: '/home/u/.config/git-remote-bridge/config.json', reason: 'invalid JSON' },
    }),
    exit: EXIT_CODES.configurationError,
  },
  {
    name: 'credential-not-found',
    error: new CredentialNotFoundError("no credential found for remote 'gh-main'", {
      remote: 'gh-main',
      details: { remote: 'gh-main', sources: ['env:GITHUB_TOKEN', 'file:/home/u/.grb-token'] },
    }),
    exit: EXIT_CODES.configurationError,
  },
  {
    name: 'host-unavailable',
    error: new HostUnavailableError('github is not reachable', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.get',
      status: 502,
      details: { attempts: 2 },
    }),
    exit: EXIT_CODES.upstreamError,
  },
  {
    name: 'network',
    error: new NetworkError('the connection was reset', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.get',
      details: { code: 'ECONNRESET' },
    }),
    exit: EXIT_CODES.upstreamError,
  },
  {
    name: 'upstream',
    error: new UpstreamError('the host returned an error it does not document', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.list',
      status: 500,
      details: {},
    }),
    exit: EXIT_CODES.upstreamError,
  },
  {
    name: 'rate-limited',
    error: new RateLimitError('the rate limit is exhausted', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.list',
      status: 403,
      details: { limit: 5000, remaining: 0, resetAt: '2026-02-03T00:00:00Z' },
    }),
    exit: EXIT_CODES.rateLimited,
  },
  {
    name: 'auth',
    error: new AuthError('the credential was rejected', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.get',
      status: 401,
      details: { credentialSource: 'env:GITHUB_TOKEN' },
    }),
    exit: EXIT_CODES.authError,
  },
  {
    name: 'permission',
    error: new PermissionError('the credential may not delete repositories', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.delete',
      status: 403,
      details: { requiredPermission: 'admin' },
    }),
    exit: EXIT_CODES.authError,
  },
  {
    name: 'capability-unsupported',
    error: new CapabilityUnsupportedError('gitlab does not support issues.transfer', {
      host: 'gitlab',
      capability: 'issues.transfer',
      reason: 'unsupported',
      scope: 'host',
      remote: 'gl-main',
      operation: 'issues.transfer',
    }),
    exit: EXIT_CODES.unsupportedCapability,
  },
  {
    name: 'timeout',
    error: new TimeoutError('the request timed out after 30000 ms', {
      host: 'github',
      remote: 'gh-main',
      operation: 'repos.get',
      details: { timeoutMs: 30000 },
    }),
    exit: EXIT_CODES.timeout,
  },
];

/** The exit-code table of chapter 09 §7.2, as the CLI mirrors it. */
const TABLE_CASES: readonly { readonly code: string; readonly exit: number }[] = [
  { code: 'internal_error', exit: 1 },
  { code: 'invalid_input', exit: 2 },
  { code: 'repo_ref_invalid', exit: 2 },
  { code: 'repo_host_mismatch', exit: 2 },
  { code: 'conflict', exit: 3 },
  { code: 'not_found', exit: 4 },
  { code: 'remote_not_found', exit: 64 },
  { code: 'remote_ambiguous', exit: 64 },
  { code: 'config_not_found', exit: 69 },
  { code: 'config_invalid', exit: 69 },
  { code: 'credential_not_found', exit: 69 },
  { code: 'credential_host_mismatch', exit: 69 },
  { code: 'host_unavailable', exit: 70 },
  { code: 'network_error', exit: 70 },
  { code: 'upstream_error', exit: 70 },
  { code: 'rate_limited', exit: 75 },
  { code: 'auth_failed', exit: 77 },
  { code: 'permission_denied', exit: 77 },
  { code: 'unsupported_capability', exit: 78 },
  { code: 'timeout', exit: 124 },
];

for (const { code, exit } of TABLE_CASES) {
  test(`exit code of ${code} is ${exit}`, () => {
    assertGolden(`exit-${code.replace(/_/g, '-')}`, String(exit));
  });
}

for (const { name, error, exit } of CASES) {
  test(`the text form of ${name}`, () => {
    if (exitCodeFor(error) !== exit) {
      throw new Error(`${name}: expected exit ${exit}, got ${exitCodeFor(error)}`);
    }
    assertGolden(`error-${name}`, renderErrorText(error));
  });
  test(`the json form of ${name}`, () => {
    assertGolden(`error-${name}-json`, renderErrorJson(error));
  });
}

test('a foreign throwable renders as an internal error', () => {
  const error = new Error('boom');
  assertGolden('error-internal', renderErrorText(error));
  if (exitCodeFor(error) !== 1) throw new Error('a foreign throwable must exit 1');
});
