/**
 * The output renderers — spec chapter 07 §4.
 *
 * Three shapes exist and the CLI never mixes them:
 *
 * - a **table** for a list of resources;
 * - a **key/value block** for exactly one resource;
 * - **canonical JSON** for machine consumers — the model object verbatim at the top level, or
 *   the list envelope `{ items, cursor }`.
 */

import { ANSI, stateColor } from './color.js';
import { formatCell, truncate } from './format.js';

/** One column of a table. */
export interface Column {
  /** The key of the row object that holds the value. */
  readonly key: string;
  /** The header of the column. */
  readonly label: string;
  /** True when the cell may be coloured by its state. */
  readonly state?: boolean;
}

/** The options of the table renderer. */
export interface TableOptions {
  /** True when ANSI colour may be used. */
  readonly color: boolean;
  /** The width the table may use; the rightmost columns are dropped when it does not fit. */
  maxWidth?: number;
}

/**
 * The width of the key column of a key/value block.
 *
 * The examples of chapter 07 §3.3 align the value at column 16.
 */
const KEY_COLUMN_WIDTH = 16;

/**
 * Render a table.
 *
 * The columns are padded to the width of their widest cell; two spaces separate the columns.
 * A missing value is `-`, an empty value is an empty cell (chapter 07 §4).
 */
export function renderTable(
  columns: readonly Column[],
  rows: readonly Readonly<Record<string, unknown>>[],
  options: TableOptions,
): string {
  let visible = columns;
  let layout = layoutTable(visible, rows);
  let width = tableWidth(layout.widths);

  // A table is never wider than the terminal — the rightmost columns are dropped, in reverse
  // order of priority, until the table fits (chapter 07 §4.5 rule 5).
  const maxWidth = options.maxWidth;
  while (maxWidth !== undefined && maxWidth > 0 && width > maxWidth && visible.length > 1) {
    visible = visible.slice(0, -1);
    layout = layoutTable(visible, rows);
    width = tableWidth(layout.widths);
  }

  const lines: string[] = [];
  lines.push(renderRow(layout.header, layout.widths, undefined, options));
  for (const cells of layout.body) {
    lines.push(renderRow(cells, layout.widths, visible, options));
  }
  return lines.join('\n');
}

/** The header, the cells and the column widths of a table. */
function layoutTable(
  columns: readonly Column[],
  rows: readonly Readonly<Record<string, unknown>>[],
): {
  header: string[];
  body: string[][];
  widths: number[];
} {
  const header = columns.map((column) => column.label.toUpperCase());
  const body = rows.map((row) => columns.map((column) => truncate(formatCell(row[column.key]))));
  const widths = header.map((label, index) => {
    let width = label.length;
    for (const cells of body) {
      const length = (cells[index] ?? '').length;
      if (length > width) width = length;
    }
    return width;
  });
  return { header, body, widths };
}

/** The width of a table with the given column widths. */
function tableWidth(widths: readonly number[]): number {
  const total = widths.reduce((sum, width) => sum + width, 0);
  return total + Math.max(0, widths.length - 1) * 2;
}

/** Render one padded row. */
function renderRow(
  cells: readonly string[],
  widths: readonly number[],
  columns: readonly Column[] | undefined,
  options: TableOptions,
): string {
  return cells
    .map((cell, index) => {
      const width = widths[index] ?? cell.length;
      const padded = cell.padEnd(width);
      if (options.color && columns !== undefined) {
        const column = columns[index];
        if (column?.state === true) {
          const colour = stateColor(cell);
          if (colour !== undefined) return `${colour}${padded}${ANSI.reset}`;
        }
      }
      return padded;
    })
    .join('  ')
    .trimEnd();
}

/**
 * Render a key/value block.
 *
 * The keys are the canonical field names of the resource; the values follow the same cell rules
 * as a table.
 */
export function renderKeyValue(pairs: readonly (readonly [string, unknown])[]): string {
  const width = pairs.reduce(
    (longest, [key]) => Math.max(longest, key.length + 2),
    KEY_COLUMN_WIDTH,
  );
  return pairs
    .map(([key, value]) => `${key.padEnd(width)}${formatCell(value)}`.trimEnd())
    .join('\n');
}

/**
 * Render canonical JSON.
 *
 * `undefined` fields are dropped (the model carries them as `undefined`, never as `null`) and
 * `null` is kept — the JSON is the model, verbatim.
 */
export function renderJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/**
 * The list envelope of chapter 07 §4: `{ items, cursor }`.
 */
export function listEnvelope(
  items: readonly unknown[],
  cursor?: string | null,
): {
  items: unknown[];
  cursor: string | null;
} {
  return { items: [...items], cursor: cursor ?? null };
}
