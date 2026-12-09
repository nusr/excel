import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import { DEFAULT_TEXT_FORMAT_CODE } from '../../util';

function range(controller: IController, row: number, col: number, rowCount: number): IRange {
  return {
    sheetId: controller.getCurrentSheetId(),
    row,
    col,
    rowCount,
    colCount: 1,
  };
}

describe('Flash Fill', () => {
  let controller: IController;

  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });

  afterEach(() => {
    controller.destroy();
  });

  test('fills blank target cells from adjacent examples without changing styles or examples', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Ada Lovelace', 'Lovelace, Ada'],
        ['Grace Hopper', 'Hopper, Grace'],
        ['Linus Torvalds', ''],
        ['Margaret Hamilton', ''],
      ],
      [
        [{}, { isBold: true }],
        [{}, { isItalic: true }],
        [{}, { isBold: true }],
        [{}, { isItalic: true }],
      ],
      { sheetId, row: 0, col: 0, rowCount: 4, colCount: 2 },
    );

    expect(controller.flashFill(range(controller, 0, 1, 4))).toBe(2);
    expect(controller.getCell({ sheetId, row: 0, col: 1, rowCount: 1, colCount: 1 })?.value).toBe(
      'Lovelace, Ada',
    );
    expect(controller.getCell({ sheetId, row: 2, col: 1, rowCount: 1, colCount: 1 })).toMatchObject(
      {
        value: 'Torvalds, Linus',
        isBold: true,
      },
    );
    expect(controller.getCell({ sheetId, row: 3, col: 1, rowCount: 1, colCount: 1 })).toMatchObject(
      {
        value: 'Hamilton, Margaret',
        isItalic: true,
      },
    );
  });

  test('uses the right-hand adjacent column when the left is unavailable', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Ada', 'Ada Lovelace'],
        ['Grace', 'Grace Hopper'],
        ['', 'Linus Torvalds'],
      ],
      [],
      { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
    );

    expect(controller.flashFill(range(controller, 0, 0, 3))).toBe(1);
    expect(controller.getCell({ sheetId, row: 2, col: 0, rowCount: 1, colCount: 1 })?.value).toBe(
      'Linus',
    );
  });

  test('keeps formula-like predictions as literal text', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Ada', '=Ada'],
        ['Grace', '=Grace'],
        ['Linus', ''],
      ],
      [
        [{}, { numberFormat: DEFAULT_TEXT_FORMAT_CODE }],
        [{}, { numberFormat: DEFAULT_TEXT_FORMAT_CODE }],
        [{}, {}],
      ],
      { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
    );

    expect(controller.flashFill(range(controller, 0, 1, 3))).toBe(1);
    const prediction = controller.getCell({ sheetId, row: 2, col: 1, rowCount: 1, colCount: 1 });
    expect(prediction?.value).toBe('=Linus');
    expect(prediction?.formula).toBeUndefined();
  });

  test('does not overwrite existing cells when examples are ambiguous', () => {
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Kim Kim', 'Kim'],
        ['Lee Lee', 'Lee'],
        ['Pat Pat', ''],
      ],
      [],
      { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
    );

    expect(controller.flashFill(range(controller, 0, 1, 3))).toBe(0);
    expect(
      controller.getCell({ sheetId, row: 2, col: 1, rowCount: 1, colCount: 1 })?.value,
    ).toBeUndefined();
  });
});
