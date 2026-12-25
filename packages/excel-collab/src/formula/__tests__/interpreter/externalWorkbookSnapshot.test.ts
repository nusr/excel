import { computeFormulas, parseFormula, CellDataMapImpl } from '../../eval';
import { getWorksheetKey } from '../../../util';
import type { RequestFormulas, ResponseFormulas, ExternalWorkbookSnapshot } from '../../../types';

const snapshot: ExternalWorkbookSnapshot = {
  sheets: {
    Sheet1: { '0:0': 42, '0:1': 'hello', '1:0': true },
    Summary: { '4:3': 999 },
  },
};

function makeRequest(
  formulas: Array<{ row: number; col: number; formula: string }>,
  externalWorkbooks?: Record<string, ExternalWorkbookSnapshot>,
): RequestFormulas {
  const worksheets: RequestFormulas['worksheets'] = {};
  for (const item of formulas) {
    worksheets[getWorksheetKey('one', item.row, item.col)] = { value: '', formula: item.formula };
  }
  return {
    worksheets,
    definedNames: {},
    currentSheetId: 'one',
    workbook: [
      { sheetId: 'one', name: 'Sheet1', rowCount: 200, colCount: 30, isHide: false, sort: 0 },
    ],
    ...(externalWorkbooks ? { externalWorkbooks } : {}),
  };
}

function evaluate(request: RequestFormulas): ResponseFormulas['list'] {
  let result: ResponseFormulas | undefined;
  computeFormulas(request, (r) => {
    result = r;
    return true;
  });
  return result!.list;
}

function valueOf(list: ResponseFormulas['list'], key: string) {
  return list.find((item) => item.key === key)?.newValue;
}

describe('external workbook snapshots in the formula payload', () => {
  test('bare and quoted references resolve to the snapshotted value', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book2.xlsx]Sheet1!A1+1' },
          { row: 1, col: 2, formula: "'[Book2.xlsx]Sheet1'!A1" },
          { row: 2, col: 2, formula: '=[Book2.xlsx]Sheet1!B1&"!"' },
        ],
        { 'book2.xlsx': snapshot },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe(43);
    expect(valueOf(list, 'one_1_2')).toBe(42);
    expect(valueOf(list, 'one_2_2')).toBe('hello!');
  });

  test('unknown workbook, sheet or cell yields #REF!', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book3.xlsx]Sheet1!A1' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Missing!A1' },
          { row: 2, col: 2, formula: '=[Book2.xlsx]Sheet1!Z99' },
        ],
        { 'book2.xlsx': snapshot },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe('#REF!');
    expect(valueOf(list, 'one_1_2')).toBe('#REF!');
    expect(valueOf(list, 'one_2_2')).toBe('#REF!');
  });

  test('no snapshot in the payload keeps the previous behaviour', () => {
    const list = evaluate(makeRequest([{ row: 0, col: 2, formula: '=[Book2.xlsx]Sheet1!A1' }]));
    expect(valueOf(list, 'one_0_2')).toBe('#REF!');
  });

  test('workbook names match case-insensitively and ignore a leading path', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[C:\\reports\\BOOK2.XLSX]Sheet1!A1' },
          { row: 1, col: 2, formula: "'[c:/reports/book2.xlsx]sheet1'!A1" },
        ],
        { 'book2.xlsx': snapshot },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe(42);
    expect(valueOf(list, 'one_1_2')).toBe(42);
  });

  test('CellDataMapImpl resolves external references from registered snapshots', () => {
    const cellData = new CellDataMapImpl();
    cellData.setSheetList([
      { sheetId: 'one', name: 'Sheet1', rowCount: 200, colCount: 30, isHide: false, sort: 0 },
    ]);
    cellData.setExternalWorkbooks({ 'book2.xlsx': snapshot });
    const coord = { sheetId: 'one', row: 0, col: 5 };
    expect(parseFormula('=[Book2.xlsx]Sheet1!A1*2', coord, cellData).result[0]).toBe(84);
    expect(parseFormula('=[Book9.xlsx]Sheet1!A1', coord, cellData).result[0]).toBe('#REF!');
  });
});

