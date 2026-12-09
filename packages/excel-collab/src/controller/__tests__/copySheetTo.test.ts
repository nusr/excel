import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import { WORKBOOK_THEMES } from '../../util';

function cell(controller: IController, row: number, col: number, sheetId?: string): IRange {
  return {
    sheetId: sheetId ?? controller.getCurrentSheetId(),
    row,
    col,
    rowCount: 1,
    colCount: 1,
  };
}

describe('copySheetTo', () => {
  test('copies sheet data, styles, merges, and conditional formats without replacing the target workbook', () => {
    const source = initHeadlessController();
    const sourceSheet = source.addSheet();
    if (!sourceSheet) throw new Error('Expected the source sheet to be created');
    source.setCell([[5]], [[{ isBold: true }]], cell(source, 0, 0, sourceSheet.sheetId));
    source.setWorkbookTheme(WORKBOOK_THEMES[1]);
    source.setNamedStyle({
      name: 'Source Accent',
      style: { fillColor: 'theme:accent1', fontColor: '#FFFFFF' },
    });
    source.setCellValue('themed', cell(source, 1, 0, sourceSheet.sheetId));
    source.applyNamedStyle('Source Accent', cell(source, 1, 0, sourceSheet.sheetId));
    source.setCellValue('=Sheet1!A1+1', cell(source, 0, 1, sourceSheet.sheetId));
    source.addMergeCell({
      ...cell(source, 2, 0, sourceSheet.sheetId),
      colCount: 2,
    });
    source.setConditionalFormat({
      id: 'source-rule',
      range: cell(source, 0, 0, sourceSheet.sheetId),
      type: 'dataBar',
      color: '#123456',
    });

    const target = initHeadlessController();
    const existing = target.addSheet();
    if (!existing) throw new Error('Expected the target sheet to be created');
    target.setWorkbookTheme(WORKBOOK_THEMES[2]);
    target.setCellValue('keep', cell(target, 4, 4, existing.sheetId));

    const copied = source.copySheetTo(target, sourceSheet.sheetId);
    expect(copied?.name).toBe('Sheet1 (2)');
    expect(target.getCell(cell(target, 0, 0, copied!.sheetId))).toMatchObject({
      value: 5,
      isBold: true,
    });
    expect(target.getCell(cell(target, 0, 1, copied!.sheetId))?.formula).toBe("='Sheet1 (2)'!A1+1");
    const copiedStyledCell = target.getCell(cell(target, 1, 0, copied!.sheetId));
    expect(copiedStyledCell?.styleName).toBe('Source Accent (Sheet1)');
    expect(
      target.getNamedStyles().find((style) => style.name === copiedStyledCell?.styleName)?.style
        .fillColor,
    ).toBe(WORKBOOK_THEMES[1].colors.accent1);
    expect(target.getCell(cell(target, 4, 4, existing.sheetId))?.value).toBe('keep');
    expect(
      target
        .getMergeCellList(copied!.sheetId)
        .map(({ row, col, colCount }) => [row, col, colCount]),
    ).toEqual([[2, 0, 2]]);
    expect(target.getConditionalFormats(copied!.sheetId)).toHaveLength(1);
  });

  test('move deletes the source only after copying and keeps the workbook non-empty', () => {
    const source = initHeadlessController();
    const moving = source.addSheet();
    if (!moving) throw new Error('Expected the source sheet to be created');
    source.addSheet();
    const target = initHeadlessController();
    target.addSheet();

    expect(source.copySheetTo(target, moving.sheetId, true)?.name).toBe('Sheet1 (2)');
    expect(source.getSheetInfo(moving.sheetId)).toBeUndefined();
  });
});
