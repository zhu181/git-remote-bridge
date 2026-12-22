// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CURSOR_PREFIX,
  DEFAULT_PAGE_LIMIT,
  HOST_PAGINATION_SPECS,
  MAX_PAGE_LIMIT,
  ValidationError,
  buildNextPage,
  buildNumericPage,
  clampPageLimit,
  decodeNextCursor,
  decodeOffsetCursor,
  decodePageCursor,
  decodePaginationCursor,
  detectNextPage,
  encodeNextCursor,
  encodeOffsetCursor,
  encodePageCursor,
  linkHasNext,
  localOffsetPaginationSpec,
  numericPaginationSpec,
  opaqueNextPaginationSpec,
  resolveNextPageRequest,
  resolveNumericPageRequest,
  resolveOffsetPageRequest,
  sliceLocalPage,
  totalCountFromHeaders,
  validateNextUri,
  type HostId,
} from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const rawCursor = (value: unknown): string =>
  `${CURSOR_PREFIX}${Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')}`;

test('versioned numeric cursors round-trip with the host-bound envelope', () => {
  const cursor = encodePageCursor('gitea', 3, 25);
  assert.ok(cursor.startsWith(CURSOR_PREFIX));
  assert.ok(!cursor.includes('http'));
  const payload = JSON.parse(
    Buffer.from(cursor.slice(CURSOR_PREFIX.length), 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
  assert.deepEqual(payload, { v: 1, host: 'gitea', page: 3, perPage: 25 });
  assert.deepEqual(decodePageCursor(cursor, 'gitea'), {
    mode: 'numeric-page',
    host: 'gitea',
    version: 1,
    page: 3,
    perPage: 25,
  });
  assert.deepEqual(decodePaginationCursor(cursor, 'gitea'), decodePageCursor(cursor, 'gitea'));
});

test('legacy GitHub/GitLab cursors remain accepted, including their hostless historical form', () => {
  for (const host of ['github', 'gitlab'] as const) {
    const withHost = rawCursor({ host, page: 2, perPage: 50 });
    assert.deepEqual(decodePageCursor(withHost, host), {
      mode: 'numeric-page',
      host,
      version: undefined,
      page: 2,
      perPage: 50,
    });
    const withoutHost = rawCursor({ page: 2, perPage: 50 });
    assert.equal(decodePageCursor(withoutHost, host).page, 2);
    assert.equal(decodePageCursor(withoutHost, host).version, undefined);
  }
  assert.equal(encodePageCursor('github', 2, 50).startsWith(CURSOR_PREFIX), true);
});

test('cursors are host-bound and reject foreign, unbound-legacy, and malformed values', () => {
  assert.throws(
    () => decodePageCursor(encodePageCursor('gitea', 2, 10), 'forgejo'),
    ValidationError,
  );
  assert.throws(
    () => decodePageCursor(rawCursor({ host: 'gitlab', page: 2, perPage: 10 }), 'github'),
    ValidationError,
  );
  assert.throws(
    () => decodePageCursor(rawCursor({ host: 'github', page: 2, perPage: 10 }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodePageCursor(rawCursor({ page: 2, perPage: 10 }), 'gitea'),
    (error: unknown) => error instanceof ValidationError && /host binding/.test(error.message),
  );
  assert.throws(
    () =>
      decodeNextCursor(
        encodeNextCursor('bitbucket', 'https://api.bitbucket.org/2.0/next'),
        'gitlab',
      ),
    ValidationError,
  );
  assert.throws(
    () => decodeOffsetCursor(encodeOffsetCursor('gitee', 2, 10), 'gitea'),
    ValidationError,
  );

  const invalid: unknown[] = [
    undefined,
    null,
    42,
    '',
    'not-a-cursor',
    'grb_',
    'grb_***',
    'grb_bm90LWpzb24',
    rawCursor([]),
    rawCursor('text'),
    rawCursor({ v: 2, host: 'gitea', page: 1, perPage: 10 }),
    rawCursor({ v: 1, page: 1, perPage: 10 }),
    rawCursor({ v: 1, host: '', page: 1, perPage: 10 }),
    rawCursor({ v: 1, host: 'gitea', page: 0, perPage: 10 }),
    rawCursor({ v: 1, host: 'gitea', page: 1, perPage: -1 }),
    rawCursor({ v: 1, host: 'gitea', page: 1.5, perPage: 10 }),
    rawCursor({ v: 1, host: 'gitea', page: '1', perPage: 10 }),
    rawCursor({ v: 1, host: 'gitea' }),
    rawCursor({ host: '', page: 1, perPage: 10 }),
    rawCursor({ host: 7, page: 1, perPage: 10 }),
  ];
  for (const cursor of invalid) {
    assert.throws(
      () => decodePageCursor(cursor as string, 'gitea'),
      (error: unknown) =>
        error instanceof ValidationError &&
        typeof (error.details as { fields?: { cursor?: unknown } } | undefined)?.fields?.cursor ===
          'string',
      `cursor ${String(cursor)} should be a ValidationError`,
    );
  }
});

test('cursor modes cannot be mixed and legacy cursors are not offset/next cursors', () => {
  const mixed = rawCursor({
    v: 1,
    host: 'bitbucket',
    offset: 1,
    next: 'https://api.example.test/x',
  });
  assert.throws(() => decodePaginationCursor(mixed, 'bitbucket'), ValidationError);
  assert.throws(
    () => decodePageCursor(rawCursor({ v: 1, host: 'gitea', next: 'x' }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodePageCursor(rawCursor({ v: 1, host: 'gitea', offset: 0 }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodeOffsetCursor(rawCursor({ host: 'gitea', page: 1, perPage: 2 }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodeOffsetCursor(rawCursor({ v: 1, host: 'gitea', offset: -1, limit: 2 }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodeOffsetCursor(rawCursor({ v: 1, host: 'gitea', offset: 0, limit: 0 }), 'gitea'),
    ValidationError,
  );
  assert.throws(
    () => decodeNextCursor(rawCursor({ host: 'bitbucket', page: 1, perPage: 2 }), 'bitbucket'),
    ValidationError,
  );
  assert.throws(
    () => decodeNextCursor(rawCursor({ v: 1, host: 'bitbucket', next: '' }), 'bitbucket'),
    ValidationError,
  );
});

test('offset and opaque-next cursors round-trip inside the versioned envelope', () => {
  const offsetCursor = encodeOffsetCursor('gitee', 0, 30);
  assert.deepEqual(decodeOffsetCursor(offsetCursor, 'gitee'), {
    mode: 'local-offset',
    host: 'gitee',
    version: 1,
    offset: 0,
    limit: 30,
  });
  assert.equal(decodePaginationCursor(offsetCursor, 'gitee').mode, 'local-offset');
  assert.throws(() => encodeOffsetCursor('gitee', -1, 30), ValidationError);
  assert.throws(() => encodeOffsetCursor('gitee', 1, 0), ValidationError);

  const next = 'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2';
  const nextCursor = encodeNextCursor('bitbucket', next);
  assert.ok(!nextCursor.includes('https://'));
  assert.deepEqual(decodeNextCursor(nextCursor, 'bitbucket'), {
    mode: 'opaque-next',
    host: 'bitbucket',
    version: 1,
    next,
  });
  assert.equal(decodePaginationCursor(nextCursor, 'bitbucket').mode, 'opaque-next');
  assert.throws(() => encodeNextCursor('bitbucket', ''), ValidationError);
});

test('next URI validation rejects cross-origin, credentials, fragments, and outside API paths', () => {
  const base = 'https://api.bitbucket.org/2.0';
  const allowed =
    'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2&pagelen=10';
  assert.equal(validateNextUri(allowed, base), allowed);
  assert.equal(
    validateNextUri(
      'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2',
      base,
      '/repositories/acme/repo/pullrequests',
    ),
    'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2',
  );
  assert.equal(
    validateNextUri('https://api.bitbucket.org/2.0', base),
    'https://api.bitbucket.org/2.0',
  );

  const rejected = [
    'http://api.bitbucket.org/2.0/repositories',
    'https://evil.test/2.0/repositories',
    'https://api.bitbucket.org:444/2.0/repositories',
    'https://user:pass@api.bitbucket.org/2.0/repositories',
    'https://user@api.bitbucket.org/2.0/repositories',
    'https://api.bitbucket.org/2.0/repositories#frag',
    'https://api.bitbucket.org/2.1/repositories',
    'https://api.bitbucket.org/2.0evil/repositories',
    'https://api.bitbucket.org/other',
    '/2.0/repositories',
    'not a url',
    'ftp://api.bitbucket.org/2.0/repositories',
  ];
  for (const next of rejected) {
    assert.throws(() => validateNextUri(next, base), ValidationError, next);
  }
  assert.throws(() => validateNextUri(allowed, 'not a base'), ValidationError);
  assert.throws(() => validateNextUri(allowed, 'ftp://api.bitbucket.org/2.0'), ValidationError);
  assert.throws(
    () =>
      validateNextUri(
        'https://api.bitbucket.org/2.0/repositories/acme/other',
        base,
        '/repositories/acme/repo/pullrequests',
      ),
    ValidationError,
  );
});

test('opaque next cursors resolve to a validated same-origin request URI before use', () => {
  const cursor = encodeNextCursor(
    'bitbucket',
    'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2',
  );
  assert.deepEqual(
    resolveNextPageRequest('bitbucket', { cursor, apiBaseUrl: 'https://api.bitbucket.org/2.0' }),
    { url: 'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2' },
  );
  assert.throws(
    () =>
      resolveNextPageRequest('bitbucket', {
        cursor,
        apiBaseUrl: 'https://evil.test/2.0',
      }),
    ValidationError,
  );
  assert.throws(
    () =>
      resolveNextPageRequest('gitlab', {
        cursor,
        apiBaseUrl: 'https://api.bitbucket.org/2.0',
      }),
    ValidationError,
  );
  assert.throws(
    () =>
      resolveNextPageRequest('bitbucket', {
        cursor: encodePageCursor('bitbucket', 2, 10),
        apiBaseUrl: 'https://api.bitbucket.org/2.0',
      }),
    ValidationError,
  );
});

test('numeric page requests default to 30 and clamp to 100 while preserving cursor page size', () => {
  assert.equal(DEFAULT_PAGE_LIMIT, 30);
  assert.equal(MAX_PAGE_LIMIT, 100);
  assert.deepEqual(resolveNumericPageRequest('gitea'), { page: 1, limit: 30 });
  assert.deepEqual(resolveNumericPageRequest('gitea', { limit: 100 }), { page: 1, limit: 100 });
  assert.deepEqual(resolveNumericPageRequest('gitea', { limit: 500 }), { page: 1, limit: 100 });
  assert.deepEqual(resolveNumericPageRequest('gitea', { limit: 10, maxLimit: 20 }), {
    page: 1,
    limit: 10,
  });
  assert.deepEqual(resolveNumericPageRequest('gitea', { defaultLimit: 40, maxLimit: 50 }), {
    page: 1,
    limit: 40,
  });
  assert.deepEqual(
    resolveNumericPageRequest('gitea', { cursor: encodePageCursor('gitea', 4, 25), limit: 5 }),
    { page: 4, limit: 25 },
  );
  assert.deepEqual(
    resolveNumericPageRequest('github', { cursor: rawCursor({ page: 2, perPage: 50 }) }),
    {
      page: 2,
      limit: 50,
    },
  );
  assert.deepEqual(
    resolveNumericPageRequest('gitea', { cursor: encodePageCursor('gitea', 2, 80), maxLimit: 25 }),
    { page: 2, limit: 25 },
  );
  assert.throws(() => resolveNumericPageRequest('gitea', { limit: 0 }), ValidationError);
  assert.throws(() => resolveNumericPageRequest('gitea', { limit: 1.5 }), ValidationError);
  assert.throws(() => clampPageLimit(0), ValidationError);
  assert.equal(clampPageLimit(150), 100);
  assert.equal(clampPageLimit(15, 10), 10);
  assert.throws(() => numericPaginationSpec('gitea', { defaultLimit: 0 }), ValidationError);
  assert.throws(() => numericPaginationSpec('gitea', { maxLimit: 0 }), ValidationError);
  const small = numericPaginationSpec('gitea', { defaultLimit: 50, maxLimit: 20 });
  assert.equal(small.defaultLimit, 20);
});

test('page limit validation rejects invalid limits', () => {
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => resolveNumericPageRequest('gitee', { limit }), ValidationError);
  }
  for (const limit of [0, -1, 1.5]) {
    assert.throws(() => clampPageLimit(limit), ValidationError);
  }
});

test('adapter pagination specs declare the documented per-host modes and parameters', () => {
  const expected: Record<HostId, { mode: string; limitParam: string }> = {
    github: { mode: 'numeric-page', limitParam: 'per_page' },
    gitlab: { mode: 'numeric-page', limitParam: 'per_page' },
    gitea: { mode: 'numeric-page', limitParam: 'limit' },
    forgejo: { mode: 'numeric-page', limitParam: 'limit' },
    bitbucket: { mode: 'opaque-next', limitParam: 'pagelen' },
    gitee: { mode: 'numeric-page', limitParam: 'per_page' },
    gitcode: { mode: 'numeric-page', limitParam: 'per_page' },
    cnb: { mode: 'numeric-page', limitParam: 'page_size' },
  };
  for (const host of Object.keys(expected) as HostId[]) {
    const spec = HOST_PAGINATION_SPECS[host];
    assert.equal(spec.host, host);
    assert.equal(spec.mode, expected[host].mode);
    assert.equal(spec.limitParam, expected[host].limitParam);
    assert.equal(spec.defaultLimit, 30);
    assert.equal(spec.maxLimit, 100);
  }
  assert.equal(HOST_PAGINATION_SPECS.bitbucket.linkFirst, false);
  assert.equal(HOST_PAGINATION_SPECS.bitbucket.fullPageFallback, false);
  assert.equal(HOST_PAGINATION_SPECS.cnb.linkFirst, true);
  assert.equal(HOST_PAGINATION_SPECS.cnb.totalFallback, false);
  assert.equal(HOST_PAGINATION_SPECS.gitea.linkFirst, true);
  assert.equal(HOST_PAGINATION_SPECS.gitea.totalFallback, true);
  assert.equal(opaqueNextPaginationSpec('bitbucket').totalFallback, false);
  assert.equal(localOffsetPaginationSpec('gitea').mode, 'local-offset');
  assert.equal(localOffsetPaginationSpec('gitea').linkFirst, false);
});

test('Link parsing recognizes next relations and ignores other relations', () => {
  assert.equal(linkHasNext('<https://example.test/?page=2>; rel="next"'), true);
  assert.equal(linkHasNext('<https://example.test/?page=2>; rel=next'), true);
  assert.equal(linkHasNext("<https://example.test/?page=2>; rel='prev next'"), true);
  assert.equal(
    linkHasNext(
      '<https://example.test/?page=1>; rel="prev", <https://example.test/?page=3>; rel="next"',
    ),
    true,
  );
  assert.equal(linkHasNext('<https://example.test/?page=1>; rel="prev"'), false);
  assert.equal(linkHasNext('<https://example.test/?page=1>; rel="next-page"'), false);
  assert.equal(linkHasNext(''), false);
  assert.equal(linkHasNext(undefined), false);
});

test('total count extraction accepts reliable headers case-insensitively', () => {
  assert.equal(totalCountFromHeaders({ 'x-total-count': '42' }), 42);
  assert.equal(totalCountFromHeaders({ 'X-Total': ' 7 ' }), 7);
  assert.equal(totalCountFromHeaders({ 'total-count': '9' }), 9);
  assert.equal(totalCountFromHeaders({ total: '0' }), 0);
  assert.equal(totalCountFromHeaders({ 'content-range': 'items 1-10/35' }), 35);
  assert.equal(totalCountFromHeaders({ 'content-range': 'issues 1-10/*' }), undefined);
  assert.equal(totalCountFromHeaders({ 'x-total-count': '-1', 'x-total': '5' }), 5);
  assert.equal(totalCountFromHeaders({ 'x-total-count': 'five' }), undefined);
  assert.equal(totalCountFromHeaders(undefined), undefined);
});

test('page detection follows Link first, then total headers, then the full-page heuristic', () => {
  assert.deepEqual(
    detectNextPage({
      page: 1,
      perPage: 10,
      itemCount: 2,
      headers: { link: '<https://example.test/?page=2>; rel="next"', 'x-total-count': '100' },
    }),
    { hasNext: true, strategy: 'link', nextPage: 2 },
  );
  assert.deepEqual(
    detectNextPage({
      page: 1,
      perPage: 10,
      itemCount: 10,
      linkHeader: '<https://example.test/?page=1>; rel="prev"',
      headers: { 'x-total-count': '100' },
    }),
    { hasNext: false, strategy: 'link' },
  );
  assert.deepEqual(
    detectNextPage({ page: 1, perPage: 10, itemCount: 3, headers: { 'x-total-count': '42' } }),
    { hasNext: true, strategy: 'total', nextPage: 2 },
  );
  assert.deepEqual(
    detectNextPage({ page: 4, perPage: 10, itemCount: 2, headers: { 'x-total-count': '40' } }),
    { hasNext: false, strategy: 'total' },
  );
  assert.deepEqual(
    detectNextPage({
      page: 1,
      perPage: 10,
      itemCount: 3,
      totalCount: 20,
      headers: { 'x-total-count': '4' },
    }),
    { hasNext: true, strategy: 'total', nextPage: 2 },
  );
  assert.deepEqual(detectNextPage({ page: 1, perPage: 10, itemCount: 10 }), {
    hasNext: true,
    strategy: 'full-page',
    nextPage: 2,
  });
  assert.deepEqual(detectNextPage({ page: 1, perPage: 10, itemCount: 9 }), {
    hasNext: false,
    strategy: 'full-page',
  });
  assert.deepEqual(detectNextPage({ page: 1, perPage: 10, itemCount: 12 }), {
    hasNext: true,
    strategy: 'full-page',
    nextPage: 2,
  });
  assert.deepEqual(
    detectNextPage({ page: 1, perPage: 10, itemCount: 15, headers: { 'x-total-count': '0' } }),
    {
      hasNext: false,
      strategy: 'total',
    },
  );
});

test('an empty page always terminates without a cursor, even when a Link header is present', () => {
  for (const host of ['gitee', 'gitcode', 'cnb'] as const) {
    const page = buildNumericPage(host, [], {
      page: 2,
      perPage: 10,
      linkHeader: '<https://example.test/?page=3>; rel="next"',
    });
    assert.deepEqual(page, { items: [] });
  }
  assert.deepEqual(
    detectNextPage({ page: 2, perPage: 10, itemCount: 0, headers: { link: '<x>; rel="next"' } }),
    { hasNext: false, strategy: 'empty-page' },
  );
  assert.deepEqual(
    detectNextPage({ page: 1, perPage: 10, itemCount: 0, headers: { 'x-total-count': '100' } }),
    {
      hasNext: false,
      strategy: 'empty-page',
    },
  );
});

test('page detection rejects invalid pagination state inputs', () => {
  assert.throws(() => detectNextPage({ page: 0, perPage: 10, itemCount: 1 }), ValidationError);
  assert.throws(() => detectNextPage({ page: 1, perPage: 0, itemCount: 1 }), ValidationError);
  assert.throws(() => detectNextPage({ page: 1.5, perPage: 10, itemCount: 1 }), ValidationError);
  assert.throws(() => detectNextPage({ page: 1, perPage: 10, itemCount: -1 }), ValidationError);
  assert.throws(() => detectNextPage({ page: 1, perPage: 10, itemCount: 1.5 }), ValidationError);
});

test('numeric page builder attaches a host-bound cursor only when another page exists', () => {
  const hasNext = buildNumericPage('gitea', [1, 2], { page: 1, perPage: 2 });
  assert.deepEqual(hasNext.items, [1, 2]);
  assert.ok(hasNext.cursor);
  assert.deepEqual(decodePageCursor(hasNext.cursor, 'gitea'), {
    mode: 'numeric-page',
    host: 'gitea',
    version: 1,
    page: 2,
    perPage: 2,
  });
  assert.deepEqual(buildNumericPage('gitea', [1], { page: 1, perPage: 2 }), { items: [1] });
  assert.deepEqual(
    buildNumericPage('gitea', [1, 2], { page: 3, perPage: 2, headers: { 'x-total-count': '6' } }),
    {
      items: [1, 2],
    },
  );
});

test('opaque next page builder wraps the next URI rather than exposing it as the cursor', () => {
  const next = 'https://api.bitbucket.org/2.0/repositories/acme/repo/pullrequests?page=2';
  const page = buildNextPage('bitbucket', ['pr'], next);
  assert.deepEqual(page.items, ['pr']);
  assert.ok(page.cursor);
  assert.notEqual(page.cursor, next);
  assert.ok(!page.cursor.includes(next));
  assert.equal(decodeNextCursor(page.cursor, 'bitbucket').next, next);
  assert.deepEqual(buildNextPage('bitbucket', ['pr'], undefined), { items: ['pr'] });
  assert.deepEqual(buildNextPage('bitbucket', ['pr'], ''), { items: ['pr'] });
});

test('local slicing paginates an unpaginated list with offset cursors', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(sliceLocalPage('gitee', items), { items, offset: 0, limit: 30, total: 5 });
  const first = sliceLocalPage('gitea', items, { limit: 2 });
  assert.deepEqual(first.items, ['a', 'b']);
  assert.equal(first.offset, 0);
  assert.equal(first.limit, 2);
  assert.equal(first.total, 5);
  assert.ok(first.cursor);
  const offset = decodeOffsetCursor(first.cursor, 'gitea');
  assert.equal(offset.offset, 2);
  assert.equal(offset.limit, 2);

  const second = sliceLocalPage('gitea', items, { cursor: first.cursor });
  assert.deepEqual(second.items, ['c', 'd']);
  assert.ok(second.cursor);
  const third = sliceLocalPage('gitea', items, { cursor: second.cursor });
  assert.deepEqual(third.items, ['e']);
  assert.equal(third.cursor, undefined);

  const empty = sliceLocalPage('gitea', items, { cursor: encodeOffsetCursor('gitea', 5, 2) });
  assert.deepEqual(empty.items, []);
  assert.equal(empty.cursor, undefined);
  assert.deepEqual(sliceLocalPage('gitea', []), { items: [], offset: 0, limit: 30, total: 0 });
  assert.throws(
    () => sliceLocalPage('gitea', items, { cursor: encodeOffsetCursor('gitee', 2, 2) }),
    ValidationError,
  );
  assert.throws(() => resolveOffsetPageRequest('gitea', { limit: 0 }), ValidationError);
});

test('offset requests clamp limits and honor a cursor offset', () => {
  assert.deepEqual(resolveOffsetPageRequest('gitee'), { offset: 0, limit: 30 });
  assert.deepEqual(resolveOffsetPageRequest('gitee', { limit: 500 }), { offset: 0, limit: 100 });
  assert.deepEqual(
    resolveOffsetPageRequest('gitee', { cursor: encodeOffsetCursor('gitee', 8, 12) }),
    {
      offset: 8,
      limit: 12,
    },
  );
  assert.deepEqual(
    resolveOffsetPageRequest('gitee', { cursor: encodeOffsetCursor('gitee', 8, 12), limit: 4 }),
    { offset: 8, limit: 4 },
  );
});
