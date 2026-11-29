/**
 * Credential redaction — spec chapter 07 §7 S3.
 *
 * "The CLI redacts anything that looks like a credential before printing it. The token
 * resolved for the current command is replaced with `<redacted>` in every rendered string."
 *
 * Chapter 05 §9.3 redacts headers, query parameters and body fields inside the transport;
 * this module redacts the *value* of a credential wherever it would reach a rendered
 * string — a message, a table cell, a JSON document or a diagnostic.
 */

import { REDACTED } from '@git-remote-bridge/core';

/** The shortest value that is treated as a credential. */
const MIN_SECRET_LENGTH = 4;

/** The environment variables that hold a credential. */
const CREDENTIAL_ENV_VARS: readonly string[] = [
  'GRB_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GITLAB_TOKEN',
  'GITEA_TOKEN',
  'FORGEJO_TOKEN',
  'CODEBERG_TOKEN',
  'BITBUCKET_TOKEN',
];

/**
 * Replace every occurrence of a secret with `<redacted>`.
 *
 * Values shorter than four characters are ignored: replacing them would corrupt unrelated
 * text without protecting anything meaningful.
 */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret === undefined || secret.length < MIN_SECRET_LENGTH) continue;
    result = result.split(secret).join(REDACTED);
  }
  return result;
}

/** The places a credential can hide. */
export interface SecretSources {
  /** The value of the `--token` flag. */
  token?: string | undefined;
  /** The credential of the resolved remote. */
  remote?: { credential?: { token?: string | null } | undefined } | undefined;
  /** The inline tokens of the configured remotes. */
  config?: { remotes?: Record<string, { token?: string | null } | undefined> } | undefined;
  /** The environment of the run. */
  env?: Record<string, string | undefined> | undefined;
}

/**
 * Collect every value that must never reach the output.
 */
export function collectSecrets(sources: SecretSources): string[] {
  const secrets: (string | undefined)[] = [sources.token];

  const credential = sources.remote?.credential?.token;
  if (credential !== undefined && credential !== null) secrets.push(credential);

  for (const entry of Object.values(sources.config?.remotes ?? {})) {
    if (entry?.token !== undefined && entry.token !== null) secrets.push(entry.token);
  }

  const env = sources.env ?? {};
  for (const name of CREDENTIAL_ENV_VARS) {
    secrets.push(env[name]);
  }

  return secrets.filter((value): value is string => value !== undefined);
}
