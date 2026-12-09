import type { EventData, IController } from '../../../../types';
import { getHitInfo } from '../../../../util';
import { initHeadlessController } from '../../../../controller/headless';
import { OutlineHandler } from '../outline';

describe('outline handler', () => {
  let controller: IController;
  let handler: OutlineHandler;

  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    handler = new OutlineHandler();
  });

  afterEach(() => {
    controller.destroy();
    controller.getHooks().doc.destroy();
  });

  test('toggles a row group from its outline button', () => {
    const sheetId = controller.getCurrentSheetId();
    const groupId = controller.groupRows(0, 2, sheetId);
    const header = controller.getHeaderSize();
    const top = controller.computeCellPosition({
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    }).top;
    const data: EventData = {
      controller,
      position: getHitInfo(controller, 5, top + controller.getRowHeight(0) / 2),
      x: 5,
      y: top + controller.getRowHeight(0) / 2,
    };

    expect(handler.getCursor(data)).toBe('pointer');
    expect(handler.pointerDown(data, { button: 0 } as React.PointerEvent<HTMLCanvasElement>)).toBe(
      true,
    );
    expect(controller.getRow(1, sheetId).isHide).toBe(true);
    expect(controller.getRow(0, sheetId).outlineGroups?.[0].id).toBe(groupId);
    expect(header.width).toBeGreaterThan(24);
  });

  test('toggles a column group from its outline button', () => {
    const sheetId = controller.getCurrentSheetId();
    const groupId = controller.groupCols(0, 2, sheetId);
    const header = controller.getHeaderSize();
    const left = controller.computeCellPosition({
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    }).left;
    const x = left + controller.getColWidth(0) / 2;
    const data: EventData = {
      controller,
      position: getHitInfo(controller, x, 5),
      x,
      y: 5,
    };

    expect(handler.getCursor(data)).toBe('pointer');
    expect(handler.pointerDown(data, { button: 0 } as React.PointerEvent<HTMLCanvasElement>)).toBe(
      true,
    );
    expect(controller.getColWidth(1, sheetId)).toBe(0);
    expect(controller.getCol(0, sheetId).outlineGroups?.[0].id).toBe(groupId);
    expect(header.height).toBeGreaterThan(24);
  });
});
