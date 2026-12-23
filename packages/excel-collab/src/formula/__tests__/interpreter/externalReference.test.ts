import { Scanner } from '../../scanner';
import { Parser } from '../../parser';
import { parseFormula, CellDataMapImpl } from '../../eval';
import type { CellDataMap, WorksheetType } from '../../../types';
import { getFunction, getCustomError } from '../../functions';

// ---- Scanner / Parser probes ----

function scanSheetRefs(source: string) {
  const scanner = new Scanner(source);
  scanner.scan();
  return scanner.sheetReferences;
}

function parseCellWorkbook(source: string): string | undefined {
  const scanner = new Scanner(source);
  const exprs = new Parser(scanner.scan(), scanner.sheetReferences).parse();
  const expr = exprs[0] as any;
  // expr is binary like CellExpression + PLUS + CellExpression
  if (expr.left?.workbook !== undefined) return expr.left.workbook;
  if (expr.right?.workbook !== undefined) return expr.right.workbook;
  if (expr.workbook !== undefined) return expr.workbook;
  return undefined;
}

describe('external workbook references — scanner + parser', () => {
  test('bare [Book.xlsx]Sheet1!A1 produces workbook sheetRef', () => {
    const refs = scanSheetRefs('[Book.xlsx]Sheet1!A1');
    expect(refs.length).toBe(1);
    expect(refs[0]).toEqual(
      expect.objectContaining({
        name: 'Sheet1',
        workbook: '[Book.xlsx]',
      }),
    );
  });

  test('quoted [Book.xlsx]Sheet1!A1 produces workbook sheetRef', () => {
    const refs = scanSheetRefs("'[Book.xlsx]Sheet1'!A1");
    expect(refs.length).toBe(1);
    expect(refs[0]).toEqual(
      expect.objectContaining({
        name: 'Sheet1',
        workbook: '[Book.xlsx]',
      }),
    );
  });

  test('same-book ref has no workbook', () => {
    const refs = scanSheetRefs('Sheet1!A1');
    expect(refs[0].workbook).toBeUndefined();
  });

  test('parser CellExpression carries workbook', () => {
    expect(parseCellWorkbook('[Book.xlsx]Sheet1!A1')).toBe('[Book.xlsx]');
  });

  test('quoted form carries workbook', () => {
    expect(parseCellWorkbook("'[Book.xlsx]Sheet1'!A1")).toBe('[Book.xlsx]');
  });
});

// ---- Interpreter with mock resolver ----

function makeExternalCellDataMap(
  internalSheetId: string,
  externalValues: Record<string, Record<string, any>>,
): CellDataMap {
  return {
    handleCell: () => [],
    getFunction,
    getTables: () => [],
    getCell: () => undefined,
    set: () => {
      throw getCustomError('#REF!');
    },
    getSheetInfo: (sheetId?: string, sheetName?: string) => {
      const sheet: WorksheetType = {
        sheetId: internalSheetId,
        name: 'Sheet1',
        rowCount: 200,
        colCount: 30,
        isHide: false,
        sort: 1,
      };
      if (!sheetId && !sheetName) return sheet;
      if (sheetName === sheet.name) return sheet;
      return undefined;
    },
    setDefinedName: () => {
      throw getCustomError('#REF!');
    },
    getDefinedName: () => undefined,
    getExternalCell: (workbook, sheetName, cellRef) => {
      const wb = externalValues[workbook];
      if (!wb) return undefined;
      const sh = wb[sheetName.toLowerCase()] ?? wb[sheetName];
      if (!sh) return undefined;
      const cell = sh[cellRef.toUpperCase()] ?? sh[cellRef];
      if (cell !== undefined) return cell;
      return undefined;
    },
  };
}

describe('external workbook references — interpreter', () => {
  const externalData = {
    '[Book.xlsx]': {
      Sheet1: { A1: 42, B1: 'hello', C1: 100 },
    },
    "'[Sales 2025.xlsx]'": {
      Summary: { D5: 999 },
    },
  };

  test('resolvable external reference returns value', () => {
    const cellData = makeExternalCellDataMap('1', externalData);
    const result = parseFormula('[Book.xlsx]Sheet1!A1', { sheetId: '1', row: 0, col: 0 }, cellData);
    expect(result.result[0]).toBe(42);
  });

  test('missing external workbook returns #REF!', () => {
    const cellData = makeExternalCellDataMap('1', {});
    const result = parseFormula('[Book.xlsx]Sheet1!A1', { sheetId: '1', row: 0, col: 0 }, cellData);
    expect(result.result[0]).toBe('#REF!');
  });

  test('missing external sheet returns #REF!', () => {
    const cellData = makeExternalCellDataMap('1', externalData);
    const result = parseFormula(
      '[Book.xlsx]NoSheet!A1',
      { sheetId: '1', row: 0, col: 0 },
      cellData,
    );
    expect(result.result[0]).toBe('#REF!');
  });

  test('missing external cell returns #REF!', () => {
    const cellData = makeExternalCellDataMap('1', externalData);
    const result = parseFormula(
      '[Book.xlsx]Sheet1!Z99',
      { sheetId: '1', row: 0, col: 0 },
      cellData,
    );
    expect(result.result[0]).toBe('#REF!');
  });

  test('external ref can participate in arithmetic', () => {
    const cellData = makeExternalCellDataMap('1', externalData);
    const result = parseFormula(
      '[Book.xlsx]Sheet1!A1 + 10',
      { sheetId: '1', row: 0, col: 0 },
      cellData,
    );
    expect(result.result[0]).toBe(52);
  });

  test('external ref in function argument', () => {
    const cellData = makeExternalCellDataMap('1', externalData);
    const result = parseFormula(
      '=[Book.xlsx]Sheet1!A1*2',
      { sheetId: '1', row: 0, col: 0 },
      cellData,
    );
    expect(result.result[0]).toBe(84);
  });

  test('quoted external workbook ref', () => {
    const external = { '[Sales 2025.xlsx]': { Summary: { D5: 999 } } };
    const cellData = makeExternalCellDataMap('1', external);
    const result = parseFormula(
      "'[Sales 2025.xlsx]Summary'!D5",
      { sheetId: '1', row: 0, col: 0 },
      cellData,
    );
    expect(result.result[0]).toBe(999);
  });

  test('same-book ref still works normally', () => {
    const cellData = new CellDataMapImpl();
    cellData.setSheetList([
      { sheetId: '1', name: 'Sheet1', rowCount: 200, colCount: 30, isHide: false, sort: 1 },
    ]);
    cellData.set({ sheetId: '1', row: 0, col: 0, rowCount: 1, colCount: 1 }, [[10]]);
    const result = parseFormula('=Sheet1!A1*3', { sheetId: '1', row: 0, col: 1 }, cellData);
    expect(result.result[0]).toBe(30);
  });
});
