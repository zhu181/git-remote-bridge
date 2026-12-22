/**
 * Redaction of secrets — spec chapter 05 §9.3.
 *
 * Redaction is applied in three places: outgoing header logs, error messages and error bodies.
 * The rules are fixed by the spec; the lists below are transcribed from it verbatim.
 */

/** The placeholder every redacted value is replaced with — spec chapter 05 §9.3. */
export const REDACTED = '<redacted>';

/**
 * The header names whose value is replaced with `<redacted>` — spec chapter 05 §9.3.
 *
 * Matched case-insensitively.
 */
export const REDACTED_HEADER_NAMES: readonly string[] = [
  'authorization',
  'private-token',
  'job-token',
  'proxy-authorization',
  'x-api-key',
  'x-auth-token',
  'api-key',
  'cookie',
  'set-cookie',
];

/**
 * The query parameters whose value is replaced with `<redacted>` — spec chapter 05 §9.3.
 */
export const REDACTED_QUERY_PARAMS: readonly string[] = [
  'access_token',
  'private_token',
  'token',
  'api_key',
  'apikey',
  'signature',
  'client_secret',
  'refresh_token',
  'access-token',
  'private-token',
  'api-key',
];

/**
 * The JSON body fields whose value is replaced with `<redacted>` — spec chapter 05 §9.3.
 */
export const REDACTED_BODY_FIELDS: readonly string[] = [
  'token',
  'access_token',
  'refresh_token',
  'private_token',
  'password',
  'secret',
  'client_secret',
  'authorization',
  'private-token',
];

const REDACTED_HEADER_SET = new Set(REDACTED_HEADER_NAMES);
const REDACTED_QUERY_SET = new Set(REDACTED_QUERY_PARAMS);
const REDACTED_BODY_SET = new Set(REDACTED_BODY_FIELDS);

/** The maximum length of a body kept in a log line or an error — spec chapter 05 §8.4. */
export const MAX_BODY_CHARS = 2048;

/**
 * Replace the value of every sensitive header with `<redacted>` — spec chapter 05 §9.3.
 */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = REDACTED_HEADER_SET.has(name.toLowerCase()) ? REDACTED : value;
  }
  return out;
}

/**
 * Whether a header name is one of the sensitive ones — spec chapter 05 §9.3.
 */
export function isRedactedHeader(name: string): boolean {
  return REDACTED_HEADER_SET.has(name.toLowerCase());
}

/**
 * Whether a query parameter is one of the sensitive ones — spec chapter 05 §9.3.
 */
export function isRedactedQueryParam(name: string): boolean {
  return REDACTED_QUERY_SET.has(name.toLowerCase().replace(/-/g, '_'));
}

/**
 * Whether a JSON body field is one of the sensitive ones — spec chapter 05 §9.3.
 */
export function isRedactedBodyField(name: string): boolean {
  return REDACTED_BODY_SET.has(name.toLowerCase());
}

/**
 * Redact a query string, keeping the parameter names — spec chapter 05 §9.3.
 *
 * The result is `a=1&access_token=<redacted>` — the key stays so that the request stays
 * diagnosable, the value does not.
 */
export function redactQueryString(query: string): string {
  const parts = query.split('&').filter((part) => part.length > 0);
  const out: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) {
      out.push(part);
      continue;
    }
    const name = part.slice(0, eq);
    const value = part.slice(eq + 1);
    out.push(isRedactedQueryParam(decodeSafe(name)) ? `${name}=${REDACTED}` : `${name}=${value}`);
  }
  return out.join('&');
}

/**
 * Redact a URL — the query string is redacted, the path is kept — spec chapter 05 §9.3.
 */
export function redactUrl(url: string): string {
  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex < 0) return withoutHash + hash;
  const base = withoutHash.slice(0, queryIndex);
  const query = withoutHash.slice(queryIndex + 1);
  return `${base}?${redactQueryString(query)}${hash}`;
}

/**
 * Redact a parsed JSON body — spec chapter 05 §9.3.
 *
 * The redaction is recursive over the whole body object; array elements are visited one level
 * deep. A body that is not an object is truncated to 2048 characters and left as-is.
 */
export function redactBody(body: unknown): unknown {
  if (body === null || typeof body !== 'object') {
    if (typeof body === 'string') return truncate(redactFormString(body));
    return body;
  }
  if (Array.isArray(body)) return body.map((element) => redactBodyElement(element));
  return redactBodyObject(body, true);
}

/** Redact sensitive form-encoded fields, e.g. Gitee's `access_token` — spec chapter 05 §9.3. */
export function redactFormString(body: string): string {
  return redactQueryString(body);
}

/**
 * Truncate a body text to 2048 characters — spec chapter 05 §8.4.
 */
export function truncate(text: string, max = MAX_BODY_CHARS): string {
  return text.length > max ? text.slice(0, max) : text;
}

/** Redact the keys of one object; `deep` controls whether nested containers are visited. */
function redactBodyObject(value: object, deep: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value) as Array<[string, unknown]>) {
    if (isRedactedBodyField(key)) {
      out[key] = REDACTED;
      continue;
    }
    if (deep && item !== null && typeof item === 'object') {
      out[key] = Array.isArray(item)
        ? item.map((element) => redactBodyElement(element))
        : redactBodyObject(item, true);
      continue;
    }
    out[key] = item;
  }
  return out;
}

/** Redact one array element: its own keys are visited, one level deep. */
function redactBodyElement(element: unknown): unknown {
  if (element === null || typeof element !== 'object' || Array.isArray(element)) return element;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(element)) {
    out[key] = isRedactedBodyField(key) ? REDACTED : item;
  }
  return out;
}

/** Decode a percent-encoded query parameter name, tolerating malformed input. */
function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
