/**
 * The authentication of the callers of the bridge — spec chapter 08 §5.1–§5.2.
 *
 * The bridge authenticates its *callers* with a bearer token of its own; the host credentials
 * it holds are never accepted from a caller (chapter 08 §5.4).
 */

import { createHash, timingSafeEqual } from 'node:crypto';

import { AuthError } from '@git-remote-bridge/core';

/** The challenge of a rejected caller — chapter 08 §5.1. */
export const WWW_AUTHENTICATE = 'Bearer realm="git-remote-bridge"';

/** The caller authentication of the running server. */
export interface CallerAuth {
  /** The accepted tokens of `GRB_SERVER_TOKENS`. Empty ⇒ local-trust mode. */
  readonly tokens: readonly string[];
}

/** Parse the comma-separated token list of `GRB_SERVER_TOKENS`. */
export function parseTokens(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  return raw
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

/** True when the bind address is a loopback address — chapter 08 §5.2. */
export function isLoopback(host: string): boolean {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  return bare === '::1' || bare === '127.0.0.1' || bare === 'localhost' || bare.startsWith('127.');
}

/** The bearer token of an `Authorization` header, or undefined when it is malformed. */
export function bearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  if (match === null) return undefined;
  return match[1];
}

/** Constant-time comparison of two secrets (chapter 08 §5.1). */
function constantTimeEquals(presented: string, expected: string): boolean {
  const left = createHash('sha256').update(presented, 'utf8').digest();
  const right = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(left, right);
}

/**
 * Check the caller's token.
 *
 * Returns undefined when the caller is authenticated and an `AuthError` otherwise. In
 * local-trust mode (no tokens configured) every caller is accepted — chapter 08 §5.2.
 */
export function authenticate(header: string | undefined, auth: CallerAuth): AuthError | undefined {
  if (auth.tokens.length === 0) return undefined;
  const token = bearerToken(header);
  if (token === undefined) {
    return new AuthError('missing or malformed Authorization header', {
      details: { credentialSource: 'none' },
    });
  }
  for (const candidate of auth.tokens) {
    if (constantTimeEquals(token, candidate)) return undefined;
  }
  return new AuthError('unknown bearer token', {
    details: { credentialSource: 'header' },
  });
}
