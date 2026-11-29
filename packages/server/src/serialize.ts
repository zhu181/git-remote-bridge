/**
 * The JSON serialisation of the HTTP surface — spec chapter 08 §3 and §6.2.
 *
 * The wire representation of a canonical resource is the canonical model verbatim, in
 * camelCase (chapter 08 §3.1). Optional members are omitted, never `null`.
 */

import type { Page } from '@git-remote-bridge/core';

/** The media type of every response body — chapter 08 §6.1. */
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** Serialise a value to the wire. */
export function serializeBody(value: unknown): string {
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error('the response body is not serialisable');
  return text;
}

/**
 * The wire shape of a collection — `Page<T>` of chapter 08 §6.2: `{ items, cursor? }`.
 *
 * The cursor is opaque and is passed through unchanged; it is omitted on the last page.
 */
export function serializePage<T>(page: Page<T>): { items: T[]; cursor?: string } {
  if (page.cursor === undefined) return { items: page.items };
  return { items: page.items, cursor: page.cursor };
}
