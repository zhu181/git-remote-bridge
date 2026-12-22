import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapIssue,
  mapIssueState,
  type GiteeIssueDto,
} from '../../../../src/mapping/gitee/map-issue.js';

const CONTEXT = {
  owner: 'gitee-org',
  name: 'demo-project',
  fullName: 'gitee-org/demo-project',
  id: '1234567',
  webUrl: 'https://gitee.com/gitee-org/demo-project',
};

const ISSUE: GiteeIssueDto = {
  id: 42001,
  number: 'IL430Z',
  title: 'Alphanumeric issue',
  body: 'Body text',
  state: 'progressing',
  html_url: 'https://gitee.com/gitee-org/demo-project/issues/IL430Z',
  user: {
    id: 43,
    login: 'octo-user',
    name: 'Octo User',
    avatar_url: 'https://gitee.com/avatars/octo-user.png',
    html_url: 'https://gitee.com/octo-user',
    type: 'User',
  },
  assignee: {
    id: 44,
    login: 'octo-assignee',
    name: 'Octo Assignee',
    html_url: 'https://gitee.com/octo-assignee',
  },
  collaborators: [{ login: 'octo-collaborator' }],
  labels: [{ id: 701, name: 'bug', color: 'FF0000' }, 'triage'],
  milestone: {
    id: 55,
    number: 7,
    title: 'v1.0',
    due_on: '2026-12-31T00:00:00+08:00',
    state: 'open',
  },
  deadline: '2026-12-31T23:59:59+08:00',
  security_hole: true,
  comments: 3,
  priority: 2,
  issue_type: 'Bug',
  issue_type_detail: { id: 1, title: 'Bug' },
  created_at: '2026-03-01T09:00:00+08:00',
  updated_at: '2026-03-02T09:00:00+08:00',
  finished_at: '2026-03-03T09:00:00+08:00',
};

test('mapIssue preserves alphanumeric issue numbers as strings (spec 3.2.3)', () => {
  const mapped = mapIssue(ISSUE, CONTEXT);
  assert.equal(mapped.number, 'IL430Z');
  assert.equal(typeof mapped.number, 'string');
  assert.equal(mapped.id, '42001');
  assert.equal(mapped.uid, 'gitee-org/demo-project#IL430Z');
  assert.equal(mapped.state, 'open');
  assert.equal(mapped.title, 'Alphanumeric issue');
  assert.equal(mapped.body, 'Body text');
  assert.deepEqual(mapped.author, {
    id: '43',
    uid: 'octo-user',
    login: 'octo-user',
    name: 'Octo User',
    avatarUrl: 'https://gitee.com/avatars/octo-user.png',
    kind: 'user',
    url: 'https://gitee.com/octo-user',
  });
  assert.deepEqual(mapped.assignees, [
    {
      id: '44',
      uid: 'octo-assignee',
      login: 'octo-assignee',
      name: 'Octo Assignee',
      avatarUrl: null,
      kind: 'user',
      url: 'https://gitee.com/octo-assignee',
    },
  ]);
  assert.equal(mapped.labels.length, 2);
  assert.equal(mapped.labels[0]?.name, 'bug');
  assert.equal(mapped.labels[0]?.color, 'FF0000');
  assert.deepEqual(mapped.labels[1], {
    id: 'triage',
    uid: 'gitee-org/demo-project#labels/triage',
    name: 'triage',
    color: null,
    description: null,
    default: false,
  });
  assert.equal(mapped.milestone?.id, '7');
  assert.equal(mapped.dueOn, '2026-12-31');
  assert.equal(mapped.isInternal, true);
  assert.equal(mapped.commentsCount, 3);
  assert.equal(mapped.closedAt, null);
  assert.equal(mapped.closedBy, null);
  assert.equal(mapped.locked, false);
  assert.equal(mapped.createdAt, '2026-03-01T01:00:00.000Z');
  assert.equal(mapped.updatedAt, '2026-03-02T01:00:00.000Z');
  assert.equal(mapped.url, 'https://gitee.com/gitee-org/demo-project/issues/IL430Z');
  assert.deepEqual(mapped.repo, {
    host: 'gitee',
    id: '1234567',
    uid: 'gitee-org/demo-project',
    fullName: 'gitee-org/demo-project',
    url: 'https://gitee.com/gitee-org/demo-project',
  });
});

test('mapIssueState maps progressing/rejected aliases and unknown states', () => {
  assert.equal(mapIssueState('progressing'), 'open');
  assert.equal(mapIssueState('open'), 'open');
  assert.equal(mapIssueState('rejected'), 'closed');
  assert.equal(mapIssueState('closed'), 'closed');
  assert.equal(mapIssueState('unknown'), 'open');
  assert.equal(mapIssueState(null), 'open');
});

test('mapIssue maps numeric numbers verbatim and handles missing/null fields', () => {
  const mapped = mapIssue(
    {
      id: null,
      number: 42,
      title: null,
      body: null,
      state: null,
      assignee: null,
      labels: null,
      milestone: null,
      deadline: null,
      security_hole: null,
      comments: null,
      html_url: null,
      user: null,
    },
    { owner: 'a', name: 'b', fullName: 'a/b' },
  );
  assert.equal(mapped.number, 42);
  assert.equal(mapped.id, '');
  assert.equal(mapped.uid, 'a/b#42');
  assert.equal(mapped.title, '');
  assert.equal(mapped.body, null);
  assert.equal(mapped.state, 'open');
  assert.deepEqual(mapped.assignees, []);
  assert.deepEqual(mapped.labels, []);
  assert.equal(mapped.milestone, null);
  assert.equal(mapped.dueOn, null);
  assert.equal(mapped.isInternal, false);
  assert.equal(mapped.commentsCount, null);
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.url, '');
  assert.equal(mapped.repo.id, null);
  assert.equal(mapped.repo.url, 'https://gitee.com/a/b');
});

test('mapIssue tolerates an array assignee, missing number and maps raw payload', () => {
  const dto: GiteeIssueDto = {
    id: 99,
    state: 'rejected',
    assignee: [
      { id: 1, login: 'first' },
      { id: 2, login: 'second' },
    ],
    priority: 4,
    issue_type: 'Bug',
    issue_type_detail: { id: 1, title: 'Bug' },
    repository: { id: 123, full_name: 'team/project' },
    html_url: 'https://gitee.com/team/project/issues/7',
  };
  const mapped = mapIssue(
    dto,
    { owner: 'team', name: 'project', fullName: 'team/project' },
    { includeRaw: true, fetchedAt: '2026-03-01T02:00:00.000Z' },
  );
  assert.equal(mapped.number, '');
  assert.equal(mapped.state, 'closed');
  assert.deepEqual(
    mapped.assignees.map((actor) => actor.login),
    ['first', 'second'],
  );
  assert.equal(mapped.repo.id, '123');
  assert.equal(mapped.repo.url, 'https://gitee.com/team/project');
  assert.deepEqual(mapped.raw, {
    host: 'gitee',
    source: 'gitee.rest',
    payload: dto,
    fetchedAt: '2026-03-01T02:00:00.000Z',
  });
});
