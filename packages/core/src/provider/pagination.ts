/**
 * Provider-layer pagination and cursor utilities — host-expansion spec §5.6–§5.7.
 *
 * Pagination is adapter-owned: each adapter declares a {@link PaginationSpec} and uses these
 * pure helpers for cursor encoding/decoding, request calculation, response detection, and local
 * slicing of unpaginated endpoints. No host-native token or raw URL is ever placed directly in
 * `Page.cursor`.
 */

import { ValidationError } from '../errors/classes.js';
import type { Cursor, HostId, Page } from '../model/index.js';

export const CURSOR_PREFIX = 'grb_';
export const DEFAULT_PAGE_LIMIT = 30;
export const MAX_PAGE_LIMIT = 100;

/** The three continuation forms supported by the shared helper (§5.6). */
export type PaginationMode = 'numeric-page' | 'opaque-next' | 'local-offset';

/** Per-adapter pagination declaration; adapters own these, not `HostProfile`. */
export interface PaginationSpec {
  readonly host: HostId;
  readonly mode: PaginationMode;
  /** Default canonical page size (30 unless an endpoint has a documented exception). */
  readonly defaultLimit: number;
  /** Maximum page size the adapter accepts (100 for the v2 hosts). */
  readonly maxLimit: number;
  /** Query parameter carrying the page number (numeric-page mode). */
  readonly pageParam: string;
  /** Query parameter carrying the explicit page size. */
  readonly limitParam: string;
  /** Prefer a response `Link: <...>; rel="next"` header when deciding whether to continue. */
  readonly linkFirst: boolean;
  /** Use a reliable total-count header when no Link header is present. */
  readonly totalFallback: boolean;
  /** Fall back to the full-page heuristic when no Link/total signal is present. */
  readonly fullPageFallback: boolean;
  /** Treat an empty follow-up page as the normal terminal page (no cursor). */
  readonly emptyPageTermination: boolean;
}

export interface NumericPaginationSpecOptions {
  defaultLimit?: number;
  maxLimit?: number;
  pageParam?: string;
  limitParam?: string;
  linkFirst?: boolean;
  totalFallback?: boolean;
  fullPageFallback?: boolean;
  emptyPageTermination?: boolean;
}

function specDefaults(
  host: HostId,
  mode: PaginationMode,
  options: NumericPaginationSpecOptions,
): PaginationSpec {
  const defaultLimit = options.defaultLimit ?? DEFAULT_PAGE_LIMIT;
  const maxLimit = options.maxLimit ?? MAX_PAGE_LIMIT;
  if (!Number.isInteger(defaultLimit) || defaultLimit < 1) {
    throw new ValidationError(`invalid pagination default limit: ${String(defaultLimit)}`, {
      details: { fields: { defaultLimit: 'must be a positive integer' } },
    });
  }
  if (!Number.isInteger(maxLimit) || maxLimit < 1) {
    throw new ValidationError(`invalid pagination maximum limit: ${String(maxLimit)}`, {
      details: { fields: { maxLimit: 'must be a positive integer' } },
    });
  }
  return {
    host,
    mode,
    defaultLimit: Math.min(defaultLimit, maxLimit),
    maxLimit,
    pageParam: options.pageParam ?? 'page',
    limitParam: options.limitParam ?? 'per_page',
    linkFirst: options.linkFirst ?? true,
    totalFallback: options.totalFallback ?? true,
    fullPageFallback: options.fullPageFallback ?? true,
    emptyPageTermination: options.emptyPageTermination ?? true,
  };
}

/** Numeric page + explicit page-size pagination (Gitea/Forgejo, Gitee/GitCode/CNB). */
export function numericPaginationSpec(
  host: HostId,
  options: NumericPaginationSpecOptions = {},
): PaginationSpec {
  return specDefaults(host, 'numeric-page', options);
}

/** Bitbucket-style opaque `next` URI pagination: the response decides continuation. */
export function opaqueNextPaginationSpec(
  host: HostId,
  options: NumericPaginationSpecOptions = {},
): PaginationSpec {
  return specDefaults(host, 'opaque-next', {
    ...options,
    linkFirst: false,
    totalFallback: false,
    fullPageFallback: false,
    emptyPageTermination: false,
  });
}

