/**
 * Error rendering — spec chapter 09 §7.1 and chapter 07 §6.
 *
 * Errors go to standard error; standard output stays empty on failure. The text form is
 *
 * ```
 * grb: not_found: repository "zhu181/nope" not found on github
 *   host: github
 *   remote: gh-main
 *   operation: repos.get
 *   status: 404
 *   retryable: no
 * ```
 *
 * and the JSON form is the error envelope of chapter 09 §9.2 on standard error.
 */

import {
  AmbiguousRemoteError,
  CapabilityUnsupportedError,
  RemoteNotFoundError,
  ValidationError,
  isBridgeError,
  toErrorPayload,
  type BridgeError,
} from '@git-remote-bridge/core';

/** The hint of the destructive gate — chapter 07 §3.4 D1. */
export const DESTRUCTIVE_HINT = 'destructive operation: re-run with --yes to confirm';

/**
 * A validation failure with its fields and an optional hint.
 */
export function validationError(
  message: string,
  fields: Record<string, string>,
  hint?: string,
): ValidationError {
  const error = new ValidationError(message, { details: { fields } });
  if (hint !== undefined) error.hint = hint;
  return error;
}

/**
 * The failure of a destructive command that was not confirmed — chapter 07 §3.4 D1.
 */
export function destructiveError(what: string): ValidationError {
  return validationError(
    `${what} is a destructive operation`,
    { yes: '--yes is required' },
    DESTRUCTIVE_HINT,
  );
}

/**
 * Render a failure as the text form of chapter 09 §7.1.
 */
export function renderErrorText(error: unknown): string {
  if (!isBridgeError(error)) {
    return 'grb: internal_error: internal error';
  }
  const lines: string[] = [`grb: ${error.code}: ${error.message}`];

  if (error.host !== undefined) lines.push(`  host: ${error.host}`);
  if (error.remote !== undefined) lines.push(`  remote: ${error.remote}`);
  if (error.operation !== undefined) lines.push(`  operation: ${error.operation}`);
  if (error.status !== undefined) lines.push(`  status: ${error.status}`);
  if (error.hostCode !== undefined) lines.push(`  hostCode: ${error.hostCode}`);
  lines.push(`  retryable: ${error.retryable ? 'yes' : 'no'}`);

  lines.push(...detailLines(error));

  if (error.hint !== undefined && error.hint.length > 0) {
    lines.push(`  hint: ${error.hint}`);
  }

  return lines.join('\n');
}

/**
 * The class-specific detail lines of chapter 09 §7.1 T3.
 */
function detailLines(error: BridgeError): string[] {
  const lines: string[] = [];

  if (error instanceof ValidationError) {
    const fields = error.details?.fields;
    if (fields !== undefined) {
      for (const [field, message] of Object.entries(fields)) {
        lines.push(`  ${field}: ${message}`);
      }
    }
    return lines;
  }

  if (error instanceof CapabilityUnsupportedError) {
    lines.push(`  capability: ${error.capability}`);
    return lines;
  }

  if (error instanceof AmbiguousRemoteError) {
    const candidates = error.details?.candidates ?? [];
    for (const candidate of candidates) {
      lines.push(`  candidate: ${candidate.name} (${candidate.host}, ${candidate.account ?? '-'})`);
    }
    return lines;
  }

  if (error instanceof RemoteNotFoundError) {
    const configured = error.details?.configured ?? [];
    for (const name of configured) {
      lines.push(`  configured: ${name}`);
    }
  }

  return lines;
}

/**
 * Render a failure as the JSON envelope of chapter 09 §9.2.
 */
export function renderErrorJson(error: unknown): string {
  return JSON.stringify(toErrorPayload(error), null, 2);
}
