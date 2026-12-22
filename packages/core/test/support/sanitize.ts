/**
 * The fixture sanitizer — spec chapter 06 §6.
 *
 * The sanitizer turns a recorded exchange into a shareable one: it removes the
 * credentials, replaces the real identities with the canonical ones of
 * `identities.ts` and rewrites the host names. The rules are idempotent: a
 * sanitized fixture sanitizes to itself (spec chapter 06 §7.4), which is what
 * the integrity test asserts.
 */

import { OWNER, REPO, USER_EMAIL } from './identities.js';
import type { FixtureExchange, FixtureFile } from './fixture-loader.js';

/** The placeholder a redacted value carries. */
export const REDACTED = '<redacted>';

/** The placeholder a GitHub `node_id` carries. */
export const NODE_ID = '<node-id>';

/** The headers that carry a credential — rule S1. */
export const AUTH_HEADER_NAMES: readonly string[] = [
  'authorization',
  'private-token',
  'job-token',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
];

/** The JSON keys whose value is a secret — rule S2. */
export const SECRET_KEYS: readonly string[] = [
  'access_token',
  'private_token',
  'client_secret',
  'token',
  'password',
  'api_key',
  'refresh_token',
];

/**
 * The credential-bearing query and form fields of spec chapter 07 §7.3.
 *
 * Keys are compared case-insensitively with hyphens and underscores folded together, so
 * `private-token`, `private_token` and `PrivateToken` all match.
 */
export const CREDENTIAL_FIELD_NAMES: readonly string[] = [
  ...SECRET_KEYS,
  'access-token',
  'private-token',
  'api-key',
  'apikey',
  'signature',
  'sign',
  'passwd',
  'password',
  'authorization',
  'x-api-key',
];

/** Normalize a query/form/JSON field name for credential comparison. */
export function normalizeCredentialField(name: string): string {
  return name.trim().toLowerCase().replace(/-/g, '_');
}

const CREDENTIAL_FIELD_SET = new Set(
  CREDENTIAL_FIELD_NAMES.map((name) => normalizeCredentialField(name)),
);

/** Whether a query, form or JSON field carries a credential (spec chapter 07 §7.3). */
export function isCredentialField(name: string): boolean {
  return CREDENTIAL_FIELD_SET.has(normalizeCredentialField(name));
}

/**
 * Token-shaped strings, private key blocks and non-`example.invalid` e-mail addresses — the
 * secret-scan gate of spec chapter 06 §7.3 / chapter 07 §7.3.
 */
export const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /ghp_[A-Za-z0-9]{16,}/, label: 'ghp_ token' },
  { pattern: /github_pat_/, label: 'github_pat_ token' },
  { pattern: /gho_[A-Za-z0-9]{16,}/, label: 'gho_ token' },
  { pattern: /ghu_[A-Za-z0-9]{16,}/, label: 'ghu_ token' },
  { pattern: /ghs_[A-Za-z0-9]{16,}/, label: 'ghs_ token' },
  { pattern: /ghr_[A-Za-z0-9]{16,}/, label: 'ghr_ token' },
  { pattern: /glpat-[A-Za-z0-9_-]{16,}/, label: 'glpat- token' },
  { pattern: /glsoat-[A-Za-z0-9_-]{16,}/, label: 'glsoat- token' },
  { pattern: /-----BEGIN/, label: 'private key block' },
];

const TOKEN_VALUE_PATTERN =
  /(?:ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]+|gho_[A-Za-z0-9]{16,}|ghu_[A-Za-z0-9]{16,}|ghs_[A-Za-z0-9]{16,}|ghr_[A-Za-z0-9]{16,}|glpat-[A-Za-z0-9_-]{16,}|glsoat-[A-Za-z0-9_-]{16,})/g;

/**
 * The names the corpus replaces — rule S4.
 *
 * The values are the canonical identities, so the substitution is idempotent.
 */
export const SUBSTITUTIONS: Readonly<Record<string, string>> = {
  zhu181: OWNER,
  'git-remote-bridge': REPO,
};

/** The host names the corpus replaces — rule S5. */
export const HOST_REPLACEMENTS: readonly (readonly [string, string])[] = [
  ['api.github.com', 'api.github.example.invalid'],
  ['github.com', 'github.example.invalid'],
  ['gitlab.com', 'gitlab.example.invalid'],
  ['gitea.com', 'gitea.example.invalid'],
  ['codeberg.org', 'codeberg.example.invalid'],
  ['api.bitbucket.org', 'api.bitbucket.example.invalid'],
  ['bitbucket.org', 'bitbucket.example.invalid'],
  ['gitee.com', 'gitee.example.invalid'],
  ['api.gitcode.com', 'api.gitcode.example.invalid'],
  ['gitcode.com', 'gitcode.example.invalid'],
  ['api.cnb.cool', 'api.cnb.example.invalid'],
  ['cnb.cool', 'cnb.example.invalid'],
];

