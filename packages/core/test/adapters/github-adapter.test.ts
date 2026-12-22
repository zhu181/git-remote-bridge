import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ADAPTERS,
  CapabilityUnsupportedError,
  GitHubAdapter,
  githubAdapterFactory,
  NotFoundError,
  PermissionError,
  RateLimitError,
  RecordedTransport,
  ValidationError,
  encodeCursor,
  type HttpRequest,
  type HttpResponse,
  decodeCursor,
  type GithubIssueDto,
  type GithubRepositoryDto,
  type ResolvedRemote,
} from '../../src/index.js';

const remote: ResolvedRemote = {
  name: 'gh-main',
  host: 'github',
  account: 'zhu181',
  credential: { host: 'github', token: 'secret-token', kind: 'pat' },
  apiBaseUrl: 'https://api.github.com',
  apiVersion: '',
};

const repoDto: GithubRepositoryDto = {
  id: 999,
  name: 'git-remote-bridge',
  full_name: 'zhu181/git-remote-bridge',
  owner: { login: 'zhu181', id: 42, type: 'User' },
  html_url: 'https://github.com/zhu181/git-remote-bridge',
  default_branch: 'main',
  created_at: '2026-01-02T03:04:05Z',
  updated_at: '2026-02-03T04:05:06Z',
  has_issues: true,
  has_wiki: false,
  has_discussions: false,
};

const issueDto: GithubIssueDto = {
  id: 1234567,
  number: 4,
  title: 'Canonical model: field-level mapping',
  body: null,
  state: 'open',
  state_reason: null,
  user: { login: 'zhu181', id: 42, type: 'User' },
  assignees: [],
  labels: [],
  milestone: null,
  created_at: '2026-06-01T10:00:00Z',
  updated_at: '2026-06-02T11:00:00Z',
  closed_at: null,
  html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4',
  comments: 0,
  locked: false,
};

function bodyOf(call: { body?: string | Uint8Array } | undefined): string {
  if (call?.body === undefined) return '';
  return typeof call.body === 'string' ? call.body : new TextDecoder().decode(call.body);
}

function adapterFor(
  exchanges: ConstructorParameters<typeof RecordedTransport>[0],
  options?: { includeRaw?: boolean; allowDestructive?: boolean },
): { adapter: GitHubAdapter; transport: RecordedTransport } {
  const transport = new RecordedTransport(exchanges, { host: 'github' });
  return {
    adapter: new GitHubAdapter({
      remote,
      transport,
      ...(options === undefined ? {} : { options }),
    }),
    transport,
  };
}

/**
 * A {@link RecordedTransport} that also stamps the host's request id the way the real
 * transport chain does, by reading `x-github-request-id` — spec chapter 08 §8.1.
 */
class RequestIdRecordedTransport extends RecordedTransport {
  override async request(req: HttpRequest): Promise<HttpResponse> {
    const response = await super.request(req);
    const requestId = response.headers['x-github-request-id'];
    if (requestId !== undefined) response.requestId = requestId;
    return response;
  }
}

const repoExchange = {
  method: 'GET',
  path: '/repos/zhu181/git-remote-bridge',
  status: 200,
  body: JSON.stringify(repoDto),
};
const withRepo = (...rest: unknown[]) =>
  [repoExchange, ...rest] as ConstructorParameters<typeof RecordedTransport>[0];

describe('GitHubAdapter — registry (chapter 04 §2)', () => {
  it('registers the GitHub factory without removing the GitLab entry', () => {
    assert.equal(ADAPTERS['github'], githubAdapterFactory);
    assert.equal(ADAPTERS['gitlab']?.host, 'gitlab');
  });

  it('exposes the GitHub capability set of chapter 04 §5', () => {
    const { adapter } = adapterFor([]);
    const capabilities = adapter.capabilities();
    assert.equal(capabilities.host, 'github');
    assert.equal(capabilities.features['issues.lock']?.support, 'supported');
    assert.equal(capabilities.features['issues.transfer']?.support, 'supported');
    assert.equal(capabilities.features['issues.internal']?.support, 'unsupported');
  });
});