describe('external workbook range references', () => {
  test('a range resolves to a value matrix', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=SUM([Book2.xlsx]Sheet1!A1:B1)' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Sheet1!A1:B1' },
          { row: 2, col: 2, formula: "='[Book2.xlsx]Sheet1'!A1:B1" },
        ],
        { 'book2.xlsx': snapshot },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe(42 + 0);
    expect(list.find((item) => item.key === 'one_1_2')?.spillValues).toEqual([[42, 'hello']]);
  });

  test('range cells missing from the snapshot read as blanks', () => {
    const list = evaluate(
      makeRequest([{ row: 0, col: 2, formula: '=SUM([Book2.xlsx]Sheet1!A1:B2)' }], {
        'book2.xlsx': snapshot,
      }),
    );
    // A1=42; text, booleans and the blank B2 are ignored by SUM over a range.
    expect(valueOf(list, 'one_0_2')).toBe(42);
  });

  test('an unknown workbook or sheet in a range yields #REF!', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book3.xlsx]Sheet1!A1:B1' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Missing!A1:B1' },
        ],
        { 'book2.xlsx': snapshot },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe('#REF!');
    expect(valueOf(list, 'one_1_2')).toBe('#REF!');
  });
});

const catalog: ExternalWorkbookSnapshot = {
  sheets: {
    Data: {
      '0:0': 'Item',
      '0:1': 'Amount',
      '1:0': 'A',
      '1:1': 10,
      '2:0': 'B',
      '2:1': 20,
      '3:0': 'C',
      '3:1': 30,
      '6:0': 7,
    },
  },
  definedNames: {
    taxrate: { sheet: 'Data', row: 6, col: 0, rowCount: 1, colCount: 1 },
    amounts: { sheet: 'Data', row: 1, col: 1, rowCount: 3, colCount: 1 },
  },
  tables: {
    sales: {
      sheet: 'Data',
      row: 0,
      col: 0,
      rowCount: 4,
      colCount: 2,
      columns: ['Item', 'Amount'],
      headerRow: true,
      totalRow: false,
    },
  },
};

describe('external workbook defined names', () => {
  test('a scalar name resolves to its cell and a range name to a matrix', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book2.xlsx]TaxRate*2' },
          { row: 1, col: 2, formula: '=SUM([Book2.xlsx]Amounts)' },
          { row: 2, col: 2, formula: '=[book2.XLSX]taxrate*1' },
        ],
        { 'book2.xlsx': catalog, 'book3.xlsx': catalog },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe(14);
    expect(valueOf(list, 'one_1_2')).toBe(60);
    expect(valueOf(list, 'one_2_2')).toBe(7);
  });

  test('an unknown name reports #NAME? and an unknown workbook #REF!', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book2.xlsx]Missing' },
          { row: 1, col: 2, formula: '=[Book9.xlsx]TaxRate' },
        ],
        { 'book2.xlsx': catalog },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe('#NAME?');
    expect(valueOf(list, 'one_1_2')).toBe('#REF!');
  });

  test('a local defined name still wins when no workbook prefix is present', () => {
    const cellData = new CellDataMapImpl();
    cellData.setSheetList([
      { sheetId: 'one', name: 'Sheet1', rowCount: 200, colCount: 30, isHide: false, sort: 0 },
    ]);
    cellData.setExternalWorkbooks({ 'book2.xlsx': catalog });
    cellData.setDefinedName('taxrate', {
      sheetId: 'one',
      row: 9,
      col: 0,
      rowCount: 1,
      colCount: 1,
    } as never);
    cellData.set({ sheetId: 'one', row: 9, col: 0, rowCount: 1, colCount: 1 }, [[3]]);
    const coord = { sheetId: 'one', row: 0, col: 5 };
    expect(parseFormula('=TaxRate', coord, cellData).result[0]).toBe(3);
    expect(parseFormula('=[Book2.xlsx]TaxRate', coord, cellData).result[0]).toBe(7);
  });
});

