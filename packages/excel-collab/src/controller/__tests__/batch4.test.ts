import { initHeadlessController } from '../headless';
import { EHorizontalAlign, type IController, type IRange } from '../../types';
import { buildSeriesValues, legacyPasswordHash, isCommentResolved } from '../../util';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}
const values = (controller: IController, row: number, from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => controller.getCell(cell(controller, row, from + i))?.value ?? '',
  );

describe('series', () => {
  test('buildSeriesValues: linear, growth, dates and the stop value', () => {
    expect(buildSeriesValues(1, 4, { type: 'linear', step: 2 })).toEqual([3, 5, 7, 9]);
    expect(buildSeriesValues(2, 3, { type: 'growth', step: 3 })).toEqual([6, 18, 54]);
    expect(buildSeriesValues(1, 10, { type: 'linear', step: 2, stop: 6 })).toEqual([3, 5]);
    expect(buildSeriesValues(10, 10, { type: 'linear', step: -3, stop: 2 })).toEqual([7, 4]);
    // 2024-01-31 (serial 45322): month steps clamp to the end of February.
    expect(buildSeriesValues(45322, 2, { type: 'date', step: 1, dateUnit: 'month' })).toEqual([
      45351, 45382,
    ]);
    // 2024-06-07 is a Friday: weekdays skip the weekend.
    expect(buildSeriesValues(45450, 2, { type: 'date', step: 1, dateUnit: 'weekday' })).toEqual([
      45453, 45454,
    ]);
    expect(buildSeriesValues(45322, 1, { type: 'date', step: 1, dateUnit: 'year' })).toEqual([
      45688,
    ]);
  });

  test('fillSeries fills each row from its first cell and keeps its style', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([[1], [10]], [[{ isBold: true }], []], {
      ...cell(controller, 0, 0),
      rowCount: 2,
    });
    controller.fillSeries({ ...cell(controller, 0, 0), rowCount: 2, colCount: 4 }, 'rows', {
      type: 'linear',
      step: 5,
    });
    expect(values(controller, 0, 0, 3)).toEqual([1, 6, 11, 16]);
    expect(values(controller, 1, 0, 3)).toEqual([10, 15, 20, 25]);
    expect(controller.getCell(cell(controller, 0, 3))?.isBold).toBe(true);
  });
});

describe('paste special extra modes', () => {
  test('link pastes references, comments / validation copy only metadata', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCellValue(7, cell(controller, 0, 0));
    controller.updateCellMeta(
      { comment: 'note', validation: { type: 'list', source: 'a,b' } },
      cell(controller, 0, 0),
    );
    controller.setCellValue('keep', cell(controller, 2, 2));
    controller.setActiveRange(cell(controller, 0, 0));
    await controller.copy();

    controller.setActiveRange(cell(controller, 2, 2));
    await controller.pasteSpecial('comments');
    expect(controller.getCell(cell(controller, 2, 2))).toMatchObject({
      value: 'keep',
      comment: 'note',
    });
    expect(controller.getCell(cell(controller, 2, 2))?.validation).toBeUndefined();

    await controller.pasteSpecial('validation');
    expect(controller.getCell(cell(controller, 2, 2))?.validation).toEqual({
      type: 'list',
      source: 'a,b',
    });

    controller.setActiveRange(cell(controller, 4, 4));
    await controller.pasteSpecial('link');
    expect(controller.getCell(cell(controller, 4, 4))?.formula).toBe('=A1');
  });

  test('columnWidths copies widths without touching cells', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setColWidth(0, 200);
    controller.setCellValue('x', cell(controller, 0, 0));
    controller.setCellValue('y', cell(controller, 0, 3));
    controller.setActiveRange(cell(controller, 0, 0));
    await controller.copy();
    controller.setActiveRange(cell(controller, 0, 3));
    await controller.pasteSpecial('columnWidths');
    expect(controller.getColWidth(3)).toBe(200);
    expect(controller.getCell(cell(controller, 0, 3))?.value).toBe('y');
  });
});

describe('comment threads', () => {
  test('resolved flag lives on the first item', () => {
    expect(isCommentResolved('note')).toBe(false);
    expect(isCommentResolved([{ id: '1', author: 'a', text: 't', time: 1, resolved: true }])).toBe(
      true,
    );
  });
});

describe('find by format', () => {
  test('matches on style alone or combined with text', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        ['red', 'plain'],
        ['red', 'bold'],
      ],
      [
        [{ fontColor: '#ff0000' }, {}],
        [{ fontColor: '#ff0000', isBold: true }, { isBold: true }],
      ],
      { ...cell(controller, 0, 0), rowCount: 2, colCount: 2 },
    );
    expect(controller.findCells({ query: '', style: { fontColor: '#ff0000' } })).toHaveLength(2);
    expect(
      controller.findCells({ query: '', style: { fontColor: '#ff0000', isBold: true } }),
    ).toEqual([{ ...cell(controller, 1, 0) }]);
    expect(controller.findCells({ query: 'bold', style: { isBold: true } })).toEqual([
      cell(controller, 1, 1),
    ]);
    expect(controller.replaceCells({ query: '', replacement: 'x', style: { isBold: true } })).toBe(
      0,
    );
  });
});

describe('sheet protection password', () => {
  test('legacy hash matches Excel', () => {
    expect(legacyPasswordHash('abc')).toBe('CC1A');
  });

  test('unprotecting requires the password', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const toast = vi.fn();
    controller.on('toastMessage', toast);
    expect(controller.protectSheet(true, 'secret')).toBe(true);
    expect(controller.hasProtectionPassword()).toBe(true);
    expect(controller.protectSheet(false, 'nope')).toBe(false);
    expect(controller.isSheetProtected()).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(controller.protectSheet(false, 'secret')).toBe(true);
    expect(controller.isSheetProtected()).toBe(false);
    expect(controller.getSheetInfo()?.protectionHash).toBeUndefined();
  });
});

describe('center across selection', () => {
  test('is a horizontal alignment that round-trips through styles', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.updateCellStyle(
      { horizontalAlign: EHorizontalAlign.CENTER_CONTINUOUS },
      cell(controller, 0, 0),
    );
    expect(controller.getCell(cell(controller, 0, 0))?.horizontalAlign).toBe(
      EHorizontalAlign.CENTER_CONTINUOUS,
    );
  });
});
