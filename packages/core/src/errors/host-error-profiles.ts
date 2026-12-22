/**
 * Host error profiles — spec chapter 05 §8 and chapter 09 §5.
 *
 * Every host-specific error rule lives in the data table below (or in the small extractors
 * selected by it). The transport and the canonical error translator contain no host switches.
 */

import type { HostId } from '../model/index.js';

/** The canonical failure meaning of a host status with a body — spec chapter 09 §5. */
export type HostErrorCategory =
  | 'auth'
  | 'permission'
  | 'not-found'
  | 'conflict'
  | 'validation'
  | 'rate-limit'
  | 'host-unavailable'
  | 'upstream';

/** One host's error rules — table-driven and deliberately free of transport dependencies. */
export interface HostErrorProfile {
  id: HostId;
  messageStyle: 'generic' | 'gitea-forgejo' | 'bitbucket' | 'cnb';
  codeStyle: 'github' | 'gitlab' | 'bitbucket' | 'cnb' | 'generic';
  validationStyle: 'github' | 'gitlab-map' | 'cnb';
  /** Status overrides that win over the shared status table. */
  statusOverrides: Readonly<Record<number, HostErrorCategory>>;
  /** Body-message patterns that turn a 403 into a rate-limit failure. */
  rateLimitPatterns: readonly RegExp[];
  /** Headers whose value `0` means the quota is exhausted for this host. */
  remainingHeaders: readonly string[];
  /** Header name carrying the host's wait instruction. */
  retryAfterHeader: string;
}

const COMMON_RATE_LIMIT_PATTERNS: readonly RegExp[] = [
  /secondary rate limit/i,
  /rate limit/i,
  /retry later/i,
  /abuse detection/i,
  /429/,
];

const HOST_ERROR_PROFILES: Readonly<Record<HostId, HostErrorProfile>> = {
  github: {
    id: 'github',
    messageStyle: 'generic',
    codeStyle: 'github',
    validationStyle: 'github',
    statusOverrides: {},
    rateLimitPatterns: COMMON_RATE_LIMIT_PATTERNS,
    remainingHeaders: ['x-ratelimit-remaining', 'ratelimit-remaining'],
    retryAfterHeader: 'retry-after',
  },
  gitlab: {
    id: 'gitlab',
    messageStyle: 'generic',
    codeStyle: 'gitlab',
    validationStyle: 'gitlab-map',
    statusOverrides: {},
    rateLimitPatterns: COMMON_RATE_LIMIT_PATTERNS,
    remainingHeaders: ['ratelimit-remaining'],
    retryAfterHeader: 'retry-after',
  },
  gitea: {
    id: 'gitea',
    messageStyle: 'gitea-forgejo',
    codeStyle: 'generic',
    validationStyle: 'gitlab-map',
    statusOverrides: { 412: 'conflict', 423: 'conflict' },
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i, /quota/i],
    remainingHeaders: [],
    retryAfterHeader: 'retry-after',
  },
  forgejo: {
    id: 'forgejo',
    messageStyle: 'gitea-forgejo',
    codeStyle: 'generic',
    validationStyle: 'gitlab-map',
    statusOverrides: { 412: 'conflict', 423: 'conflict', 413: 'rate-limit' },
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i, /quota/i],
    remainingHeaders: [],
    retryAfterHeader: 'retry-after',
  },
  bitbucket: {
    id: 'bitbucket',
    messageStyle: 'bitbucket',
    codeStyle: 'bitbucket',
    validationStyle: 'gitlab-map',
    statusOverrides: { 410: 'not-found' },
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i],
    // Bitbucket reports limit/resource only. `NearLimit` is a resource name, not exhaustion.
    remainingHeaders: [],
    retryAfterHeader: 'retry-after',
  },
  gitee: {
    id: 'gitee',
    messageStyle: 'generic',
    codeStyle: 'generic',
    validationStyle: 'gitlab-map',
    statusOverrides: {},
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i, /quota/i],
    remainingHeaders: ['x-ratelimit-remaining'],
    retryAfterHeader: 'retry-after',
  },
  gitcode: {
    id: 'gitcode',
    messageStyle: 'generic',
    codeStyle: 'generic',
    validationStyle: 'gitlab-map',
    statusOverrides: { 412: 'conflict' },
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i],
    remainingHeaders: [],
    retryAfterHeader: 'retry-after',
  },
  cnb: {
    id: 'cnb',
    messageStyle: 'cnb',
    codeStyle: 'cnb',
    validationStyle: 'cnb',
    statusOverrides: {},
    rateLimitPatterns: [...COMMON_RATE_LIMIT_PATTERNS, /too many requests/i, /quota/i],
    remainingHeaders: [],
    retryAfterHeader: 'retry-after',
  },
};

