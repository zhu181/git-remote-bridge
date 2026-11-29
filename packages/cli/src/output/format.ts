/**
 * Cell formatting — spec chapter 07 §4.
 *
 * The rules are fixed by the spec:
 *
 * - `null` and `undefined` become `-`;
 * - an empty string and an empty array become an empty cell;
 * - a cell is truncated to 60 characters, with an ellipsis (the `BODY` column of the comment
 *   list is truncated to 60 characters *without* an ellipsis).
 */

import type { FlagValue } from '../args.js';

/** The maximum length of one table cell. */
export const MAX_CELL_WIDTH = 60;

/**
 * Render one value as a table cell.
 */
export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (Array.isArray(value)) {
    if (value.length === 0) return '';
    return value.map((entry) => formatCell(entry)).join(', ');
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return value.toString();
  return JSON.stringify(value) ?? '';
}

/**
 * Truncate a cell to the given width.
 *
 * With `ellipsis` the result is at most `width` characters long and ends with `…`; without it
 * the text is cut at exactly `width` characters.
 */
export function truncate(text: string, width: number = MAX_CELL_WIDTH, ellipsis = true): string {
  if (text.length <= width) return text;
  if (!ellipsis) return text.slice(0, width);
  return `${text.slice(0, Math.max(0, width - 1))}…`;
}

/**
 * Read a flag value as a string, or `undefined` when the flag was not given.
 */
export function stringFlag(
  values: Readonly<Record<string, FlagValue>>,
  name: string,
): string | undefined {
  const value = values[name];
  if (typeof value === 'string') return value;
  return undefined;
}

/**
 * Read a flag value as a boolean. Absent flags are `false`.
 */
export function booleanFlag(values: Readonly<Record<string, FlagValue>>, name: string): boolean {
  return values[name] === true;
}

/**
 * Read a flag value as a list of strings. Absent flags give an empty list.
 */
export function listFlag(values: Readonly<Record<string, FlagValue>>, name: string): string[] {
  const value = values[name];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return [value];
  return [];
}

/**
 * Read a flag value as a number, or `undefined` when the flag was not given.
 */
export function numberFlag(
  values: Readonly<Record<string, FlagValue>>,
  name: string,
): number | undefined {
  const value = values[name];
  if (typeof value === 'number') return value;
  return undefined;
}
