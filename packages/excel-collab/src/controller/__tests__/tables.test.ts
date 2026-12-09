import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';

describe('tables', () => {
  let controller: IController;

  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });

  afterEach(() => {
    controller.destroy();
  });

  function range(row: number, col: number, rowCount: number, colCount: number): IRange {
    return {
      sheetId: controller.getCurrentSheetId(),
      row,
      col,
      rowCount,
      colCount,
    };
  }

  test('creates a shared table, normalizes duplicate headers, and exposes its filter', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Name', 'Name'],
        ['Ada', 'Lovelace'],
      ],
      [],
      range(0, 0, 2, 2),
    );

    const table = controller.createTable(range(0, 0, 2, 2), { name: 'People' });

    expect(table).toMatchObject({
      name: 'People',
      style: 'TableStyleMedium2',
      columns: [{ name: 'Name' }, { name: 'Name2' }],
    });
    expect(controller.getCell(range(0, 1, 1, 1))?.value).toBe('Name2');
    expect(controller.getTableFilter(table!.id)?.range).toMatchObject({
      row: 0,
      col: 0,
      rowCount: 2,
      colCount: 2,
    });
    expect(controller.getFilter(sheetId)).toBeUndefined();
    expect(controller.toJSON().tables?.[table!.id]).toEqual(table);
  });

  test('keeps table filters independent and expands the table range for adjacent writes', () => {
    controller.setCell(
      [
        ['Item', 'Value'],
        ['A', 1],
        ['B', 2],
        ['', ''],
        ['Item', 'Value'],
        ['C', 3],
        ['D', 4],
      ],
      [],
      range(0, 0, 7, 2),
    );
    const first = controller.createTable(range(0, 0, 3, 2))!;
    const second = controller.createTable(range(4, 0, 3, 2))!;
    controller.updateTableFilter(first.id, {
      col: 1,
      value: { type: 'normal', value: [2] },
    });
    controller.updateTableFilter(second.id, {
      col: 1,
      value: { type: 'normal', value: [4] },
    });

    expect(controller.getRow(1).isHide).toBe(true);
    expect(controller.getRow(2).isHide).toBe(false);
    expect(controller.getRow(5).isHide).toBe(true);
    expect(controller.getRow(6).isHide).toBe(false);
    controller.updateTableFilter(first.id, { col: 1, value: undefined });
    expect(controller.getRow(1).isHide).toBe(false);
    expect(controller.getRow(5).isHide).toBe(true);
    expect(controller.getFilter()).toBeUndefined();
  });

  test('rejects overlapping tables and expands the table range for adjacent writes', () => {
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
      [],
      range(0, 0, 2, 2),
    );
    const table = controller.createTable(range(0, 0, 2, 2));
    expect(table).toBeDefined();
    expect(controller.createTable(range(1, 1, 2, 2))).toBeUndefined();

    controller.setCellValue('Grace', range(2, 0, 1, 1));
    expect(controller.getTables()[0].range.rowCount).toBe(3);
    expect(controller.getTableFilter(table!.id)?.range.rowCount).toBe(3);

    controller.setCellValue('Scientist', range(1, 2, 1, 1));
    expect(controller.getTables()[0]).toMatchObject({
      range: { colCount: 3 },
      columns: [{ name: 'Name' }, { name: 'Role' }, { name: 'Column3' }],
    });
    expect(controller.getCell(range(0, 2, 1, 1))?.value).toBe('Column3');
  });

  test('updates structured references when a table or column is renamed', () => {
    controller.setCell(
      [
        ['Product', 'Amount'],
        ['Book', 10],
      ],
      [],
      range(0, 0, 2, 2),
    );
    const table = controller.createTable(range(0, 0, 2, 2), { name: 'Sales' })!;
    controller.setCellValue('=SUM(Sales[Amount])', range(4, 0, 1, 1));
    controller.setCellValue('=[@Amount]', range(1, 1, 1, 1));

    controller.updateTable(table.id, {
      name: 'Orders',
      columns: [{ name: 'Product' }, { name: 'Revenue' }],
    });

    expect(controller.getCell(range(4, 0, 1, 1))?.formula).toBe('=SUM(Orders[Revenue])');
    expect(controller.getCell(range(1, 1, 1, 1))?.formula).toBe('=[@Revenue]');
  });

  test('round-trips table metadata through model JSON', () => {
    controller.setCell([['Name'], ['Ada']], [], range(0, 0, 2, 1));
    const table = controller.createTable(range(0, 0, 2, 1));
    controller.updateTableFilter(table!.id, {
      col: 0,
      value: { type: 'normal', value: ['Ada'] },
    });
    const snapshot = controller.toJSON();

    controller.fromJSON(snapshot);

    expect(controller.getTables()[0]).toMatchObject({
      ...table,
      filters: { '0': { type: 'normal', value: ['Ada'] } },
    });
    expect(controller.getTableFilter(table!.id)?.filters).toEqual({
      '0': { type: 'normal', value: ['Ada'] },
    });
  });

  test('migrates a legacy worksheet filter that matches a table range', () => {
    const tableRange = range(0, 0, 2, 2);
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
      [],
      tableRange,
    );
    const table = controller.createTable(tableRange)!;
    controller.addFilter(tableRange);
    controller.updateFilter('', { col: 1, value: { type: 'normal', value: ['Engineer'] } });
    const snapshot = controller.toJSON();
    delete snapshot.tables?.[table.id].filters;

    controller.fromJSON(snapshot);

    expect(controller.getFilter()).toBeUndefined();
    expect(controller.getTableFilter(table.id)?.filters).toEqual({
      '1': { type: 'normal', value: ['Engineer'] },
    });
    expect(controller.getRow(1).isHide).toBe(false);
  });

  test('moves a matching worksheet filter onto a newly created table', () => {
    const tableRange = range(0, 0, 3, 2);
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
        ['Grace', 'Scientist'],
      ],
      [],
      tableRange,
    );
    controller.addFilter(tableRange);
    controller.updateFilter('', { col: 1, value: { type: 'normal', value: ['Engineer'] } });

    const table = controller.createTable(tableRange)!;

    expect(controller.getFilter()).toBeUndefined();
    expect(controller.getTableFilter(table.id)?.filters).toEqual({
      '1': { type: 'normal', value: ['Engineer'] },
    });
    expect(controller.getRow(1).isHide).toBe(false);
    expect(controller.getRow(2).isHide).toBe(true);
  });

  test('adds a total row and writes a selected summary function', () => {
    controller.setCell(
      [
        ['Name', 'Value'],
        ['Ada', 42],
      ],
      [],
      range(0, 0, 2, 2),
    );
    const table = controller.createTable(range(0, 0, 2, 2))!;

    expect(controller.setTableTotalRow(table.id, true)).toBe(true);
    expect(controller.setTableTotalFunction(table.id, 1, 'sum')).toBe(true);

    expect(controller.getTables()[0]).toMatchObject({
      totalRow: true,
      range: { rowCount: 3 },
      columns: [{ name: 'Name' }, { name: 'Value', totalFunction: 'sum' }],
    });
    expect(controller.getCell(range(2, 1, 1, 1))).toMatchObject({
      formula: expect.stringMatching(/^=SUBTOTAL\(9,.*\$B\$2(?::\$B\$2)?\)$/),
      value: 42,
    });
    expect(controller.getTableFilter(table.id)?.range.rowCount).toBe(2);

    expect(controller.setTableTotalRow(table.id, false)).toBe(true);
    expect(controller.getTables()[0]).toMatchObject({
      totalRow: false,
      range: { rowCount: 2 },
    });
    expect(controller.getCell(range(2, 1, 1, 1))?.formula).toBe('');
  });

  test('rejects a total row when the row below the table contains data', () => {
    controller.setCell([['Name'], ['Ada'], ['Other'], ['Value']], [], range(0, 0, 4, 1));
    const table = controller.createTable(range(0, 0, 2, 1))!;
    controller.createTable(range(2, 0, 2, 1));

    expect(controller.setTableTotalRow(table.id, true)).toBe(false);
    expect(controller.getTables()[0]).toMatchObject({
      totalRow: false,
      range: { rowCount: 2 },
    });
  });

  test('keeps the total row after appending data below the table', () => {
    controller.setCell(
      [
        ['Name', 'Value'],
        ['Ada', 42],
      ],
      [],
      range(0, 0, 2, 2),
    );
    const table = controller.createTable(range(0, 0, 2, 2))!;
    controller.setTableTotalRow(table.id, true);
    controller.setTableTotalFunction(table.id, 1, 'sum');

    controller.setCell([['Grace', 7]], [], range(3, 0, 1, 2));

    expect(controller.getTables()[0]).toMatchObject({
      totalRow: true,
      range: { rowCount: 5 },
    });
    expect(controller.getCell(range(2, 1, 1, 1))?.formula).toBe('');
    expect(controller.getCell(range(4, 1, 1, 1))).toMatchObject({
      formula: expect.stringMatching(/^=SUBTOTAL\(9,.*\$B\$2:\$B\$4\)$/),
      value: 49,
    });
    expect(controller.getTableFilter(table.id)?.range.rowCount).toBe(4);
  });
});
