import { vi } from 'vitest';
import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import { buildFillSeries } from '../../util';
import { shiftFormulaReferences } from '../../formula/bindings';
import { computeFillTarget } from '../../containers/canvas/event/fillHandle';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('find and replace', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        ['Apple', 'apple pie'],
        ['=1+1', 'Banana'],
      ],
      [],
      { ...cell(controller, 0, 0), rowCount: 2, colCount: 2 },
    );
  });
  test('finds substrings case-insensitively in reading order', () => {
    const found = controller.findCells({ query: 'apple' });
    expect(found.map((r) => [r.row, r.col])).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expect(controller.findCells({ query: 'apple', matchCase: true })).toHaveLength(1);
    expect(controller.findCells({ query: 'apple', wholeCell: true })).toHaveLength(1);
  });
  test('searches formulas only when asked and across the workbook', () => {
    expect(controller.findCells({ query: '1+1' })).toHaveLength(0);
    expect(controller.findCells({ query: '1+1', inFormulas: true })).toHaveLength(1);
    const first = controller.getCurrentSheetId();
    controller.addSheet();
    controller.setCellValue('apple', cell(controller, 5, 5));
    expect(controller.findCells({ query: 'apple' })).toHaveLength(1);
    const all = controller.findCells({ query: 'apple', scope: 'workbook' });
    expect(all).toHaveLength(3);
    expect(all[0].sheetId).toBe(first);
  });
  test('replaces one cell or every match', () => {
    expect(
      controller.replaceCells({ query: 'apple', replacement: 'pear' }, [cell(controller, 0, 1)]),
    ).toBe(1);
    expect(controller.getCell(cell(controller, 0, 1))?.value).toBe('pear pie');
    expect(controller.replaceCells({ query: 'a', replacement: 'o' })).toBe(3);
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('opple');
    expect(controller.getCell(cell(controller, 1, 1))?.value).toBe('Bonono');
  });
});

describe('auto fill', () => {
  test('buildFillSeries continues numbers, counts text suffixes and repeats the rest', () => {
    expect(buildFillSeries([{ value: 1 }, { value: 3 }], 3).map((i) => i.cell.value)).toEqual([
      5, 7, 9,
    ]);
    expect(buildFillSeries([{ value: 7 }], 2).map((i) => i.cell.value)).toEqual([7, 7]);
    expect(buildFillSeries([{ value: 'Item 09' }], 2).map((i) => i.cell.value)).toEqual([
      'Item 10',
      'Item 11',
    ]);
    expect(buildFillSeries([{ value: 'a' }, { value: 'b' }], 3).map((i) => i.cell.value)).toEqual([
      'a',
      'b',
      'a',
    ]);
  });
  test('shiftFormulaReferences moves relative parts only', () => {
    const options = { sheetId: 's', row: 0, col: 0, resolveSheet: () => undefined };
    expect(shiftFormulaReferences('=A1+$B$2+C$3+SUM(A1:B2)', { row: 2, col: 1 }, options)).toBe(
      '=B3+$B$2+D$3+SUM(B3:C4)',
    );
    expect(shiftFormulaReferences('=A1', { row: -1, col: 0 }, options)).toBe('=#REF!');
  });
  test('computeFillTarget extends along the dominant axis', () => {
    const source = { sheetId: '', row: 2, col: 2, rowCount: 1, colCount: 2 };
    expect(computeFillTarget(source, { row: 5, col: 2 })).toMatchObject({ row: 2, rowCount: 4 });
    expect(computeFillTarget(source, { row: 0, col: 3 })).toMatchObject({ row: 0, rowCount: 3 });
    expect(computeFillTarget(source, { row: 2, col: 6 })).toMatchObject({ col: 2, colCount: 5 });
    expect(computeFillTarget(source, { row: 2, col: 0 })).toMatchObject({ col: 0, colCount: 4 });
  });
  test('controller.autoFill writes the series, shifts formulas and keeps styles', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        [1, '=A1*2'],
        [2, ''],
      ],
      [
        [{ isBold: true }, {}],
        [{}, {}],
      ],
      {
        ...cell(controller, 0, 0),
        rowCount: 2,
        colCount: 2,
      },
    );
    controller.autoFill(
      { ...cell(controller, 0, 0), rowCount: 2, colCount: 1 },
      { ...cell(controller, 0, 0), rowCount: 4, colCount: 1 },
    );
    expect([2, 3].map((r) => controller.getCell(cell(controller, r, 0))?.value)).toEqual([3, 4]);
    expect(controller.getCell(cell(controller, 2, 0))?.isBold).toBe(true);
    controller.autoFill(cell(controller, 0, 1), { ...cell(controller, 0, 1), rowCount: 3 });
    expect(controller.getCell(cell(controller, 2, 1))?.formula).toBe('=A3*2');
    // Filling upwards from a single text cell counts down.
    controller.setCellValue('Q3', cell(controller, 5, 3));
    controller.autoFill(cell(controller, 5, 3), { ...cell(controller, 3, 3), rowCount: 3 });
    expect([3, 4].map((r) => controller.getCell(cell(controller, r, 3))?.value)).toEqual([
      'Q1',
      'Q2',
    ]);
  });
});

