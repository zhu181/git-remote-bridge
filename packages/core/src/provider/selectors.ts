/**
 * Issue selector normalization — host-expansion spec §1.3 and chapter 3.
 *
 * `Issue.number` and issue selectors are `number | string` because Gitee (and other widened
 * hosts) may use host-native alphanumeric issue numbers. Pull request numbers and selectors
 * stay numeric. Numeric hosts reject non-numeric string issue selectors client-side, before
 * any transport call; adapters use one shared helper rather than scattering casts.
 */

import { ValidationError } from '../errors/index.js';
import type { HostId } from '../model/index.js';

/** A canonical issue number / sequence selector: numeric, or host-native string. */
export type IssueNumber = number | string;

/** Hosts whose issue sequence identifiers are numeric integers. */
export const NUMERIC_ISSUE_NUMBER_HOSTS: readonly HostId[] = [
  'github',
  'gitlab',
  'gitea',
  'forgejo',
  'bitbucket',
];

/** True when the host only accepts numeric issue numbers. */
export function hostRequiresNumericIssueNumber(host: HostId): boolean {
  return NUMERIC_ISSUE_NUMBER_HOSTS.includes(host);
}

function invalidIssueNumber(host: HostId, number: IssueNumber): ValidationError {
  return new ValidationError(`invalid issue number "${String(number)}" for ${host}`, {
    details: { fields: { number: 'must be a positive integer' } },
  });
}

/**
 * Validate and normalize an issue selector for the target host.
 *
 * Numeric hosts accept an integer or a numeric string (returned as a number for URL building)
 * and throw `ValidationError` for any other string or invalid number. String-number hosts
 * (Gitee, GitCode, CNB) preserve the host-native value exactly.
 */
export function normalizeIssueNumber(host: HostId, number: IssueNumber): IssueNumber {
  if (!hostRequiresNumericIssueNumber(host)) return number;
  if (typeof number === 'string') {
    if (!/^[0-9]+$/.test(number)) throw invalidIssueNumber(host, number);
    const parsed = Number(number);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) throw invalidIssueNumber(host, number);
    return parsed;
  }
  if (!Number.isSafeInteger(number) || number <= 0) throw invalidIssueNumber(host, number);
  return number;
}

/**
 * Normalize a numeric-host issue selector to a number. This is an alias of
 * {@link normalizeIssueNumber} with a narrower return type for numeric-host adapters.
 */
export function numericIssueNumber(host: HostId, number: IssueNumber): number {
  const normalized = normalizeIssueNumber(host, number);
  if (typeof normalized !== 'number') {
    throw new ValidationError(`issue number "${String(number)}" is not numeric on ${host}`, {
      details: { fields: { number: 'must be a positive integer' } },
    });
  }
  return normalized;
}
