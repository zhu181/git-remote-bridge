/**
 * The GitHub-shaped errors of the compatibility facade — spec chapter 11 §6.
 *
 * REST errors use the GitHub error body (`{message, documentation_url, request_id}`) with the
 * HTTP status mapped by 09 §8.1's status table. GraphQL errors use the `errors[]` array with
 * the `type` strings `gh` recognizes (`NOT_FOUND`, `FORBIDDEN`, `UNPROCESSABLE`,
 * `INSUFFICIENT_SCOPES`).
 */

import {
  ERROR_HTTP_STATUSES,
  isBridgeError,
  type BridgeError,
  type ErrorCode,
} from '@git-remote-bridge/core';

/** The GraphQL error types of chapter 11 §6 — the set `gh` matches on. */
export type CompatGraphqlErrorType =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'UNPROCESSABLE'
  | 'INSUFFICIENT_SCOPES';

/** Map a BridgeError code onto one of the four GraphQL error types — chapter 11 §6. */
export function graphqlErrorTypeOf(code: ErrorCode): CompatGraphqlErrorType {
  switch (code) {
    case 'not_found':
    case 'remote_not_found':
      return 'NOT_FOUND';
    case 'permission_denied':
    case 'rate_limited':
      return 'FORBIDDEN';
    case 'auth_failed':
    case 'credential_not_found':
    case 'credential_host_mismatch':
      return 'INSUFFICIENT_SCOPES';
    default:
      // invalid input, conflicts, capability limits, host/network failures, config problems —
      // everything the request could not be processed for.
      return 'UNPROCESSABLE';
  }
}

/** The GraphQL error type of a thrown value — `undefined` for foreign throwables. */
export function graphqlErrorTypeOfThrown(error: unknown): CompatGraphqlErrorType | undefined {
  if (!isBridgeError(error)) return undefined;
  return graphqlErrorTypeOf(error.code);
}

/** The documentation URL the facade points REST clients at. */
export const REST_DOCUMENTATION_URL = 'https://docs.github.com/rest';

/** The wire shape of a GitHub REST error body — chapter 11 §6. */
export interface CompatRestErrorBody {
  readonly message: string;
  readonly documentation_url: string;
  readonly request_id?: string;
}

/** Render a BridgeError as the GitHub-shaped REST body, with the status of 09 §8.1. */
export function restErrorOf(
  error: unknown,
  requestId: string,
  documentationUrl: string = REST_DOCUMENTATION_URL,
): { status: number; body: CompatRestErrorBody } {
  const bridge = error as BridgeError;
  const isBridge = isBridgeError(error);
  const status = isBridge ? ERROR_HTTP_STATUSES[bridge.code] : 500;
  const body: CompatRestErrorBody = {
    message: error instanceof Error ? error.message : String(error),
    documentation_url: documentationUrl,
    request_id: requestId,
  };
  return { status, body };
}
