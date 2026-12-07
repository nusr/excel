import type { PasteMode, PasteOperation, PasteOptions, ResultType, StyleType } from '../types';

const PASTE_OPERATIONS = new Set<string>(['add', 'subtract', 'multiply', 'divide']);
export function isPasteOperation(mode: string): mode is PasteOperation {
  return PASTE_OPERATIONS.has(mode);
}

/** Content modes that carry a value an operation can combine with the target. */
export const VALUE_PASTE_MODES = new Set<PasteMode>([
  'all',
  'values',
  'formulas',
  'formulasAndNumberFormats',
  'valuesAndNumberFormats',
  'allExceptBorders',
  'allMergingConditionalFormats',
]);

/** `existing (op) source`; undefined when either side is not numeric (the cell is skipped). */
export function applyPasteOperation(
  operation: PasteOperation,
  existing: ResultType,
  source: ResultType,
): ResultType | undefined {
  const a = Number(existing === '' ? 0 : existing);
  const b = Number(source === '' ? 0 : source);
  if (Number.isNaN(a) || Number.isNaN(b)) return undefined;
  if (operation === 'divide' && b === 0) return '#DIV/0!';
  const value =
    operation === 'add'
      ? a + b
      : operation === 'subtract'
        ? a - b
        : operation === 'multiply'
          ? a * b
          : a / b;
  return Number(value.toPrecision(15));
}

/** Splits a legacy single mode (`transpose`, `skipBlanks`, `add` …) into content + switches. */
export function normalizePasteMode(
  mode: PasteMode,
  options: PasteOptions = {},
): { content: PasteMode; options: PasteOptions } {
  const opts: PasteOptions = { ...options };
  if (mode === 'transpose') return { content: 'all', options: { ...opts, transpose: true } };
  if (mode === 'skipBlanks') return { content: 'all', options: { ...opts, skipBlanks: true } };
  if (isPasteOperation(mode)) return { content: 'values', options: { ...opts, operation: mode } };
  return { content: mode, options: opts };
}

/** Swaps rows and columns of a ragged grid; missing cells become `fill`. */
export function transposeGrid<T>(grid: T[][], fill: T): T[][] {
  const cols = grid.reduce((count, row) => Math.max(count, row.length), 0);
  return Array.from({ length: cols }, (_, c) =>
    Array.from({ length: grid.length }, (_, r) => grid[r]?.[c] ?? fill),
  );
}

/** Whether a pasted grid cell has neither a value nor any style. */
export function isBlankPasteCell(value: ResultType | undefined, style?: Partial<StyleType>) {
  return (value === undefined || value === '') && (!style || Object.keys(style).length === 0);
}
