/**
 * Inline-DTO support for mapping unit tests — spec chapter 7 §7.5.
 *
 * Mapping tests under `packages/core/test/unit/mapping/<host>/` build a provider from
 * hand-written response DTOs instead of fixture files. The helpers here keep those inline
 * exchanges typed and make the synthetic request stack identical to the fixture harness.
 */
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { normalizeIssueNumber, type HostId, type RecordedExchange } from '../../src/index.js';

import {
  ISSUE_NUMBER,
  buildHarnessWithExchanges,
  type HarnessOptions,
  type ScenarioHarness,
} from './harness.js';

/** A single hand-written HTTP response replayed by an inline mapping test. */
export interface InlineResponse {
  method?: string;
  path: string;
  query?: Record<string, string>;
  status?: number;
  headers?: Record<string, string>;
  /** JSON-serializable response body. Mutually exclusive with `rawBody`. */
  body?: unknown;
  /** Raw response body text used as-is instead of JSON-stringifying `body`. */
  rawBody?: string;
  delayMs?: number;
}

/** Convert an inline JSON response description into a `RecordedExchange`. */
export function jsonExchange(input: InlineResponse): RecordedExchange {
  const status = input.status ?? 200;
  const body =
    input.rawBody ??
    (input.body === undefined
      ? status >= 200 && status < 300
        ? '{}'
        : ''
      : JSON.stringify(input.body));
  return {
    method: (input.method ?? 'GET').toUpperCase(),
    path: input.path,
    ...(input.query === undefined ? {} : { query: input.query }),
    status,
    headers: input.headers ?? { 'content-type': 'application/json' },
    body,
    ...(input.delayMs === undefined ? {} : { delayMs: input.delayMs }),
  };
}

/** Convert several inline response descriptions into recorded exchanges, in order. */
export function jsonExchanges(inputs: InlineResponse[]): RecordedExchange[] {
  return inputs.map(jsonExchange);
}

/** Build a provider harness directly from inline DTO responses (never fixture files). */
export function buildMappingHarness(
  host: HostId,
  responses: InlineResponse[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(host, jsonExchanges(responses), options);
}

/**
 * A host-appropriate issue selector from a numeric fixture value.
 *
 * Numeric hosts receive a number; string-number hosts (Gitee, GitCode, CNB) receive the string
 * form so mapping tests exercise host-native issue identifiers.
 */
export function issueNumberFor(
  host: HostId,
  value: number | string = ISSUE_NUMBER,
): number | string {
  return normalizeIssueNumber(host, typeof value === 'number' ? String(value) : value);
}

/** A synthetic response carrying a JSON body, for concise inline exchange tables. */
export function response(
  path: string,
  body?: unknown,
  init: Omit<InlineResponse, 'path' | 'body'> = {},
): InlineResponse {
  return { path, ...init, ...(body === undefined ? {} : { body }) };
}
