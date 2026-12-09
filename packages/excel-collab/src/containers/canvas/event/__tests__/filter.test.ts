import { vi } from 'vitest';
import { type IController, type EventData } from '../../../../types';
import { initHeadlessController } from '../../../../controller/headless';
import { FilterHandler } from '../filter';

describe('filter.test.ts', () => {
  let controller: IController;
  let filterHandler: FilterHandler;

  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    filterHandler = new FilterHandler();
  });

  test('pointerDown should return false if no position data', () => {
    const event: any = {
      stopPropagation: vi.fn(),
      clientX: 0,
      clientY: 0,
    };
    const data: EventData = { controller, position: undefined, x: 0, y: 0 };
    const result = filterHandler.pointerDown(data, event);
    expect(result).toBe(false);
  });

  test('pointerDown should return false if no filter', () => {
    const event: any = {
      stopPropagation: vi.fn(),
      clientX: 0,
      clientY: 0,
    };
    const data: EventData = {
      controller,
      position: { row: 0, col: 0, marginX: 0, marginY: 0 },
      x: 0,
      y: 0,
    };
    const result = filterHandler.pointerDown(data, event);
    expect(result).toBe(false);
  });

  test('pointerDown should return ModalValue if conditions are met', () => {
    const event: any = {
      stopPropagation: vi.fn(),
      clientX: 100,
      clientY: 100,
    };

    const data: EventData = {
      controller,
      position: { row: 0, col: 0, marginX: 95, marginY: 95 },
      x: 0,
      y: 0,
    };
    controller.addFilter({
      row: 0,
      col: 0,
      rowCount: 10,
      colCount: 10,
      sheetId: controller.getCurrentSheetId(),
    });

    const result = filterHandler.pointerDown(data, event);
    expect(result).toEqual({
      type: 'filter',
      row: 0,
      col: 0,
      x: 100,
      y: 100,
    });
  });

  test('pointerMove should return false', () => {
    const result = filterHandler.pointerMove();
    expect(result).toBe(false);
  });

  test('opens the filter only at its actual header row', () => {
    controller.addFilter({
      row: 3,
      col: 0,
      rowCount: 5,
      colCount: 2,
      sheetId: controller.getCurrentSheetId(),
    });
    const event: any = { stopPropagation: vi.fn(), clientX: 100, clientY: 100 };
    const data: EventData = {
      controller,
      position: { row: 3, col: 0, marginX: 95, marginY: 95 },
      x: 0,
      y: 0,
    };
    expect(filterHandler.pointerDown(data, event)).toMatchObject({ type: 'filter', row: 3 });
    data.position!.row = 0;
    expect(filterHandler.pointerDown(data, event)).toBe(false);
  });

  test('opens a table-specific filter from its header', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
      [],
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId },
    );
    controller.createTable({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId });
    controller.addSheet();
    const currentSheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Grace', 'Scientist'],
      ],
      [],
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId: currentSheetId },
    );
    const table = controller.createTable({
      row: 0,
      col: 0,
      rowCount: 2,
      colCount: 2,
      sheetId: currentSheetId,
    })!;
    const event: any = {
      stopPropagation: vi.fn(),
      clientX: 100,
      clientY: 100,
    };
    const data: EventData = {
      controller,
      position: { row: 0, col: 1, marginX: 95, marginY: 95 },
      x: 0,
      y: 0,
    };

    expect(filterHandler.pointerDown(data, event)).toMatchObject({
      type: 'filter',
      row: 0,
      col: 1,
      tableId: table.id,
    });
  });
});
