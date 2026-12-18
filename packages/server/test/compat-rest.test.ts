/**
 * The REST shim's routes and the `repos.readme` call behind them — chapter 11 §4 and
 * amendment 50.
 *
 * The tests drive `matchRestRoute` and `readReadme` directly, so the forwarding of `?ref=` is
 * observed at the Provider's boundary and not through the host.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Provider, ReadmeOptions, RepoReadme } from '@git-remote-bridge/core';

import { matchRestRoute, readReadme } from '../src/compat/rest.js';

/** The README the recording Provider answers with. */
const README: RepoReadme = {
  content: 'IyBkZW1vIHJlcG9zaXRvcnkK',
  encoding: 'base64',
  htmlUrl: 'https://github.com/octo/demo/blob/main/README.md',
  name: 'README.md',
  path: 'README.md',
  sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
};

/** What a recording Provider was given. */
interface Recorded {
  repo: string | undefined;
  options: ReadmeOptions | undefined;
  arguments: number;
}

/** A Provider that records the `repos.readme` call and answers a fixed README. */
function recordingProvider(recorded: Recorded): Provider {
  return {
    repos: {
      readme: (...args: unknown[]): Promise<RepoReadme> => {
        recorded.arguments = args.length;
        recorded.repo = args[0] as string;
        recorded.options = args[1] as ReadmeOptions | undefined;
        return Promise.resolve(README);
      },
    },
  } as unknown as Provider;
}

test('GET /repos/{owner}/{repo}/readme?ref= forwards the ref to repos.readme (amendment 50)', async () => {
  const route = matchRestRoute(
    'GET',
    '/api/v3/repos/octo/demo/readme',
    new URLSearchParams('ref=feature-x'),
  );
  assert.ok(route !== undefined && route.kind === 'readme');

  const recorded: Recorded = { repo: undefined, options: undefined, arguments: 0 };
  const dto = await readReadme(recordingProvider(recorded), route);

  assert.deepEqual(recorded, { repo: 'octo/demo', options: { ref: 'feature-x' }, arguments: 2 });
  assert.deepEqual(dto, {
    content: 'IyBkZW1vIHJlcG9zaXRvcnkK',
    encoding: 'base64',
    html_url: 'https://github.com/octo/demo/blob/main/README.md',
    name: 'README.md',
    path: 'README.md',
    sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
  });
});

test('a README read without ?ref= is unchanged (amendment 50)', async () => {
  const route = matchRestRoute('GET', '/api/v3/repos/octo/demo/readme');
  assert.deepEqual(route, { kind: 'readme', owner: 'octo', repo: 'demo' });
  assert.ok(route !== undefined && route.kind === 'readme');

  const recorded: Recorded = { repo: undefined, options: undefined, arguments: 0 };
  await readReadme(recordingProvider(recorded), route);

  assert.deepEqual(recorded, { repo: 'octo/demo', options: {}, arguments: 2 });
});

test('an empty ?ref= is not forwarded (amendment 50)', () => {
  const route = matchRestRoute(
    'GET',
    '/api/v3/repos/octo/demo/readme',
    new URLSearchParams('ref='),
  );
  assert.deepEqual(route, { kind: 'readme', owner: 'octo', repo: 'demo' });
});

test('the query string does not change the other REST routes (amendment 50)', () => {
  const route = matchRestRoute(
    'GET',
    '/api/v3/repos/octo/demo',
    new URLSearchParams('ref=feature-x'),
  );
  assert.deepEqual(route, { kind: 'repo', owner: 'octo', repo: 'demo' });
});
