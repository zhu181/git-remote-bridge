/**
 * Shared helpers for the Gitee adapter tests — spec chapter 06 §6.3.
 *
 * Inline exchanges replay through the real auth/policy/recorded transport stack so tests can
 * assert Gitee's query/form/JSON token placement without a socket.
 */

import assert from 'node:assert/strict';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HttpRequest, RecordedExchange } from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { giteeAdapterFactory } from '../../../src/adapters/gitee/index.js';
import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  remoteFor,
  type HarnessOptions,
  type ScenarioHarness,
} from '../../support/harness.js';
import { buildMappingHarness, jsonExchanges, type InlineResponse } from '../../support/mapping.js';

export const HOST = 'gitee' as const;
export const TOKEN = remoteFor(HOST).credential.token;
export const REPO = 'octo-org/demo-project';
export const REPO_PATH = '/repos/octo-org/demo-project';

/** Build a Gitee provider replaying inline exchanges through the full transport stack. */
export function giteeHarness(
  responses: InlineResponse[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildMappingHarness(HOST, responses, {
    adapter: giteeAdapterFactory,
    ...options,
  });
}

/** Build a Gitee provider replaying already-shaped recorded exchanges. */
export function giteeHarnessFromExchanges(
  exchanges: RecordedExchange[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(HOST, exchanges, {
    adapter: giteeAdapterFactory,
    ...options,
  });
}

/** Build a Gitee provider from a named fixture scenario. */
export function giteeScenario(scenario: string, options: HarnessOptions = {}): ScenarioHarness {
  return buildScenarioHarness(HOST, scenario, {
    adapter: giteeAdapterFactory,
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

/** Return the recorded form fields without the auth-injected `access_token`. */
export function formFields(call: HttpRequest | undefined): Record<string, string> {
  const { access_token: _token, ...rest } = (call?.form ?? {}) as Record<string, string>;
  return rest;
}

/** Assert the standard Gitee headers: JSON accept, user-agent, and never an Authorization header. */
export function assertGiteeHeaders(call: HttpRequest | undefined): void {
  assert.ok(call, 'expected a recorded call');
  assert.equal(call.headers?.['authorization'], undefined);
  assert.equal(call.headers?.['Authorization'], undefined);
  assert.equal(call.headers?.['accept'], 'application/json');
  assert.ok((call.headers?.['user-agent'] ?? '').length > 0);
}

/** Assert a GET/HEAD/DELETE sends the token only in the query string. */
export function assertQueryToken(call: HttpRequest | undefined): void {
  assertGiteeHeaders(call);
  assert.equal(call?.query?.['access_token'], TOKEN);
  assert.equal(call?.form?.['access_token'], undefined);
}

/** Assert a form write is urlencoded with the token in the form body, not the query. */
export function assertFormToken(call: HttpRequest | undefined): void {
  assertGiteeHeaders(call);
  assert.equal(call?.query?.['access_token'], undefined);
  assert.equal(call?.form?.['access_token'], TOKEN);
  assert.match(call?.headers?.['content-type'] ?? '', /^application\/x-www-form-urlencoded/);
  assert.equal(parseFormBody(call)['access_token'], TOKEN);
}

/** Assert a JSON-bodied write keeps the token in the query string. */
export function assertJsonToken(call: HttpRequest | undefined): void {
  assertGiteeHeaders(call);
  assert.equal(call?.query?.['access_token'], TOKEN);
  assert.equal(call?.form, undefined);
  assert.equal(call?.headers?.['content-type'], 'application/json');
}

/** A minimal Gitee repository DTO with canonical fixture identities. */
export function repoDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7001,
    full_name: REPO,
    name: 'demo-project',
    path: 'demo-project',
    human_name: 'Demo Project',
    description: 'Fixture repository',
    public: true,
    private: false,
    internal: false,
    default_branch: 'main',
    fork: false,
    html_url: 'https://gitee.example.invalid/octo-org/demo-project',
    ssh_url: 'git@gitee.example.invalid:octo-org/demo-project.git',
    homepage: 'https://docs.gitee.example.invalid',
    language: 'TypeScript',
    stargazers_count: 12,
    forks_count: 3,
    watchers_count: 9,
    open_issues_count: 4,
    license: 'MIT',
    has_issues: true,
    has_wiki: false,
    pull_requests_enabled: true,
    created_at: '2024-03-01T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    owner: {
      id: 42,
      login: 'octo-org',
      name: 'Fixture Org',
      avatar_url: 'https://gitee.example.invalid/avatars/42.png',
      url: 'https://gitee.example.invalid/octo-org',
      type: 'Organization',
    },
    ...overrides,
  };
}

/** A minimal Gitee pull-request DTO. */
export function prDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 8001,
    number: 41,
    title: 'Fixture pull request',
    body: 'Fixture PR body',
    state: 'progressing',
    draft: false,
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitee.example.invalid/octo-user',
    },
    assignees: [
      {
        id: 44,
        login: 'octo-reviewer',
        name: 'Octo Reviewer',
        avatar_url: null,
        url: null,
      },
    ],
    testers: [{ id: 45, login: 'octo-tester', name: null, avatar_url: null, url: null }],
    labels: [{ id: 7001, name: 'bug', color: 'FF0000' }],
    milestone: { id: 6001, number: 7, title: 'v1', state: 'open' },
    head: {
      label: 'octo-user:feature',
      ref: 'feature',
      sha: 'a'.repeat(40),
      user: { id: 43, login: 'octo-user' },
      repo: {
        id: 7001,
        full_name: REPO,
        html_url: 'https://gitee.example.invalid/octo-org/demo-project',
      },
    },
    base: {
      label: 'octo-org:main',
      ref: 'main',
      sha: 'b'.repeat(40),
      user: { id: 42, login: 'octo-org' },
      repo: {
        id: 7001,
        full_name: REPO,
        html_url: 'https://gitee.example.invalid/octo-org/demo-project',
      },
    },
    created_at: '2026-11-17T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    merged_at: null,
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/pulls/41',
    comments: 2,
    ...overrides,
  };
}