describe('GitHubAdapter — repositories', () => {
  it('gets a repository with one GET and maps it canonically', async () => {
    const { adapter, transport } = adapterFor([repoExchange]);
    const repo = await adapter.repos.get('zhu181/git-remote-bridge');
    assert.equal(repo.id, '999');
    assert.equal(repo.fullName, 'zhu181/git-remote-bridge');
    assert.equal(repo.visibility, 'public');
    const call = transport.calls[0];
    assert.equal(call?.method, 'GET');
    assert.equal(call?.path, '/repos/zhu181/git-remote-bridge');
    assert.equal(transport.calls.length, 1);
  });

  it('lists repositories through /user/repos with the affiliation of the scope', async () => {
    const { adapter, transport } = adapterFor([
      { method: 'GET', path: '/user/repos', status: 200, body: JSON.stringify([repoDto]) },
    ]);
    const page = await adapter.repos.list({ scope: 'owned' });
    assert.equal(page.items.length, 1);
    assert.equal(transport.calls[0]?.query?.['affiliation'], 'owner');
    assert.equal(transport.calls[0]?.query?.['per_page'], '30');
  });

  it('archives through PATCH {archived:true} and re-fetches the repository', async () => {
    const { adapter, transport } = adapterFor([
      repoExchange,
      {
        method: 'PATCH',
        path: '/repos/zhu181/git-remote-bridge',
        status: 200,
        body: JSON.stringify({ ...repoDto, archived: true }),
      },
    ]);
    const repo = await adapter.repos.archive('zhu181/git-remote-bridge');
    assert.equal(repo.isArchived, false); // the re-fetch returns the cached-shaped fixture
    assert.equal(transport.calls.length, 2);
    assert.equal(transport.calls[0]?.method, 'PATCH');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), { archived: true });
  });

  it('gates repositories.delete behind allowDestructive', async () => {
    const gated = adapterFor([repoExchange]);
    await assert.rejects(
      () => gated.adapter.repos.delete('zhu181/git-remote-bridge'),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.capability, 'repos.delete');
        assert.equal(err.reason, 'disabled');
        return true;
      },
    );
    assert.equal(gated.transport.calls.length, 0);

    const allowed = adapterFor(
      [{ method: 'DELETE', path: '/repos/zhu181/git-remote-bridge', status: 204, body: '' }],
      {
        allowDestructive: true,
      },
    );
    await allowed.adapter.repos.delete('zhu181/git-remote-bridge');
    assert.equal(allowed.transport.calls.length, 1);
  });

  it('reads the README and maps it to the canonical shape (chapter 04 §4.1)', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/readme',
        status: 200,
        body: JSON.stringify({
          name: 'README.md',
          path: 'README.md',
          sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
          html_url: 'https://github.com/zhu181/git-remote-bridge/blob/main/README.md',
          content: 'IyBkZW1vCg==',
          encoding: 'base64',
        }),
      },
    ]);
    const readme = await adapter.repos.readme('zhu181/git-remote-bridge');
    assert.deepEqual(readme, {
      content: 'IyBkZW1vCg==',
      encoding: 'base64',
      htmlUrl: 'https://github.com/zhu181/git-remote-bridge/blob/main/README.md',
      name: 'README.md',
      path: 'README.md',
      sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
    });
    assert.equal(transport.calls[0]?.method, 'GET');
    assert.equal(transport.calls[0]?.path, '/repos/zhu181/git-remote-bridge/readme');
    assert.equal(transport.calls[0]?.query?.['ref'], undefined);
    assert.equal(transport.calls.length, 1);
  });

  it('forwards a branch or tag as the README `ref` query (amendment 50)', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/readme',
        status: 200,
        body: JSON.stringify({
          name: 'README.md',
          path: 'README.md',
          sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
          html_url: 'https://github.com/zhu181/git-remote-bridge/blob/feature-x/README.md',
          content: 'IyBkZW1vCg==',
          encoding: 'base64',
        }),
      },
    ]);
    const readme = await adapter.repos.readme('zhu181/git-remote-bridge', { ref: 'feature-x' });
    assert.equal(readme.name, 'README.md');
    assert.equal(transport.calls[0]?.path, '/repos/zhu181/git-remote-bridge/readme');
    assert.equal(transport.calls[0]?.query?.['ref'], 'feature-x');
    assert.equal(transport.calls.length, 1);
  });

  it('keeps the host encoding: a README too large to inline answers `none` (chapter 02 §2.12)', async () => {
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/readme',
        status: 200,
        body: JSON.stringify({
          name: 'README.md',
          path: 'README.md',
          sha: '8d3b6a0c1f4e5a7b9c2d3e4f5061728394a5b6c7',
          html_url: 'https://github.com/zhu181/git-remote-bridge/blob/main/README.md',
          content: '',
          encoding: 'none',
        }),
      },
    ]);
    const readme = await adapter.repos.readme('zhu181/git-remote-bridge');
    // GitHub answers `encoding: "none"` (no bytes) above 1 MB; the canonical shape says so
    // instead of pretending an empty file.
    assert.equal(readme.encoding, 'none');
    assert.equal(readme.content, '');
  });

  it('paginates with the canonical cursor and the Link header', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'GET',
        path: '/user/repos',
        status: 200,
        body: JSON.stringify([repoDto]),
        headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
      },
    ]);
    const page = await adapter.repos.list({});
    assert.equal(page.cursor !== undefined, true);
    assert.deepEqual(decodeCursor(page.cursor ?? ''), { page: 2, perPage: 30 });
    assert.equal(transport.calls.length, 1);
  });
});

