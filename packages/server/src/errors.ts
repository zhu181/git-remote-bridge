/**
 * The error rendering of the HTTP surface — spec chapter 08 §8 and chapter 09 §8–§9.
 *
 * Two kinds of failure reach the wire:
 *
 *  - a `BridgeError` raised by the Provider (or by the remote resolution): rendered as the full
 *    `ErrorEnvelope` of chapter 09 §9, with the status of chapter 08 §8.2;
 *  - a failure of the HTTP layer itself: rendered as the minimal body of chapter 08 §8.3. Its
 *    `code` is not a member of the `ErrorCode` union, and the minimal body — no `class`, no
 *    `retryable` — is what marks the envelope as a server-level error.
 */

import {
  ERROR_HTTP_STATUSES,
  isBridgeError,
  type ErrorEnvelope,
  type ErrorPayload,
} from '@git-remote-bridge/core';

/**
 * The codes of the server-level errors of chapter 08 §8.3. They are deliberately kept apart
 * from the `ErrorCode` union of chapter 09 §2.1.
 */
export type ServerErrorCode = 'bad_request' | 'not_found' | 'method_not_allowed';

/** The minimal body of a server-level error — chapter 08 §8.3. */
export interface ServerErrorBody {
  readonly error: {
    readonly code: ServerErrorCode;
    readonly message: string;
  };
}

/**
 * A failure raised by the HTTP layer itself, never by the Provider.
 *
 * The class carries the marker `serverError`; the rendered body carries the minimal shape of
 * chapter 08 §8.3, which is how a client tells the two kinds of failure apart.
 */
export class ServerError extends Error {
  override readonly name = 'ServerError';
  /** Marker of the server-level errors of chapter 08 §8.3. */
  readonly serverError = true;
  readonly code: ServerErrorCode;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    code: ServerErrorCode,
    status: number,
    message: string,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.headers = headers;
  }
}

/** The server-level errors of chapter 08 §8.3, one per row of its table. */
export const serverErrors = {
  /** Malformed JSON body, or a body that fails the input type's shape check. */
  invalidJsonBody: (): ServerError => new ServerError('bad_request', 400, 'Invalid JSON body'),
  /** Body too large (> 1 MiB). */
  payloadTooLarge: (): ServerError => new ServerError('bad_request', 413, 'Payload too large'),
  /** Unknown route, including a wrong version prefix. */
  noSuchRoute: (): ServerError => new ServerError('not_found', 404, 'No such route'),
  /** Known path, wrong method. */
  methodNotAllowed: (allow: string): ServerError =>
    new ServerError('method_not_allowed', 405, 'Method not allowed', { Allow: allow }),
  /** Unexpected server fault — never leaks internals. */
  internalError: (): ServerError => new ServerError('bad_request', 500, 'Internal error'),
};

/** A rendered failure: the status, the body and the extra response headers. */
export interface RenderedError {
  readonly status: number;
  readonly body: ErrorEnvelope | ServerErrorBody;
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * Add the request id to the details of a payload (chapter 08 §8.1) and expose the reason of a
 * disabled capability there too (chapter 08 §5.3: `details.reason = "disabled"`).
 */
function decorate(payload: ErrorPayload, requestId: string): ErrorPayload {
  const details: Record<string, unknown> = { ...(payload.details ?? {}) };
  details['requestId'] = requestId;
  if (payload.capabilityReason === 'disabled') details['reason'] = 'disabled';
  return { ...payload, details };
}

/**
 * Render any throwable — chapter 08 §8.
 *
 * The status is a pure function of the error class (chapter 09 §8.2); the server never inspects
 * the host's status to pick its own.
 */
export function renderError(
  error: unknown,
  requestId: string,
  extraHeaders: Record<string, string> = {},
): RenderedError {
  if (error instanceof ServerError) {
    return {
      status: error.status,
      body: { error: { code: error.code, message: error.message } },
      headers: { 'X-GitRemote-Error-Code': error.code, ...error.headers, ...extraHeaders },
    };
  }
  if (isBridgeError(error)) {
    const payload = decorate(error.toPayload(), requestId);
    const headers: Record<string, string> = { 'X-GitRemote-Error-Code': payload.code };
    if (payload.code === 'rate_limited' && payload.retryAfterMs !== undefined) {
      headers['Retry-After'] = String(Math.ceil(payload.retryAfterMs / 1000));
    }
    return {
      status: ERROR_HTTP_STATUSES[payload.code],
      body: { error: payload },
      headers: { ...headers, ...extraHeaders },
    };
  }
  return {
    status: 500,
    body: { error: { code: 'bad_request', message: 'Internal error' } },
    headers: { 'X-GitRemote-Error-Code': 'bad_request', ...extraHeaders },
  };
}
