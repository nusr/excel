import { checkExcelize, loadExcelize } from './excelize';
import { readTableMetadata } from './sheetXml';
import { convertStringToResultType, parseReference } from '../../util';
import type {
  ExternalNameSnapshot,
  ExternalTableSnapshot,
  ExternalWorkbookSnapshot,
  ResultType,
} from '../../types';

type ExcelInput = ArrayBuffer | Uint8Array | ArrayLike<number>;

function toBytes(data: ExcelInput): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/**
 * Reads an XLSX package into a read-only value snapshot used to resolve formulas that reference an
 * external workbook (`[Book.xlsx]Sheet1!A1`, `[Book.xlsx]TaxRate`, `[Book.xlsx]Table1[Amount]`).
 *
 * Every sheet is keyed by its name and every cell by its 0-based `"row:col"` coordinate; cached
 * values are kept, formulas are not evaluated. Defined names keep the area they point at and
 * tables keep their range plus header-row column captions, which is everything the formula layer
 * needs to mirror the local defined-name / structured-reference semantics.
 *
 * @throws when the bytes are not a readable spreadsheet package.
 */
export async function readExternalWorkbookSnapshot(
  data: ExcelInput,
): Promise<ExternalWorkbookSnapshot> {
  const api = await loadExcelize();
  const file = checkExcelize(api.OpenReader(toBytes(data)));
  const names = file.GetSheetList().list;
  const sheets: ExternalWorkbookSnapshot['sheets'] = {};
  for (const name of names) {
    const cells: Record<string, ResultType> = {};
    const rows = checkExcelize(file.GetRows(name, { RawCellValue: true })).result;
    rows.forEach((row, rowIndex) => {
      row.forEach((raw, colIndex) => {
        if (raw === '' || raw === undefined || raw === null) return;
        cells[`${rowIndex}:${colIndex}`] = convertStringToResultType(raw);
      });
    });
    sheets[name] = cells;
  }

  const definedNames: Record<string, ExternalNameSnapshot> = {};
  for (const item of checkExcelize(file.GetDefinedName()).definedNames) {
    const name = item.Name?.toLowerCase();
    if (!name || !item.RefersTo || name.startsWith('_xlnm.')) continue;
    // The snapshot has no sheet ids, so the sheet name doubles as the key.
    const range = parseReference(item.RefersTo.replace(/^=/, ''), (sheetName) => sheetName);
    if (!range) continue;
    definedNames[name] = {
      sheet: range.sheetId,
      row: range.row,
      col: range.col,
      rowCount: range.rowCount,
      colCount: range.colCount,
    };
  }

  // excelize does not expose the totals-row flag, so it comes from the table parts directly.
  const xmlTables = readTableMetadata(toBytes(data));
  const tableMeta = (tableName: string) =>
    xmlTables[tableName] ??
    Object.entries(xmlTables).find(([key]) => key.toLowerCase() === tableName.toLowerCase())?.[1];

  const tables: Record<string, ExternalTableSnapshot> = {};
  for (const name of names) {
    for (const table of checkExcelize(file.GetTables(name)).tables) {
      const tableName = table.Name?.toLowerCase();
      if (!tableName) continue;
      const reference = table.Range.includes('!') ? table.Range : `${name}!${table.Range}`;
      const range = parseReference(reference, (sheetName) => sheetName)?.toIRange();
      if (!range || range.rowCount < 1 || range.colCount < 1) continue;
      const sheet = sheets[range.sheetId] ?? sheets[name] ?? {};
      const meta = tableMeta(table.Name ?? '');
      // A table always carries a header row; its captions are the first row of the range, falling
      // back to the column name the table part declares.
      const columns = Array.from({ length: range.colCount }, (_, index) => {
        const value = sheet[`${range.row}:${range.col + index}`];
        if (value !== undefined && value !== '') return String(value);
        return meta?.columns[index]?.name ?? `Column${index + 1}`;
      });
      tables[tableName] = {
        sheet: range.sheetId,
        row: range.row,
        col: range.col,
        rowCount: range.rowCount,
        colCount: range.colCount,
        columns,
        headerRow: true,
        totalRow: meta?.totalRow ?? false,
      };
    }
  }

  return {
    sheets,
    ...(Object.keys(definedNames).length ? { definedNames } : {}),
    ...(Object.keys(tables).length ? { tables } : {}),
  };
}
