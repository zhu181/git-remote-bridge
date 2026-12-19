import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapIssue,
  mapIssueState,
  type GiteaIssueDto,
} from '../../../../src/mapping/gitea/map-issue.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { GiteaRepoContext } from '../../../../src/mapping/gitea/map-repository.js';

const CONTEXT: GiteaRepoContext = {
  host: 'gitea',
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '731',
  webUrl: 'https://gitea.example.invalid/octo-org/demo-project',
};

const ISSUE: GiteaIssueDto = {
  id: 4201,
  number: 42,
  title: 'Document the Forgejo draft prefix',
  body: 'The draft marker differs per product.',
  state: 'open',
  user: { id: 7, login: 'octo-user', full_name: 'Octo User' },
  assignees: [{ id: 7, login: 'octo-user' }],
  labels: [{ id: 101, name: 'bug', color: '#D73A4A' }],
  milestone: { id: 501, title: 'v0.2', description: '', state: 'open' },
  due_date: '2024-06-30T23:59:59Z',
  is_locked: false,
  comments: 2,
  html_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42',
  created_at: '2024-05-01T09:00:00Z',
  updated_at: '2024-05-02T09:00:00Z',
  closed_at: null,
  repository: {
    id: 731,
    name: 'demo-project',
    full_name: 'octo-org/demo-project',
    html_url: 'https://gitea.example.invalid/octo-org/demo-project',
  },
};

const REPO_REF = {
  host: 'gitea' as const,
  id: '731',
  uid: 'octo-org/demo-project',
  fullName: 'octo-org/demo-project',
  url: 'https://gitea.example.invalid/octo-org/demo-project',
};

test('mapIssue maps a Gitea payload to the canonical Issue with a numeric number', () => {
  assert.deepEqual(mapIssue(ISSUE, CONTEXT, { host: 'gitea' }), {
    id: '4201',
    uid: 'octo-org/demo-project#42',
    host: 'gitea',
    repo: REPO_REF,
    number: 42,
    title: 'Document the Forgejo draft prefix',
    body: 'The draft marker differs per product.',
    state: 'open',
    author: {
      id: '7',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    assignees: [
      {
        id: '7',
        uid: 'octo-user',
        login: 'octo-user',
        name: null,
        avatarUrl: null,
        kind: 'user',
        url: null,
      },
    ],
    labels: [
      {
        id: '101',
        uid: 'octo-org/demo-project#labels/bug',
        name: 'bug',
        color: 'D73A4A',
        description: null,
        default: false,
      },
    ],
    milestone: {
      id: '501',
      uid: 'octo-org/demo-project#milestones/501',
      title: 'v0.2',
      description: null,
      dueOn: null,
      state: 'open',
    },
    dueOn: '2024-06-30',
    isInternal: false,
    createdAt: '2024-05-01T09:00:00.000Z',
    updatedAt: '2024-05-02T09:00:00.000Z',
    closedAt: null,
    closedBy: null,
    url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42',
    commentsCount: null,
    locked: false,
  });
});

test('mapIssueState reports only open and closed', () => {
  assert.equal(mapIssueState('closed'), 'closed');
  assert.equal(mapIssueState('open'), 'open');
  assert.equal(mapIssueState('reopened'), 'open');
  assert.equal(mapIssueState(null), 'open');
  assert.equal(mapIssueState(undefined), 'open');
});

test('mapIssue normalizes the due date to the UTC calendar date', () => {
  const dueOf = (dueDate: string | null): string | null =>
    mapIssue({ number: 1, due_date: dueDate }, CONTEXT, { host: 'gitea' }).dueOn;
  assert.equal(dueOf('2024-06-30T23:59:59Z'), '2024-06-30');
  assert.equal(dueOf('2024-06-30T00:00:00+02:00'), '2024-06-29');
  assert.equal(dueOf('2024-06-30'), '2024-06-30');
  assert.equal(dueOf(''), null);
  assert.equal(dueOf(null), null);
});

test('mapIssue falls back to the single assignee and to the payload repository', () => {
  const issue = mapIssue(
    {
      number: '42',
      state: 'closed',
      assignee: { login: 'octo-user' },
      body: '',
      closed_at: '2024-06-02T10:00:00Z',
      is_locked: true,
      repository: { id: 731, html_url: 'https://gitea.example.invalid/octo-org/demo-project' },
    },
    { host: 'gitea', owner: 'octo-org', name: 'demo-project', fullName: 'octo-org/demo-project' },
    { host: 'gitea' },
  );
  assert.deepEqual(
    issue.assignees.map((actor) => actor.login),
    ['octo-user'],
  );
  assert.equal(issue.body, null);
  assert.equal(issue.state, 'closed');
  assert.equal(issue.closedAt, '2024-06-02T10:00:00.000Z');
  assert.equal(issue.locked, true);
  assert.equal(issue.number, 42);
  assert.equal(issue.uid, 'octo-org/demo-project#42');
  assert.equal(issue.id, '42');
  assert.equal(issue.repo.id, '731');
  assert.equal(issue.repo.url, 'https://gitea.example.invalid/octo-org/demo-project');
});

test('mapIssue keeps an empty payload minimal without inventing host data', () => {
  assert.deepEqual(mapIssue({}, CONTEXT, { host: 'gitea' }), {
    id: '0',
    uid: 'octo-org/demo-project#0',
    host: 'gitea',
    repo: REPO_REF,
    number: 0,
    title: '',
    body: null,
    state: 'open',
    author: { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null },
    assignees: [],
    labels: [],
    milestone: null,
    dueOn: null,
    isInternal: false,
    createdAt: '',
    updatedAt: '',
    closedAt: null,
    closedBy: null,
    url: '',
    commentsCount: null,
    locked: false,
  });
});

test('mapIssue parameterizes the host and the raw envelope for Forgejo', () => {
  const issue = mapIssue(
    { ...ISSUE, number: 43 },
    { ...CONTEXT, host: 'forgejo' },
    {
      host: 'forgejo',
      includeRaw: true,
      fetchedAt: '2024-06-01T00:00:00.000Z',
    },
  );
  assert.equal(issue.host, 'forgejo');
  assert.equal(issue.repo.host, 'forgejo');
  assert.equal(issue.uid, 'octo-org/demo-project#43');
  assert.equal(issue.raw?.source, 'forgejo.rest');
  assert.equal(issue.raw?.fetchedAt, '2024-06-01T00:00:00.000Z');
  assert.equal(mapIssue({ number: 1 }, CONTEXT, { host: 'gitea' }).raw, undefined);
});
