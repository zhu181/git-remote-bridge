/**
 * Rate-limit bookkeeping — spec chapter 05 §6.
 *
 * The tracker lives on the transport instance (one per host) and folds every response's headers
 * into the state the adapters and the SDK surface.
 */

import type { RateLimitState } from '../errors/index.js';
import type { HostProfile } from './profile.js';
import { type Clock, type HttpResponse, systemClock } from './types.js';

/**
 * The rate-limit state as reported by the host — spec chapter 05 §6.1.
 *
 * The declaration is owned by the error taxonomy (spec amendment 16): the transport imports it
 * from there and re-exports it, so that there is exactly one declaration in the package.
 */
export type { RateLimitState } from '../errors/index.js';

/** The parsed rate-limit headers of one response — spec chapter 05 §6.2. */
export interface ParsedRateLimit {
  limit?: number | undefined;
  remaining?: number | undefined;
  /** Epoch milliseconds. */
  resetAt?: number | undefined;
  used?: number | undefined;
  resource?: string | undefined;
  exhausted?: boolean | undefined;
}

/**
 * Parse the rate-limit headers of a response — spec chapter 05 §6.2.
 *
 * Header names are matched case-insensitively. The `reset` header is epoch **seconds** on both
 * hosts; the parser converts it to epoch **milliseconds**.
 *
 * Returns `undefined` when the host reported no rate-limit header at all — the tracker then
 * leaves the previous state untouched.
 */
export function parseRateLimit(
  headers: Record<string, string>,
  profile: HostProfile,
): ParsedRateLimit | undefined {
  // Hosts whose rate-limit headers are undocumented or unverified do not fabricate state.
  if (profile.rateLimitStrategy === 'none') return undefined;
  if (profile.rateLimitStrategy === 'inline') {
    return parseInlineRateLimit(headers, profile);
  }
  const names = profile.rateLimitHeaders;
  const limit = numberHeader(headers, names.limit);
  const remaining = numberHeader(headers, names.remaining);
  const used = names.used === undefined ? undefined : numberHeader(headers, names.used);
  const resource = names.resource === undefined ? undefined : textHeader(headers, names.resource);
  const resetSeconds = numberHeader(headers, names.reset);
  const resetTime =
    names.resetTime === undefined ? undefined : textHeader(headers, names.resetTime);

  let resetAt: number | undefined;
  if (resetSeconds !== undefined) {
    resetAt = resetSeconds * 1000;
  } else if (resetTime !== undefined) {
    const parsed = Date.parse(resetTime);
    if (!Number.isNaN(parsed)) resetAt = parsed;
  }

  if (
    limit === undefined &&
    remaining === undefined &&
    used === undefined &&
    resource === undefined &&
    resetAt === undefined
  ) {
    return undefined;
  }

  const parsed: ParsedRateLimit = {};
  if (limit !== undefined) parsed.limit = limit;
  if (remaining !== undefined) parsed.remaining = remaining;
  if (used !== undefined) parsed.used = used;
  if (resource !== undefined) parsed.resource = resource;
  if (resetAt !== undefined) parsed.resetAt = resetAt;
  if (remaining !== undefined) parsed.exhausted = remaining === 0;
  return parsed;
}

/**
 * Fold the rate-limit headers of every response into one state — spec chapter 05 §6.1.
 */
export class RateLimitTracker {
  private readonly profile: HostProfile;
  private readonly clock: Clock;
  private current: RateLimitState;

  constructor(profile: HostProfile, clock: Clock = systemClock) {
    this.profile = profile;
    this.clock = clock;
    this.current = {
      host: profile.id,
      exhausted: false,
      observedAt: clock.now(),
    };
  }

  /**
   * Fold a response's headers into the state — spec chapter 05 §6.1.
   *
   * When the host reported no rate-limit header, the previous state is left untouched and only
   * `observedAt` is refreshed.
   */
  observe(response: HttpResponse): RateLimitState {
    const parsed = parseRateLimit(response.headers, this.profile);
    const observedAt = this.clock.now();
    if (parsed === undefined) {
      this.current = { ...this.current, observedAt };
      return this.current;
    }
    const next: RateLimitState = { ...this.current, host: this.profile.id, observedAt };
    if (parsed.limit !== undefined) next.limit = parsed.limit;
    if (parsed.remaining !== undefined) next.remaining = parsed.remaining;
    if (parsed.used !== undefined) next.used = parsed.used;
    if (parsed.resource !== undefined) next.resource = parsed.resource;
    if (parsed.resetAt !== undefined) next.resetAt = parsed.resetAt;
    if (parsed.exhausted !== undefined) next.exhausted = parsed.exhausted;
    this.current = next;
    return this.current;
  }

  /** The current state — spec chapter 05 §6.1. */
  get state(): RateLimitState {
    return this.current;
  }

  /**
   * Milliseconds until the window resets, or 0 when the reset is unknown or the quota is not
   * exhausted — spec chapter 05 §6.1.
   */
  msUntilReset(): number {
    if (!this.current.exhausted) return 0;
    if (this.current.resetAt === undefined) return 0;
    return Math.max(0, this.current.resetAt - this.clock.now());
  }
}

/** Parse the inline strategy: one header holding `key=value, key=value` — spec chapter 05 §3. */
function parseInlineRateLimit(
  headers: Record<string, string>,
  profile: HostProfile,
): ParsedRateLimit | undefined {
  const container = textHeader(headers, profile.rateLimitHeaders.limit);
  if (container === undefined) return undefined;
  const values = new Map<string, string>();
  for (const part of container.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase().replace(/[-_]/g, '');
    values.set(key, part.slice(eq + 1).trim());
  }
  const limit = toNumber(values.get('limit'));
  const remaining = toNumber(values.get('remaining'));
  const used = toNumber(values.get('used'));
  const reset = toNumber(values.get('reset'));
  const resetTime = values.get('resettime');
  const resource = values.get('resource');
  let resetAt: number | undefined;
  if (reset !== undefined) {
    resetAt = reset * 1000;
  } else if (resetTime !== undefined) {
    const parsed = Date.parse(resetTime);
    if (!Number.isNaN(parsed)) resetAt = parsed;
  }
  if (
    limit === undefined &&
    remaining === undefined &&
    used === undefined &&
    resource === undefined &&
    resetAt === undefined
  ) {
    return undefined;
  }
  const parsed: ParsedRateLimit = {};
  if (limit !== undefined) parsed.limit = limit;
  if (remaining !== undefined) parsed.remaining = remaining;
  if (used !== undefined) parsed.used = used;
  if (resource !== undefined) parsed.resource = resource;
  if (resetAt !== undefined) parsed.resetAt = resetAt;
  if (remaining !== undefined) parsed.exhausted = remaining === 0;
  return parsed;
}

/** Read a header, case-insensitively. */
function textHeader(headers: Record<string, string>, name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Read a numeric header, case-insensitively. */
function numberHeader(
  headers: Record<string, string>,
  name: string | undefined,
): number | undefined {
  return toNumber(textHeader(headers, name));
}

/** Parse a number, ignoring a value that is not one. */
function toNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}
