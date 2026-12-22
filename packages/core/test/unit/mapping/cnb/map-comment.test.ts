import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { cnbRepoRef, mapComment, type CnbCommentDto } from '../../../../src/mapping/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../../../src/adapters/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { RawEnvelope } from '../../../../src/model/index.js';
import { REPOSITORY } from '../../../support/harness.js';
import { buildMappingHarness, issueNumberFor } from '../../../support/mapping.js';

const repo = cnbRepoRef(REPOSITORY, 'https://cnb.example.invalid/octo-org/demo-project');

describe('CNB comment mapping (pure DTOs)', () => {
  it('maps an issue comment DTO to the canonical model', () => {
    const dto: CnbCommentDto = {
      id: '7001',
      body: 'Canonical issue comment',
      author: { username: 'octo-user', nickname: 'Octo User' },
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-21T10:00:00Z',
    };
    const comment = mapComment(dto, {
      repo,
      parent: { kind: 'issue', number: 42 },
    });
    assert.equal(comment.id, '7001');
    assert.equal(comment.uid, `${REPOSITORY}#42/comments/7001`);
    assert.equal(comment.host, 'cnb');
    assert.equal(comment.repo, repo);
    assert.deepEqual(comment.parent, {
      kind: 'issue',
      number: 42,
      uid: `${REPOSITORY}#42`,
    });
    assert.equal(comment.author.login, 'octo-user');
    assert.equal(comment.body, 'Canonical issue comment');
    assert.equal(comment.createdAt, '2026-11-20T10:00:00Z');
    assert.equal(comment.updatedAt, '2026-11-21T10:00:00Z');
    assert.equal(comment.url, null);
    assert.equal(comment.isSystem, false);
    assert.equal(comment.isInternal, false);
    assert.equal(comment.inReplyToId, null);
  });

  it('maps flattened PR comments and derives the parent from the route', () => {
    const comment = mapComment(
      { id: 7002, body: 'PR comment' },
      { repo, parent: { kind: 'pull_request', number: 41 } },
    );
    assert.equal(comment.parent.kind, 'pull_request');
    assert.equal(comment.parent.number, 41);
    assert.equal(comment.parent.uid, `${REPOSITORY}#41`);
    assert.equal(comment.createdAt, '');
    assert.equal(comment.updatedAt, '');
    assert.equal(comment.author.login, '');
    assert.equal(comment.url, null);
  });

  it('handles missing body/id and attaches raw only when provided', () => {
    const payload = { id: '7003', body: null, work_mode: true };
    const raw: RawEnvelope = {
      host: 'cnb',
      source: 'cnb.rest',
      payload,
      fetchedAt: '2026-12-18T12:00:00Z',
    };
    const comment = mapComment(
      { id: '7003', body: null, created_at: '2026-11-20T10:00:00Z' },
      { repo, parent: { kind: 'issue', number: '42' }, raw },
    );
    assert.equal(comment.id, '7003');
    assert.equal(comment.body, '');
    assert.equal(comment.createdAt, '2026-11-20T10:00:00Z');
    assert.equal(comment.updatedAt, '2026-11-20T10:00:00Z');
    assert.equal(comment.raw?.source, 'cnb.rest');
    assert.ok(comment.raw);
    assert.equal((comment.raw.payload as Record<string, unknown>).work_mode, true);

    const empty = mapComment({}, { repo, parent: { kind: 'issue', number: 42 } });
    assert.equal(empty.id, '');
    assert.equal(empty.uid, `${REPOSITORY}#42/comments/`);
  });
});

describe('CNB comment mapping through the adapter', () => {
  it('maps issue comments from the issue comments route with cached actor resolution', async () => {
    const number = issueNumberFor('cnb', 42);
    const harness = buildMappingHarness('cnb', [
      {
        path: `/${REPOSITORY}/-/issues/42/comments`,
        query: { page: '1', page_size: '30' },
        body: [
          {
            id: '7001',
            body: 'First comment',
            author: { username: 'octo-user' },
            created_at: '2026-11-20T10:00:00Z',
            updated_at: '2026-11-20T10:00:00Z',
          },
        ],
      },
    ]);
    const page = await harness.provider.comments.list(REPOSITORY, {
      kind: 'issue',
      number,
    });
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0]?.id, '7001');
    assert.equal(page.items[0]?.parent.number, 42);
    assert.equal(page.items[0]?.author.login, 'octo-user');
    assert.equal(page.cursor, undefined);
    assert.deepEqual(
      harness.calls.map((call) => `${call.method} ${call.path}`),
      [`GET /${REPOSITORY}/-/issues/42/comments`],
    );
  });
});
