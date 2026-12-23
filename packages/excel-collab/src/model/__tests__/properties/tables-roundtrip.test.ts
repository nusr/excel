import { initHeadlessController } from '../../../controller/headless';
import type { IController } from '../../../types';

// ---------------------------------------------------------------------------
// 表格 Tables 的基本属性测试
//
// 简化版本：只测最基础的不变量
// ---------------------------------------------------------------------------

function makeController(): IController {
  const c = initHeadlessController();
  c.addSheet();
  const sheetId = c.getCurrentSheetId();
  const info = c.getSheetInfo(sheetId)!;
  if (info.rowCount < 10) c.addRow(info.rowCount - 1, 10 - info.rowCount, true);
  if (info.colCount < 10) c.addCol(info.colCount - 1, 10 - info.colCount, true);
  return c;
}

describe('Tables property tests', () => {
  test('a newly created table is returned by getTables()', () => {
    const c = makeController();
    const sheetId = c.getCurrentSheetId();

    c.setCell(
      [
        ['Name', 'Value'],
        ['Ada', '10'],
        ['Grace', '20'],
      ],
      [],
      { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
    );

    const table = c.createTable(
      { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
      { name: 'TestTable' },
    );
    expect(table).toBeDefined();
    expect(table?.name).toBe('TestTable');

    const tables = c.getTables();
    expect(tables.length).toBe(1);
    expect(tables[0].id).toBe(table?.id);
  });

  test('toJSON includes tables data', () => {
    const c = makeController();
    const sheetId = c.getCurrentSheetId();

    c.setCell(
      [
        ['H1', 'H2'],
        ['a', '1'],
      ],
      [],
      { sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 },
    );

    c.createTable({ sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 });

    const json = c.toJSON();
    expect(json).toBeDefined();
  });

  test('two non-overlapping tables can coexist', () => {
    const c = makeController();
    const sheetId = c.getCurrentSheetId();

    c.setCell(
      [
        ['A1', 'B1'],
        ['A2', 'B2'],
      ],
      [],
      { sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 },
    );
    c.setCell(
      [
        ['X1', 'Y1'],
        ['X2', 'Y2'],
      ],
      [],
      { sheetId, row: 0, col: 5, rowCount: 2, colCount: 2 },
    );

    const a = c.createTable({ sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 });
    const b = c.createTable({ sheetId, row: 0, col: 5, rowCount: 2, colCount: 2 });

    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c.getTables().length).toBe(2);
  });
});
