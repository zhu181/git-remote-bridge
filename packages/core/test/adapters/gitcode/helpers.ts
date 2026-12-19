/**
 * Shared helpers for the GitCode adapter tests — host expansion slice S8.
 *
 * Inline exchanges replay through the real auth/policy/recorded transport stack so tests can
 * assert Bearer header placement and JSON/form body shapes without a socket.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HttpRequest, RecordedExchange } from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { gitcodeAdapterFactory } from '../../../src/adapters/gitcode/index.js';
import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  buildScenarioChain,
  remoteFor,
  type HarnessOptions,
  type ScenarioHarness,
} from '../../support/harness.js';
import { buildMappingHarness, jsonExchanges, type InlineResponse } from '../../support/mapping.js';

export const HOST = 'gitcode' as const;
export const TOKEN = remoteFor(HOST).credential.token;
export const REPO = 'octo-org/demo-project';
export const REPO_PATH = '/repos/octo-org/demo-project';

/** Build a GitCode provider replaying inline exchanges through the full transport stack. */
export function gitcodeHarness(
  responses: InlineResponse[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildMappingHarness(HOST, responses, {
    adapter: gitcodeAdapterFactory,
    ...options,
  });
}

/** Build a GitCode provider replaying already-shaped recorded exchanges. */
export function gitcodeHarnessFromExchanges(
  exchanges: RecordedExchange[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(HOST, exchanges, {
    adapter: gitcodeAdapterFactory,
    ...options,
  });
}

/** Build a GitCode provider from a named fixture scenario. */
export function gitcodeScenario(scenario: string, options: HarnessOptions = {}): ScenarioHarness {
  return buildScenarioHarness(HOST, scenario, {
    adapter: gitcodeAdapterFactory,
    ...options,
  });
}

/** Build a GitCode provider from several named fixture scenarios, in order. */
export function gitcodeScenarioChain(
  scenarios: string[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildScenarioChain(HOST, scenarios, {
    adapter: gitcodeAdapterFactory,
    ...options,
  });
}

/** Decode an `application/x-www-form-urlencoded` body into its fields. */
export function parseFormBody(call: HttpRequest | undefined): Record<string, string> {
  assert.ok(call, 'expected a recorded call');
  const raw = typeof call.body === 'string' ? call.body : '';
  const out: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(raw)) out[key] = value;
  return out;
}

/** Decode a JSON request body into an object. */
export function parseJsonBody(call: HttpRequest | undefined): Record<string, unknown> {
  assert.ok(call, 'expected a recorded call');
  const raw = typeof call.body === 'string' ? call.body : '';
  const parsed: unknown = JSON.parse(raw);
  assert.ok(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed));
  return parsed as Record<string, unknown>;
}

/** Assert the standard GitCode headers: Bearer auth, JSON accept and a user-agent. */
export function assertGitCodeHeaders(call: HttpRequest | undefined): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.headers?.['authorization'], `Bearer ${TOKEN}`);
  assert.equal(call.headers?.['accept'], 'application/json');
  assert.ok((call.headers?.['user-agent'] ?? '').length > 0);
  assert.equal(call.query?.['access_token'], undefined);
  assert.equal(call.form?.['access_token'], undefined);
}

/** Assert a JSON-bodied request carries the standard GitCode headers. */
export function assertJsonCall(call: HttpRequest | undefined): void {
  assertGitCodeHeaders(call);
  assert.equal(call?.headers?.['content-type'], 'application/json');
  assert.equal(call?.form, undefined);
}

/** Assert a form-bodied label request carries the standard GitCode headers. */
export function assertFormCall(call: HttpRequest | undefined): void {
  assertGitCodeHeaders(call);
  assert.match(call?.headers?.['content-type'] ?? '', /^application\/x-www-form-urlencoded/);
}

/** A minimal GitCode repository DTO with canonical fixture identities. */
export function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1234567,
    name: 'demo-project',
    path: 'demo-project',
    full_name: REPO,
    path_with_namespace: REPO,
    human_name: 'Demo Project',
    description: 'Fixture repository',
    visibility: 'private',
    private: true,
    public: false,
    internal: false,
    default_branch: 'main',
    fork: false,
    archived: false,
    status: 0,
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
    html_url: 'https://gitcode.example.invalid/octo-org/demo-project',
    http_url_to_repo: 'https://gitcode.example.invalid/octo-org/demo-project.git',
    ssh_url_to_repo: 'git@gitcode.example.invalid:octo-org/demo-project.git',
    homepage: 'https://docs.gitcode.example.invalid',
    language: 'TypeScript',
    license: 'MIT License',
    stargazers_count: 12,
    forks_count: 3,
    watchers_count: 5,
    open_issues_count: 4,
    created_at: '2024-03-01T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    owner: {
      id: 42,
      login: 'octo-org',
      name: 'Fixture Org',
      avatar_url: 'https://gitcode.example.invalid/avatars/42.png',
      url: 'https://gitcode.example.invalid/octo-org',
      type: 'Organization',
    },
    namespace: {
      id: 42,
      path: 'octo-org',
      name: 'Fixture Org',
      type: 'group',
    },
    ...overrides,
  };
}

/** A minimal GitCode pull-request DTO. */
export function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 41041,
    number: 41,
    title: 'Fixture pull request',
    body: 'Fixture PR body',
    state: 'opened',
    draft: false,
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitcode.example.invalid/octo-user',
    },
    assignees: [],
    reviewers: [],
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: { id: 6001, number: 7, title: 'v1', state: 'active' },
    head: {
      label: 'octo-user:feature',
      ref: 'feature',
      sha: 'a'.repeat(40),
      repo: {
        id: 1234567,
        full_name: REPO,
        path_with_namespace: REPO,
        web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      },
    },
    base: {
      label: 'octo-org:main',
      ref: 'main',
      sha: 'b'.repeat(40),
      repo: {
        id: 1234567,
        full_name: REPO,
        path_with_namespace: REPO,
        web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      },
    },
    created_at: '2026-11-17T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    merged_at: null,
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project/pull/41',
    comments_count: 2,
    ...overrides,
  };
}

/** A minimal GitCode issue DTO. */
export function issueDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 42042,
    number: 42,
    title: 'Fixture issue',
    body: 'Fixture issue body',
    state: 'opened',
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitcode.example.invalid/octo-user',
    },
    assignee: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitcode.example.invalid/octo-user',
    },
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: { id: 6001, number: 7, title: 'v1', state: 'active' },
    due_on: '2026-12-01T00:00:00+08:00',
    security_hole: false,
    priority: 2,
    issue_type: 'Bug',
    repository: {
      id: 1234567,
      full_name: REPO,
      path_with_namespace: REPO,
    },
    created_at: '2026-11-16T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    html_url: 'https://gitcode.example.invalid/octo-org/demo-project/issues/42',
    comments: 2,
    ...overrides,
  };
}

/** A minimal GitCode issue comment DTO. */
export function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 9001,
    body: 'Fixture comment',
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitcode.example.invalid/octo-user',
    },
    created_at: '2026-11-18T16:12:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    target: { issue: { number: 42 } },
    ...overrides,
  };
}

/** A minimal GitCode label DTO. */
export function labelDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7001,
    name: 'bug',
    color: '#FF0000',
    ...overrides,
  };
}

/** Re-export a raw inline exchange converter for tests that bypass `gitcodeHarness`. */
export { jsonExchanges };