describe('cell metadata', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });
  test('hyperlink, comment and validation are stored and cleared', () => {
    const target = cell(controller, 1, 1);
    controller.updateCellMeta({ hyperlink: 'https://example.com', comment: 'hi' }, target);
    expect(controller.getCell(target)).toMatchObject({
      hyperlink: 'https://example.com',
      comment: 'hi',
    });
    controller.updateCellMeta({ comment: undefined }, target);
    expect(controller.getCell(target)?.comment).toBeUndefined();
  });
  test('validation options come from inline lists or from a range', () => {
    const target = cell(controller, 0, 0);
    controller.updateCellMeta({ validation: { type: 'list', source: 'Yes, No, Yes' } }, target);
    expect(controller.getValidationOptions(target)).toEqual(['Yes', 'No']);
    controller.setCell([['a'], [''], ['b']], [], { ...cell(controller, 0, 2), rowCount: 3 });
    controller.updateCellMeta({ validation: { type: 'list', source: 'Sheet1!C1:C3' } }, target);
    expect(controller.getValidationOptions(target)).toEqual(['a', 'b']);
    expect(controller.getValidationOptions(cell(controller, 9, 9))).toBeUndefined();
  });
  test('format-only paste and the format painter leave metadata alone', async () => {
    controller.updateCellMeta({ comment: 'source' }, cell(controller, 0, 0));
    controller.updateCellStyle({ isBold: true }, cell(controller, 0, 0));
    controller.updateCellMeta({ hyperlink: 'https://keep.me' }, cell(controller, 2, 0));
    controller.setActiveRange(cell(controller, 0, 0));
    await controller.copy();
    controller.setActiveRange(cell(controller, 2, 0));
    await controller.pasteSpecial('formats');
    expect(controller.getCell(cell(controller, 2, 0))).toMatchObject({
      isBold: true,
      hyperlink: 'https://keep.me',
    });
    expect(controller.getCell(cell(controller, 2, 0))?.comment).toBeUndefined();
  });
});

describe('freeze panes', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
  });
  test('stores the frozen counts and clamps scrolling below them', () => {
    controller.setFreeze(2, 1);
    expect(controller.getSheetInfo()).toMatchObject({ freezeRow: 2, freezeCol: 1 });
    const freeze = controller.getFreeze();
    expect(freeze).toMatchObject({ row: 2, col: 1 });
    expect(freeze.height).toBe(controller.getRowHeight(0) + controller.getRowHeight(1));
    expect(freeze.width).toBe(controller.getColWidth(0));
    controller.setScroll({ row: 0, col: 0, top: 0, left: 0, scrollTop: 0, scrollLeft: 0 });
    expect(controller.getScroll()).toMatchObject({ row: 2, col: 1 });
    controller.setFreeze(0, 0);
    expect(controller.getFreeze()).toEqual({ row: 0, col: 0, width: 0, height: 0 });
  });
  test('frozen cells keep their position while the rest scrolls', () => {
    controller.setFreeze(1, 1);
    const header = controller.getHeaderSize();
    controller.setScroll({ row: 10, col: 5, top: 0, left: 0, scrollTop: 0, scrollLeft: 0 });
    expect(controller.computeCellPosition(cell(controller, 0, 0))).toEqual({
      top: header.height,
      left: header.width,
    });
    expect(controller.computeCellPosition(cell(controller, 10, 5))).toEqual({
      top: header.height + controller.getRowHeight(0),
      left: header.width + controller.getColWidth(0),
    });
  });

  describe('split panes', () => {
    let controller: IController;
    beforeEach(() => {
      controller = initHeadlessController();
      controller.addSheet();
      controller.setCanvasSize({ top: 0, left: 0, width: 800, height: 600 });
    });
    test('keeps pane scroll positions independent and maps each quadrant separately', () => {
      controller.setSplit(2, 2);
      const initial = controller.getScroll().panes;
      expect(controller.getSheetInfo()).toMatchObject({ splitRow: 2, splitCol: 2 });
      expect(initial?.bottomRight).toEqual({ row: 2, col: 2 });

      const renderChange = vi.fn();
      controller.on('renderChange', renderChange);
      controller.scrollPane('topRight', 0, controller.getRowHeight(0));
      expect(renderChange).toHaveBeenCalled();
      const topRightScroll = controller.getScroll().panes;
      expect(topRightScroll?.topRight).toEqual({ row: 1, col: 2 });
      expect(topRightScroll?.bottomRight).toEqual({ row: 2, col: 2 });

      controller.scrollPane('bottomRight', controller.getColWidth(2), controller.getRowHeight(2));

      const scroll = controller.getScroll();
      expect(scroll.panes?.topLeft).toEqual({ row: 0, col: 0 });
      expect(scroll.panes?.topRight).toEqual({ row: 1, col: 2 });
      expect(scroll.panes?.bottomRight).toEqual({ row: 3, col: 3 });
      expect(controller.computeCellPosition(cell(controller, 3, 3))).toEqual({
        top:
          controller.getHeaderSize().height +
          controller.getRowHeight(0) +
          controller.getRowHeight(1),
        left:
          controller.getHeaderSize().width + controller.getColWidth(0) + controller.getColWidth(1),
      });
    });
    test('clears split settings when switching to freeze panes', () => {
      controller.setSplit(1, 1);
      controller.setFreeze(2, 0);
      expect(controller.getSheetInfo()).toMatchObject({ freezeRow: 2 });
      expect(controller.getSheetInfo()?.splitRow).toBeUndefined();
      expect(controller.getSplit()).toEqual({ row: 0, col: 0, width: 0, height: 0 });
    });
  });
});
