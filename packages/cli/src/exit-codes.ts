/**
 * The CLI exit-code table — spec chapter 09 §7.2.
 *
 * This file is the ONLY place in the CLI where an exit code is written down. The table mirrors
 * chapter 09 §7.2 exactly: the exit code is a pure function of the error class, so the class →
 * code → exit mapping lives here and nowhere else.
 *
 * The rules of chapter 09 §7.2:
 *
 * | Exit | Meaning                    | Classes                                                                                                   |
 * |------|----------------------------|-----------------------------------------------------------------------------------------------------------|
 * | 0    | success                    | —                                                                                                          |
 * | 1    | unexpected internal error  | `InternalError`                                                                                            |
 * | 2    | invalid input              | `ValidationError`, `RepoRefInvalidError`, `RepoHostMismatchError`                                          |
 * | 3    | conflict                   | `ConflictError`                                                                                            |
 * | 4    | not found                  | `NotFoundError`                                                                                            |
 * | 64   | usage / addressing error   | `RemoteNotFoundError`, `AmbiguousRemoteError`                                                               |
 * | 69   | configuration or credential | `ConfigNotFoundError`, `ConfigInvalidError`, `CredentialNotFoundError`, `CredentialHostMismatchError`       |
 * | 70   | upstream failure           | `HostUnavailableError`, `NetworkError`, `UpstreamError`                                                     |
 * | 75   | rate limited               | `RateLimitError`                                                                                           |
 * | 77   | authentication failure     | `AuthError`, `PermissionError`                                                                              |
 * | 78   | unsupported capability     | `CapabilityUnsupportedError`                                                                                |
 * | 124  | timeout                    | `TimeoutError`                                                                                             |
 */

import { isBridgeError, type ErrorCode } from '@git-remote-bridge/core';

/** Exit code of a successful run. */
export const EXIT_SUCCESS = 0;

/**
 * The exit code of every meaning of chapter 09 §7.2.
 */
export const EXIT_CODES = {
  /** success */
  success: 0,
  /** unexpected internal error */
  internalError: 1,
  /** invalid input */
  invalidInput: 2,
  /** conflict */
  conflict: 3,
  /** not found */
  notFound: 4,
  /** usage / addressing error */
  usageError: 64,
  /** configuration or credential error */
  configurationError: 69,
  /** upstream failure */
  upstreamError: 70,
  /** rate limited */
  rateLimited: 75,
  /** authentication / authorization failure */
  authError: 77,
  /** unsupported capability */
  unsupportedCapability: 78,
  /** timeout */
  timeout: 124,
} as const;

/**
 * The complete class → exit-code table of chapter 09 §7.2, keyed by the stable error `code`
 * (chapter 09 §2.1). Every code of the closed taxonomy appears exactly once.
 */
export const ERROR_EXIT_CODES: Readonly<Record<ErrorCode, number>> = {
  internal_error: EXIT_CODES.internalError,
  invalid_input: EXIT_CODES.invalidInput,
  repo_ref_invalid: EXIT_CODES.invalidInput,
  repo_host_mismatch: EXIT_CODES.invalidInput,
  conflict: EXIT_CODES.conflict,
  not_found: EXIT_CODES.notFound,
  remote_not_found: EXIT_CODES.usageError,
  remote_ambiguous: EXIT_CODES.usageError,
  config_not_found: EXIT_CODES.configurationError,
  config_invalid: EXIT_CODES.configurationError,
  credential_not_found: EXIT_CODES.configurationError,
  credential_host_mismatch: EXIT_CODES.configurationError,
  host_unavailable: EXIT_CODES.upstreamError,
  network_error: EXIT_CODES.upstreamError,
  upstream_error: EXIT_CODES.upstreamError,
  rate_limited: EXIT_CODES.rateLimited,
  auth_failed: EXIT_CODES.authError,
  permission_denied: EXIT_CODES.authError,
  unsupported_capability: EXIT_CODES.unsupportedCapability,
  timeout: EXIT_CODES.timeout,
};

/**
 * The human reading of the table. It carries no behaviour; the CLI prints meanings only through
 * the rendering of chapter 07 §6.
 */
export const EXIT_CODE_MEANINGS: ReadonlyArray<{
  exit: number;
  meaning: string;
  classes: string;
}> = [
  { exit: 0, meaning: 'success', classes: '—' },
  { exit: 1, meaning: 'unexpected internal error', classes: 'InternalError' },
  {
    exit: 2,
    meaning: 'invalid input',
    classes: 'ValidationError, RepoRefInvalidError, RepoHostMismatchError',
  },
  { exit: 3, meaning: 'conflict', classes: 'ConflictError' },
  { exit: 4, meaning: 'not found', classes: 'NotFoundError' },
  {
    exit: 64,
    meaning: 'usage / addressing error',
    classes: 'RemoteNotFoundError, AmbiguousRemoteError',
  },
  {
    exit: 69,
    meaning: 'configuration or credential error',
    classes:
      'ConfigNotFoundError, ConfigInvalidError, CredentialNotFoundError, CredentialHostMismatchError',
  },
  {
    exit: 70,
    meaning: 'upstream failure',
    classes: 'HostUnavailableError, NetworkError, UpstreamError',
  },
  { exit: 75, meaning: 'rate limited', classes: 'RateLimitError' },
  {
    exit: 77,
    meaning: 'authentication / authorization failure',
    classes: 'AuthError, PermissionError',
  },
  { exit: 78, meaning: 'unsupported capability', classes: 'CapabilityUnsupportedError' },
  { exit: 124, meaning: 'timeout', classes: 'TimeoutError' },
];

/**
 * The exit code of a failure.
 *
 * A bridge error is mapped through the table above; anything else is an unexpected internal
 * error and exits 1. The CLI never exits 0 on failure.
 */
export function exitCodeFor(error: unknown): number {
  if (isBridgeError(error)) {
    return ERROR_EXIT_CODES[error.code];
  }
  return EXIT_CODES.internalError;
}