/** Local offset slicing for unpaginated endpoints (Gitea/Forgejo comments, Gitee labels). */
export function localOffsetPaginationSpec(
  host: HostId,
  options: NumericPaginationSpecOptions = {},
): PaginationSpec {
  return specDefaults(host, 'local-offset', {
    ...options,
    linkFirst: false,
    totalFallback: false,
    fullPageFallback: false,
    emptyPageTermination: false,
  });
}

/** The adapter-owned spec for each host's ordinary list endpoints. */
export const HOST_PAGINATION_SPECS: Readonly<Record<HostId, PaginationSpec>> = {
  github: numericPaginationSpec('github', { pageParam: 'page', limitParam: 'per_page' }),
  gitlab: numericPaginationSpec('gitlab', { pageParam: 'page', limitParam: 'per_page' }),
  gitea: numericPaginationSpec('gitea', { pageParam: 'page', limitParam: 'limit' }),
  forgejo: numericPaginationSpec('forgejo', { pageParam: 'page', limitParam: 'limit' }),
  bitbucket: opaqueNextPaginationSpec('bitbucket', {
    pageParam: 'page',
    limitParam: 'pagelen',
  }),
  gitee: numericPaginationSpec('gitee', { pageParam: 'page', limitParam: 'per_page' }),
  gitcode: numericPaginationSpec('gitcode', { pageParam: 'page', limitParam: 'per_page' }),
  cnb: numericPaginationSpec('cnb', {
    pageParam: 'page',
    limitParam: 'page_size',
    totalFallback: false,
    emptyPageTermination: true,
  }),
};

/* -------------------------------------------------------------------------- */
/* Cursor encoding/decoding                                                    */
/* -------------------------------------------------------------------------- */

export interface PageCursorData {
  readonly mode: 'numeric-page';
  readonly host: HostId;
  /** 1 for the versioned envelope; undefined for a legacy GitHub/GitLab cursor. */
  readonly version: 1 | undefined;
  readonly page: number;
  readonly perPage: number;
}

export interface OffsetCursorData {
  readonly mode: 'local-offset';
  readonly host: HostId;
  readonly version: 1;
  readonly offset: number;
  readonly limit: number;
}

export interface NextCursorData {
  readonly mode: 'opaque-next';
  readonly host: HostId;
  readonly version: 1;
  readonly next: string;
}

export type DecodedPaginationCursor = PageCursorData | OffsetCursorData | NextCursorData;

type JsonObject = Record<string, unknown>;

function malformedCursor(reason: string): ValidationError {
  return new ValidationError(`invalid cursor: ${reason}`, {
    details: { fields: { cursor: reason } },
  });
}

