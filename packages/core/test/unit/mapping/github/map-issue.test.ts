import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapIssue, type GithubIssueDto, type GithubRepoContext } from '../../../../src/index.js';

/** The worked example of chapter 02 §7.1, shortened to the fields the mapping reads. */
const dto: GithubIssueDto = {
  id: 1234567,
  number: 4,
  title: 'Canonical model: field-level mapping',
  body: 'Define the canonical model.',
  state: 'open',
  state_reason: null,
  user: {
    login: 'zhu181',
    id: 42,
    type: 'User',
    avatar_url: 'https://avatars.githubusercontent.com/u/42',
    html_url: 'https://github.com/zhu181',
  },
  assignees: [],
  labels: [{ id: 501, name: 'wayfinder:task', color: '0e8a16', default: false }],
  milestone: null,
  created_at: '2026-06-01T10:00:00Z',
  updated_at: '2026-06-02T11:00:00Z',
  closed_at: null,
  html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4',
  comments: 2,
  locked: false,
  repository_url: 'https://api.github.com/repos/zhu181/git-remote-bridge',
};

const ctx: GithubRepoContext = {
  owner: 'zhu181',
  name: 'git-remote-bridge',
  repoId: '999',
  repoUrl: 'https://github.com/zhu181/git-remote-bridge',
};

describe('mapIssue — chapter 02 §5.3 / worked example §7.1', () => {
  it('maps the worked-example DTO to the canonical resource', () => {
    assert.deepStrictEqual(mapIssue(dto, ctx), {
      id: '1234567',
      uid: 'zhu181/git-remote-bridge#4',
      host: 'github',
      repo: {
        host: 'github',
        id: '999',
        uid: 'zhu181/git-remote-bridge',
        fullName: 'zhu181/git-remote-bridge',
        url: 'https://github.com/zhu181/git-remote-bridge',
      },
      number: 4,
      title: 'Canonical model: field-level mapping',
      body: 'Define the canonical model.',
      state: 'open',
      author: {
        id: '42',
        uid: 'zhu181',
        login: 'zhu181',
        name: null,
        avatarUrl: 'https://avatars.githubusercontent.com/u/42',
        kind: 'user',
        url: 'https://github.com/zhu181',
      },
      assignees: [],
      labels: [
        {
          id: '501',
          uid: 'zhu181/git-remote-bridge#labels/wayfinder%3Atask',
          name: 'wayfinder:task',
          color: '0e8a16',
          description: null,
          default: false,
        },
      ],
      milestone: null,
      dueOn: null,
      isInternal: false,
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-02T11:00:00Z',
      closedAt: null,
      url: 'https://github.com/zhu181/git-remote-bridge/issues/4',
      commentsCount: 2,
      locked: false,
    });
  });

  it('maps a null state_reason to an absent stateReason (§4 rule 5)', () => {
    const issue = mapIssue(dto, ctx);
    assert.equal('stateReason' in issue, false);
  });

  it('maps a known state_reason and the closed state', () => {
    const issue = mapIssue(
      { ...dto, state: 'closed', state_reason: 'not_planned', closed_at: '2026-06-03T00:00:00Z' },
      ctx,
    );
    assert.equal(issue.state, 'closed');
    assert.equal(issue.stateReason, 'not_planned');
    assert.equal(issue.closedAt, '2026-06-03T00:00:00Z');
  });

  it('drops pull-request-shaped label entries and accepts bare string labels', () => {
    const issue = mapIssue(
      {
        ...dto,
        labels: [
          { id: 1, name: 'bug', color: 'ff0000', default: false },
          { id: 2, name: 'pr-label', type: 'pull_request' },
          'from-the-host',
        ],
      },
      ctx,
    );
    assert.deepEqual(
      issue.labels.map((label) => label.name),
      ['bug', 'from-the-host'],
    );
  });

  it('never maps an unknown state to open and an unknown reason to a value (§4 rule 3)', () => {
    const issue = mapIssue({ ...dto, state: 'mystery', state_reason: 'curious' }, ctx);
    assert.equal(issue.state, 'closed');
    assert.equal('stateReason' in issue, false);
  });

  it('keeps the repository id null when the caller does not know it', () => {
    const issue = mapIssue(dto, { owner: 'zhu181', name: 'git-remote-bridge' });
    assert.equal(issue.repo.id, null);
    assert.equal(issue.repo.url, 'https://github.com/zhu181/git-remote-bridge');
  });

  it('attaches the raw envelope only when the caller passes one', () => {
    const withRaw = mapIssue(dto, {
      ...ctx,
      raw: {
        host: 'github',
        source: 'github.rest',
        payload: { ...dto },
        fetchedAt: '2026-06-01T00:00:00Z',
      },
    });
    assert.deepEqual(withRaw.raw?.payload, { ...dto });
  });
});