describe('GitHubAdapter — issues', () => {
  it('gets an issue through the issue endpoint and maps it canonically', async () => {
    const { adapter, transport } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/4',
        status: 200,
        body: JSON.stringify(issueDto),
      }),
    );
    const issue = await adapter.issues.get('zhu181/git-remote-bridge', 4);
    assert.equal(issue.id, '1234567');
    assert.equal(issue.uid, 'zhu181/git-remote-bridge#4');
    assert.equal(issue.repo.id, '999'); // filled from the cached repository payload
    assert.equal('stateReason' in issue, false);
    assert.equal(transport.calls.length, 2);
    assert.equal(transport.calls[1]?.path, '/repos/zhu181/git-remote-bridge/issues/4');
  });

  it('attaches the raw envelope only when includeRaw is set', async () => {
    const { adapter } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/4',
        status: 200,
        body: JSON.stringify(issueDto),
      }),
      { includeRaw: true },
    );
    const issue = await adapter.issues.get('zhu181/git-remote-bridge', 4);
    assert.equal(issue.raw?.host, 'github');
    assert.equal(issue.raw?.source, 'github.rest');
    assert.deepEqual(issue.raw?.payload, issueDto);
  });

  it('refuses to map a pull-request payload as an issue', async () => {
    const { adapter } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/12',
        status: 200,
        body: JSON.stringify({
          ...issueDto,
          number: 12,
          pull_request: { url: 'https://api.github.com/repos/o/r/pulls/12' },
        }),
      }),
    );
    await assert.rejects(() => adapter.issues.get('zhu181/git-remote-bridge', 12), NotFoundError);
  });

  it('locks and unlocks through the lock endpoints (assumption 7)', async () => {
    const lockPath = '/repos/zhu181/git-remote-bridge/issues/4/lock';
    const { adapter, transport } = adapterFor(
      withRepo(
        { method: 'PUT', path: lockPath, status: 204, body: '' },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/issues/4',
          status: 200,
          body: JSON.stringify(issueDto),
        },
        { method: 'DELETE', path: lockPath, status: 204, body: '' },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/issues/4',
          status: 200,
          body: JSON.stringify(issueDto),
        },
      ),
    );
    await adapter.issues.lock('zhu181/git-remote-bridge', 4, true);
    await adapter.issues.lock('zhu181/git-remote-bridge', 4, false);
    assert.equal(transport.calls[1]?.method, 'PUT');
    assert.equal(transport.calls[1]?.path, lockPath);
    assert.equal(transport.calls[2]?.method, 'GET'); // the re-fetch
    assert.equal(transport.calls[3]?.method, 'DELETE');
    assert.equal(transport.calls[3]?.path, lockPath);
    assert.equal(transport.calls.length, 5); // 2 writes + 2 re-fetches + the repository probe
  });

  it('transfers an issue through the transfer endpoint (assumption 7)', async () => {
    const { adapter, transport } = adapterFor(
      withRepo(
        {
          method: 'POST',
          path: '/repos/zhu181/git-remote-bridge/issues/4/transfer',
          status: 201,
          body: JSON.stringify(issueDto),
        },
        {
          method: 'GET',
          path: '/repos/zhu181/other-repo',
          status: 200,
          body: JSON.stringify({ ...repoDto, name: 'other-repo', full_name: 'zhu181/other-repo' }),
        },
      ),
    );
    const issue = await adapter.issues.transfer('zhu181/git-remote-bridge', 4, 'zhu181/other-repo');
    assert.equal(transport.calls[1]?.path, '/repos/zhu181/git-remote-bridge/issues/4/transfer');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[1])), {
      new_repository: 'other-repo',
    });
    assert.equal(issue.uid, 'zhu181/other-repo#4'); // the issue now lives in the target repository
  });

  it('rejects isInternal before sending anything (chapter 04 §7 W3)', async () => {
    const { adapter, transport } = adapterFor(
      withRepo({ method: 'POST', path: '/x', status: 200, body: JSON.stringify(issueDto) }),
    );
    await assert.rejects(
      () => adapter.issues.create('zhu181/git-remote-bridge', { title: 'x', isInternal: true }),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.reason, 'field');
        assert.equal(err.field, 'isInternal');
        return true;
      },
    );
    assert.equal(transport.calls.length, 1); // only the repository probe, no issue write
  });

  it('rejects dueOn before sending anything — amendment 41', async () => {
    const { adapter, transport } = adapterFor(
      withRepo({ method: 'POST', path: '/x', status: 200, body: JSON.stringify(issueDto) }),
    );
    await assert.rejects(
      () => adapter.issues.create('zhu181/git-remote-bridge', { title: 'x', dueOn: '2026-05-18' }),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.capability, 'issues.dueDate');
        assert.equal(err.reason, 'field');
        assert.equal(err.field, 'dueOn');
        assert.equal(err.operation, 'issues.create');
        return true;
      },
    );
    assert.equal(transport.calls.length, 1); // only the repository probe, no issue write
  });

  it('rejects dueOn on update before sending anything — amendment 41', async () => {
    const { adapter, transport } = adapterFor(
      withRepo({ method: 'PATCH', path: '/x', status: 200, body: JSON.stringify(issueDto) }),
    );
    await assert.rejects(
      () => adapter.issues.update('zhu181/git-remote-bridge', 4, { dueOn: '2026-05-18' }),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.capability, 'issues.dueDate');
        assert.equal(err.field, 'dueOn');
        assert.equal(err.operation, 'issues.update');
        return true;
      },
    );
    assert.equal(transport.calls.length, 1); // only the repository probe, no issue write
  });

  it('maps a GitHub issue to dueOn null and isInternal false — amendment 41', async () => {
    const { adapter } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/4',
        status: 200,
        body: JSON.stringify(issueDto),
      }),
    );
    const issue = await adapter.issues.get('zhu181/git-remote-bridge', 4);
    assert.equal(issue.dueOn, null);
    assert.equal(issue.isInternal, false);
  });

  it('lists issues through the repository endpoint and filters pull requests out', async () => {
    const { adapter } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues',
        status: 200,
        body: JSON.stringify([
          issueDto,
          { ...issueDto, id: 2, number: 12, pull_request: { url: 'x' } },
        ]),
      }),
    );
    const page = await adapter.issues.list('zhu181/git-remote-bridge', { state: 'all' });
    assert.deepEqual(
      page.items.map((issue) => issue.number),
      [4],
    );
  });

  it('searches issues host-side when search is given (hostSideSearch)', async () => {
    const { adapter, transport } = adapterFor(
      withRepo({
        method: 'GET',
        path: '/search/issues',
        status: 200,
        body: JSON.stringify({ items: [issueDto] }),
      }),
    );
    const page = await adapter.issues.list('zhu181/git-remote-bridge', { search: 'mapping' });
    assert.equal(page.items.length, 1);
    assert.equal(transport.calls[1]?.path, '/search/issues');
    assert.equal(
      transport.calls[1]?.query?.['q'],
      'repo:zhu181/git-remote-bridge is:issue mapping',
    );
  });

  it('refuses issue operations when the repository has issues disabled', async () => {
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge',
        status: 200,
        body: JSON.stringify({ ...repoDto, has_issues: false }),
      },
    ]);
    await assert.rejects(
      () => adapter.issues.get('zhu181/git-remote-bridge', 4),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.scope, 'repository');
        assert.equal(err.reason, 'unsupported');
        return true;
      },
    );
  });

  it('re-fetches the issue after a state-changing update (chapter 04 §7 W12)', async () => {
    const { adapter, transport } = adapterFor(
      withRepo(
        {
          method: 'PATCH',
          path: '/repos/zhu181/git-remote-bridge/issues/4',
          status: 200,
          body: JSON.stringify({ ...issueDto, state: 'closed' }),
        },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/issues/4',
          status: 200,
          body: JSON.stringify(issueDto),
        },
      ),
    );
    const issue = await adapter.issues.close('zhu181/git-remote-bridge', 4, 'not_planned');
    assert.equal(transport.calls.length, 3);
    assert.equal(transport.calls[1]?.method, 'PATCH');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[1])), {
      state: 'closed',
      state_reason: 'not_planned',
    });
    assert.equal(transport.calls[2]?.path, '/repos/zhu181/git-remote-bridge/issues/4');
    assert.equal(issue.state, 'open'); // the fixture issue is still open; the request is what matters
  });
});

