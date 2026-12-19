/**
 * Shared helpers for the Bitbucket Cloud adapter tests — spec chapter 06 §6.2.
 *
 * Inline exchanges replay through the real auth/policy/recorded transport stack so tests can
 * assert Bitbucket's bearer auth, workspace addressing, opaque-next pagination and async merge
 * polling without a socket.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { AdapterFactory, HttpRequest, RecordedExchange } from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { ProviderOptions } from '../../../src/provider/types.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { bitbucketAdapterFactory } from '../../../src/adapters/bitbucket/index.js';
import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  remoteFor,
  type HarnessOptions,
  type ScenarioHarness,
} from '../../support/harness.js';
import { buildMappingHarness, jsonExchanges, type InlineResponse } from '../../support/mapping.js';

export const HOST = 'bitbucket' as const;
export const TOKEN = remoteFor(HOST).credential.token;
export const REPO = 'octo-org/demo-project';
export const REPO_PATH = '/repositories/octo-org/demo-project';
export const REPO_UUID = '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}';
export const USER_UUID = '{a9c8e7d6-1111-2222-3333-444455556666}';
export const PULL_REQUEST_NUMBER = 41;

/** Build a Bitbucket provider replaying inline exchanges through the full transport stack. */
export function bitbucketHarness(
  responses: InlineResponse[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildMappingHarness(HOST, responses, {
    adapter: bitbucketAdapterFactory,
    ...options,
  });
}

/** Build a Bitbucket provider replaying already-shaped recorded exchanges. */
export function bitbucketHarnessFromExchanges(
  exchanges: RecordedExchange[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(HOST, exchanges, {
    adapter: bitbucketAdapterFactory,
    ...options,
  });
}

/**
 * Build a Bitbucket provider with extra `ProviderOptions` (e.g. `mergeWaitMs`) injected through
 * a wrapping factory, because the shared harness surface only exposes allowDestructive/includeRaw.
 */
export function bitbucketHarnessWithProviderOptions(
  responses: InlineResponse[],
  providerOptions: ProviderOptions,
  options: HarnessOptions = {},
): ScenarioHarness {
  const factory: AdapterFactory = {
    host: HOST,
    capabilities: () => bitbucketAdapterFactory.capabilities(),
    create(remote, transport, defaults) {
      return bitbucketAdapterFactory.create(remote, transport, { ...defaults, ...providerOptions });
    },
  };
  return buildMappingHarness(HOST, responses, { adapter: factory, ...options });
}

/** Build a Bitbucket provider from a named fixture scenario. */
export function bitbucketScenario(scenario: string, options: HarnessOptions = {}): ScenarioHarness {
  return buildScenarioHarness(HOST, scenario, {
    adapter: bitbucketAdapterFactory,
    ...options,
  });
}

/** Assert the standard Bitbucket headers: JSON accept, user-agent, and a bearer token. */
export function assertBearerHeader(call: HttpRequest | undefined): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.headers?.['authorization'], `Bearer ${TOKEN}`);
  assert.equal(call.headers?.['accept'], 'application/json');
  assert.ok((call.headers?.['user-agent'] ?? '').length > 0);
}

/** Assert a JSON-bodied request carries the JSON content type. */
export function assertJsonContentType(call: HttpRequest | undefined): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.headers?.['content-type'], 'application/json');
}

/** A minimal Bitbucket account DTO with the fixture UUID identity. */
export function userDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'user',
    uuid: USER_UUID,
    account_id: '557058:a9c8e7d6-1111-2222-3333-444455556666',
    nickname: 'octo-org',
    username: 'octo-org',
    display_name: 'Octo Org',
    links: {
      html: { href: `https://bitbucket.example.invalid/${USER_UUID}/` },
      avatar: { href: 'https://bitbucket.example.invalid/account/octo-org/avatar/32/' },
    },
    ...overrides,
  };
}

/** A minimal Bitbucket repository DTO. */
export function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'repository',
    uuid: REPO_UUID,
    full_name: REPO,
    name: 'demo-project',
    slug: 'demo-project',
    scm: 'git',
    description: 'Fixture repository',
    is_private: false,
    language: 'typescript',
    mainbranch: { name: 'main' },
    created_on: '2024-03-01T18:00:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    owner: userDto(),
    links: {
      html: { href: `https://bitbucket.example.invalid/${REPO}` },
      clone: [
        { name: 'https', href: `https://bitbucket.example.invalid/${REPO}.git` },
        { name: 'ssh', href: `git@bitbucket.example.invalid:${REPO}.git` },
      ],
    },
    ...overrides,
  };
}

/** A condensed Bitbucket repository reference (as embedded in PR endpoints). */
export function condensedRepoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uuid: REPO_UUID,
    full_name: REPO,
    links: { html: { href: `https://bitbucket.example.invalid/${REPO}` } },
    ...overrides,
  };
}

/** A minimal Bitbucket pull-request DTO. */
export function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'pullrequest',
    id: PULL_REQUEST_NUMBER,
    title: 'Fixture pull request',
    description: 'Fixture PR body',
    rendered: {
      description: {
        raw: 'Fixture PR body',
        markup: 'markdown',
        html: '<p>Fixture PR body</p>',
      },
    },
    state: 'OPEN',
    draft: false,
    author: userDto(),
    reviewers: [],
    source: {
      branch: { name: 'feature' },
      commit: { hash: 'a'.repeat(40), type: 'commit' },
      repository: condensedRepoDto(),
    },
    destination: {
      branch: { name: 'main' },
      commit: { hash: 'b'.repeat(40), type: 'commit' },
      repository: condensedRepoDto(),
    },
    created_on: '2026-11-17T18:00:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    comment_count: 2,
    links: { html: { href: `https://bitbucket.example.invalid/${REPO}/pull-requests/41` } },
    ...overrides,
  };
}

/** A minimal Bitbucket pull-request comment DTO. */
export function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'pullrequest_comment',
    id: 9101,
    content: { raw: 'Fixture comment', markup: 'markdown', html: '<p>Fixture comment</p>' },
    user: userDto(),
    created_on: '2026-11-18T16:12:00+00:00',
    updated_on: '2026-11-18T16:12:00+00:00',
    deleted: false,
    links: {
      self: {
        href: `https://api.bitbucket.example.invalid/2.0${REPO_PATH}/pullrequests/comments/9101`,
      },
      html: {
        href: `https://bitbucket.example.invalid/${REPO}/pull-requests/41/_/comments#comment-9101`,
      },
    },
    pullrequest: {
      id: PULL_REQUEST_NUMBER,
      title: 'Fixture pull request',
      links: { html: { href: `https://bitbucket.example.invalid/${REPO}/pull-requests/41` } },
    },
    ...overrides,
  };
}

/** A Bitbucket paginated envelope ({values, next, page, pagelen, size}). */
export function page(
  values: unknown[],
  next?: string,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    values,
    ...(next === undefined ? {} : { next }),
    pagelen: 30,
    page: 1,
    size: values.length,
    ...extras,
  };
}

/** Re-export a raw inline exchange converter for tests that bypass `bitbucketHarness`. */
export { jsonExchanges };
