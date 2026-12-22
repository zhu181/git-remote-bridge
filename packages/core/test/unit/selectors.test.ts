// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  NUMERIC_ISSUE_NUMBER_HOSTS,
  ValidationError,
  hostRequiresNumericIssueNumber,
  normalizeIssueNumber,
  numericIssueNumber,
  type HostId,
  type IssueNumber,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildHarnessWithExchanges, buildScenarioChain, REPOSITORY } from '../support/harness.js';

test('issue-selector host classification matches the widened-selector spec', () => {
  assert.deepEqual([...NUMERIC_ISSUE_NUMBER_HOSTS].sort(), [
    'bitbucket',
    'forgejo',
    'gitea',
    'github',
    'gitlab',
  ]);
  assert.equal(hostRequiresNumericIssueNumber('github'), true);
  assert.equal(hostRequiresNumericIssueNumber('gitlab'), true);
  assert.equal(hostRequiresNumericIssueNumber('gitea'), true);
  assert.equal(hostRequiresNumericIssueNumber('forgejo'), true);
  assert.equal(hostRequiresNumericIssueNumber('bitbucket'), true);
  assert.equal(hostRequiresNumericIssueNumber('gitee'), false);
  assert.equal(hostRequiresNumericIssueNumber('gitcode'), false);
  assert.equal(hostRequiresNumericIssueNumber('cnb'), false);
});

test('numeric hosts accept numbers and numeric strings and reject everything else', () => {
  for (const host of NUMERIC_ISSUE_NUMBER_HOSTS) {
    assert.equal(normalizeIssueNumber(host, 42), 42);
    assert.equal(normalizeIssueNumber(host, '0042'), 42);
    assert.equal(normalizeIssueNumber(host, '9007199254740991'), 9007199254740991);
    assert.equal(numericIssueNumber(host, '42'), 42);
    for (const invalid of [
      'ISSUE-42',
      '42a',
      '42.0',
      ' 42',
      '-1',
      '0',
      '0x10',
      '9007199254740992',
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ] as IssueNumber[]) {
      assert.throws(
        () => normalizeIssueNumber(host, invalid),
        (error: unknown) =>
          error instanceof ValidationError &&
          error.details?.fields?.number === 'must be a positive integer',
        `${host}:${String(invalid)}`,
      );
    }
  }
});

test('string-number hosts preserve host-native issue selectors exactly', () => {
  for (const host of ['gitee', 'gitcode', 'cnb'] as HostId[]) {
    assert.equal(normalizeIssueNumber(host, 42), 42);
    assert.equal(normalizeIssueNumber(host, 'ISSUE-42'), 'ISSUE-42');
    assert.equal(normalizeIssueNumber(host, '0042'), '0042');
    assert.equal(normalizeIssueNumber(host, 'I-08a9'), 'I-08a9');
    assert.equal(normalizeIssueNumber(host, 0), 0);
  }
});

test('numeric-string selectors are accepted by the GitHub and GitLab providers', async () => {
  for (const host of ['github', 'gitlab'] as const) {
    const { provider, calls } = buildScenarioChain(host, ['issue.get.ok']);
    const issue = await provider.issues.get(REPOSITORY, '42');
    assert.ok(calls.length >= 1);
    assert.equal(issue.number, 42);
  }
});

test('GitHub and GitLab reject non-numeric issue selectors client-side with zero transport calls', async () => {
  for (const host of ['github', 'gitlab'] as const) {
    const { provider, calls } = buildHarnessWithExchanges(host, []);
    const reject = async (call: () => Promise<unknown>): Promise<void> => {
      let thrown: unknown;
      try {
        await call();
      } catch (error) {
        thrown = error;
      }
      assert.ok(
        thrown instanceof ValidationError,
        `expected ValidationError, got ${String(thrown)}`,
      );
    };
    await reject(() => provider.issues.get(REPOSITORY, 'ISSUE-42'));
    await reject(() => provider.issues.update(REPOSITORY, 'ISSUE-42', { title: 'x' }));
    await reject(() => provider.issues.close(REPOSITORY, 'ISSUE-42'));
    await reject(() => provider.issues.reopen(REPOSITORY, 'ISSUE-42'));
    await reject(() => provider.issues.setLabels(REPOSITORY, 'ISSUE-42', []));
    await reject(() => provider.issues.setAssignees(REPOSITORY, 'ISSUE-42', []));
    await reject(() => provider.issues.setMilestone(REPOSITORY, 'ISSUE-42', null));
    await reject(() => provider.comments.list(REPOSITORY, { kind: 'issue', number: 'ISSUE-42' }));
    await reject(() =>
      provider.comments.create(REPOSITORY, { kind: 'issue', number: 'ISSUE-42' }, { body: 'hi' }),
    );
    if (host === 'github') {
      await reject(() => provider.issues.lock(REPOSITORY, 'ISSUE-42', true));
      await reject(() => provider.issues.transfer(REPOSITORY, 'ISSUE-42', 'octo-org/demo-project'));
    }
    if (host === 'gitlab') {
      // Unsupported selectors still fail before any request (capability error), not over HTTP.
      await assert.rejects(provider.issues.lock(REPOSITORY, 'ISSUE-42', true));
      await assert.rejects(
        provider.issues.transfer(REPOSITORY, 'ISSUE-42', 'octo-org/demo-project'),
      );
    }
    assert.equal(calls.length, 0, `${host} issued transport calls for invalid selectors`);
  }
});
