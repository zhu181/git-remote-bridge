/**
 * Shared host response/error normalization — host-expansion spec §5.8 and slice S3.
 *
 * The canonical taxonomy and per-host profiles already live in `errors/`; this module gives
 * adapters the small shared helpers they need around a response: extracting the host error
 * envelope, reusing profile status overrides with request-id header fallback, and mapping
 * HTTP-200 logical failures (CNB `{merged:false}`) to `ConflictError` without new error classes.
 */

import { ConflictError, ValidationError } from './classes.js';
import type { BridgeError, ErrorContext } from './base.js';
import { extractHostCode, fromHostError, type HostErrorInput } from './from-host.js';
import {
  hostErrorCode,
  hostErrorMessage,
  hostErrorProfile,
  hostValidationFields,
  hostStatusCategory,
  type HostErrorCategory,
  type HostErrorProfile,
} from './host-error-profiles.js';
import type { HostId } from '../model/index.js';
import { HOST_PROFILES } from '../transport/profile.js';

/** The host-native pieces extracted from one error payload. */
export interface HostErrorEnvelope {
  readonly host: HostId;
  /** Host message when the profile's extractor found one. */
  readonly message: string | undefined;
  /** Host-native code, e.g. GitHub `Not Found`, CNB `errcode`. */
  readonly code: string | undefined;
  /** Client-safe validation fields when the error payload carries them. */
  readonly fields: Record<string, string> | undefined;
  /** The payload exactly as received (bytes when supplied, otherwise the parsed body). */
  readonly raw: unknown;
}

/**
 * Extract the canonical error envelope from a host error body using the host profile's
 * message/code/validation extractors. Non-JSON and unrecognized shapes yield undefined pieces
 * rather than throwing.
 */
export function extractHostErrorEnvelope(
  host: HostId,
  body: unknown,
  rawText?: string,
): HostErrorEnvelope {
  return {
    host,
    message: hostErrorMessage(host, body),
    code: hostErrorCode(host, body),
    fields: hostValidationFields(host, body),
    raw: rawText ?? body,
  };
}

/** Read the first non-empty host request-id header for a host. */
export function requestIdFromHeaders(
  host: HostId,
  headers: Record<string, string> | undefined,
): string | undefined {
  if (headers === undefined) return undefined;
  const lower: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    lower[name.toLowerCase()] = value;
  }
  for (const name of HOST_PROFILES[host].requestIdHeaders) {
    const value = lower[name.toLowerCase()];
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  return undefined;
}

export interface NormalizeHostErrorInput extends HostErrorInput {
  /** Response headers; used for request-id headers when `requestId` was not supplied. */
  headers?: Record<string, string> | undefined;
}

/**
 * Normalize a non-2xx host response through the existing host error profiles and status
 * overrides. Gitee `X-Request-Id` (and equivalent profile headers) populates
 * `details.hostRequestId` when the caller did not pass one.
 */
export function normalizeHostError(input: NormalizeHostErrorInput): BridgeError {
  const requestId = input.requestId ?? requestIdFromHeaders(input.host, input.headers);
  const { headers: _headers, ...hostInput } = input;
  return fromHostError({ ...hostInput, requestId });
}

/** Profile-driven status category for adapter error handling. */
export function hostErrorCategory(host: HostId, status: number): HostErrorCategory {
  return hostStatusCategory(host, status);
}

export function hostProfileForErrors(host: HostId): HostErrorProfile {
  return hostErrorProfile(host);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface LogicalFailureInput {
  host: HostId;
  /** Operation id, e.g. `pullRequests.merge`. */
  operation?: string | undefined;
  /** HTTP status of the successful response. */
  status: number;
  /** Parsed response body. */
  body: unknown;
  /** Raw response text, when available (preserved as `raw`). */
  rawText?: string | undefined;
  remote?: string | undefined;
  requestId?: string | undefined;
  headers?: Record<string, string> | undefined;
}

/**
 * Map a host's HTTP-2xx logical failure to the canonical conflict class — spec §5.8.
 *
 * CNB returns HTTP 200 `{merged:false, message?}` for a merge that did not happen. The mapped
 * `ConflictError` carries the host message, status 200, host code (if any), request id, and the
 * preserved raw payload. Returns undefined when the response is not a logical failure.
 */
export function logicalFailureError(input: LogicalFailureInput): BridgeError | undefined {
  if (input.status < 200 || input.status >= 300) return undefined;
  if (input.host !== 'cnb' || !isRecord(input.body) || input.body.merged !== false) {
    return undefined;
  }
  if (
    input.operation !== undefined &&
    input.operation !== 'pullRequests.merge' &&
    input.operation !== 'pullRequests.mergeSquash' &&
    input.operation !== 'pullRequests.mergeRebase'
  ) {
    return undefined;
  }
  const message =
    hostErrorMessage(input.host, input.body) ?? 'CNB reported that the merge did not complete';
  const requestId = input.requestId ?? requestIdFromHeaders(input.host, input.headers);
  const context: ErrorContext = {
    host: input.host,
    remote: input.remote,
    operation: input.operation,
    status: input.status,
    hostCode: extractHostCode(input.host, input.body),
    raw: input.rawText ?? input.body,
    ...(requestId === undefined ? {} : { details: { hostRequestId: requestId } }),
  };
  return new ConflictError(message, context);
}

/** Throw the mapped logical failure when the successful response represents one. */
export function assertNoLogicalFailure(input: LogicalFailureInput): void {
  const error = logicalFailureError(input);
  if (error !== undefined) throw error;
}

/** Validate that a decoded JSON body exists when the caller requires an object. */
export function requireJsonObject(
  value: unknown,
  operation: string,
  what = 'response body',
): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ValidationError(`invalid ${what} for ${operation}: expected a JSON object`, {
      details: { fields: { body: 'must be a JSON object' } },
    });
  }
  return value;
}