/** The error profile of a host. */
export function hostErrorProfile(host: HostId): HostErrorProfile {
  return HOST_ERROR_PROFILES[host];
}

/** The body-message extractor for a host — spec chapter 05 §8.2. */
export function hostErrorMessage(host: HostId, body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  switch (hostErrorProfile(host).messageStyle) {
    case 'gitea-forgejo': {
      for (const key of [
        'message',
        'error_description',
        'error',
        'errorMessage',
        'error_message',
      ]) {
        const value = body[key];
        if (typeof value === 'string' && value.length > 0) return value;
      }
      const error = body['error'];
      if (isRecord(error)) {
        const message = firstString(error, ['message', 'detail']);
        if (message !== undefined) return message;
      }
      const errors = body['errors'];
      if (Array.isArray(errors)) {
        for (const entry of errors) {
          if (typeof entry === 'string' && entry.length > 0) return entry;
          if (isRecord(entry)) {
            const message = firstString(entry, ['message', 'detail']);
            if (message !== undefined) return message;
          }
        }
      }
      if (body['quotaExceeded'] === true || body['quota_exceeded'] === true) {
        return 'quota exceeded';
      }
      return undefined;
    }
    case 'bitbucket': {
      const error = body['error'];
      if (isRecord(error)) {
        const message = firstString(error, ['message', 'detail']);
        if (message !== undefined) return message;
      }
      return firstString(body, ['detail', 'message', 'error_description', 'error']);
    }
    case 'cnb': {
      const error = body['error'];
      if (isRecord(error)) {
        const message = firstString(error, ['message', 'detail']);
        if (message !== undefined) return message;
      }
      return firstString(body, ['errmsg', 'message', 'error_description', 'error']);
    }
    case 'generic':
      return firstString(body, ['message', 'error_description', 'error']);
  }
}

/** A host-native error identifier — spec chapter 09 §4.6. */
export function hostErrorCode(host: HostId, body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  switch (hostErrorProfile(host).codeStyle) {
    case 'gitlab': {
      const error = body['error'];
      if (typeof error === 'string') return error;
      if (typeof error === 'number') return String(error);
      const message = body['message'];
      if (typeof message === 'string' && message.length > 0) return message;
      return undefined;
    }
    case 'bitbucket': {
      const error = body['error'];
      if (isRecord(error)) {
        const nested = firstScalar(error, ['id', 'code']);
        if (nested !== undefined) return nested;
      }
      const top = firstScalar(body, ['code', 'errcode']);
      if (top !== undefined) return top;
      const message = hostErrorMessage(host, body);
      return message !== undefined && looksLikeCode(message) ? message : undefined;
    }
    case 'cnb': {
      const code = firstScalar(body, ['errcode', 'code']);
      if (code !== undefined) return code;
      const message = hostErrorMessage(host, body);
      return message !== undefined && looksLikeCode(message) ? message : undefined;
    }
    case 'github':
    case 'generic': {
      const message = body['message'];
      if (typeof message === 'string' && looksLikeCode(message)) return message;
      if (typeof message === 'number') return String(message);
      const code = firstScalar(body, ['code', 'errcode']);
      if (code !== undefined) return code;
      return undefined;
    }
  }
}

