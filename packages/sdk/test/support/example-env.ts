/**
 * The environment of the example of spec chapter 03 §9.2: the recorded config, the two tokens
 * and the recorded exchanges of the two hosts.
 */

import { join } from 'node:path';

import { fixturesDir, installRecordedFetch, loadFixture } from './recorded-fetch.js';

/** The path of the recorded config file. */
export const configPath = join(fixturesDir, 'config.json');

/**
 * Run `run` with the environment of the §9.2 example: the recorded config in `GRB_CONFIG`, a
 * token per host and the recorded exchanges of both hosts.
 *
 * The example itself stays untouched — the environment is the scaffolding around it.
 */
export async function withExampleEnvironment<T>(run: () => Promise<T>): Promise<T> {
  const previous = { ...process.env };
  const recorded = installRecordedFetch([
    loadFixture('github-repository.get.json'),
    loadFixture('gitlab-merge-requests.list.json'),
  ]);

  process.env['GRB_CONFIG'] = configPath;
  process.env['GITHUB_TOKEN'] = 'github-token-of-the-example';
  process.env['GITLAB_TOKEN'] = 'gitlab-token-of-the-example';

  try {
    return await run();
  } finally {
    recorded.restore();
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
}