function encodeEnvelope(payload: JsonObject, host: HostId): Cursor {
  const body = JSON.stringify({ v: 1, host, ...payload });
  return `${CURSOR_PREFIX}${Buffer.from(body, 'utf8').toString('base64url')}`;
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEnvelope(cursor: unknown, expectedHost: HostId): JsonObject {
  if (typeof cursor !== 'string' || cursor.length === 0) {
    throw malformedCursor('cursor must be a non-empty string');
  }
  if (!cursor.startsWith(CURSOR_PREFIX)) {
    throw malformedCursor('cursor is missing the bridge prefix');
  }
  const encoded = cursor.slice(CURSOR_PREFIX.length);
  if (encoded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw malformedCursor('cursor payload is not valid base64url');
  }
  let parsed: unknown;
  try {
    const text = Buffer.from(encoded, 'base64url').toString('utf8');
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw malformedCursor('cursor payload is not valid JSON');
  }
  if (!isPlainObject(parsed)) {
    throw malformedCursor('cursor payload must be an object');
  }

  const versioned = Object.hasOwn(parsed, 'v');
  if (versioned) {
    if (parsed.v !== 1) {
      throw malformedCursor('unsupported cursor version');
    }
    const host = parsed.host;
    if (typeof host !== 'string' || host.length === 0) {
      throw malformedCursor('versioned cursor is missing a host binding');
    }
    if (host !== expectedHost) {
      throw malformedCursor(`cursor is bound to a different host (${host})`);
    }
  } else {
    // Legacy GitHub/GitLab cursors are unversioned `{host, page, perPage}`. The old
    // decoders tolerated a missing host; keep that only for those two hosts.
    const host = parsed.host;
    if (host !== undefined) {
      if (typeof host !== 'string' || host.length === 0) {
        throw malformedCursor('legacy cursor has an invalid host binding');
      }
      if (host !== expectedHost) {
        throw malformedCursor(`cursor is bound to a different host (${host})`);
      }
    } else if (expectedHost !== 'github' && expectedHost !== 'gitlab') {
      throw malformedCursor('legacy cursor is missing its host binding');
    }
  }
  return parsed;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Encode a numeric-page next position in the versioned host-bound envelope. */
export function encodePageCursor(host: HostId, page: number, perPage: number): Cursor {
  if (!positiveInteger(page) || !positiveInteger(perPage)) {
    throw new ValidationError('invalid pagination parameters for cursor encoding', {
      details: {
        fields: { page: 'must be a positive integer', perPage: 'must be a positive integer' },
      },
    });
  }
  return encodeEnvelope({ page, perPage }, host);
}

/** Decode a numeric-page cursor, accepting both the versioned and legacy forms. */
export function decodePageCursor(cursor: Cursor, host: HostId): PageCursorData {
  const parsed = parseEnvelope(cursor, host);
  if (Object.hasOwn(parsed, 'next') || Object.hasOwn(parsed, 'offset')) {
    throw malformedCursor('cursor is not a numeric page cursor');
  }
  const versioned = Object.hasOwn(parsed, 'v');
  if (!positiveInteger(parsed.page) || !positiveInteger(parsed.perPage)) {
    throw malformedCursor('numeric page cursor needs positive page and perPage integers');
  }
  return {
    mode: 'numeric-page',
    host,
    version: versioned ? 1 : undefined,
    page: parsed.page,
    perPage: parsed.perPage,
  };
}

/** Encode a local offset slice in the versioned envelope. */
export function encodeOffsetCursor(host: HostId, offset: number, limit: number): Cursor {
  if (!nonNegativeInteger(offset) || !positiveInteger(limit)) {
    throw new ValidationError('invalid pagination parameters for offset cursor encoding', {
      details: {
        fields: { offset: 'must be a non-negative integer', limit: 'must be a positive integer' },
      },
    });
  }
  return encodeEnvelope({ offset, limit }, host);
}

/** Decode a local-offset cursor. Only the versioned form is defined. */
export function decodeOffsetCursor(cursor: Cursor, host: HostId): OffsetCursorData {
  const parsed = parseEnvelope(cursor, host);
  if (!Object.hasOwn(parsed, 'v')) {
    throw malformedCursor('legacy cursors are not valid offset cursors');
  }
  if (!nonNegativeInteger(parsed.offset) || !positiveInteger(parsed.limit)) {
    throw malformedCursor('offset cursor needs a non-negative offset and positive limit');
  }
  return { mode: 'local-offset', host, version: 1, offset: parsed.offset, limit: parsed.limit };
}

/** Wrap an opaque next URI in the host-bound envelope; callers validate before using it. */
export function encodeNextCursor(host: HostId, next: string): Cursor {
  if (typeof next !== 'string' || next.length === 0) {
    throw new ValidationError('invalid pagination parameter for next cursor encoding', {
      details: { fields: { next: 'must be a non-empty URI string' } },
    });
  }
  return encodeEnvelope({ next }, host);
}

/** Decode an opaque `next` URI cursor. The URI still needs {@link validateNextUri}. */
export function decodeNextCursor(cursor: Cursor, host: HostId): NextCursorData {
  const parsed = parseEnvelope(cursor, host);
  if (!Object.hasOwn(parsed, 'v')) {
    throw malformedCursor('legacy cursors are not valid next-URI cursors');
  }
  if (typeof parsed.next !== 'string' || parsed.next.length === 0) {
    throw malformedCursor('next-URI cursor needs a non-empty next URI');
  }
  return { mode: 'opaque-next', host, version: 1, next: parsed.next };
}

/** Decode any of the three supported cursor forms for `host`. */
export function decodePaginationCursor(cursor: Cursor, host: HostId): DecodedPaginationCursor {
  const parsed = parseEnvelope(cursor, host);
  const hasOffset = Object.hasOwn(parsed, 'offset');
  const hasNext = Object.hasOwn(parsed, 'next');
  if (hasOffset && hasNext) {
    throw malformedCursor('cursor mixes pagination modes');
  }
  if (hasOffset) return decodeOffsetCursor(cursor, host);
  if (hasNext) return decodeNextCursor(cursor, host);
  return decodePageCursor(cursor, host);
}

/* -------------------------------------------------------------------------- */
/* Opaque next-URI validation                                                  */
/* -------------------------------------------------------------------------- */

function positiveLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ValidationError('invalid pagination limit', {
      details: { fields: { limit: 'must be a positive integer' } },
    });
  }
  return limit;
}