/** Client-safe validation fields — spec chapter 09 R5a. */
export function hostValidationFields(
  host: HostId,
  body: unknown,
): Record<string, string> | undefined {
  if (!isRecord(body)) return undefined;
  const fields: Record<string, string> = {};
  switch (hostErrorProfile(host).validationStyle) {
    case 'github': {
      const errors = body['errors'];
      if (Array.isArray(errors)) {
        for (const entry of errors) {
          if (!isRecord(entry)) continue;
          const message = entry['message'];
          if (typeof message !== 'string') continue;
          const field = typeof entry['field'] === 'string' ? entry['field'] : 'request';
          fields[field] = message;
        }
      }
      if (Object.keys(fields).length === 0) {
        const message = body['message'];
        if (typeof message === 'string') fields['request'] = message;
      }
      break;
    }
    case 'cnb': {
      const message = hostErrorMessage(host, body);
      const parameter = body['errparam'];
      const add = (field: string): void => {
        fields[field] = typeof message === 'string' ? message : 'invalid';
      };
      if (Array.isArray(parameter)) {
        for (const value of parameter) if (typeof value === 'string') add(value);
      } else if (typeof parameter === 'string' && parameter.length > 0) {
        add(parameter);
      } else if (isRecord(parameter)) {
        for (const [field, value] of Object.entries(parameter)) {
          if (typeof value === 'string') fields[field] = value;
          else if (Array.isArray(value)) {
            fields[field] = value.filter((entry) => typeof entry === 'string').join('; ');
          }
        }
      }
      if (Object.keys(fields).length === 0 && typeof message === 'string') {
        fields['request'] = message;
      }
      break;
    }
    case 'gitlab-map': {
      const message = body['message'];
      if (isRecord(message)) {
        for (const [field, value] of Object.entries(message)) {
          if (Array.isArray(value)) {
            fields[field] = value.filter((entry) => typeof entry === 'string').join('; ');
          } else if (typeof value === 'string') {
            fields[field] = value;
          }
        }
      } else if (typeof message === 'string') {
        fields['request'] = message;
      }
      if (Object.keys(fields).length === 0) {
        const description = body['error_description'];
        if (typeof description === 'string') fields['request'] = description;
      }
      if (Object.keys(fields).length === 0) {
        const errors = body['errors'];
        if (Array.isArray(errors)) {
          for (const entry of errors) {
            if (!isRecord(entry)) continue;
            const text = entry['message'];
            if (typeof text !== 'string') continue;
            const field = typeof entry['field'] === 'string' ? entry['field'] : 'request';
            fields[field] = text;
          }
        }
      }
      if (Object.keys(fields).length === 0) {
        const extracted = hostErrorMessage(host, body);
        if (extracted !== undefined) fields['request'] = extracted;
      }
      break;
    }
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}

/** Whether a 403 body carries a host-recognized rate-limit signal. */
export function hasHostRateLimitMessage(host: HostId, body: unknown): boolean {
  const message = hostErrorMessage(host, body);
  if (message === undefined) return false;
  return hostErrorProfile(host).rateLimitPatterns.some((pattern) => pattern.test(message));
}

/** Whether response headers report an exhausted quota for this host. */
export function headersShowExhaustedQuota(host: HostId, headers: Record<string, string>): boolean {
  const profile = hostErrorProfile(host);
  for (const name of profile.remainingHeaders) {
    const raw = headerValue(headers, name);
    if (raw === undefined) continue;
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed === 0) return true;
  }
  return false;
}

/** The category of a status before body-driven ambiguity (403) is resolved. */
export function hostStatusCategory(host: HostId, status: number): HostErrorCategory {
  const override = hostErrorProfile(host).statusOverrides[status];
  if (override !== undefined) return override;
  switch (status) {
    case 400:
    case 422:
      return 'validation';
    case 401:
      return 'auth';
    case 403:
      return 'permission';
    case 404:
      return 'not-found';
    case 409:
      return 'conflict';
    case 429:
      return 'rate-limit';
    default:
      if (status >= 500) return 'host-unavailable';
      return 'upstream';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstString(body: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function firstScalar(body: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function looksLikeCode(message: string): boolean {
  if (message.length > 120) return false;
  if (message.includes('\n')) return false;
  if (/^You (have|are|exceeded|don't)/i.test(message)) return false;
  return true;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}