describe('GitHubAdapter — pull requests (W15 routing)', () => {
  const prDto = {
    id: 777,
    number: 12,
    title: 'S6',
    body: null,
    state: 'open',
    draft: false,
    user: { login: 'zhu181', id: 42, type: 'User' },
    head: {
      ref: 's6',
      sha: 'abc',
      repo: {
        id: 999,
        full_name: 'zhu181/git-remote-bridge',
        html_url: 'https://github.com/zhu181/git-remote-bridge',
      },
    },
    base: {
      ref: 'main',
      sha: 'def',
      repo: {
        id: 999,
        full_name: 'zhu181/git-remote-bridge',
        html_url: 'https://github.com/zhu181/git-remote-bridge',
      },
    },
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-02T00:00:00Z',
    closed_at: null,
    merged_by: null,
    merge_commit_sha: null,
    html_url: 'https://github.com/zhu181/git-remote-bridge/pull/12',
    comments: 0,
    locked: false,
  };

  it('sets labels through the issue endpoint, not PATCH /pulls', async () => {
    const { adapter, transport } = adapterFor(
      withRepo(
        {
          method: 'PUT',
          path: '/repos/zhu181/git-remote-bridge/issues/12/labels',
          status: 200,
          body: JSON.stringify([]),
        },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/pulls/12',
          status: 200,
          body: JSON.stringify(prDto),
        },
      ),
    );
    await adapter.pullRequests.setLabels('zhu181/git-remote-bridge', 12, ['bug', '#urgent']);
    assert.equal(transport.calls[0]?.method, 'PUT');
    assert.equal(transport.calls[0]?.path, '/repos/zhu181/git-remote-bridge/issues/12/labels');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), { labels: ['bug', 'urgent'] });
  });

  it('diffs assignees through the issue endpoint', async () => {
    const withAssignees = {
      ...issueDto,
      number: 12,
      assignees: [{ login: 'stale', id: 5, type: 'User' }],
    };
    const { adapter, transport } = adapterFor(
      withRepo(
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/issues/12',
          status: 200,
          body: JSON.stringify(withAssignees),
        },
        {
          method: 'POST',
          path: '/repos/zhu181/git-remote-bridge/issues/12/assignees',
          status: 201,
          body: JSON.stringify(withAssignees),
        },
        {
          method: 'DELETE',
          path: '/repos/zhu181/git-remote-bridge/issues/12/assignees',
          status: 204,
          body: '',
        },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/pulls/12',
          status: 200,
          body: JSON.stringify(prDto),
        },
      ),
    );
    await adapter.pullRequests.setAssignees('zhu181/git-remote-bridge', 12, [{ login: 'fresh' }]);
    assert.equal(transport.calls[1]?.method, 'POST');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[1])), { assignees: ['fresh'] });
    assert.equal(transport.calls[2]?.method, 'DELETE');
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[2])), { assignees: ['stale'] });
  });

  it('gates merge behind allowDestructive and then uses the merge endpoint', async () => {
    const gated = adapterFor(
      withRepo({ method: 'PUT', path: '/x', status: 200, body: JSON.stringify(prDto) }),
    );
    await assert.rejects(
      () => gated.adapter.pullRequests.merge('zhu181/git-remote-bridge', 12, { method: 'squash' }),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.capability, 'pullRequests.merge');
        return true;
      },
    );
    assert.equal(gated.transport.calls.length, 0); // the gate fires before any request

    const allowed = adapterFor(
      withRepo(
        {
          method: 'PUT',
          path: '/repos/zhu181/git-remote-bridge/pulls/12/merge',
          status: 200,
          body: JSON.stringify({ merged: true }),
        },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/pulls/12',
          status: 200,
          body: JSON.stringify(prDto),
        },
      ),
      { allowDestructive: true },
    );
    await allowed.adapter.pullRequests.merge('zhu181/git-remote-bridge', 12, { method: 'squash' });
    assert.equal(
      allowed.transport.calls[0]?.path,
      '/repos/zhu181/git-remote-bridge/pulls/12/merge',
    );
    assert.deepEqual(JSON.parse(bodyOf(allowed.transport.calls[0])), {
      merge_method: 'squash',
    });
  });

  it('routes side writes of a create through the issue endpoints', async () => {
    const { adapter, transport } = adapterFor(
      withRepo(
        {
          method: 'POST',
          path: '/repos/zhu181/git-remote-bridge/pulls',
          status: 201,
          body: JSON.stringify(prDto),
        },
        {
          method: 'PUT',
          path: '/repos/zhu181/git-remote-bridge/issues/12/labels',
          status: 200,
          body: [],
        },
        {
          method: 'POST',
          path: '/repos/zhu181/git-remote-bridge/pulls/12/requested_reviewers',
          status: 201,
          body: JSON.stringify(prDto),
        },
        {
          method: 'GET',
          path: '/repos/zhu181/git-remote-bridge/pulls/12',
          status: 200,
          body: JSON.stringify(prDto),
        },
      ),
    );
    await adapter.pullRequests.create('zhu181/git-remote-bridge', {
      title: 'S6',
      sourceRef: 's6',
      labels: ['bug'],
      reviewers: [{ login: 'reviewer' }],
    });
    assert.equal(transport.calls[0]?.path, '/repos/zhu181/git-remote-bridge/pulls');
    assert.equal(transport.calls[1]?.path, '/repos/zhu181/git-remote-bridge/issues/12/labels');
    assert.equal(
      transport.calls[2]?.path,
      '/repos/zhu181/git-remote-bridge/pulls/12/requested_reviewers',
    );
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[2])), { reviewers: ['reviewer'] });
  });
});

