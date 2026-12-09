import { vi } from 'vitest';
import type { IController, EventData } from '../../../../types';
import { initHeadlessController } from '../../../../controller/headless';
import { DividerHandler } from '../divider';
import { MoveRangeHandler } from '../moveRange';
import { getHitInfo } from '../../../../util';

function eventData(controller: IController, x: number, y: number): EventData {
  return { controller, x, y, position: getHitInfo(controller, x, y) };
}

function pointerEvent(extra: Record<string, unknown> = {}) {
  return {
    button: 0,
    pointerId: 1,
    timeStamp: 0,
    currentTarget: {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      releasePointerCapture: vi.fn(),
    },
    ...extra,
  } as any;
}

describe('frozen pane divider', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
  });

  test('only hits the divider when something is frozen', () => {
    const handler = new DividerHandler();
    const header = controller.getHeaderSize();
    const height = controller.getRowHeight(0);
    expect(
      handler.getCursor(eventData(controller, header.width + 50, header.height + height)),
    ).toBe('');
    controller.setFreeze(1, 0);
    expect(
      handler.getCursor(eventData(controller, header.width + 50, header.height + height)),
    ).toBe('row-resize');
    expect(
      handler.getCursor(eventData(controller, header.width + 50, header.height + 2 * height)),
    ).toBe('');
  });

  test('dragging the row divider re-freezes at the drop row; dropping in the header unfreezes', () => {
    controller.setFreeze(1, 1);
    const handler = new DividerHandler();
    const header = controller.getHeaderSize();
    const height = controller.getRowHeight(0);
    const x = header.width + 50;
    expect(
      handler.pointerDown(eventData(controller, x, header.height + height), pointerEvent()),
    ).toBe(true);
    // Drop in the upper half of row 4 (index 3) → boundary above it → freeze 3 rows.
    handler.pointerUp(eventData(controller, x, header.height + 3 * height + 2), pointerEvent());
    expect(controller.getFreeze()).toMatchObject({ row: 3, col: 1 });

    handler.pointerDown(eventData(controller, x, header.height + 3 * height), pointerEvent());
    handler.pointerUp(eventData(controller, x, 2), pointerEvent());
    expect(controller.getFreeze()).toMatchObject({ row: 0, col: 1 });
  });
});

describe('split pane divider', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
  });

  test('dragging a split divider moves it and dropping in the header removes that axis', () => {
    controller.setSplit(1, 1);
    const handler = new DividerHandler();
    const header = controller.getHeaderSize();
    const height = controller.getRowHeight(0);
    const x = header.width + 50;

    expect(
      handler.pointerDown(eventData(controller, x, header.height + height), pointerEvent()),
    ).toBe(true);
    handler.pointerUp(eventData(controller, x, header.height + 3 * height + 2), pointerEvent());
    expect(controller.getSheetInfo()).toMatchObject({ splitRow: 3, splitCol: 1 });

    handler.pointerDown(eventData(controller, x, header.height + 3 * height), pointerEvent());
    handler.pointerUp(eventData(controller, x, 2), pointerEvent());
    expect(controller.getSheetInfo()?.splitRow).toBeUndefined();
    expect(controller.getSheetInfo()?.splitCol).toBe(1);
  });
});

describe('move range by dragging the selection border', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
  });

  test('moves the cells and selects the destination', () => {
    const sheetId = controller.getCurrentSheetId();
    const source = { row: 0, col: 0, rowCount: 2, colCount: 1, sheetId };
    controller.setCell([['x'], ['y']], [], source);
    controller.setActiveRange(source);
    const handler = new MoveRangeHandler();
    const header = controller.getHeaderSize();
    const width = controller.getColWidth(0);
    const height = controller.getRowHeight(0);
    // Bottom border of A2, inside the cell.
    const x = header.width + width / 2;
    const y = header.height + 2 * height - 1;
    expect(handler.getCursor(eventData(controller, x, y))).toBe('move');
    expect(handler.getCursor(eventData(controller, x, header.height + height / 2))).toBe('');
    expect(handler.pointerDown(eventData(controller, x, y), pointerEvent())).toBe(true);
    handler.pointerMove(eventData(controller, x + 2 * width, y));
    handler.pointerUp(eventData(controller, x + 2 * width, y), pointerEvent());
    expect(controller.getCell({ ...source, row: 0, col: 2, rowCount: 1 })?.value).toBe('x');
    expect(controller.getCell({ ...source, row: 1, col: 2, rowCount: 1 })?.value).toBe('y');
    expect(controller.getCell({ ...source, rowCount: 1 })?.value).toBeUndefined();
    expect(controller.getActiveRange().range).toMatchObject({
      row: 0,
      col: 2,
      rowCount: 2,
      colCount: 1,
    });
  });
});
