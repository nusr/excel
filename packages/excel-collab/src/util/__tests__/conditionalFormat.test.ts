import { resolveConditionalFormat, statsFromSheetData } from '../conditionalFormat';
import type { ConditionalFormatRule, ModelCellType } from '../../types';

const range = { sheetId: 'sheet', row: 0, col: 0, rowCount: 4, colCount: 1 };
const cells: Record<string, ModelCellType> = {
  sheet_0_0: { value: 1 },
  sheet_1_0: { value: 2 },
  sheet_2_0: { value: 2 },
  sheet_3_0: { value: 9 },
};
const sheet = { sheetId: 'sheet', rowCount: 4, colCount: 1 };
const statsFor = (rule: ConditionalFormatRule) => statsFromSheetData(rule, cells, 'sheet', sheet);

describe('advanced conditional formats', () => {
  test('matches top and bottom ranked values, including ties', () => {
    const top: ConditionalFormatRule = {
      id: 'top',
      range,
      type: 'top10',
      rank: 2,
      style: { isBold: true },
    };
    const bottom: ConditionalFormatRule = {
      id: 'bottom',
      range,
      type: 'top10',
      rank: 1,
      bottom: true,
      style: { isItalic: true },
    };

    expect(
      resolveConditionalFormat([top], { row: 2, col: 0, value: 2 }, statsFor)?.style.isBold,
    ).toBe(true);
    expect(
      resolveConditionalFormat([bottom], { row: 0, col: 0, value: 1 }, statsFor)?.style.isItalic,
    ).toBe(true);
  });

  test('matches duplicates and formulas and calculates icon ranks', () => {
    const duplicate: ConditionalFormatRule = {
      id: 'duplicate',
      range,
      type: 'duplicateValues',
      style: { fillColor: '#ff0000' },
    };
    const expression: ConditionalFormatRule = {
      id: 'expression',
      range,
      type: 'expression',
      formula: '=A1>0',
      style: { isBold: true },
    };
    const icons: ConditionalFormatRule = {
      id: 'icons',
      range,
      type: 'iconSet',
      iconSet: '3Arrows',
    };

    expect(
      resolveConditionalFormat([duplicate], { row: 1, col: 0, value: 2 }, statsFor)?.style
        .fillColor,
    ).toBe('#ff0000');
    expect(
      resolveConditionalFormat(
        [expression],
        { row: 0, col: 0, value: 1 },
        statsFor,
        undefined,
        () => true,
      )?.style.isBold,
    ).toBe(true);
    expect(
      resolveConditionalFormat([icons], { row: 3, col: 0, value: 9 }, statsFor)?.icon,
    ).toMatchObject({
      iconSet: '3Arrows',
      index: 2,
      showValue: true,
    });
  });
});