describe('GitHubAdapter — labels and comments', () => {
  it('normalizes the colour to a bare uppercase hex before sending (chapter 04 §7 W9)', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/labels',
        status: 201,
        body: JSON.stringify({ id: 1, name: 'bug', color: 'FF0000', default: false }),
      },
    ]);
    const label = await adapter.labels.create('zhu181/git-remote-bridge', {
      name: 'bug',
      color: '#ff0000',
    });
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), {
      name: 'bug',
      color: 'FF0000',
    });
    assert.equal(label.color, 'FF0000');
    assert.equal(label.uid, 'zhu181/git-remote-bridge#labels/bug');
  });

  it('sends default only when the caller supplied it — amendment 42', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/labels',
        status: 201,
        body: JSON.stringify({ id: 1, name: 'bug', color: 'FF0000', default: false }),
      },
      {
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/labels',
        status: 201,
        body: JSON.stringify({ id: 2, name: 'wontfix', color: 'FF0000', default: true }),
      },
    ]);
    const withoutDefault = await adapter.labels.create('zhu181/git-remote-bridge', {
      name: 'bug',
      color: '#ff0000',
    });
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), {
      name: 'bug',
      color: 'FF0000',
    });

    const withDefault = await adapter.labels.create('zhu181/git-remote-bridge', {
      name: 'wontfix',
      color: '#ff0000',
      default: true,
    });
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[1])), {
      name: 'wontfix',
      color: 'FF0000',
      default: true,
    });
    assert.equal(withoutDefault.default, false);
    assert.equal(withDefault.default, true);
  });

  it('updates a label and re-reads it under the new name after a rename (chapter 09 §6.1)', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'PATCH',
        path: '/repos/zhu181/git-remote-bridge/labels/bug',
        status: 200,
        body: JSON.stringify({ id: 5, name: 'docs', color: 'D73A4A', default: false }),
      },
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/labels/docs',
        status: 200,
        body: JSON.stringify({
          id: 5,
          name: 'docs',
          color: 'd73a4a',
          description: null,
          default: false,
        }),
      },
    ]);
    const label = await adapter.labels.update('zhu181/git-remote-bridge', 'bug', {
      name: 'docs',
      color: '#d73a4a',
    });
    // The GitHub body names the rename `new_name`; the colour travels as a bare uppercase hex.
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), {
      new_name: 'docs',
      color: 'D73A4A',
    });
    // The re-fetch addresses the label by its *new* name — the old one no longer exists.
    assert.equal(transport.calls[1]?.method, 'GET');
    assert.equal(transport.calls[1]?.path, '/repos/zhu181/git-remote-bridge/labels/docs');
    assert.equal(transport.calls.length, 2);
    assert.equal(label.name, 'docs');
    assert.equal(label.uid, 'zhu181/git-remote-bridge#labels/docs');
  });

  it('clears a label description with an explicit null (chapter 04 §7)', async () => {
    const { adapter, transport } = adapterFor([
      {
        method: 'PATCH',
        path: '/repos/zhu181/git-remote-bridge/labels/bug',
        status: 200,
        body: JSON.stringify({ id: 5, name: 'bug', color: 'd73a4a', default: false }),
      },
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/labels/bug',
        status: 200,
        body: JSON.stringify({
          id: 5,
          name: 'bug',
          color: 'd73a4a',
          description: null,
          default: false,
        }),
      },
    ]);
    const label = await adapter.labels.update('zhu181/git-remote-bridge', 'bug', {
      description: null,
    });
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), { description: null });
    assert.equal(transport.calls[1]?.path, '/repos/zhu181/git-remote-bridge/labels/bug');
    assert.equal(label.description, null);
  });

  it('derives the comment parent from the issue_url last segment', async () => {
    const commentDto = {
      id: 9001,
      body: 'hi',
      user: { login: 'reviewer', id: 10, type: 'User' },
      created_at: '2026-06-03T12:00:00Z',
      updated_at: '2026-06-03T12:30:00Z',
      html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9001',
      issue_url: 'https://api.github.com/repos/zhu181/git-remote-bridge/issues/4',
    };
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/comments/9001',
        status: 200,
        body: JSON.stringify(commentDto),
      },
    ]);
    const comment = await adapter.comments.get('zhu181/git-remote-bridge', '9001');
    assert.equal(comment.parent.number, 4);
    assert.equal(comment.parent.kind, 'issue');
    assert.equal(comment.isInternal, false);
  });

  it('creates a comment through the issue endpoint', async () => {
    const commentDto = {
      id: 9002,
      body: 'new',
      user: { login: 'zhu181', id: 42, type: 'User' },
      created_at: '2026-06-03T12:00:00Z',
      updated_at: '2026-06-03T12:00:00Z',
      html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9002',
      issue_url: 'https://api.github.com/repos/zhu181/git-remote-bridge/issues/4',
    };
    const { adapter, transport } = adapterFor(
      withRepo({
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/issues/4/comments',
        status: 201,
        body: JSON.stringify(commentDto),
      }),
    );
    const comment = await adapter.comments.create(
      'zhu181/git-remote-bridge',
      { kind: 'issue', number: 4 },
      { body: 'new' },
    );
    assert.deepEqual(JSON.parse(bodyOf(transport.calls[0])), { body: 'new' });
    assert.equal(comment.uid, 'zhu181/git-remote-bridge#4/comments/9002');
  });

  it('lists comments with the default page when options are omitted (chapter 04 §4.4)', async () => {
    const commentDto = {
      id: 9003,
      body: 'listed',
      user: { login: 'zhu181', id: 42, type: 'User' as const },
      created_at: '2026-06-03T12:00:00Z',
      updated_at: '2026-06-03T12:00:00Z',
      html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9003',
      issue_url: 'https://api.github.com/repos/zhu181/git-remote-bridge/issues/4',
    };
    const { adapter, transport } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/issues/4/comments',
        status: 200,
        body: JSON.stringify([commentDto]),
      },
    ]);
    const page = await adapter.comments.list('zhu181/git-remote-bridge', {
      kind: 'issue',
      number: 4,
    });
    assert.equal(page.items.length, 1);
    assert.equal(page.cursor, undefined);
    assert.equal(transport.calls.length, 1);
    // Omitting `options` keeps the request exactly as it was before pagination: GitHub's
    // default page size of 30 on page 1.
    assert.equal(transport.calls[0]?.query?.['per_page'], '30');
    assert.equal(transport.calls[0]?.query?.['page'], '1');
  });

  it('lists comments with limit as per_page and a round-tripable cursor (chapter 04 §4.4)', async () => {
    const commentDto = {
      id: 9003,
      body: 'listed',
      user: { login: 'zhu181', id: 42, type: 'User' as const },
      created_at: '2026-06-03T12:00:00Z',
      updated_at: '2026-06-03T12:00:00Z',
      html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9003',
      issue_url: 'https://api.github.com/repos/zhu181/git-remote-bridge/issues/4',
    };
    const page2 = {
      method: 'GET',
      path: '/repos/zhu181/git-remote-bridge/issues/4/comments',
      status: 200,
      body: JSON.stringify([commentDto]),
      headers: { link: '<https://api.github.com/repos/o/r/issues/4/comments?page=3>; rel="next"' },
    };
    const { adapter, transport } = adapterFor([
      { ...page2, body: JSON.stringify([commentDto]) },
      page2,
    ]);
    const first = await adapter.comments.list(
      'zhu181/git-remote-bridge',
      { kind: 'issue', number: 4 },
      { limit: 2 },
    );
    assert.equal(transport.calls[0]?.query?.['per_page'], '2');
    assert.equal(transport.calls[0]?.query?.['page'], '1');
    assert.deepEqual(decodeCursor(first.cursor ?? ''), { page: 2, perPage: 2 });
    const second = await adapter.comments.list(
      'zhu181/git-remote-bridge',
      { kind: 'issue', number: 4 },
      { limit: 2, ...(first.cursor === undefined ? {} : { cursor: first.cursor }) },
    );
    assert.equal(transport.calls[1]?.query?.['page'], '2');
    assert.equal(transport.calls[1]?.query?.['per_page'], '2');
    assert.deepEqual(decodeCursor(second.cursor ?? ''), { page: 3, perPage: 2 });
  });

  it('lists labels with limit as per_page (chapter 04 §4.5)', async () => {
    const labelDto = {
      id: 7,
      name: 'bug',
      color: 'FF0000',
      description: 'Something is broken',
      default: true,
    };
    const { adapter, transport } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge/labels',
        status: 200,
        body: JSON.stringify([labelDto]),
      },
    ]);
    const page = await adapter.labels.list('zhu181/git-remote-bridge', { limit: 50 });
    assert.equal(transport.calls[0]?.query?.['per_page'], '50');
    assert.equal(page.items[0]?.uid, 'zhu181/git-remote-bridge#labels/bug');
  });

  it('lists labels with a cursor decoded into page and per_page (chapter 04 §4.5)', async () => {
    const labelDto = {
      id: 7,
      name: 'bug',
      color: 'FF0000',
      description: 'Something is broken',
      default: true,
    };
    const labelPage = {
      method: 'GET',
      path: '/repos/zhu181/git-remote-bridge/labels',
      status: 200,
      body: JSON.stringify([labelDto]),
      headers: { link: '<https://api.github.com/repos/o/r/labels?page=2>; rel="next"' },
    };
    const { adapter, transport } = adapterFor([labelPage, { ...labelPage }]);
    const cursor = encodeCursor(2, 20);
    const page = await adapter.labels.list('zhu181/git-remote-bridge', {
      cursor,
      limit: 20,
    });
    assert.equal(transport.calls[0]?.query?.['page'], '2');
    assert.equal(transport.calls[0]?.query?.['per_page'], '20');
    assert.deepEqual(decodeCursor(page.cursor ?? ''), { page: 3, perPage: 20 });

    const defaulted = await adapter.labels.list('zhu181/git-remote-bridge', { cursor });
    assert.equal(defaulted.items.length, 1);
  });

  it('gates comment deletion behind allowDestructive', async () => {
    const { adapter } = adapterFor(
      withRepo({ method: 'DELETE', path: '/x', status: 204, body: '' }),
    );
    await assert.rejects(
      () => adapter.comments.delete('zhu181/git-remote-bridge', '9001'),
      (err: unknown) => {
        assert.ok(err instanceof CapabilityUnsupportedError);
        assert.equal(err.capability, 'comments.delete');
        return true;
      },
    );
  });
});

