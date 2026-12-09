import { initHeadlessController } from '../headless';
import { EHorizontalAlign, type IController, type IRange } from '../../types';
import { extendSelection, fillSelection } from '../../canvas/shortcut';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('new editing features', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });

  describe('pasteSpecial', () => {
    beforeEach(async () => {
      controller.setCell([[1, '=A1+1']], [[{ isBold: true }, { fillColor: '#ff0000' }]], {
        ...cell(controller, 0, 0),
        colCount: 2,
      });
      controller.setCell([['x', 'y']], [[{ isItalic: true }, {}]], {
        ...cell(controller, 2, 0),
        colCount: 2,
      });
      controller.setActiveRange({ ...cell(controller, 0, 0), colCount: 2 });
      await controller.copy();
      controller.setActiveRange(cell(controller, 2, 0));
    });
    test('values only keeps the target style and drops the formula', async () => {
      await controller.pasteSpecial('values');
      expect(controller.getCell(cell(controller, 2, 0))).toEqual({ value: 1, isItalic: true });
      const second = controller.getCell(cell(controller, 2, 1));
      expect(second?.value).toBe(2);
      expect(second?.formula).toBeUndefined();
      // The source is untouched even after a cut.
      expect(controller.getCell(cell(controller, 0, 0))?.value).toBe(1);
    });
    test('formats only keeps the target value', async () => {
      await controller.pasteSpecial('formats');
      expect(controller.getCell(cell(controller, 2, 0))).toEqual({ value: 'x', isBold: true });
      expect(controller.getCell(cell(controller, 2, 1))).toEqual({
        value: 'y',
        fillColor: '#ff0000',
      });
    });
    test('a cut followed by paste special leaves the source in place', async () => {
      controller.setActiveRange({ ...cell(controller, 0, 0), colCount: 2 });
      await controller.cut();
      controller.setActiveRange(cell(controller, 2, 0));
      await controller.pasteSpecial('values');
      expect(controller.getCell(cell(controller, 0, 0))?.value).toBe(1);
      expect(controller.getCell(cell(controller, 2, 0))?.value).toBe(1);
    });
  });

  describe('sortColumn', () => {
    const values = (col: number, from: number, to: number) =>
      Array.from(
        { length: to - from + 1 },
        (_, i) => controller.getCell(cell(controller, from + i, col))?.value ?? '',
      );
    test('sorts the current region and keeps a detected header row', () => {
      controller.setCell(
        [
          ['Name', 'Score'],
          ['b', 2],
          ['a', 3],
          ['c', 1],
        ],
        [],
        { ...cell(controller, 0, 0), rowCount: 4, colCount: 2 },
      );
      controller.setActiveRange(cell(controller, 1, 1));
      controller.sortColumn(1, 'ascending');
      expect(values(0, 0, 3)).toEqual(['Name', 'c', 'b', 'a']);
      expect(values(1, 0, 3)).toEqual(['Score', 1, 2, 3]);
      controller.sortColumn(1, 'descending');
      expect(values(1, 0, 3)).toEqual(['Score', 3, 2, 1]);
    });
    test('numbers precede text and blanks stay last; styles travel with their row', () => {
      controller.setCell(
        [
          ['z', 1],
          ['', 2],
          [5, 3],
          ['A', 4],
          ['x', 5],
        ],
        [
          [{}, {}],
          [{}, {}],
          [{ isBold: true }, {}],
          [{}, {}],
          [{}, {}],
        ],
        { ...cell(controller, 0, 0), rowCount: 5, colCount: 2 },
      );
      controller.setActiveRange(cell(controller, 0, 0));
      controller.sortColumn(0, 'ascending');
      expect(values(0, 0, 4)).toEqual([5, 'A', 'x', 'z', '']);
      expect(values(1, 0, 4)).toEqual([3, 4, 5, 1, 2]);
      expect(controller.getCell(cell(controller, 0, 0))?.isBold).toBe(true);
    });
    test('uses the filter range without its header row', () => {
      controller.setCell([['h'], [3], [1], [2]], [], {
        ...cell(controller, 0, 0),
        rowCount: 4,
        colCount: 1,
      });
      controller.addFilter({ ...cell(controller, 0, 0), rowCount: 4 });
      controller.setActiveRange(cell(controller, 3, 0));
      controller.sortColumn(0, 'ascending');
      expect(values(0, 0, 3)).toEqual(['h', 1, 2, 3]);
    });
    test('sorts only table data when invoked from its filter, excluding totals and nearby rows', () => {
      controller.setCell(
        [
          ['Name', 'Score'],
          ['b', 2],
          ['a', 1],
          ['', ''],
          ['', ''],
          ['outside', 99],
        ],
        [],
        { ...cell(controller, 0, 0), rowCount: 6, colCount: 2 },
      );
      const table = controller.createTable({
        ...cell(controller, 0, 0),
        rowCount: 3,
        colCount: 2,
      })!;
      controller.setTableTotalRow(table.id, true);

      controller.sortColumn(0, 'ascending', table.id);

      expect(values(0, 0, 5)).toEqual(['Name', 'a', 'b', '', '', 'outside']);
      expect(values(1, 0, 5)).toEqual(['Score', 1, 2, '', '', 99]);
    });
    test('refuses to sort through merged cells', () => {
      controller.setCell(
        [
          [2, 'm'],
          [1, 'n'],
        ],
        [],
        { ...cell(controller, 0, 0), rowCount: 2, colCount: 2 },
      );
      controller.addMergeCell({ ...cell(controller, 0, 1), rowCount: 2 });
      const toast = vi.fn();
      controller.on('toastMessage', toast);
      controller.setActiveRange(cell(controller, 0, 0));
      controller.sortColumn(0, 'ascending');
      expect(toast).toHaveBeenCalled();
      expect(values(0, 0, 1)).toEqual([2, 1]);
    });
    test('is undoable', async () => {
      controller.setCell([[2], [1]], [], { ...cell(controller, 0, 0), rowCount: 2, colCount: 1 });
      // Let the undo manager close the capture window of the previous edit.
      await new Promise((resolve) => setTimeout(resolve, 150));
      controller.setActiveRange(cell(controller, 0, 0));
      controller.sortColumn(0, 'ascending');
      expect(values(0, 0, 1)).toEqual([1, 2]);
      controller.undo();
      expect(values(0, 0, 1)).toEqual([2, 1]);
    });
  });

  describe('sheets', () => {
    test('moveSheet reorders visible sheets', () => {
      const first = controller.getCurrentSheetId();
      const second = controller.addSheet()!.sheetId;
      const third = controller.addSheet()!.sheetId;
      controller.moveSheet(third, first);
      expect(controller.getSheetList().map((s) => s.sheetId)).toEqual([third, first, second]);
      controller.moveSheet(third);
      expect(controller.getSheetList().map((s) => s.sheetId)).toEqual([first, second, third]);
    });
    test('duplicateSheet copies cells, sizes and merges next to the source', () => {
      const source = controller.getCurrentSheetId();
      controller.addSheet();
      controller.setCurrentSheetId(source);
      controller.setCell([['a', 'b']], [[{ isBold: true }, {}]], {
        ...cell(controller, 0, 0),
        colCount: 2,
      });
      controller.setColWidth(1, 150);
      controller.addMergeCell({ ...cell(controller, 2, 0), rowCount: 2 });
      const copy = controller.duplicateSheet()!;
      expect(copy.name).toBe('Sheet1 (2)');
      expect(controller.getSheetList().map((s) => s.sheetId)[1]).toBe(copy.sheetId);
      expect(controller.getCurrentSheetId()).toBe(copy.sheetId);
      expect(controller.getCell({ ...cell(controller, 0, 0), sheetId: copy.sheetId })).toEqual({
        value: 'a',
        isBold: true,
      });
      expect(controller.getColWidth(1, copy.sheetId)).toBe(150);
      expect(controller.getMergeCellList(copy.sheetId)).toHaveLength(1);
      // The original keeps its own data.
      expect(controller.getCell({ ...cell(controller, 0, 1), sheetId: source })?.value).toBe('b');
    });
  });

  describe('keyboard helpers', () => {
    test('extendSelection grows from an anchor in both directions', () => {
      controller.setActiveRange(cell(controller, 2, 2));
      extendSelection(controller, 'down');
      extendSelection(controller, 'right');
      expect(controller.getActiveRange().range).toMatchObject({
        row: 2,
        col: 2,
        rowCount: 2,
        colCount: 2,
      });
      extendSelection(controller, 'up');
      extendSelection(controller, 'up');
      expect(controller.getActiveRange().range).toMatchObject({ row: 1, rowCount: 2, colCount: 2 });
    });
    test('fillSelection copies the first row down and the left neighbour into a single cell', () => {
      controller.setCell([['=1+1', 'x']], [[{ isBold: true }, {}]], {
        ...cell(controller, 0, 0),
        colCount: 2,
      });
      controller.setActiveRange({ ...cell(controller, 0, 0), rowCount: 3, colCount: 2 });
      fillSelection(controller, 'down');
      expect(controller.getCell(cell(controller, 2, 0))).toMatchObject({
        formula: '=1+1',
        isBold: true,
      });
      expect(controller.getCell(cell(controller, 2, 1))?.value).toBe('x');
      controller.setActiveRange(cell(controller, 2, 2));
      fillSelection(controller, 'right');
      expect(controller.getCell(cell(controller, 2, 2))?.value).toBe('x');
    });
  });

  test('indent, rotation and new alignments are stored as cell style', () => {
    controller.updateCellStyle(
      { indent: 2, textRotation: 45, horizontalAlign: EHorizontalAlign.JUSTIFY },
      cell(controller, 0, 0),
    );
    expect(controller.getCell(cell(controller, 0, 0))).toMatchObject({
      indent: 2,
      textRotation: 45,
      horizontalAlign: EHorizontalAlign.JUSTIFY,
    });
  });
});
