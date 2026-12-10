import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapIssue, type GitLabIssueDto } from '../../../../src/mapping/gitlab/map-issue.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapLabel } from '../../../../src/mapping/gitlab/map-label.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { GitLabProjectContext } from '../../../../src/mapping/gitlab/map-repository.js';

const PROJECT: GitLabProjectContext = {
  id: '4219',
  fullName: 'acme/platform',
  webUrl: 'https://gitlab.com/acme/platform',
};

const DTO: GitLabIssueDto = {
  id: 9001,
  iid: 7,
  project_id: 4219,
  title: 'Crash on save',
  description: 'It crashes',
  state: 'opened',
  author: { id: 1, username: 'ada', name: 'Ada', web_url: 'https://gitlab.com/ada' },
  assignees: [{ id: 2, username: 'bob' }],
  labels: ['bug', 'unlisted'],
  milestone: { id: 31, iid: 3, title: 'v1', due_date: '2026-04-01', state: 'active' },
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-02T09:00:00.000Z',
  web_url: 'https://gitlab.com/acme/platform/-/issues/7',
  user_notes_count: 4,
  discussion_locked: false,
};

test('mapIssue maps the full issue; Issue.number is the iid (spec 02 §5.3)', () => {
  const bug = mapLabel({ id: 11, name: 'bug', color: '#D73A4A' }, 'acme/platform');
  const issue = mapIssue(DTO, PROJECT, {
    labels: new Map([['bug', bug]]),
  });
  assert.deepEqual(issue, {
    id: '9001',
    uid: 'acme/platform#7',
    host: 'gitlab',
    repo: {
      host: 'gitlab',
      id: '4219',
      uid: 'acme/platform',
      fullName: 'acme/platform',
      url: 'https://gitlab.com/acme/platform',
    },
    number: 7,
    title: 'Crash on save',
    body: 'It crashes',
    state: 'open',
    author: {
      id: '1',
      uid: 'ada',
      login: 'ada',
      name: 'Ada',
      avatarUrl: null,
      kind: 'user',
      url: 'https://gitlab.com/ada',
    },
    assignees: [
      { id: '2', uid: 'bob', login: 'bob', name: null, avatarUrl: null, kind: 'user', url: null },
    ],
    labels: [
      bug,
      {
        id: 'unlisted',
        uid: 'acme/platform#labels/unlisted',
        name: 'unlisted',
        color: null,
        description: null,
        default: false,
      },
    ],
    milestone: {
      id: '31',
      uid: 'acme/platform#milestones/3',
      title: 'v1',
      description: null,
      dueOn: '2026-04-01',
      state: 'open',
    },
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-02T09:00:00.000Z',
    closedAt: null,
    dueOn: null,
    isInternal: false,
    closedBy: {
      id: '',
      uid: '',
      login: '',
      name: null,
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    url: 'https://gitlab.com/acme/platform/-/issues/7',
    commentsCount: 4,
    locked: false,
  });
  // no stateReason on GitLab
  assert.equal('stateReason' in issue, false);
});

test('mapIssue maps closed issues and the closed-by actor', () => {
  const issue = mapIssue(
    {
      ...DTO,
      state: 'closed',
      closed_at: '2026-03-03T00:00:00.000Z',
      closed_by: { id: 2, username: 'bob' },
    },
    PROJECT,
  );
  assert.equal(issue.state, 'closed');
  assert.equal(issue.closedAt, '2026-03-03T00:00:00.000Z');
  assert.equal(issue.closedBy?.login, 'bob');
});

test('mapIssue synthesizes partial labels without an index (spec 02 §5.6)', () => {
  const issue = mapIssue({ ...DTO, labels: ['BUG'] }, PROJECT);
  assert.deepEqual(issue.labels, [
    {
      id: 'BUG',
      uid: 'acme/platform#labels/BUG',
      name: 'BUG',
      color: null,
      description: null,
      default: false,
    },
  ]);
});

test('mapIssue keeps the raw string labels in the raw payload', () => {
  const issue = mapIssue(DTO, PROJECT, {
    includeRaw: true,
    fetchedAt: '2026-03-06T00:00:00.000Z',
    labels: new Map(),
  });
  assert.deepEqual(issue.raw?.payload, DTO);
  const labels = issue.raw?.payload['labels'];
  assert.deepEqual(labels, ['bug', 'unlisted']);
});

test('mapIssue maps due_date and confidential to dueOn and isInternal (amendment 41)', () => {
  const issue = mapIssue({ ...DTO, due_date: '2026-05-18', confidential: true }, PROJECT);
  assert.equal(issue.dueOn, '2026-05-18');
  assert.equal(issue.isInternal, true);

  const plain = mapIssue(DTO, PROJECT);
  assert.equal(plain.dueOn, null);
  assert.equal(plain.isInternal, false);
});

test('mapIssue reports locked and defaults missing fields', () => {
  const dto: GitLabIssueDto = { ...DTO, discussion_locked: true, description: null, labels: [] };
  delete dto.user_notes_count;
  delete dto.milestone;
  const issue = mapIssue(dto, PROJECT);
  assert.equal(issue.locked, true);
  assert.equal(issue.commentsCount, null);
  assert.equal(issue.body, null);
  assert.deepEqual(issue.labels, []);
  assert.equal(issue.milestone, null);
});