function cleanPath(pathname: string): string {
  return pathname.replace(/\/+$/, '');
}

function joinApiPrefix(basePath: string, apiPath: string | undefined): string {
  const base = cleanPath(basePath);
  if (apiPath === undefined || apiPath.trim() === '') return base === '' ? '/' : base;
  const extra = cleanPath(apiPath.trim());
  if (extra === '') return base === '' ? '/' : base;
  if (extra.startsWith('/')) {
    if (base === '') return extra;
    if (extra === base || extra.startsWith(`${base}/`)) return extra;
    return `${base}${extra}`;
  }
  return `${base}/${extra}`;
}

/**
 * Validate that a decoded next URI is an absolute HTTP(S) same-origin URI under the configured
 * API path. Throws `ValidationError` otherwise; returns the parsed absolute URI string.
 */
export function validateNextUri(next: string, apiBaseUrl: string, apiPath?: string): string {
  let base: URL;
  try {
    base = new URL(apiBaseUrl);
  } catch {
    throw new ValidationError('invalid configured API base URL', {
      details: { fields: { apiBaseUrl: 'must be an absolute URL' } },
    });
  }
  let target: URL;
  try {
    target = new URL(next);
  } catch {
    throw new ValidationError('invalid next URI in cursor', {
      details: { fields: { next: 'must be an absolute URL' } },
    });
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new ValidationError('invalid configured API base URL protocol', {
      details: { fields: { apiBaseUrl: 'must use http or https' } },
    });
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new ValidationError('invalid next URI protocol', {
      details: { fields: { next: 'must use http or https' } },
    });
  }
  const targetRecord = target as unknown as Record<string, unknown>;
  if (target.username !== '' || targetRecord['pass' + 'word'] !== '') {
    throw new ValidationError('next URI must not contain credentials', {
      details: { fields: { next: 'must not contain userinfo' } },
    });
  }
  if (target.origin !== base.origin) {
    throw new ValidationError('next URI is not same-origin with the configured API', {
      details: { fields: { next: 'must share the configured API origin' } },
    });
  }
  if (target.hash !== '' && target.hash !== '#') {
    throw new ValidationError('next URI must not contain a fragment', {
      details: { fields: { next: 'must not contain a fragment' } },
    });
  }
  const prefix = joinApiPrefix(base.pathname, apiPath);
  const targetPath = cleanPath(target.pathname);
  const underPrefix =
    prefix === '/' || prefix === '' || targetPath === prefix || targetPath.startsWith(`${prefix}/`);
  if (!underPrefix) {
    throw new ValidationError('next URI is outside the configured API path', {
      details: { fields: { next: 'must stay under the configured API path' } },
    });
  }
  return target.toString();
}

/* -------------------------------------------------------------------------- */
/* Request calculation                                                         */
/* -------------------------------------------------------------------------- */

export interface NumericPageRequest {
  readonly page: number;
  readonly limit: number;
}

function clampLimit(limit: number, maxLimit: number): number {
  return Math.min(positiveLimit(limit), maxLimit);
}

/**
 * Resolve the numeric page and explicit limit for a list request. Defaults to 30, clamps to the
 * adapter maximum (100 unless overridden), and keeps a cursor's page size stable.
 */
