/**
 * Authentication headers — spec chapter 05 §4.
 *
 * The transport consumes the result of credential resolution (owned by issue #5, spec chapter 03
 * §6) and never guesses the token kind: `kind` is explicit.
 */

import { AuthError } from '../errors/index.js';
import type { HostId } from '../model/index.js';
import type { AuthTokenKind, HostProfile } from './profile.js';

/**
 * The token kinds the transport understands — spec chapter 05 §4.1.
 */
export type TokenKind = AuthTokenKind;

/**
 * A resolved credential — spec chapter 05 §4.1.
 */
export interface Credential {
  host: HostId;
  token: string;
  kind: TokenKind;
}

/**
 * Build the auth header of a request — spec chapter 05 §4.2.
 *
 * Exactly one auth header is produced: the transport never sends both `Authorization` and
 * `PRIVATE-TOKEN`.
 *
 * | kind          | GitHub                   | GitLab                |
 * |---------------|--------------------------|-----------------------|
 * | `pat`         | `Authorization: token`   | `PRIVATE-TOKEN`       |
 * | `fine-grained`| `Authorization: Bearer`  | unsupported           |
 * | `oauth`       | `Authorization: Bearer`  | `Authorization: Bearer`|
 * | `job`         | unsupported               | `job-token`           |
 * | `installation`| `Authorization: Bearer`  | unsupported           |
 */
export function buildAuthHeaders(
  credential: Credential,
  profile: HostProfile,
): Record<string, string> {
  const placement = profile.auth[credential.kind];
  if (placement === undefined) {
    throw new AuthError(`a ${String(credential.kind)} token is not supported on ${profile.id}`, {
      host: profile.id,
    });
  }
  if (placement.type === 'access-token') return {};
  switch (placement.format) {
    case 'token':
      return { [placement.name]: `token ${credential.token}` };
    case 'bearer':
      return { [placement.name]: `Bearer ${credential.token}` };
    case 'raw':
      return { [placement.name]: credential.token };
  }
}
