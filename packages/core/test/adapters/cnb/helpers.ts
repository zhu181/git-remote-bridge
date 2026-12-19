/**
 * Shared helpers for the CNB adapter tests — host-expansion spec chapter 06 §6.5.
 *
 * Inline exchanges replay through the real auth/policy/recorded transport stack so the
 * tests assert canonical request shapes, CNB headers, companion reads, and preflights.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HttpRequest, QueryValue } from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { cnbAdapterFactory } from '../../../src/adapters/cnb/index.js';
import {
  buildScenarioHarness,
  remoteFor,
  type HarnessOptions,
  type ScenarioHarness,
} from '../../support/harness.js';
import { buildMappingHarness, type InlineResponse } from '../../support/mapping.js';

export const HOST = 'cnb' as const;
export const REPO = 'octo-org/demo-project';
export const REPO_PATH = '/octo-org/demo-project';
export const TOKEN = remoteFor(HOST).credential.token;
export const REQUEST_ID = 'cnb-fixture-request';

/** Build a CNB provider replaying inline responses through the full transport stack. */
export function cnbHarness(
  responses: InlineResponse[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildMappingHarness(HOST, responses, {
    adapter: cnbAdapterFactory,
    ...options,
  });
}

/** Build a CNB provider from a named fixture scenario. */
export function cnbScenario(scenario: string, options: HarnessOptions = {}): ScenarioHarness {
  return buildScenarioHarness(HOST, scenario, {
    adapter: cnbAdapterFactory,
    ...options,
  });
}

/** Assert the transport-injected CNB auth/profile headers and optional ticket header. */
export function assertCnbHeaders(call: HttpRequest | undefined, ticket?: string): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.headers?.['authorization'], `Bearer ${TOKEN}`);
  assert.equal(call.headers?.['accept'], 'application/vnd.cnb.api+json');
  assert.ok((call.headers?.['user-agent'] ?? '').length > 0);
  if (ticket !== undefined) {
    assert.equal(call.headers?.['x-cnb-identity-ticket'], ticket);
  }
}

/** Assert the method/path/query of a recorded request and its CNB headers. */
export function assertCnbCall(
  call: HttpRequest | undefined,
  method: string,
  path: string,
  query?: Record<string, QueryValue>,
): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.method, method);
  assert.equal(call.path, path);
  assertCnbHeaders(call);
  if (query !== undefined) {
    assert.deepEqual(call.query ?? {}, query);
  }
}

/** A minimal CNB user DTO. */
export function userDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'user-1',
    username: 'octo-user',
    nickname: 'Octo User',
    name: 'Octo User',
    type: 'user',
    avatar: 'https://cnb.example.invalid/avatars/octo-user.png',
    ...overrides,
  };
}

/** The owner DTO carried by repository payloads. */
export function ownerDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'org-1',
    username: 'octo-org',
    nickname: 'Octo Org',
    name: 'Octo Org',
    type: 'organization',
    avatar: 'https://cnb.example.invalid/avatars/octo-org.png',
    web_url: 'https://cnb.example.invalid/octo-org',
    ...overrides,
  };
}

/** A minimal CNB repository DTO. */
export function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'repo-1',
    name: 'demo-project',
    path: REPO,
    description: 'Fixture repository',
    visibility: 'Private',
    status: 0,
    owner: ownerDto(),
    web_url: 'https://cnb.example.invalid/octo-org/demo-project',
    topics: 'fixtures,cnb',
    license: 'MIT',
    site: 'https://cnb.example.invalid/octo-org/demo-project',
    language: 'TypeScript',
    star_count: 12,
    fork_count: 3,
    open_issue_count: 4,
    created_at: '2024-03-01T10:00:00Z',
    updated_at: '2026-11-18T08:12:00Z',
    ...overrides,
  };
}

/** The `/git/head` response body. */
export function headDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: 'main', protected: true, ...overrides };
}

/** A minimal CNB label DTO. */
export function labelDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'label-1',
    name: 'fixture',
    color: 'c5def5',
    description: 'Fixture label',
    ...overrides,
  };
}

/** A minimal CNB pull-request detail DTO. */
export function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: '41',
    title: 'Add retry policy',
    body: 'Fixture pull request 41.',
    state: 'open',
    is_wip: false,
    is_merged: false,
    author: userDto(),
    head: {
      ref: 'refs/heads/feature/fixture-41',
      sha: '4141414141414141414141414141414141414141',
    },
    base: {
      ref: 'refs/heads/main',
      sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    },
    labels: [labelDto()],
    created_at: '2026-11-10T09:00:00Z',
    updated_at: '2026-11-11T09:00:00Z',
    closed_at: null,
    comment_count: 2,
    ...overrides,
  };
}

/** The list-only companion DTO returned by `/pull-in-batch`. */
export function prBatchDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: '41',
    state: 'open',
    created_at: '2026-11-10T09:00:00Z',
    updated_at: '2026-11-11T09:00:00Z',
    comment_count: 2,
    ...overrides,
  };
}

/** A minimal CNB issue DTO. */
export function issueDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: '42',
    title: 'Fixture issue created',
    body: 'Fixture issue 42.',
    state: 'open',
    author: userDto(),
    assignees: [],
    labels: [labelDto()],
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-15T12:00:00Z',
    closed_at: null,
    comment_count: 2,
    invisible: false,
    ended_at: '2026-11-20T00:00:00Z',
    priority: 0,
    ...overrides,
  };
}

/** A minimal CNB comment DTO. */
export function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '7001',
    body: 'First comment',
    author: userDto(),
    created_at: '2026-11-02T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
    ...overrides,
  };
}