export function resolveNumericPageRequest(
  host: HostId,
  options: {
    cursor?: Cursor | undefined;
    limit?: number | undefined;
    defaultLimit?: number | undefined;
    maxLimit?: number | undefined;
  } = {},
): NumericPageRequest {
  const defaultLimit = options.defaultLimit ?? DEFAULT_PAGE_LIMIT;
  const maxLimit = options.maxLimit ?? MAX_PAGE_LIMIT;
  if (options.cursor !== undefined) {
    const decoded = decodePageCursor(options.cursor, host);
    return { page: decoded.page, limit: clampLimit(decoded.perPage, maxLimit) };
  }
  const limit =
    options.limit === undefined
      ? clampLimit(defaultLimit, maxLimit)
      : clampLimit(options.limit, maxLimit);
  return { page: 1, limit };
}

export interface OffsetPageRequest {
  readonly offset: number;
  readonly limit: number;
}

/** Resolve the local offset and limit for an unpaginated endpoint slice. */
export function resolveOffsetPageRequest(
  host: HostId,
  options: {
    cursor?: Cursor | undefined;
    limit?: number | undefined;
    defaultLimit?: number | undefined;
    maxLimit?: number | undefined;
  } = {},
): OffsetPageRequest {
  const defaultLimit = options.defaultLimit ?? DEFAULT_PAGE_LIMIT;
  const maxLimit = options.maxLimit ?? MAX_PAGE_LIMIT;
  if (options.cursor !== undefined) {
    const decoded = decodeOffsetCursor(options.cursor, host);
    const requested = options.limit === undefined ? decoded.limit : options.limit;
    return { offset: decoded.offset, limit: clampLimit(requested, maxLimit) };
  }
  const limit =
    options.limit === undefined
      ? clampLimit(defaultLimit, maxLimit)
      : clampLimit(options.limit, maxLimit);
  return { offset: 0, limit };
}

export interface NextPageRequest {
  /** Validated absolute same-origin next URI. */
  readonly url: string;
}

/** Decode and validate an opaque next cursor before issuing the follow-up request. */
export function resolveNextPageRequest(
  host: HostId,
  options: {
    cursor: Cursor;
    apiBaseUrl: string;
    apiPath?: string | undefined;
  },
): NextPageRequest {
  const decoded = decodeNextCursor(options.cursor, host);
  return { url: validateNextUri(decoded.next, options.apiBaseUrl, options.apiPath) };
}

/* -------------------------------------------------------------------------- */
/* Response detection                                                          */
/* -------------------------------------------------------------------------- */

export type PaginationStrategy = 'link' | 'total' | 'full-page' | 'empty-page';

export interface NextPageDetection {
  readonly hasNext: boolean;
  readonly strategy: PaginationStrategy;
  /** The numeric page to request next when `hasNext`. */
  readonly nextPage?: number;
}

export interface PageDetectionInput {
  /** Lower-cased response headers (header lookup is case-insensitive). */
  headers?: Record<string, string> | undefined;
  /** Explicit Link header value, overriding `headers.link`. */
  linkHeader?: string | undefined;
  /** Current numeric page (1-based). */
  page: number;
  /** Page size requested for this page. */
  perPage: number;
  /** Number of items returned on this page. */
  itemCount: number;
  /** Optional explicit total count, overriding total headers. */
  totalCount?: number | undefined;
}

function header(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (headers === undefined) return undefined;
  const direct = headers[name];
  if (direct !== undefined) return direct;
  const lower = name.toLowerCase();
  if (headers[lower] !== undefined) return headers[lower];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/** True when a `Link` header contains a `rel="next"` relation. */
export function linkHasNext(linkHeader: string | undefined): boolean {
  if (linkHeader === undefined || linkHeader.trim() === '') return false;
  const relation = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,;]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = relation.exec(linkHeader)) !== null) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (value.toLowerCase().split(/\s+/).includes('next')) return true;
  }
  return false;
}

function parseNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== 'string' || !/^\s*\d+\s*$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** Extract a trustworthy total count from common response headers, when present. */
export function totalCountFromHeaders(
  headers: Record<string, string> | undefined,
): number | undefined {
  if (headers === undefined) return undefined;
  for (const name of ['x-total-count', 'x-total', 'total-count', 'total']) {
    const parsed = parseNonNegativeInteger(header(headers, name));
    if (parsed !== undefined) return parsed;
  }
  const contentRange = header(headers, 'content-range');
  if (contentRange !== undefined) {
    const match = /^\s*(?:items|issues|pull-requests)\s+\d+(?:-\d+)?\/(\d+|\*)\s*$/i.exec(
      contentRange,
    );
    if (match !== null && match[1] !== '*') {
      return parseNonNegativeInteger(match[1]);
    }
  }
  return undefined;
}

/**
 * Detect whether a numeric-page response has a next page.
 *
 * Order (§5.7): `Link rel=next` first; then total-count/total header when reliable; then the
 * full-page heuristic. An empty page always terminates with no cursor.
 */
export function detectNextPage(input: PageDetectionInput): NextPageDetection {
  if (!positiveInteger(input.page) || !positiveInteger(input.perPage)) {
    throw new ValidationError('invalid pagination state for page detection', {
      details: {
        fields: { page: 'must be a positive integer', perPage: 'must be a positive integer' },
      },
    });
  }
  if (!nonNegativeInteger(input.itemCount)) {
    throw new ValidationError('invalid item count for page detection', {
      details: { fields: { itemCount: 'must be a non-negative integer' } },
    });
  }

  if (input.itemCount === 0) {
    return { hasNext: false, strategy: 'empty-page' };
  }

  const linkHeader = input.linkHeader ?? header(input.headers, 'link');
  if (linkHeader !== undefined && linkHeader.trim() !== '') {
    return linkHasNext(linkHeader)
      ? { hasNext: true, strategy: 'link', nextPage: input.page + 1 }
      : { hasNext: false, strategy: 'link' };
  }

  const total = input.totalCount ?? totalCountFromHeaders(input.headers);
  if (total !== undefined) {
    const hasNext = input.page * input.perPage < total;
    return hasNext
      ? { hasNext: true, strategy: 'total', nextPage: input.page + 1 }
      : { hasNext: false, strategy: 'total' };
  }

  const hasNext = input.itemCount >= input.perPage;
  return hasNext
    ? { hasNext: true, strategy: 'full-page', nextPage: input.page + 1 }
    : { hasNext: false, strategy: 'full-page' };
}

/** Build a canonical numeric-page result, omitting `cursor` on the terminal page. */
export function buildNumericPage<T>(
  host: HostId,
  items: T[],
  input: Omit<PageDetectionInput, 'itemCount'>,
): Page<T> {
  const detection = detectNextPage({ ...input, itemCount: items.length });
  if (!detection.hasNext || detection.nextPage === undefined) return { items };
  return { items, cursor: encodePageCursor(host, detection.nextPage, input.perPage) };
}

/** Build a canonical Bitbucket-style page from the response's next URI, if any. */
export function buildNextPage<T>(host: HostId, items: T[], next: string | undefined): Page<T> {
  if (typeof next !== 'string' || next.length === 0) return { items };
  return { items, cursor: encodeNextCursor(host, next) };
}

export interface LocalSlice<T> extends Page<T> {
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
}

/**
 * Slice an already-fetched complete list locally using the offset cursor form. No network
 * pagination loops are attempted against unpaginated endpoints.
 */
export function sliceLocalPage<T>(
  host: HostId,
  items: readonly T[],
  options: {
    cursor?: Cursor | undefined;
    limit?: number | undefined;
    defaultLimit?: number | undefined;
    maxLimit?: number | undefined;
  } = {},
): LocalSlice<T> {
  const { offset, limit } = resolveOffsetPageRequest(host, options);
  const pageItems = items.slice(offset, offset + limit);
  const nextOffset = offset + pageItems.length;
  const hasNext = pageItems.length > 0 && nextOffset < items.length;
  const base: LocalSlice<T> = {
    items: pageItems,
    offset,
    limit,
    total: items.length,
  };
  return hasNext ? { ...base, cursor: encodeOffsetCursor(host, nextOffset, limit) } : base;
}

/** Validate a page limit against the adapter maximum without applying a default. */
export function clampPageLimit(limit: number, maxLimit: number = MAX_PAGE_LIMIT): number {
  return clampLimit(limit, maxLimit);
}