/** A minimal Gitee issue DTO; `number` may be an alphanumeric code. */
export function issueDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 9001,
    number: '42',
    title: 'Fixture issue',
    body: 'Fixture issue body',
    state: 'progressing',
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitee.example.invalid/octo-user',
    },
    assignee: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitee.example.invalid/octo-user',
    },
    labels: [{ id: 7001, name: 'bug', color: 'FF0000' }],
    milestone: { id: 6001, number: 7, title: 'v1', state: 'open' },
    deadline: '2026-12-01T00:00:00+08:00',
    created_at: '2026-11-16T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/issues/42',
    comments: 1,
    priority: 2,
    security_hole: false,
    issue_type: 'Bug',
    issue_type_detail: { title: 'Bug' },
    ...overrides,
  };
}

/** A minimal Gitee issue comment DTO (`Note`). */
export function commentDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 9101,
    body: 'Fixture comment',
    user: {
      id: 43,
      login: 'octo-user',
      name: 'Octo User',
      avatar_url: null,
      url: 'https://gitee.example.invalid/octo-user',
    },
    created_at: '2026-11-18T16:12:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    html_url: 'https://gitee.example.invalid/octo-org/demo-project/issues/42#note_9101',
    issue_url: 'https://gitee.example.invalid/octo-org/demo-project/issues/42',
    ...overrides,
  };
}

/** A minimal Gitee label DTO. */
export function labelDto(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7001,
    name: 'bug',
    color: 'FF0000',
    description: null,
    default: false,
    ...overrides,
  };
}

/** Re-export a raw inline exchange converter for tests that bypass `giteeHarness`. */
export { jsonExchanges };
