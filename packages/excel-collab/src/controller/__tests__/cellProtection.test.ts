import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import { fromExcelizeStyle, toExcelizeStyle } from '../../containers/Excel/excelizeStyle';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('cell protection', () => {
  test('allows edits to unlocked cells but rejects a range containing a locked cell', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const unlocked = cell(controller, 0, 1);
    controller.setCell([['locked', 'editable']], [[{}, { locked: false }]], {
      ...cell(controller, 0, 0),
      colCount: 2,
    });
    controller.protectSheet(true);

    controller.setCellValue('blocked', cell(controller, 0, 0));
    controller.setCellValue('changed', unlocked);
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('locked');
    expect(controller.getCell(unlocked)?.value).toBe('changed');
    expect(controller.isRangeEditable({ ...cell(controller, 0, 0), colCount: 2 })).toBe(false);
  });

  test('round-trips locked state and diagonal border styles', () => {
    const style = {
      locked: false,
      borderDiagonalUp: { color: '#123456', type: 'slantDashDot' as const },
      borderDiagonalDown: { color: '#ABCDEF', type: 'double' as const },
    };

    expect(fromExcelizeStyle(toExcelizeStyle(style))).toMatchObject(style);
  });
});
