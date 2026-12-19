/**
 * Shared plumbing for the Gitea/Forgejo adapter suites — host-expansion spec chapter 6.1.
 *
 * Both products are served by one adapter, so every suite runs the same assertions against the
 * `gitea` and `forgejo` factories. `gitea`/`forgejo` are registered with `registerAdapter()` in
 * slice S10, so the harness is always given the factory explicitly. No test in these suites
 * opens a socket: every response is a recorded exchange.
 */

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { forgejoAdapterFactory, giteaAdapterFactory } from '../../../src/adapters/gitea/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { AdapterFactory, RecordedExchange } from '../../../src/index.js';

import {
  buildHarnessWithExchanges,
  type HarnessOptions,
  type ScenarioHarness,
} from '../../support/harness.js';

/** The two hosts the shared adapter serves. */
export const GITEA_HOSTS = ['gitea', 'forgejo'] as const;

/** A host served by the shared Gitea adapter. */
export type GiteaHost = (typeof GITEA_HOSTS)[number];

/** The web base URL each host's synthetic payloads use. */
export function webBase(host: GiteaHost): string {
  return host === 'gitea' ? 'https://gitea.example.invalid' : 'https://codeberg.example.invalid';
}

const FACTORIES: Readonly<Record<GiteaHost, AdapterFactory>> = {
  gitea: giteaAdapterFactory,
  forgejo: forgejoAdapterFactory,
};

/** The factory of a host — passed through `HarnessOptions.adapter`. */
export function adapterFor(host: GiteaHost): AdapterFactory {
  return FACTORIES[host];
}

/** Harness options with the explicit factory override of a host. */
export function withAdapter(
  host: GiteaHost,
  options: Omit<HarnessOptions, 'adapter'> = {},
): HarnessOptions {
  return { ...options, adapter: adapterFor(host) };
}

/** A harness replaying a hand-written exchange list through the real transport stack. */
export function harnessFor(
  host: GiteaHost,
  exchanges: RecordedExchange[],
  options: Omit<HarnessOptions, 'adapter'> = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(host, exchanges, withAdapter(host, options));
}

/** A recorded exchange answering a JSON request. */
export function json(
  method: string,
  path: string,
  body: unknown,
  init: { status?: number; query?: Record<string, string>; headers?: Record<string, string> } = {},
): RecordedExchange {
  return {
    method,
    path,
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...init.headers },
    body: body === undefined ? '' : JSON.stringify(body),
    ...(init.query === undefined ? {} : { query: init.query }),
  };
}

/** A recorded exchange with no body (204 or a bodyless write). */
export function empty(method: string, path: string, status = 204): RecordedExchange {
  return {
    method,
    path,
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: '',
  };
}

/** A recorded transport failure. */
export function failure(code: string, message: string, path = '*'): RecordedExchange {
  return { method: 'GET', path, status: 0, body: '', error: { code, message } };
}

/** The user both products record. */
export function userPayload(login = 'octo-user', id = 7): Record<string, unknown> {
  return {
    id,
    login,
    login_name: login,
    full_name: 'Octo User',
    email: `${login}@example.invalid`,
    avatar_url: `https://gitea.example.invalid/avatars/${String(id)}`,
    html_url: `https://gitea.example.invalid/${login}`,
  };
}

/** The repository document every issue and comment operation reads first. */
export function repoGet(host: GiteaHost): RecordedExchange {
  return json('GET', '/repos/octo-org/demo-project', repositoryPayload(host));
}

