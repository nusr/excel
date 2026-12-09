import { CellDataMapImpl, parseFormula } from '../eval';
import { formatStructuredReference, parseStructuredReference } from '../structuredReference';
import type { TableItem } from '../../types';

const table: TableItem = {
  id: 'sales-id',
  name: 'Sales',
  range: { sheetId: '_test_', row: 0, col: 0, rowCount: 4, colCount: 2 },
  style: 'TableStyleMedium2',
  headerRow: true,
  totalRow: true,
  columns: [{ name: 'Product' }, { name: 'Amount' }],
};

function createCellData() {
  const cellData = new CellDataMapImpl();
  cellData.setTables([table]);
  cellData.set({ sheetId: '_test_', row: 0, col: 0, rowCount: 4, colCount: 2 }, [
    ['Product', 'Amount'],
    ['Book', 10],
    ['Pen', 20],
    ['Total', 30],
  ]);
  return cellData;
}

function evaluate(formula: string, row = 0) {
  return parseFormula(formula, { sheetId: '_test_', row, col: 0 }, createCellData()).result;
}

describe('structured table references', () => {
  it('resolves table columns and section selectors', () => {
    expect(evaluate('SUM(Sales[Amount])')).toEqual([30]);
    expect(evaluate('SUM(Sales[[#Data],[Amount]])')).toEqual([30]);
    expect(evaluate('Sales[[#Headers],[Amount]]')).toEqual(['Amount']);
    expect(evaluate('Sales[[#Totals],[Amount]]')).toEqual([30]);
    expect(evaluate('SUM(Sales[[#All],[Amount]])')).toEqual([60]);
  });

  it('supports case-insensitive names and current-row references', () => {
    expect(evaluate('SUM(sALES[aMOUNT])')).toEqual([30]);
    expect(evaluate('Sales[@Amount]', 2)).toEqual([20]);
    expect(evaluate('[@Amount]', 2)).toEqual([20]);
    expect(evaluate('Sales[[#This Row],[Amount]]', 2)).toEqual([20]);
  });

  it('handles escaped closing brackets in column names', () => {
    const reference = parseStructuredReference('Sales[Odd]]Column]');
    expect(reference).toEqual({ tableName: 'Sales', columnName: 'Odd]Column', section: 'data' });
    expect(formatStructuredReference(reference!)).toBe('Sales[[Odd]]Column]]');

    const cellData = new CellDataMapImpl();
    cellData.setTables([{ ...table, columns: [{ name: 'Product' }, { name: 'Odd]Column' }] }]);
    cellData.set({ sheetId: '_test_', row: 0, col: 0, rowCount: 4, colCount: 2 }, [
      ['Product', 'Odd]Column'],
      ['Book', 10],
      ['Pen', 20],
      ['Total', 30],
    ]);

    expect(
      parseFormula('SUM(Sales[Odd]]Column])', { sheetId: '_test_', row: 1, col: 0 }, cellData)
        .result,
    ).toEqual([30]);
    expect(
      parseFormula('SUM(Sales[[Odd]]Column]])', { sheetId: '_test_', row: 1, col: 0 }, cellData)
        .result,
    ).toEqual([30]);
  });

  it('returns reference errors for missing tables, columns, and total rows', () => {
    expect(evaluate('Missing[Amount]')).toEqual(['#REF!']);
    expect(evaluate('Sales[Missing]')).toEqual(['#REF!']);

    const cellData = createCellData();
    cellData.setTables([{ ...table, totalRow: false }]);
    expect(
      parseFormula('Sales[[#Totals],[Amount]]', { sheetId: '_test_', row: 1, col: 0 }, cellData)
        .result,
    ).toEqual(['#REF!']);
  });

  it('rejects current-row references outside table data rows', () => {
    expect(evaluate('Sales[@Amount]', 0)).toEqual(['#VALUE!']);
    expect(evaluate('Sales[@Amount]', 3)).toEqual(['#VALUE!']);
  });
});
