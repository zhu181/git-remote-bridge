// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { AuthError, buildAuthHeaders, GITHUB_PROFILE, GITLAB_PROFILE } from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a GitHub personal access token is sent as `token` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'github', token: 'ghp_xxx', kind: 'pat' },
    GITHUB_PROFILE,
  );
  assert.deepEqual(headers, { Authorization: 'token ghp_xxx' });
});

test('a GitHub fine-grained token is sent as `Bearer` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'github', token: 'github_pat_xxx', kind: 'fine-grained' },
    GITHUB_PROFILE,
  );
  assert.deepEqual(headers, { Authorization: 'Bearer github_pat_xxx' });
});

test('a GitHub OAuth token is sent as `Bearer` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'github', token: 'gho_xxx', kind: 'oauth' },
    GITHUB_PROFILE,
  );
  assert.deepEqual(headers, { Authorization: 'Bearer gho_xxx' });
});

test('a GitHub installation token is sent as `Bearer` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'github', token: 'ghs_xxx', kind: 'installation' },
    GITHUB_PROFILE,
  );
  assert.deepEqual(headers, { Authorization: 'Bearer ghs_xxx' });
});

test('a job token is refused on GitHub — spec chapter 05 §4.2', () => {
  assert.throws(
    () => buildAuthHeaders({ host: 'github', token: 'x', kind: 'job' }, GITHUB_PROFILE),
    AuthError,
  );
});

test('a GitLab personal access token is sent as `PRIVATE-TOKEN` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'gitlab', token: 'glpat-xxx', kind: 'pat' },
    GITLAB_PROFILE,
  );
  assert.deepEqual(headers, { 'PRIVATE-TOKEN': 'glpat-xxx' });
  assert.equal('Authorization' in headers, false);
});

test('a GitLab OAuth token is sent as `Bearer` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'gitlab', token: 'glpat-xxx', kind: 'oauth' },
    GITLAB_PROFILE,
  );
  assert.deepEqual(headers, { Authorization: 'Bearer glpat-xxx' });
  assert.equal('PRIVATE-TOKEN' in headers, false);
});

test('a GitLab job token is sent as `job-token` — spec chapter 05 §4.2', () => {
  const headers = buildAuthHeaders(
    { host: 'gitlab', token: 'gljob-xxx', kind: 'job' },
    GITLAB_PROFILE,
  );
  assert.deepEqual(headers, { 'job-token': 'gljob-xxx' });
});

test('a fine-grained token is refused on GitLab — spec chapter 05 §4.2', () => {
  assert.throws(
    () => buildAuthHeaders({ host: 'gitlab', token: 'x', kind: 'fine-grained' }, GITLAB_PROFILE),
    AuthError,
  );
});

test('an installation token is refused on GitLab — spec chapter 05 §4.2', () => {
  assert.throws(
    () => buildAuthHeaders({ host: 'gitlab', token: 'x', kind: 'installation' }, GITLAB_PROFILE),
    AuthError,
  );
});

test('exactly one auth header is produced — spec chapter 05 §4.2', () => {
  const github = buildAuthHeaders(
    { host: 'github', token: 'ghp_xxx', kind: 'pat' },
    GITHUB_PROFILE,
  );
  const gitlab = buildAuthHeaders(
    { host: 'gitlab', token: 'glpat-xxx', kind: 'pat' },
    GITLAB_PROFILE,
  );
  assert.equal(Object.keys(github).length, 1);
  assert.equal(Object.keys(gitlab).length, 1);
});
