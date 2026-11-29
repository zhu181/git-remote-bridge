/**
 * Authentication headers — spec chapter 05 §4.
 *
 * The transport consumes the result of credential resolution (owned by issue #5, spec chapter 03
 * §6) and never guesses the token kind: `kind` is explicit.
 */

import { AuthError } from '../errors/index.js';
import type { HostId } from '../model/index.js';
import type { HostProfile } from './profile.js';

/**
 * The token kinds the transport understands — spec chapter 05 §4.1.
 */
export type TokenKind = 'pat' | 'fine-grained' | 'oauth' | 'job' | 'installation';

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
  if (profile.id === 'github') return githubAuthHeaders(credential);
  return gitlabAuthHeaders(credential);
}

/** The GitHub column of the §4.2 table. */
function githubAuthHeaders(credential: Credential): Record<string, string> {
  switch (credential.kind) {
    case 'pat':
      return { Authorization: `token ${credential.token}` };
    case 'fine-grained':
    case 'oauth':
    case 'installation':
      return { Authorization: `Bearer ${credential.token}` };
    case 'job':
      throw new AuthError('a job token is not supported on github', { host: 'github' });
    default:
      throw unsupported(credential, 'github');
  }
}

/** The GitLab column of the §4.2 table. */
function gitlabAuthHeaders(credential: Credential): Record<string, string> {
  switch (credential.kind) {
    case 'pat':
      return { 'PRIVATE-TOKEN': credential.token };
    case 'oauth':
      return { Authorization: `Bearer ${credential.token}` };
    case 'job':
      return { 'job-token': credential.token };
    case 'fine-grained':
    case 'installation':
      throw new AuthError(`a ${credential.kind} token is not supported on gitlab`, {
        host: 'gitlab',
      });
    default:
      throw unsupported(credential, 'gitlab');
  }
}

/** The error of an unknown token kind. */
function unsupported(credential: Credential, host: HostId): AuthError {
  return new AuthError(`a ${String(credential.kind)} token is not supported on ${host}`, { host });
}