const SECRET_KEY_PATTERN = new RegExp(`"(${SECRET_KEYS.join('|')})"(\\s*:\\s*)"[^"]*"`, 'gi');
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NODE_ID_PATTERN = /"node_id"(\s*:\s*)"[^"]*"/gi;

const FORM_BODY_PATTERN = /^(?:[A-Za-z0-9_.~%+-]+=[^&\s]*(?:&[A-Za-z0-9_.~%+-]+=[^&\s]*)*)?$/;

/** Every token-shaped value, private key block or non-example e-mail in a text. */
export function findSecretViolations(text: string): string[] {
  const violations: string[] = [];
  for (const { pattern, label } of SECRET_PATTERNS) {
    if (pattern.test(text)) violations.push(label);
  }
  for (const match of text.match(EMAIL_PATTERN) ?? []) {
    const [local, domain] = match.split('@');
    if (local === 'git') continue;
    if (domain === undefined) continue;
    if (!/^[A-Za-z]{2,}$/.test(domain.split('.').pop() ?? '')) continue;
    if (!match.endsWith('@example.invalid')) violations.push(match);
  }
  return violations;
}

export function redactTokenShapes(text: string): string {
  return text.replace(TOKEN_VALUE_PATTERN, REDACTED);
}

function decodeFormComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** Whether a string body is form-urlencoded (and not JSON or a plain sentence). */
export function isFormUrlEncodedBody(body: string, contentType: string | undefined): boolean {
  if (contentType?.toLowerCase().includes('application/x-www-form-urlencoded')) return true;
  if (body === '' || body.startsWith('{') || body.startsWith('[')) return false;
  return body.includes('=') && FORM_BODY_PATTERN.test(body);
}

/**
 * Strip credentials and token-shaped values from a form-urlencoded body — rule S1/S2.
 *
 * Credential-bearing fields are removed entirely; any other token-shaped value is replaced
 * with `<redacted>`. The other pairs keep their original encoding, so the result is
 * idempotent.
 */
export function sanitizeFormBody(body: string): string {
  return body
    .split('&')
    .flatMap((pair) => {
      if (pair === '') return [];
      const separator = pair.indexOf('=');
      const rawKey = separator === -1 ? pair : pair.slice(0, separator);
      const key = decodeFormComponent(rawKey);
      if (isCredentialField(key)) return [];
      if (separator === -1) return [pair];
      const rawValue = pair.slice(separator + 1);
      const value = decodeFormComponent(rawValue);
      const sanitized = redactTokenShapes(sanitizeText(value));
      return [sanitized === value ? pair : `${rawKey}=${encodeURIComponent(sanitized)}`];
    })
    .join('&');
}

/** Strip token-bearing query entries and sanitize the other values. */
export function sanitizeQueryRecord(
  query: Record<string, string>,
): Record<string, string> | undefined {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (isCredentialField(key)) continue;
    sanitized[key] = redactTokenShapes(sanitizeText(value));
  }
  return Object.keys(sanitized).length === 0 ? undefined : sanitized;
}

function findStructuredCredentialViolations(value: unknown, path: string): string[] {
  if (typeof value === 'string') {
    if (isFormUrlEncodedBody(value, undefined)) {
      for (const pair of value.split('&')) {
        if (pair === '') continue;
        const separator = pair.indexOf('=');
        const key = decodeFormComponent(separator === -1 ? pair : pair.slice(0, separator));
        const fieldValue = separator === -1 ? '' : decodeFormComponent(pair.slice(separator + 1));
        if (isCredentialField(key) && fieldValue !== REDACTED && fieldValue !== '') {
          return [`form credential ${key}`];
        }
      }
    }
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      findStructuredCredentialViolations(item, `${path}[${index}]`),
    );
  }
  if (value !== null && typeof value === 'object') {
    const violations: string[] = [];
    for (const [key, item] of Object.entries(value)) {
      if (isCredentialField(key) && typeof item === 'string' && item !== REDACTED) {
        violations.push(`${path}.${key}`);
        continue;
      }
      violations.push(...findStructuredCredentialViolations(item, `${path}.${key}`));
    }
    return violations;
  }
  return [];
}

/**
 * Scan one fixture against the credential gates: auth headers, credential query/form
 * parameters and secret JSON keys with a non-redacted value.
 */
