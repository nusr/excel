import { vi } from 'vitest';
import { handleTabClick, scrollBar, computeScrollRowAndCol } from '../shortcut';
import { IController } from '../../types';
import { initHeadlessController } from '../../controller/headless';

describe('shortcut.test.ts', () => {
  describe('handleTabClick', () => {
    test('should call transaction and setNextActiveCell', () => {
      const controller: IController = {
        setNextActiveCell: vi.fn(),
        transaction: vi.fn(),
      } as unknown as IController;
      handleTabClick(controller);

      expect(controller.transaction).toHaveBeenCalledTimes(1);
    });
    test.each([0, 200])(
      'scrolling a sheet smaller than its viewport stays finite (size %i)',
      (size) => {
        const controller = {
          getScroll: () => ({ left: 0, top: 0, row: 0, col: 0 }),
          getSheetViewSize: () => ({ width: size, height: size }),
          getCanvasSize: () => ({ width: 400, height: 400 }),
          getCurrentSheetId: () => 'sheet',
          getSheetInfo: () => ({ rowCount: 1, colCount: 1 }),
          getFreeze: () => ({ row: 0, col: 0, width: 0, height: 0 }),
          setScroll: vi.fn(),
        } as unknown as IController;
        scrollBar(controller, 50, 50);
        expect(controller.setScroll).toHaveBeenCalledWith({
          left: 0,
          top: 0,
          scrollLeft: 0,
          scrollTop: 0,
          row: 0,
          col: 0,
        });
      },
    );
    test('scroll coordinates stay within the sheet when trailing rows and columns are hidden', () => {
      const controller = initHeadlessController();
      controller.addFirstSheet();
      const { rowCount, colCount } = controller.getSheetInfo()!;
      controller.hideRow(0, rowCount);
      controller.hideCol(0, colCount);
      expect(computeScrollRowAndCol(controller, 200, 200)).toEqual({
        row: rowCount - 1,
        col: colCount - 1,
      });
      controller.destroy();
    });
    test('scroll coordinates skip filtered and resized rows', () => {
      const controller = initHeadlessController();
      controller.addFirstSheet();
      controller.setRowHeight(1, 100);
      controller.hideRow(3, 2);
      const expected = (top: number) => {
        let row = 0;
        let rest = top;
        while (rest > 0 && controller.getRowHeight(row) <= rest)
          rest -= controller.getRowHeight(row++);
        return row;
      };
      for (const top of [1, 21, 22, 121, 122, 144, 145, 500]) {
        expect(computeScrollRowAndCol(controller, 0, top).row).toBe(expected(top));
      }
      controller.destroy();
    });
  });
});
