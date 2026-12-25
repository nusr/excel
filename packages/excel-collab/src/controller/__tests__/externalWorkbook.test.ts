import { vi } from 'vitest';
import { initHeadlessController } from '../headless';
import { initController } from '..';
import { checkExcelize, loadExcelize } from '../../containers/Excel/excelize';
import { injectTableTotals } from '../../containers/Excel/sheetXml';
import { getMockHooks } from '../../model/__tests__/util';
import workerMethod from '../../canvas/worker';
import type { IController, RequestFormulas, ResponseFormulas } from '../../types';

async function buildWorkbook(
  cells: Array<[string, string, string | number]>,
): Promise<ArrayBuffer> {
  const api = await loadExcelize();
  const file = api.NewFile();
  for (const [sheet, axis, value] of cells) {
    if (!file.GetSheetList().list.includes(sheet)) checkExcelize(file.NewSheet(sheet));
    checkExcelize(file.SetCellValue(sheet, axis, value));
  }
  const { buffer } = file.WriteToBuffer();
  return buffer as ArrayBuffer;
}

function cellAt(controller: IController, row: number, col: number) {
  return {
    row,
    col,
    rowCount: 1,
    colCount: 1,
    sheetId: controller.getCurrentSheetId(),
  };
}

describe('controller external workbooks', () => {
  test('registered snapshots resolve bare and quoted external references', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const bytes = await buildWorkbook([
      ['Sheet1', 'A1', 42],
      ['Sheet1', 'B1', 'hello'],
    ]);
    expect(await controller.addExternalWorkbook('Book2.xlsx', bytes)).toBe(true);
    expect(controller.getExternalWorkbookNames()).toEqual(['Book2.xlsx']);

    controller.setCell(
      [['=[Book2.xlsx]Sheet1!A1+1', "='[Book2.xlsx]Sheet1'!B1"]],
      [],
      cellAt(controller, 0, 0),
    );
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe(43));
    expect(controller.getCell(cellAt(controller, 0, 1))?.value).toBe('hello');
    controller.destroy();
  });

  test('a snapshot registered after the formula clears its #REF!', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    controller.setCell([['=[Book3.xlsx]Sheet1!A1*2']], [], cellAt(controller, 0, 0));
    await vi.waitFor(() =>
      expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe('#REF!'),
    );

    const bytes = await buildWorkbook([['Sheet1', 'A1', 21]]);
    expect(await controller.addExternalWorkbook('book3.XLSX', bytes)).toBe(true);
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe(42));
    controller.destroy();
  });

  test('unknown workbook, sheet or cell yields #REF! and removal restores it', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const bytes = await buildWorkbook([['Sheet1', 'A1', 1]]);
    expect(await controller.addExternalWorkbook('Book2.xlsx', bytes)).toBe(true);
    controller.setCell(
      [['=[Book4.xlsx]Sheet1!A1', '=[Book2.xlsx]Nope!A1', '=[Book2.xlsx]Sheet1!Z99']],
      [],
      cellAt(controller, 0, 0),
    );
    for (const col of [0, 1, 2]) {
      await vi.waitFor(() =>
        expect(controller.getCell(cellAt(controller, 0, col))?.value).toBe('#REF!'),
      );
    }

    controller.setCell([['=[Book2.xlsx]Sheet1!A1']], [], cellAt(controller, 1, 0));
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 1, 0))?.value).toBe(1));
    controller.removeExternalWorkbook('book2.xlsx');
    expect(controller.getExternalWorkbookNames()).toEqual([]);
    await vi.waitFor(() =>
      expect(controller.getCell(cellAt(controller, 1, 0))?.value).toBe('#REF!'),
    );
    controller.destroy();
  });

  test('names match case-insensitively and ignore a leading path', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const bytes = await buildWorkbook([['Data', 'C3', 7]]);
    expect(await controller.addExternalWorkbook('C:\\reports\\Book2.xlsx', bytes)).toBe(true);
    controller.setCell([['=[book2.XLSX]data!C3']], [], cellAt(controller, 0, 0));
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe(7));
    controller.destroy();
  });

  test('a malformed file is rejected', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    expect(await controller.addExternalWorkbook('Bad.xlsx', new ArrayBuffer(32))).toBe(false);
    expect(controller.getExternalWorkbookNames()).toEqual([]);
    controller.destroy();
  });

  test('defined names and tables are read out of the registered package', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const api = await loadExcelize();
    const file = api.NewFile();
    [
      ['A1', 'Item'],
      ['B1', 'Amount'],
      ['A2', 'A'],
      ['B2', 10],
      ['A3', 'B'],
      ['B3', 20],
      ['D1', 7],
    ].forEach(([axis, value]) => {
      checkExcelize(file.SetCellValue('Sheet1', String(axis), value as string | number));
    });
    checkExcelize(file.AddTable('Sheet1', { Range: 'A1:B3', Name: 'Sales' }));
    checkExcelize(file.SetDefinedName({ Name: 'TaxRate', RefersTo: 'Sheet1!$D$1' }));
    const { buffer } = file.WriteToBuffer();
    expect(await controller.addExternalWorkbook('Book2.xlsx', buffer as ArrayBuffer)).toBe(true);

    controller.setCell(
      [
        ['=[Book2.xlsx]TaxRate*2', '=SUM([Book2.xlsx]Sales[Amount])'],
        [
          '=SUM([Book2.xlsx]Sales[[#Headers],[Amount]])',
          '=SUM([Book2.xlsx]Sales[[#Data],[Amount]])',
        ],
      ],
      [],
      cellAt(controller, 0, 0),
    );
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe(14));
    expect(controller.getCell(cellAt(controller, 0, 1))?.value).toBe(30);
    // Header captions are text, so SUM over them contributes nothing.
    expect(controller.getCell(cellAt(controller, 1, 0))?.value).toBe(0);
    expect(controller.getCell(cellAt(controller, 1, 1))?.value).toBe(30);
    controller.destroy();
  });

  test('a table totals row is read from the package table part', async () => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const api = await loadExcelize();
    const file = api.NewFile();
    [
      ['A1', 'Item'],
      ['B1', 'Amount'],
      ['A2', 'A'],
      ['B2', 10],
      ['A3', 'B'],
      ['B3', 20],
      ['A4', 'Total'],
      ['B4', 30],
    ].forEach(([axis, value]) => {
      checkExcelize(file.SetCellValue('Sheet1', String(axis), value as string | number));
    });
    checkExcelize(file.AddTable('Sheet1', { Range: 'A1:B4', Name: 'Sales' }));
    const { buffer } = file.WriteToBuffer();
    // excelize cannot write totals rows, so the flag comes from the same injection export uses.
    const injected = injectTableTotals(buffer as Uint8Array, [
      {
        name: 'Sales',
        totalRow: true,
        columns: [{ totalFunction: 'sum' }, { totalFunction: 'sum' }],
      },
    ]);
    const bytes = injected.buffer.slice(
      injected.byteOffset,
      injected.byteOffset + injected.byteLength,
    ) as ArrayBuffer;
    expect(await controller.addExternalWorkbook('Book2.xlsx', bytes)).toBe(true);

    controller.setCell(
      [
        ['=[Book2.xlsx]Sales[#Totals]'],
        [],
        [
          '=SUM([Book2.xlsx]Sales[Amount])',
          '=SUM([Book2.xlsx]Sales[[#Data],[Amount]])',
          '=SUM([Book2.xlsx]Sales[[#Totals],[Amount]])',
        ],
      ],
      [],
      cellAt(controller, 0, 0),
    );
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 2, 2))?.value).toBe(30));
    // The totals row spills next to its anchor, and the data sections leave it out.
    expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe('Total');
    expect(controller.getCell(cellAt(controller, 0, 1))?.value).toBe(30);
    expect(controller.getCell(cellAt(controller, 2, 0))?.value).toBe(30);
    expect(controller.getCell(cellAt(controller, 2, 1))?.value).toBe(30);
    controller.destroy();
  });

  test('the snapshot travels inside the serialized computeFormulas payload', async () => {
    const hooks = getMockHooks();
    const payloads: RequestFormulas[] = [];
    const controller = initController({
      doc: hooks.doc,
      worker: {
        ...hooks.worker,
        computeFormulas: async (
          data: RequestFormulas,
          cb: (result: ResponseFormulas) => boolean,
        ) => {
          const cloned = structuredClone(data);
          payloads.push(cloned);
          return workerMethod.computeFormulas(cloned, cb);
        },
      } as unknown as Worker,
    });
    controller.addFirstSheet();
    const bytes = await buildWorkbook([['Sheet1', 'A1', 5]]);
    expect(await controller.addExternalWorkbook('Book2.xlsx', bytes)).toBe(true);
    controller.setCell([['=[Book2.xlsx]Sheet1!A1+1']], [], cellAt(controller, 0, 0));
    await vi.waitFor(() => expect(controller.getCell(cellAt(controller, 0, 0))?.value).toBe(6));
    expect(payloads.some((data) => data.externalWorkbooks?.['book2.xlsx']?.sheets.Sheet1)).toBe(
      true,
    );
    controller.destroy();
  });
});
