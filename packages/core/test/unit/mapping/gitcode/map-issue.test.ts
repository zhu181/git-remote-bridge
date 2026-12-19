import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { UpstreamError } from '../../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapIssue,
  mapIssueState,
  type GitCodeIssueDto,
} from '../../../../src/mapping/gitcode/map-issue.js';

const CONTEXT = {
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '1234567',
  webUrl: 'https://gitcode.example.invalid/octo-org/demo-project',
};

function issue(overrides: Partial<GitCodeIssueDto> = {}): GitCodeIssueDto {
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
      type: 'user',
    },
    assignee: { id: 43, login: 'octo-user', name: 'Octo User' },
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: {
      id: 6001,
      number: 7,
      title: 'v1',
      description: 'Release one',
      due_on: '2026-12-01T00:00:00+08:00',
      state: 'active',
    },
    priority: 2,
    issue_type: 'Bug',
    security_hole: false,
    repository: { id: 1234567, full_name: 'octo-org/demo-project' },
    created_at: '2026-11-16T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    closed_at: null,
    html_url: 'https://gitcode.example.invalid/octo-org/demo-project/issues/42',
    comments: 2,
    ...overrides,
  };
}

test('mapIssue maps a full GitCode issue preserving numeric number and nested repo', () => {
  const mapped = mapIssue(issue(), CONTEXT, {
    includeRaw: true,
    fetchedAt: '2026-11-20T09:41:00.000Z',
  });

  assert.equal(mapped.id, '42042');
  assert.equal(mapped.uid, 'octo-org/demo-project#42');
  assert.equal(mapped.host, 'gitcode');
  assert.deepEqual(mapped.repo, {
    host: 'gitcode',
    id: '1234567',
    uid: 'octo-org/demo-project',
    fullName: 'octo-org/demo-project',
    url: 'https://gitcode.example.invalid/octo-org/demo-project',
  });
  assert.equal(mapped.number, 42);
  assert.equal(mapped.title, 'Fixture issue');
  assert.equal(mapped.body, 'Fixture issue body');
  assert.equal(mapped.state, 'open');
  assert.equal(mapped.author.login, 'octo-user');
  assert.equal(mapped.assignees.length, 1);
  assert.equal(mapped.assignees[0]?.login, 'octo-user');
  assert.equal(mapped.labels[0]?.name, 'bug');
  assert.equal(mapped.labels[0]?.color, 'FF0000');
  assert.deepEqual(mapped.milestone, {
    id: '7',
    uid: 'octo-org/demo-project#milestones/7',
    title: 'v1',
    description: 'Release one',
    dueOn: '2026-12-01',
    state: 'open',
  });
  assert.equal(mapped.dueOn, null);
  assert.equal(mapped.isInternal, false);
  assert.equal(mapped.locked, false);
  assert.equal(mapped.closedAt, null);
  assert.equal(mapped.closedBy, null);
  assert.equal(mapped.commentsCount, 2);
  assert.equal(mapped.url, 'https://gitcode.example.invalid/octo-org/demo-project/issues/42');
  assert.equal(mapped.raw?.source, 'gitcode.rest');
  assert.equal(mapped.raw?.host, 'gitcode');
});

test('mapIssue preserves string issue numbers and tolerates missing optional data', () => {
  const mapped = mapIssue(
    {
      number: 'ISSUE-17',
      title: 'String issue',
      state: 'closed',
      author: { login: 'author-fallback' },
      assignees: [
        { id: 1, login: 'one' },
        { id: 2, login: 'two' },
      ],
      comments_count: 3,
    },
    { owner: 'team', name: 'project', fullName: 'team/project' },
  );
  assert.equal(mapped.id, 'ISSUE-17');
  assert.equal(mapped.uid, 'team/project#ISSUE-17');
  assert.equal(mapped.number, 'ISSUE-17');
  assert.equal(mapped.author.login, 'author-fallback');
  assert.equal(mapped.assignees.length, 2);
  assert.equal(mapped.state, 'closed');
  assert.equal(mapped.url, 'https://gitcode.com/team/project/issues/ISSUE-17');
  assert.equal(mapped.commentsCount, 3);
  assert.equal(mapped.repo.id, null);
  assert.equal(mapped.body, null);
  assert.equal(mapped.labels.length, 0);
  assert.equal(mapped.milestone, null);
  assert.equal(mapped.createdAt, '');
});

test('mapIssue tolerates missing identifiers and non-numeric comment counts', () => {
  const mapped = mapIssue({ state: 'opened', comments: '2' }, CONTEXT);
  assert.equal(mapped.id, '');
  assert.equal(mapped.number, '');
  assert.equal(mapped.uid, 'octo-org/demo-project#');
  assert.equal(mapped.commentsCount, null);
  assert.equal(mapped.assignees.length, 0);
  assert.equal('raw' in mapped, false);
});

test('mapIssueState normalizes aliases and rejects unknown spellings', () => {
  assert.equal(mapIssueState('opened'), 'open');
  assert.equal(mapIssueState('reopening'), 'open');
  assert.equal(mapIssueState('progressing'), 'open');
  assert.equal(mapIssueState('active'), 'open');
  assert.equal(mapIssueState('closed'), 'closed');
  assert.equal(mapIssueState('close'), 'closed');
  assert.equal(mapIssueState('rejected'), 'closed');
  assert.equal(mapIssueState(''), 'open');
  assert.equal(mapIssueState(null), 'open');
  assert.throws(
    () => mapIssueState('waiting'),
    (error: unknown) =>
      error instanceof UpstreamError &&
      error.message === 'GitCode returned an unknown issue state "waiting"',
  );
});
