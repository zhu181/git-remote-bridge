import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildMappingHarness,
  issueNumberFor,
  jsonExchange,
  jsonExchanges,
  response,
} from '../../support/mapping.js';

const GITHUB_REPO_DTO = {
  id: 7,
  node_id: 'R_kgDOExample',
  name: 'demo-project',
  full_name: 'octo-org/demo-project',
  private: false,
  visibility: 'public',
  owner: { login: 'octo-org', id: 1, type: 'Organization' },
  html_url: 'https://github.example.invalid/octo-org/demo-project',
  default_branch: 'main',
  has_issues: true,
  archived: false,
};

describe('inline DTO mapping support — chapter 07 §7.5', () => {
  it('builds a provider harness from hand-written JSON responses', async () => {
    const harness = buildMappingHarness('github', [
      response('/repos/octo-org/demo-project', GITHUB_REPO_DTO),
    ]);
    const repo = await harness.provider.repos.get('octo-org/demo-project');
    assert.equal(repo.host, 'github');
    assert.equal(repo.fullName, 'octo-org/demo-project');
    assert.equal(repo.visibility, 'public');
    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.method, 'GET');
    assert.equal(harness.calls[0]?.path, '/repos/octo-org/demo-project');
  });

  it('does not read fixture files when building inline responses', () => {
    const harness = buildMappingHarness('github', [
      { path: '/repos/octo-org/demo-project', status: 200, body: GITHUB_REPO_DTO },
    ]);
    assert.equal(harness.exchanges.length, 1);
    assert.equal(harness.exchanges[0]?.body, JSON.stringify(GITHUB_REPO_DTO));
  });

  it('defaults methods/status/headers and handles empty and raw bodies', () => {
    assert.deepEqual(jsonExchange({ path: '/ok' }), {
      method: 'GET',
      path: '/ok',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(
      jsonExchange({ method: 'post', path: '/created', status: 201, body: { id: 1 } }).body,
      '{"id":1}',
    );
    assert.equal(
      jsonExchange({ method: 'post', path: '/created', status: 201, body: { id: 1 } }).method,
      'POST',
    );
    assert.equal(jsonExchange({ path: '/missing', status: 404 }).body, '');
    assert.equal(jsonExchange({ path: '/text', rawBody: 'plain text' }).body, 'plain text');
    assert.equal(jsonExchanges([{ path: '/a' }, { path: '/b' }]).length, 2);
    assert.deepEqual(response('/rb', { id: 2 }, { method: 'PUT', status: 201 }), {
      path: '/rb',
      body: { id: 2 },
      method: 'PUT',
      status: 201,
    });
  });

  it('formats issue selectors as numbers on numeric hosts and strings on Gitee/GitCode/CNB', () => {
    for (const host of ['github', 'gitlab', 'gitea', 'forgejo', 'bitbucket'] as const) {
      assert.equal(issueNumberFor(host), 42);
      assert.equal(issueNumberFor(host, '17'), 17);
      assert.equal(typeof issueNumberFor(host), 'number');
    }
    for (const host of ['gitee', 'gitcode', 'cnb'] as const) {
      assert.equal(issueNumberFor(host), '42');
      assert.equal(issueNumberFor(host, 17), '17');
      assert.equal(issueNumberFor(host, 'I_kwDOabc'), 'I_kwDOabc');
      assert.equal(typeof issueNumberFor(host), 'string');
    }
    assert.throws(() => issueNumberFor('github', 'not-a-number'), /invalid issue number/);
  });
});
