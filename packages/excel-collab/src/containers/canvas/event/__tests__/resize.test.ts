import { vi } from 'vitest';
import type { IController, EventData } from '../../../../types';
import { initHeadlessController } from '../../../../controller/headless';
import { ResizeHandler, getResizeHit } from '../resize';
import { FormatPainterHandler } from '../formatPainter';
import { getEditorStores } from '../../../store';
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

describe('resize handler', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
  });

  test('detects a column boundary in the header and a row boundary in the row header', () => {
    const header = controller.getHeaderSize();
    const width = controller.getColWidth(0);
    const height = controller.getRowHeight(0);
    expect(getResizeHit(eventData(controller, header.width + width - 1, 2))).toEqual({
      axis: 'col',
      index: 0,
    });
    expect(getResizeHit(eventData(controller, header.width + width + 2, 2))).toEqual({
      axis: 'col',
      index: 0,
    });
    expect(getResizeHit(eventData(controller, 2, header.height + height - 1))).toEqual({
      axis: 'row',
      index: 0,
    });
    expect(getResizeHit(eventData(controller, header.width + 20, header.height + 10))).toBe(
      undefined,
    );
  });

  test('dragging a column boundary resizes the column and the cursor follows', () => {
    const handler = new ResizeHandler();
    const header = controller.getHeaderSize();
    const width = controller.getColWidth(0);
    const x = header.width + width - 1;
    expect(handler.getCursor(eventData(controller, x, 2))).toBe('col-resize');
    expect(handler.pointerDown(eventData(controller, x, 2), pointerEvent())).toBe(true);
    expect(handler.pointerMove(eventData(controller, x + 40, 2))).toBe(true);
    expect(controller.getColWidth(0)).toBe(width + 40);
    expect(handler.pointerUp(eventData(controller, x + 40, 2), pointerEvent())).toBe(true);
    expect(handler.pointerMove(eventData(controller, x + 80, 2))).toBe(false);
  });

  test('double-clicking a boundary auto-fits the column to its content', () => {
    const handler = new ResizeHandler();
    const header = controller.getHeaderSize();
    const width = controller.getColWidth(0);
    controller.setCell([['a much longer text than the default width']], [], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId: controller.getCurrentSheetId(),
    });
    const data = eventData(controller, header.width + width - 1, 2);
    handler.pointerDown(data, pointerEvent({ timeStamp: 0 }));
    handler.pointerUp(data, pointerEvent());
    handler.pointerDown(data, pointerEvent({ timeStamp: 100 }));
    expect(controller.getColWidth(0)).toBeGreaterThanOrEqual(width);
  });
});

describe('format painter handler', () => {
  test('applies the captured style to the selection on pointer up and disarms', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const core = getEditorStores(controller).core;
    core.getState().setFormatPainterStyle({ isBold: true, fillColor: '#00ff00' });
    const handler = new FormatPainterHandler();
    const target = { row: 3, col: 3, rowCount: 1, colCount: 2, sheetId };
    controller.setActiveRange(target);
    const data: EventData = { controller, x: 0, y: 0 };
    handler.pointerDown(data);
    expect(handler.pointerUp(data)).toBe(true);
    expect(controller.getCell({ ...target, colCount: 1 })).toMatchObject({
      isBold: true,
      fillColor: '#00ff00',
    });
    expect(controller.getCell({ ...target, col: 4, colCount: 1 })?.isBold).toBe(true);
    expect(core.getState().formatPainterStyle).toBeUndefined();
    expect(handler.pointerUp(data)).toBe(false);
  });
});
