import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('text to columns', () => {
  test('splits a column into adjacent cells', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([['Alice,30'], ['"Doe, Jane",40']], [], {
      ...cell(controller, 0, 0),
      rowCount: 2,
    });

    expect(
      controller.textToColumns(
        { ...cell(controller, 0, 0), rowCount: 2 },
        { type: 'delimited', delimiters: [','] },
      ),
    ).toBe(true);
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('Alice');
    expect(controller.getCell(cell(controller, 0, 1))?.value).toBe(30);
    expect(controller.getCell(cell(controller, 1, 0))?.value).toBe('Doe, Jane');
    expect(controller.getCell(cell(controller, 1, 1))?.value).toBe(40);
  });

  test('does not overwrite occupied destination cells', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([['left,right', 'keep']], [], {
      ...cell(controller, 0, 0),
      colCount: 2,
    });

    expect(
      controller.textToColumns(cell(controller, 0, 0), {
        type: 'delimited',
        delimiters: [','],
      }),
    ).toBe(false);
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('left,right');
    expect(controller.getCell(cell(controller, 0, 1))?.value).toBe('keep');
  });
});