describe('external workbook table references', () => {
  test('a column and the whole header row resolve from the snapshot tables', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=SUM([Book2.xlsx]Sales[Amount])' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Sales[#Headers]' },
          { row: 2, col: 2, formula: '=SUM([Book2.xlsx]sales[amount])' },
        ],
        { 'book2.xlsx': catalog },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe(60);
    expect(list.find((item) => item.key === 'one_1_2')?.spillValues).toEqual([['Item', 'Amount']]);
    expect(valueOf(list, 'one_2_2')).toBe(60);
  });

  test('#This Row follows the formula row, and #Totals needs a totals row', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 2, col: 2, formula: '=[Book2.xlsx]Sales[@Amount]' },
          { row: 9, col: 2, formula: '=[Book2.xlsx]Sales[@Amount]' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Sales[#Totals]' },
        ],
        { 'book2.xlsx': catalog },
      ),
    );
    expect(valueOf(list, 'one_2_2')).toBe(20);
    expect(valueOf(list, 'one_9_2')).toBe('#REF!');
    expect(valueOf(list, 'one_1_2')).toBe('#REF!');
  });

  test('unknown tables and columns report #REF!', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book2.xlsx]Nope[Amount]' },
          { row: 1, col: 2, formula: '=[Book2.xlsx]Sales[Nope]' },
          { row: 2, col: 2, formula: '=[Book9.xlsx]Sales[Amount]' },
        ],
        { 'book2.xlsx': catalog },
      ),
    );
    expect(valueOf(list, 'one_0_2')).toBe('#REF!');
    expect(valueOf(list, 'one_1_2')).toBe('#REF!');
    expect(valueOf(list, 'one_2_2')).toBe('#REF!');
  });
});

const withTotals: ExternalWorkbookSnapshot = {
  sheets: {
    Data: {
      '0:0': 'Item',
      '0:1': 'Amount',
      '1:0': 'A',
      '1:1': 10,
      '2:0': 'B',
      '2:1': 20,
      '3:0': 'Total',
      '3:1': 30,
    },
  },
  tables: {
    sales: {
      sheet: 'Data',
      row: 0,
      col: 0,
      rowCount: 4,
      colCount: 2,
      columns: ['Item', 'Amount'],
      headerRow: true,
      totalRow: true,
    },
  },
};

describe('external workbook table totals row', () => {
  test('#Totals reads the last row while the data sections skip it', () => {
    const list = evaluate(
      makeRequest(
        [
          { row: 0, col: 2, formula: '=[Book2.xlsx]Sales[#Totals]' },
          { row: 1, col: 2, formula: '=SUM([Book2.xlsx]Sales[Amount])' },
          { row: 2, col: 2, formula: '=SUM([Book2.xlsx]Sales[[#Data],[Amount]])' },
          { row: 3, col: 2, formula: '=SUM([Book2.xlsx]Sales[[#Totals],[Amount]])' },
        ],
        { 'book2.xlsx': withTotals },
      ),
    );
    expect(list.find((item) => item.key === 'one_0_2')?.spillValues).toEqual([['Total', 30]]);
    expect(valueOf(list, 'one_1_2')).toBe(30);
    expect(valueOf(list, 'one_2_2')).toBe(30);
    expect(valueOf(list, 'one_3_2')).toBe(30);
  });

  test('#All still covers the whole table, totals row included', () => {
    const list = evaluate(
      makeRequest([{ row: 0, col: 2, formula: '=[Book2.xlsx]Sales[#All]' }], {
        'book2.xlsx': withTotals,
      }),
    );
    expect(list.find((item) => item.key === 'one_0_2')?.spillValues).toEqual([
      ['Item', 'Amount'],
      ['A', 10],
      ['B', 20],
      ['Total', 30],
    ]);
  });
});