/** A repository payload of the synthetic project. */
export function repositoryPayload(
  host: GiteaHost,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = webBase(host);
  return {
    id: 731,
    name: 'demo-project',
    full_name: 'octo-org/demo-project',
    description: 'Fixture project',
    private: false,
    internal: false,
    fork: false,
    template: false,
    mirror: false,
    archived: false,
    html_url: `${base}/octo-org/demo-project`,
    ssh_url: `git@${base.replace('https://', '')}:octo-org/demo-project.git`,
    clone_url: `${base}/octo-org/demo-project.git`,
    website: '',
    language: 'TypeScript',
    default_branch: 'main',
    topics: ['git', 'bridge'],
    stars_count: 12,
    forks_count: 3,
    watchers_count: 9,
    open_issues_count: 2,
    open_pr_counter: 1,
    has_issues: true,
    has_pull_requests: true,
    has_wiki: false,
    created_at: '2024-03-01T10:00:00Z',
    updated_at: '2024-06-01T10:00:00Z',
    owner: {
      id: 42,
      login: 'octo-org',
      login_name: 'octo-org',
      full_name: 'Octo Organization',
      email: 'octo-org@example.invalid',
      avatar_url: `${base}/avatars/42`,
      html_url: `${base}/octo-org`,
    },
    ...overrides,
  };
}

/** The label set both products record. */
export function labelPayloads(): Record<string, unknown>[] {
  return [
    {
      id: 101,
      name: 'bug',
      color: '#D73A4A',
      description: 'Something is broken',
      exclusive: false,
    },
    { id: 102, name: 'enhancement', color: '#A2EEEF', description: '', exclusive: false },
    { id: 103, name: 'good first issue', color: '#7057FF', description: null, exclusive: false },
  ];
}

/** A milestone payload of the synthetic project. */
export function milestonePayload(): Record<string, unknown> {
  return {
    id: 501,
    title: 'v0.2',
    description: 'Second milestone',
    state: 'open',
    due_on: '2024-07-31T23:59:59Z',
    closed_at: null,
  };
}

/** A pull-request payload of the synthetic project. */
export function pullPayload(
  host: GiteaHost,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = webBase(host);
  return {
    id: 1081,
    number: 41,
    title: 'Add the transport seam',
    body: 'Adds the seam the adapters share.',
    state: 'open',
    draft: false,
    user: userPayload(),
    assignees: [],
    requested_reviewers: [],
    labels: [labelPayloads()[0]],
    milestone: milestonePayload(),
    head: {
      label: 'octo-user:feature/transport',
      ref: 'feature/transport',
      sha: 'aaaa1111',
      repo_id: 731,
      repo: repositoryPayload(host),
    },
    base: {
      label: 'main',
      ref: 'main',
      sha: 'bbbb2222',
      repo_id: 731,
      repo: repositoryPayload(host),
    },
    html_url: `${base}/octo-org/demo-project/pulls/41`,
    merged: false,
    merged_at: null,
    merged_by: null,
    merge_commit_sha: null,
    is_locked: false,
    comments: 2,
    created_at: '2024-05-01T09:00:00Z',
    updated_at: '2024-05-02T09:00:00Z',
    closed_at: null,
    ...overrides,
  };
}

/** An issue payload of the synthetic project. */
export function issuePayload(
  host: GiteaHost,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = webBase(host);
  return {
    id: 4201,
    number: 42,
    title: 'Document the draft prefix',
    body: 'The draft marker differs per product.',
    state: 'open',
    user: userPayload(),
    assignees: [],
    labels: [labelPayloads()[1]],
    milestone: null,
    due_date: null,
    is_locked: false,
    comments: 1,
    html_url: `${base}/octo-org/demo-project/issues/42`,
    created_at: '2024-05-01T09:00:00Z',
    updated_at: '2024-05-02T09:00:00Z',
    closed_at: null,
    repository: repositoryPayload(host),
    ...overrides,
  };
}

/** A comment payload of the synthetic project's issue #42. */
export function commentPayload(
  host: GiteaHost,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = webBase(host);
  return {
    id: 9001,
    body: 'The seam needs a test.',
    user: userPayload(),
    created_at: '2024-05-03T09:00:00Z',
    updated_at: '2024-05-03T09:00:00Z',
    html_url: `${base}/octo-org/demo-project/issues/42#issuecomment-9001`,
    issue_url: `${base}/octo-org/demo-project/issues/42`,
    pull_request_url: '',
    ...overrides,
  };
}
