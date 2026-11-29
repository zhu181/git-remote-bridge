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
import type { FixtureFile } from './fixture-loader.js';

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
];

const SECRET_KEY_PATTERN = new RegExp(`"(${SECRET_KEYS.join('|')})"(\\s*:\\s*)"[^"]*"`, 'gi');
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NODE_ID_PATTERN = /"node_id"(\s*:\s*)"[^"]*"/gi;

/**
 * Sanitize a recorded text — spec chapter 06 §6.
 *
 * The rules are applied to the text as it is: a JSON body is sanitized as
 * JSON text, a plain text body as plain text.
 */
export function sanitizeText(text: string): string {
  let result = text;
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
      const body = exchange.body === undefined ? undefined : sanitizeText(exchange.body);
      return {
        ...exchange,
        ...(headers === undefined ? {} : { headers }),
        ...(body === undefined ? {} : { body }),
      };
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
