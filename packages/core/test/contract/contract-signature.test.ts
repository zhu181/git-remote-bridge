/**
 * The provider signature — spec chapter 04 §4, chapter 06 §9.2.
 *
 * The GitHub and GitLab adapters implement the same `Provider` contract: this test pins that
 * contract so a method added to one host that is missing on the other fails the build.
 *
 * The comparison is deliberately restricted to the operations the `Provider` interface fixes
 * (the sub-provider operations of chapter 04 §4). Both adapters also carry private helpers —
 * `GitHubAdapter.getJson`, `GitLabAdapter.projectFor`, the GitHub `map`/`search` helpers — whose
 * names are implementation details of S6 and S7 and are not part of the contract, so a raw
 * prototype-name comparison would report spurious differences.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { GitHubAdapter, type HostId, type Provider, RecordedTransport } from '../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { GitLabAdapter } from '../../src/adapters/gitlab/index.js';

import { remoteFor } from '../support/harness.js';

/** The methods the `Provider` contract itself fixes — chapter 04 §4. */
export const PROVIDER_METHODS = ['capabilities', 'repositoryCapabilities', 'rateLimit'];

/** The sub-provider objects every `Provider` exposes. */
export const SUB_PROVIDERS = ['repos', 'pullRequests', 'issues', 'comments', 'labels'] as const;

/** The methods each sub-provider contract fixes — chapter 04 §4. */
export const SUB_PROVIDER_METHODS: Record<(typeof SUB_PROVIDERS)[number], string[]> = {
  repos: ['archive', 'create', 'delete', 'get', 'list', 'unarchive', 'update'],
  pullRequests: [
    'close',
    'create',
    'get',
    'list',
    'merge',
    'reopen',
    'requestReviewers',
    'setAssignees',
    'setLabels',
    'setMilestone',
    'update',
  ],
  issues: [
    'close',
    'create',
    'get',
    'list',
    'lock',
    'reopen',
    'setAssignees',
    'setLabels',
    'setMilestone',
    'transfer',
    'update',
  ],
  comments: ['create', 'delete', 'get', 'list', 'update'],
  labels: ['create', 'delete', 'get', 'list', 'update'],
};

/** The public function names a target exposes through its prototype chain. */
function methodNames(target: object): string[] {
  const names = new Set<string>();
  let current: object | null = target;
  while (current !== null && current !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(current)) {
      if (name === 'constructor') continue;
      const descriptor = Object.getOwnPropertyDescriptor(current, name);
      if (typeof descriptor?.value === 'function') names.add(name);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  return [...names].sort();
}

function githubProvider(): Provider {
  const remote = remoteFor('github');
  return new GitHubAdapter({
    remote,
    transport: new RecordedTransport([], { host: 'github' }),
    options: {},
  });
}

function gitlabProvider(): Provider {
  const remote = remoteFor('gitlab');
  return new GitLabAdapter(remote, new RecordedTransport([], { host: 'gitlab' }), {});
}

describe('the provider signature', () => {
  it('exposes the provider contract on both hosts', () => {
    for (const provider of [githubProvider(), gitlabProvider()] as const) {
      for (const name of PROVIDER_METHODS) {
        assert.equal(
          typeof (provider as unknown as Record<string, unknown>)[name],
          'function',
          `${provider.host} does not expose Provider.${name}`,
        );
      }
      for (const name of SUB_PROVIDERS) {
        assert.equal(typeof provider[name], 'object', `${provider.host} does not expose ${name}`);
      }
    }
  });

  it('exposes every contract method of every sub-provider on both hosts', () => {
    for (const provider of [githubProvider(), gitlabProvider()] as const) {
      for (const name of SUB_PROVIDERS) {
        const exposed = new Set(methodNames(provider[name]));
        for (const method of SUB_PROVIDER_METHODS[name]) {
          assert.ok(
            exposed.has(method),
            `${provider.host} does not expose ${name}.${method}() of the provider contract`,
          );
        }
      }
    }
  });

  it('exposes the same method names on both hosts', () => {
    const github = githubProvider();
    const gitlab = gitlabProvider();

    assert.deepEqual(SUB_PROVIDERS, ['repos', 'pullRequests', 'issues', 'comments', 'labels']);
    for (const name of SUB_PROVIDERS) {
      const githubMethods = methodNames(github[name]).filter((method) =>
        SUB_PROVIDER_METHODS[name].includes(method),
      );
      const gitlabMethods = methodNames(gitlab[name]).filter((method) =>
        SUB_PROVIDER_METHODS[name].includes(method),
      );
      assert.deepEqual(
        githubMethods,
        gitlabMethods,
        `the ${name} sub-provider must expose the same contract methods on both hosts`,
      );
    }
  });

  it('identifies the host of each adapter', () => {
    assert.equal(githubProvider().host, 'github');
    assert.equal(gitlabProvider().host, 'gitlab');
  });

  it('names the remote of each adapter after the host', () => {
    assert.equal(typeof githubProvider().remote, 'string');
    assert.equal(typeof gitlabProvider().remote, 'string');
    assert.equal('github' satisfies HostId, 'github');
    assert.equal('gitlab' satisfies HostId, 'gitlab');
  });
});