export function findFixtureCredentialViolations(fixture: FixtureFile): string[] {
  const violations: string[] = [];
  for (const [index, exchange] of fixture.exchanges.entries()) {
    for (const name of Object.keys(exchange.headers ?? {})) {
      if (AUTH_HEADER_NAMES.includes(name.toLowerCase())) {
        violations.push(`exchange ${index}: auth header ${name}`);
      }
    }
    for (const key of Object.keys(exchange.query ?? {})) {
      if (isCredentialField(key)) {
        violations.push(`exchange ${index}: credential query parameter ${key}`);
      }
    }
    const contentType = Object.entries(exchange.headers ?? {}).find(
      ([name]) => name.toLowerCase() === 'content-type',
    )?.[1];
    if (typeof exchange.body === 'string') {
      if (isFormUrlEncodedBody(exchange.body, contentType)) {
        for (const pair of exchange.body.split('&')) {
          if (pair === '') continue;
          const separator = pair.indexOf('=');
          const key = decodeFormComponent(separator === -1 ? pair : pair.slice(0, separator));
          const value = separator === -1 ? '' : decodeFormComponent(pair.slice(separator + 1));
          if (isCredentialField(key) && value !== REDACTED && value !== '') {
            violations.push(`exchange ${index}: credential form field ${key}`);
          }
        }
      } else {
        let parsed: unknown;
        try {
          parsed = JSON.parse(exchange.body);
        } catch {
          parsed = undefined;
        }
        if (parsed !== undefined) {
          violations.push(...findStructuredCredentialViolations(parsed, `exchange ${index}.body`));
        }
      }
    } else if (exchange.body !== undefined) {
      violations.push(
        ...findStructuredCredentialViolations(exchange.body, `exchange ${index}.body`),
      );
    }
  }
  return violations;
}

/**
 * Sanitize a recorded text — spec chapter 06 §6.
 *
 * The rules are applied to the text as it is: a JSON body is sanitized as
 * JSON text, a plain text body as plain text.
 */
export function sanitizeText(text: string): string {
  let result = redactTokenShapes(text);
  result = result.replace(SECRET_KEY_PATTERN, (_match, key: string, gap: string) => {
    return `"${key}"${gap}"${REDACTED}"`;
  });
  result = result.replace(NODE_ID_PATTERN, (_match, gap: string) => {
    return `"node_id"${gap}"${NODE_ID}"`;
  });
  result = result.replace(EMAIL_PATTERN, (match: string, offset: number) => {
    // An SSH remote (`git@host:owner/repo.git`) is not an address.
    if (result[offset + match.length] === ':') return match;
    if (match.startsWith('git@')) return match;
    return match.endsWith('@example.invalid') ? match : USER_EMAIL;
  });
  for (const [from, to] of HOST_REPLACEMENTS) {
    result = result.split(from).join(to);
  }
  for (const [from, to] of Object.entries(SUBSTITUTIONS)) {
    result = result.split(from).join(to);
  }
  return result;
}

/** Sanitize the headers of an exchange — rule S1. */
export function sanitizeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (headers === undefined) return undefined;
  const sanitized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (AUTH_HEADER_NAMES.includes(name.toLowerCase())) continue;
    sanitized[name] = sanitizeText(value);
  }
  return sanitized;
}

/** Sanitize one fixture file — spec chapter 06 §6. */
export function sanitizeFixture(fixture: FixtureFile): FixtureFile {
  return {
    ...fixture,
    exchanges: fixture.exchanges.map((exchange) => {
      const headers =
        exchange.headers === undefined ? undefined : sanitizeHeaders(exchange.headers);
      const query = exchange.query === undefined ? undefined : sanitizeQueryRecord(exchange.query);
      let body = exchange.body;
      if (typeof body === 'string') {
        const contentType = Object.entries(exchange.headers ?? {}).find(
          ([name]) => name.toLowerCase() === 'content-type',
        )?.[1];
        body = isFormUrlEncodedBody(body, contentType)
          ? sanitizeFormBody(body)
          : sanitizeText(body);
      }
      const next: FixtureExchange = {
        ...exchange,
        ...(headers === undefined ? {} : { headers }),
        ...(body === undefined ? {} : { body }),
      };
      if (query === undefined) {
        delete next.query;
      } else {
        next.query = query;
      }
      return next;
    }),
  };
}

/**
 * Sanitize the raw text of a fixture file — spec chapter 06 §7.4.
 *
 * The result is the file text a second sanitizer run would produce; the
 * integrity test compares it with the committed file byte for byte.
 */
export function sanitizeFixtureText(text: string): string {
  const fixture = JSON.parse(text) as FixtureFile;
  return `${JSON.stringify(sanitizeFixture(fixture), null, 2)}\n`;
}
