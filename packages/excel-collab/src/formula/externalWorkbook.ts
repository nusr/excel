import type { ExternalTableSnapshot, ExternalWorkbookSnapshot, ResultType } from '../types';
import { normalizeExternalWorkbookName, parseReference } from '../util';
import type { StructuredReference } from './structuredReference';

/**
 * Resolution of references into the read-only snapshots registered for external workbooks:
 * `[Book.xlsx]Sheet1!A1:B2`, `[Book.xlsx]TaxRate` and `[Book.xlsx]Table1[Amount]`. Everything here
 * is a pure lookup — the snapshot holds the values the source package carried, so formulas inside
 * it are never recalculated.
 */

type Snapshots = Record<string, ExternalWorkbookSnapshot> | undefined;
type CellMatrix = ResultType[][];

function snapshotOf(snapshots: Snapshots, workbook: string): ExternalWorkbookSnapshot | undefined {
  if (!snapshots) return undefined;
  return snapshots[normalizeExternalWorkbookName(workbook)];
}

function sheetOf(
  snapshot: ExternalWorkbookSnapshot,
  sheetName: string,
): Record<string, ResultType> | undefined {
  return Object.entries(snapshot.sheets ?? {}).find(
    ([name]) => name.toLowerCase() === sheetName.toLowerCase(),
  )?.[1];
}

/** Reads a rectangle out of one snapshot sheet; cells the snapshot does not carry read as blanks. */
function readArea(
  sheet: Record<string, ResultType>,
  row: number,
  col: number,
  rowCount: number,
  colCount: number,
): CellMatrix {
  return Array.from({ length: rowCount }, (_, offset) =>
    Array.from({ length: colCount }, (_, index) => sheet[`${row + offset}:${col + index}`] ?? ''),
  );
}

export function resolveExternalCell(
  snapshots: Snapshots,
  workbook: string,
  sheetName: string,
  cellRef: string,
): ResultType | CellMatrix | undefined {
  const snapshot = snapshotOf(snapshots, workbook);
  if (!snapshot) return undefined;
  const sheet = sheetOf(snapshot, sheetName);
  if (!sheet) return undefined;
  const range = parseReference(cellRef);
  if (!range) return undefined;
  if (range.rowCount === 1 && range.colCount === 1) {
    return sheet[`${range.row}:${range.col}`];
  }
  return readArea(sheet, range.row, range.col, range.rowCount, range.colCount);
}

/** Resolves `[Book.xlsx]Name` through the defined names the snapshot carries. */
export function resolveExternalName(
  snapshot: ExternalWorkbookSnapshot | undefined,
  name: string,
): ResultType | CellMatrix | undefined {
  const area = snapshot?.definedNames?.[name.toLowerCase()];
  if (!snapshot || !area) return undefined;
  const sheet = sheetOf(snapshot, area.sheet);
  if (!sheet) return undefined;
  const matrix = readArea(sheet, area.row, area.col, area.rowCount, area.colCount);
  return area.rowCount === 1 && area.colCount === 1 ? matrix[0]?.[0] : matrix;
}

/**
 * Resolves `[Book.xlsx]Table1[Column]` against the table metadata of the snapshot, following the
 * same section rules as a local table (`#All` / `#Data` / `#Headers` / `#Totals` / `@This Row`).
 * `currentRow` is the row of the formula, used by `#This Row`.
 */
export function resolveExternalTable(
  snapshot: ExternalWorkbookSnapshot | undefined,
  reference: StructuredReference,
  currentRow: number,
): CellMatrix | undefined {
  const table = snapshot?.tables?.[reference.tableName.toLowerCase()];
  if (!snapshot || !table) return undefined;
  const sheet = sheetOf(snapshot, table.sheet);
  if (!sheet) return undefined;

  const area = tableArea(table, reference, currentRow);
  if (!area) return undefined;
  return readArea(sheet, area.row, area.col, area.rowCount, area.colCount);
}

type Area = { row: number; col: number; rowCount: number; colCount: number };

function tableArea(
  table: ExternalTableSnapshot,
  reference: StructuredReference,
  currentRow: number,
): Area | undefined {
  const columnIndex = reference.columnName
    ? table.columns.findIndex(
        (column) => column.toLowerCase() === reference.columnName?.toLowerCase(),
      )
    : undefined;
  if (columnIndex === -1) return undefined;
  const col = table.col + (columnIndex ?? 0);
  const colCount = columnIndex === undefined ? table.colCount : 1;
  const header = table.headerRow ? 1 : 0;
  const total = table.totalRow ? 1 : 0;
  let row = table.row + header;
  let rowCount = table.rowCount - header - total;

  switch (reference.section) {
    case 'all':
      row = table.row;
      rowCount = table.rowCount;
      break;
    case 'headers':
      if (!header) return undefined;
      row = table.row;
      rowCount = 1;
      break;
    case 'totals':
      if (!total) return undefined;
      row = table.row + table.rowCount - 1;
      rowCount = 1;
      break;
    case 'thisRow': {
      const start = table.row + header;
      const end = table.row + table.rowCount - total;
      if (currentRow < start || currentRow >= end) return undefined;
      row = currentRow;
      rowCount = 1;
      break;
    }
    default:
      break;
  }
  return { row, col, rowCount, colCount };
}
