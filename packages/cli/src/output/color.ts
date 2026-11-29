/**
 * Colour handling — spec chapter 07 §2 and §4.
 *
 * Colour is used only by the table renderer (header row and the `STATE` column). It is off when
 * stdout is not a terminal, when `NO_COLOR` is set, when `--no-color` is given and when
 * `--color never` is given.
 */

/** The ANSI escapes the CLI uses. */
export const ANSI = {
  reset: '[0m',
  bold: '[1m',
  green: '[32m',
  red: '[31m',
  yellow: '[33m',
  magenta: '[35m',
  cyan: '[36m',
} as const;

/** The colour modes of `--color`. */
export type ColorMode = 'auto' | 'always' | 'never';

/**
 * Decide whether colour is used.
 */
export function useColor(
  mode: ColorMode,
  isTTY: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (mode === 'never') return false;
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') return false;
  if (mode === 'always') return true;
  return isTTY;
}

/**
 * The colour of a state cell.
 */
export function stateColor(value: string): string | undefined {
  switch (value) {
    case 'open':
      return ANSI.green;
    case 'closed':
      return ANSI.red;
    case 'merged':
      return ANSI.magenta;
    case 'draft':
      return ANSI.yellow;
    default:
      return undefined;
  }
}
