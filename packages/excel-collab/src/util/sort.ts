import type { IRange, ModelCellType, ResultType, SortOrder } from '../types';

function sortGroup(value: ResultType): number {
  if (value === '' || value === undefined || value === null) return 3;
  if (typeof value === 'number') return 0;
  if (typeof value === 'boolean') return 2;
  return 1;
}

/**
 * Orders values like Excel: numbers, then text (case-insensitive), then booleans.
 * Blank cells always sort last regardless of direction.
 */
export function compareSortValues(a: ResultType, b: ResultType, order: SortOrder): number {
  const groupA = sortGroup(a);
  const groupB = sortGroup(b);
  if (groupA === 3 || groupB === 3) return groupA - groupB;
  const direction = order === 'ascending' ? 1 : -1;
  if (groupA !== groupB) return (groupA - groupB) * direction;
  let result = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    result = a - b;
  } else if (typeof a === 'boolean' && typeof b === 'boolean') {
    result = Number(a) - Number(b);
  } else {
    result = String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
  }
  return result * direction;
}

export type CellLookup = (row: number, col: number) => ModelCellType | undefined;

function isBlank(cell: ModelCellType | undefined): boolean {
  return !cell || ((cell.value === '' || cell.value === undefined) && !cell.formula);
}

/**
 * Expands a cell into the contiguous block of non-empty cells around it, like Excel's
 * "current region". Returns the start cell alone when it has no neighbours.
 */
export function getCurrentRegion(
  getCell: CellLookup,
  start: { row: number; col: number },
  bounds: { rowCount: number; colCount: number },
): Omit<IRange, 'sheetId'> {
  return growRegion(getCell, { ...start, rowCount: 1, colCount: 1 }, bounds);
}

/** Grows `range` by every adjacent non-blank row and column until it is surrounded by blanks. */
function growRegion(
  getCell: CellLookup,
  range: Omit<IRange, 'sheetId'>,
  bounds: { rowCount: number; colCount: number },
): Omit<IRange, 'sheetId'> {
  let top = range.row;
  let bottom = range.row + range.rowCount - 1;
  let left = range.col;
  let right = range.col + range.colCount - 1;
  const rowHasData = (row: number, from: number, to: number) => {
    for (let col = from; col <= to; col++) if (!isBlank(getCell(row, col))) return true;
    return false;
  };
  const colHasData = (col: number, from: number, to: number) => {
    for (let row = from; row <= to; row++) if (!isBlank(getCell(row, col))) return true;
    return false;
  };
  let changed = true;
  while (changed) {
    changed = false;
    const colFrom = Math.max(0, left - 1);
    const colTo = Math.min(bounds.colCount - 1, right + 1);
    const rowFrom = Math.max(0, top - 1);
    const rowTo = Math.min(bounds.rowCount - 1, bottom + 1);
    if (top > 0 && rowHasData(top - 1, colFrom, colTo)) {
      top--;
      changed = true;
    }
    if (bottom < bounds.rowCount - 1 && rowHasData(bottom + 1, colFrom, colTo)) {
      bottom++;
      changed = true;
    }
    if (left > 0 && colHasData(left - 1, rowFrom, rowTo)) {
      left--;
      changed = true;
    }
    if (right < bounds.colCount - 1 && colHasData(right + 1, rowFrom, rowTo)) {
      right++;
      changed = true;
    }
  }
  return { row: top, col: left, rowCount: bottom - top + 1, colCount: right - left + 1 };
}

/**
 * Excel's "Remove Duplicates Warning": when a single-column selection sits next to more data,
 * returns the surrounding region so the user can choose to widen the operation to it.
 */
export function getExpansionRegion(
  getCell: CellLookup,
  selection: Omit<IRange, 'sheetId'>,
  bounds: { rowCount: number; colCount: number },
): Omit<IRange, 'sheetId'> | undefined {
  if (selection.colCount !== 1 || selection.rowCount < 2) return undefined;
  const region = growRegion(getCell, selection, bounds);
  return region.colCount > selection.colCount ? region : undefined;
}

/**
 * Treats the first row as a header when every filled cell in it is text and the sort column
 * holds at least one non-text value below it.
 */
export function hasHeaderRow(getCell: CellLookup, range: Omit<IRange, 'sheetId'>, col: number) {
  if (range.rowCount < 2) return false;
  let filled = 0;
  for (let c = range.col; c < range.col + range.colCount; c++) {
    const cell = getCell(range.row, c);
    if (isBlank(cell)) continue;
    if (typeof cell!.value !== 'string') return false;
    filled++;
  }
  if (filled === 0) return false;
  for (let r = range.row + 1; r < range.row + range.rowCount; r++) {
    const cell = getCell(r, col);
    if (!isBlank(cell) && typeof cell!.value !== 'string') return true;
  }
  return false;
}