describe('GitHubAdapter — error translation (chapter 05 §8)', () => {
  it('records the host request id in the error details (chapter 08 §8.1)', async () => {
    const transport = new RequestIdRecordedTransport([
      {
        method: 'GET',
        path: '/repos/zhu181/missing',
        status: 404,
        headers: { 'x-github-request-id': 'REQ-1' },
        body: JSON.stringify({ message: 'Not Found' }),
      },
    ]);
    const adapter = new GitHubAdapter({ remote, transport });
    await assert.rejects(adapter.repos.get('zhu181/missing'), (err: unknown) => {
      assert.ok(err instanceof NotFoundError);
      assert.equal(err.details?.hostRequestId, 'REQ-1');
      return true;
    });
  });

  it('maps 404 to NotFoundError', async () => {
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/missing',
        status: 404,
        body: JSON.stringify({ message: 'Not Found' }),
      },
    ]);
    await assert.rejects(
      () => adapter.repos.get('zhu181/missing'),
      (err: unknown) => {
        assert.ok(err instanceof NotFoundError);
        assert.equal(err.hostCode, 'Not Found');
        return true;
      },
    );
  });

  it('maps 403 to PermissionError and 422 to ValidationError', async () => {
    const forbidden = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/denied',
        status: 403,
        body: JSON.stringify({ message: 'Forbidden' }),
      },
    ]);
    await assert.rejects(() => forbidden.adapter.repos.get('zhu181/denied'), PermissionError);
    const invalid = adapterFor([
      {
        method: 'POST',
        path: '/repos/zhu181/git-remote-bridge/labels',
        status: 422,
        body: JSON.stringify({ message: 'Validation Failed' }),
      },
    ]);
    await assert.rejects(
      () => invalid.adapter.labels.create('zhu181/git-remote-bridge', { name: 'x' }),
      ValidationError,
    );
  });

  it('maps a secondary rate limit to RateLimitError (chapter 09 §5 R2)', async () => {
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge',
        status: 403,
        body: JSON.stringify({ message: 'You have exceeded a secondary rate limit' }),
      },
    ]);
    await assert.rejects(
      () => adapter.repos.get('zhu181/git-remote-bridge'),
      (err: unknown) => {
        assert.ok(err instanceof RateLimitError);
        return true;
      },
    );
  });

  it('maps a 429 to RateLimitError', async () => {
    const { adapter } = adapterFor([
      {
        method: 'GET',
        path: '/repos/zhu181/git-remote-bridge',
        status: 429,
        body: JSON.stringify({ message: 'API rate limit exceeded' }),
        headers: { 'retry-after': '60' },
      },
    ]);
    await assert.rejects(() => adapter.repos.get('zhu181/git-remote-bridge'), RateLimitError);
  });

  it('fails with ENOMATCH when the transport has no recorded exchange', async () => {
    const { adapter } = adapterFor([]);
    await assert.rejects(
      () => adapter.repos.get('zhu181/git-remote-bridge'),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(String((err as Error).message), /ENOMATCH/);
        return true;
      },
    );
  });
});
