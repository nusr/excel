import { CellDataMapImpl, parseFormula } from '../../eval';
import type { ResultType } from '../../../types';
import { expectFormula } from './util';

describe('parseFormula reference', () => {
  it('just cell reference', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[0]]);
    expectFormula('A1', [0], undefined, cellDataMap);
    expectFormula('sum(A1)', [0], undefined, cellDataMap);

    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [['22']]);

    expectFormula('A1', ['22'], undefined, cellDataMap);

    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [['test']]);

    expectFormula('A1', ['test'], undefined, cellDataMap);

    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[3]]);
    expectFormula('A1', [3], undefined, cellDataMap);
    expectFormula('-A1', [-3], undefined, cellDataMap);
    expectFormula('A1%', [0.03], undefined, cellDataMap);
    expectFormula('-A1%', [-0.03], undefined, cellDataMap);
  });
  it('cell math', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[2, 3]]);

    expectFormula('A1 *  B1', [6], undefined, cellDataMap);
    expectFormula('A1 +  B1', [5], undefined, cellDataMap);
    expectFormula('B1 -  A1', [1], undefined, cellDataMap);
    expectFormula('B1 /  A1', [1.5], undefined, cellDataMap);
    expectFormula('B1 & A1', ['32'], undefined, cellDataMap);
    expectFormula('A1 & B1', ['23'], undefined, cellDataMap);
  });
  it('cell range', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[1, 2, 3]]);

    expectFormula('sum(A1:C1)', [6], undefined, cellDataMap);
  });
  it('cell range union', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[1, 2, 3, 4, 5]]);

    expectFormula('sum(A1:C1, D1:E1)', [15], undefined, cellDataMap);
  });
  it('reference union operator', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 5, sheetId: '' }, [[1, 2, 3, 4, 5]]);

    expectFormula('sum((A1:C1,D1:E1))', [15], undefined, cellDataMap);
    expectFormula('sum((A1:B1,C1:D1))', [10], undefined, cellDataMap);
    expectFormula('sum((A1:C1,E1))', [11], undefined, cellDataMap);
    expectFormula('sum((A1,B1,C1))', [6], undefined, cellDataMap);
  });
  it('reference intersection operator', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId: '' }, [
      [1, 2],
      [3, 4],
    ]);

    expectFormula('sum(A1:B2 B1:B2)', [6], undefined, cellDataMap);
    expectFormula('sum(A1:B2 B2)', [4], undefined, cellDataMap);
    expectFormula('sum(A1:B2 A1:B2)', [10], undefined, cellDataMap);
    expectFormula('sum(A1:B2   B1:B2)', [6], undefined, cellDataMap);
    expectFormula('sum(A1:B2 A3:B4)', ['#NULL!'], undefined, cellDataMap);
    expectFormula('A1 B2', ['#NULL!'], undefined, cellDataMap);
    expectFormula('sum(A1:B2 1)', ['#VALUE!'], undefined, cellDataMap);
  });
  it('reference intersection with whole rows and columns', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 2, col: 0, rowCount: 1, colCount: 3, sheetId: '' }, [[1, 2, 3]]);

    expectFormula('sum(A:C 3:3)', [6], undefined, cellDataMap);
  });
  it('reference intersection across sheets', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.setSheetList([
      { sheetId: '1', rowCount: 200, colCount: 200, name: 'Sheet1', isHide: false, sort: 1 },
      { sheetId: '2', rowCount: 200, colCount: 200, name: 'Sheet2', isHide: false, sort: 2 },
    ]);
    cellDataMap.set({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId: '1' }, [
      [1, 2],
      [3, 4],
    ]);
    cellDataMap.set({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId: '2' }, [
      [10, 20],
      [30, 40],
    ]);

    expectFormula('sum(Sheet1!A1:B2 Sheet1!B1:B2)', [6], undefined, cellDataMap);
    expectFormula('sum(Sheet1!A1:B2 Sheet2!A1:B2)', ['#NULL!'], undefined, cellDataMap);
  });

  it('sheet name not found', () => {
    const cellDataMap = new CellDataMapImpl();
    cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '1' }, [[1, 2, 3, 4, 5]]);
    cellDataMap.setSheetList([
      {
        sheetId: '1',
        rowCount: 200,
        colCount: 200,
        name: 'test',
        isHide: false,
        sort: 1,
      },
    ]);

    expectFormula('=Sheet2!A1', ['#REF!'], undefined, cellDataMap);
  });
  describe('reference', () => {
    test('relative', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[0]]);

      expectFormula('A1', [0], undefined, cellDataMap);
    });
    test('absolute', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[0]]);

      expectFormula('$A$1', [0], undefined, cellDataMap);
    });
    test('mixed', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[0]]);
      expectFormula('A$1', [0], undefined, cellDataMap);
    });
  });
  describe('sheetId reference', () => {
    it('relative', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '1' }, [
        [1, 2, 3, 4, 5],
      ]);

      cellDataMap.setSheetList([
        {
          sheetId: '1',
          rowCount: 200,
          colCount: 200,
          name: 'Sheet1',
          isHide: false,
          sort: 1,
        },
      ]);

      expectFormula('=Sheet1!A1', [1], undefined, cellDataMap);
    });
    test('absolute', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '1' }, [
        [1, 2, 3, 4, 5],
      ]);

      cellDataMap.setSheetList([
        {
          sheetId: '1',
          rowCount: 200,
          colCount: 200,
          name: 'Sheet1',
          isHide: false,
          sort: 1,
        },
      ]);

      expectFormula('=Sheet1!$A$1', [1], undefined, cellDataMap);
    });
    test('mixed', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '1' }, [
        [1, 2, 3, 4, 5],
      ]);

      cellDataMap.setSheetList([
        {
          sheetId: '1',
          rowCount: 200,
          colCount: 200,
          name: 'Sheet1',
          isHide: false,
          sort: 1,
        },
      ]);

      expectFormula('=Sheet1!$A1', [1], undefined, cellDataMap);
    });
    test('space', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '7' }, [
        [1, 2, 3, 4, 5],
      ]);

      cellDataMap.setSheetList([
        {
          sheetId: '7',
          rowCount: 200,
          colCount: 200,
          name: 'merge cell',
          isHide: false,
          sort: 1,
        },
      ]);
      expectFormula("='merge cell'!A1", [1], undefined, cellDataMap);
    });
  });

  describe('spill reference', () => {
    const coord = { row: 0, col: 1, sheetId: '' };
    // Writes the anchor formula plus the spilled values that a real workbook stores in
    // the spilled cells, so range reads resolve the same way as in the worker.
    const anchor = (formula: string, values: ResultType[][] = []) => {
      const cellDataMap = new CellDataMapImpl();
      const cell = (row: number, col: number) => ({
        row,
        col,
        rowCount: 1,
        colCount: 1,
        sheetId: '',
      });
      cellDataMap.set(cell(0, 0), [[formula]]);
      values.forEach((row, rowIndex) =>
        row.forEach((value, colIndex) => {
          if (rowIndex || colIndex) cellDataMap.set(cell(rowIndex, colIndex), [[value]]);
        }),
      );
      return cellDataMap;
    };

    test('expands to the anchor spill region', () => {
      const result = parseFormula('A1#', coord, anchor('=SEQUENCE(3)', [[1], [2], [3]]));
      expect(result.result).toEqual([1, 2, 3]);
      expect(result.array).toEqual([[1], [2], [3]]);
    });

    test('is usable as a range argument', () => {
      const cellDataMap = anchor('=SEQUENCE(2,2)', [
        [1, 2],
        [3, 4],
      ]);
      expect(parseFormula('SUM(A1#)', coord, cellDataMap).result).toEqual([10]);
      expect(parseFormula('SUM(A1#)+A1', coord, cellDataMap).result).toEqual([11]);
    });

    test('reports #REF! when the reference does not spill', () => {
      const cellDataMap = new CellDataMapImpl();
      cellDataMap.set({ row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' }, [[5]]);
      expect(parseFormula('A1#', coord, cellDataMap).result).toEqual(['#REF!']);
      expect(parseFormula('A1#', coord, anchor('=1+1')).result).toEqual(['#REF!']);
      expect(parseFormula('A1:B1#', coord, anchor('=SEQUENCE(3)')).result).toEqual(['#NAME?']);
    });

    test('propagates the anchor error', () => {
      expect(parseFormula('A1#', coord, anchor('=1/0')).result).toEqual(['#DIV/0!']);
    });
  });
});
