import { initHeadlessController } from '../headless';
import { CELL_HEIGHT, CELL_WIDTH, getHitInfo } from '../../util';

describe('getHitInfo.test.ts', () => {
  test('basic', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const header = controller.getHeaderSize();
    const range = getHitInfo(
      controller,
      header.width + CELL_WIDTH + 1,
      header.height + CELL_HEIGHT + 1,
    );
    expect(range!.row).toEqual(1);
    expect(range!.col).toEqual(1);
  });
  test('not found sheetId', () => {
    const controller = initHeadlessController();
    const range = getHitInfo(controller, 10, 10);
    expect(range).toBeUndefined();
  });
  test('x is negative', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const range = getHitInfo(controller, -1, -1);
    expect(range).toBeUndefined();
  });
  test('over threshold', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const range = getHitInfo(controller, 100 * 60, 100 * 60);
    expect(range).toBeUndefined();
  });
});
