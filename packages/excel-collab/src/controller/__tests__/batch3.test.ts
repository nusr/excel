import { initHeadlessController } from '../headless';
import { EHorizontalAlign, type IController, type IRange } from '../../types';
import {
  buildFillSeries,
  buildFindPattern,
  resolveConditionalFormat,
  mixColors,
  registerFillList,
} from '../../util';
import {
  getSuggestion,
  applySuggestion,
  openFunctionAt,
} from '../../containers/FormulaBar/autocomplete';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}
const values = (controller: IController, col: number, from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => controller.getCell(cell(controller, from + i, col))?.value ?? '',
  );

describe('multi-column sort', () => {
  test('later keys break ties of earlier ones', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        ['b', 2],
        ['a', 2],
        ['c', 1],
        ['a', 1],
      ],
      [],
      { ...cell(controller, 0, 0), rowCount: 4, colCount: 2 },
    );
    controller.sortRangeBy({ ...cell(controller, 0, 0), rowCount: 4, colCount: 2 }, [
      { col: 1, order: 'descending' },
      { col: 0, order: 'ascending' },
    ]);
    expect(values(controller, 0, 0, 3)).toEqual(['a', 'b', 'a', 'c']);
    expect(values(controller, 1, 0, 3)).toEqual([2, 2, 1, 1]);
  });
});

describe('data validation kinds', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });
  test('whole numbers, decimals, text length and dates', async () => {
    const target = cell(controller, 0, 0);
    controller.updateCellMeta(
      { validation: { type: 'whole', operator: 'between', value1: '1', value2: '10' } },
      target,
    );
    expect(await controller.validateCellInput(target, '5')).toBe(true);
    expect(await controller.validateCellInput(target, '5.5')).toBe(false);
    expect(await controller.validateCellInput(target, '11')).toBe(false);
    expect(await controller.validateCellInput(target, '')).toBe(true);
    controller.updateCellMeta(
      { validation: { type: 'decimal', operator: 'greaterThan', value1: '=B1' } },
      target,
    );
    controller.setCellValue(3, cell(controller, 0, 1));
    expect(await controller.validateCellInput(target, '3.5')).toBe(true);
    expect(await controller.validateCellInput(target, '2')).toBe(false);
    controller.updateCellMeta(
      { validation: { type: 'textLength', operator: 'lessThanOrEqual', value1: '3' } },
      target,
    );
    expect(await controller.validateCellInput(target, 'abc')).toBe(true);
    expect(await controller.validateCellInput(target, 'abcd')).toBe(false);
    controller.updateCellMeta(
      { validation: { type: 'date', operator: 'greaterThan', value1: '2024-01-01' } },
      target,
    );
    expect(await controller.validateCellInput(target, '2024-06-01')).toBe(true);
    expect(await controller.validateCellInput(target, '2023-06-01')).toBe(false);
    expect(await controller.validateCellInput(target, 'not a date')).toBe(false);
  });
  test('custom formulas are evaluated with the pending entry', async () => {
    const target = cell(controller, 1, 0);
    controller.setCellValue(10, cell(controller, 0, 0));
    controller.updateCellMeta({ validation: { type: 'custom', formula: '=A2<A1' } }, target);
    expect(await controller.validateCellInput(target, '5')).toBe(true);
    expect(await controller.validateCellInput(target, '50')).toBe(false);
  });
});

describe('fill series', () => {
  test('continues trailing numbers and repeats values that do not form a series', () => {
    const fill = (values: string[], backward = false) =>
      buildFillSeries(
        values.map((value) => ({ value })),
        2,
        backward,
      ).map((item) => item.cell.value);

    expect(fill(['item2-009'])).toEqual(['item2-010', 'item2-011']);
    expect(fill(['item2-009'], true)).toEqual(['item2-008', 'item2-007']);
    expect(fill(['item2-001', 'item2-003'])).toEqual(['item2-005', 'item2-007']);
    expect(fill(['009'])).toEqual(['010', '011']);
    expect(fill(['a1', 'b2'])).toEqual(['a1', 'b2']);
    expect(fill(['a\n1'])).toEqual(['a\n1', 'a\n1']);
    expect(fill(['a1\n'])).toEqual(['a1\n', 'a1\n']);
  });

  test('repeats long strings with no trailing number without excessive backtracking', () => {
    const value = `${'0'.repeat(200_000)}x`;
    expect(buildFillSeries([{ value }], 1)[0].cell.value).toBe(value);
  });

  test('dates step by day, month or year and lists cycle', () => {
    const date = (serial: number) => ({ value: serial, numberFormat: 'yyyy-mm-dd' });
    // 2024-01-31 (45322) alone steps one day.
    expect(buildFillSeries([date(45322)], 2).map((i) => i.cell.value)).toEqual([45323, 45324]);
    // 2024-01-15 → 2024-02-15 steps by month and clamps to month ends.
    const jan15 = 45306;
    const feb15 = 45337;
    const series = buildFillSeries([date(jan15), date(feb15)], 2).map((i) => i.cell.value);
    expect(series).toEqual([45366, 45397]); // 2024-03-15, 2024-04-15
    expect(buildFillSeries([{ value: 'Mon' }], 3).map((i) => i.cell.value)).toEqual([
      'Tue',
      'Wed',
      'Thu',
    ]);
    expect(
      buildFillSeries([{ value: 'JAN' }, { value: 'MAR' }], 2).map((i) => i.cell.value),
    ).toEqual(['MAY', 'JUL']);
    expect(buildFillSeries([{ value: '周五' }], 3, true).map((i) => i.cell.value)).toEqual([
      '周四',
      '周三',
      '周二',
    ]);
    registerFillList(['North', 'South', 'East', 'West']);
    expect(buildFillSeries([{ value: 'East' }], 2).map((i) => i.cell.value)).toEqual([
      'West',
      'North',
    ]);
  });
});

describe('paste special modes', () => {
  let controller: IController;
  beforeEach(async () => {
    controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        [1, 2],
        ['', 4],
      ],
      [],
      { ...cell(controller, 0, 0), rowCount: 2, colCount: 2 },
    );
    controller.setCell(
      [
        [10, 10],
        [10, 10],
      ],
      [],
      { ...cell(controller, 4, 0), rowCount: 2, colCount: 2 },
    );
    controller.setActiveRange({ ...cell(controller, 0, 0), rowCount: 2, colCount: 2 });
    await controller.copy();
  });
  test('transpose, skip blanks and arithmetic', async () => {
    controller.setActiveRange(cell(controller, 4, 0));
    await controller.pasteSpecial('transpose');
    expect(values(controller, 0, 4, 5)).toEqual([1, 2]);
    expect(values(controller, 1, 4, 5)).toEqual(['', 4]);
    controller.setCell(
      [
        [10, 10],
        [10, 10],
      ],
      [],
      { ...cell(controller, 4, 0), rowCount: 2, colCount: 2 },
    );
    await controller.pasteSpecial('skipBlanks');
    expect(controller.getCell(cell(controller, 5, 0))?.value).toBe(10);
    expect(controller.getCell(cell(controller, 5, 1))?.value).toBe(4);
    controller.setCell(
      [
        [10, 10],
        [10, 10],
      ],
      [],
      { ...cell(controller, 4, 0), rowCount: 2, colCount: 2 },
    );
    await controller.pasteSpecial('add');
    expect(values(controller, 0, 4, 5)).toEqual([11, 10]);
    expect(values(controller, 1, 4, 5)).toEqual([12, 14]);
    await controller.pasteSpecial('multiply');
    expect(controller.getCell(cell(controller, 5, 1))?.value).toBe(56);
  });
});

describe('find modes', () => {
  test('wildcards and regular expressions', () => {
    expect(buildFindPattern({ query: 'a*c', mode: 'wildcard' })!.test('abbc')).toBe(true);
    expect(
      buildFindPattern({ query: 'a?c', mode: 'wildcard', wholeCell: true })!.test('abbc'),
    ).toBe(false);
    expect(buildFindPattern({ query: '^\\d+$', mode: 'regex' })!.test('123')).toBe(true);
    expect(buildFindPattern({ query: '(', mode: 'regex' })!.test('(')).toBe(false);
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([['item-12'], ['item-x']], [], { ...cell(controller, 0, 0), rowCount: 2 });
    expect(controller.findCells({ query: 'item-?2', mode: 'wildcard' })).toHaveLength(1);
    expect(
      controller.replaceCells({ query: 'item-(\\d+)', replacement: 'no $1', mode: 'regex' }),
    ).toBe(1);
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('no 12');
  });
});

describe('conditional formatting', () => {
  test('rules resolve to styles, color scales and data bars', () => {
    const range = { sheetId: 's', row: 0, col: 0, rowCount: 3, colCount: 1 };
    const rules = [
      {
        id: 'a',
        range,
        type: 'cellValue' as const,
        operator: 'greaterThan' as const,
        value1: '5',
        style: { fillColor: '#ff0000' },
      },
      { id: 'b', range, type: 'colorScale' as const, minColor: '#000000', maxColor: '#ffffff' },
      { id: 'c', range, type: 'dataBar' as const, color: '#0000ff' },
    ];
    const stats = () => ({ min: 0, max: 10 });
    const low = resolveConditionalFormat(rules, { row: 0, col: 0, value: 0 }, stats);
    expect(low?.style.fillColor).toBe('#000000');
    expect(low?.bar).toEqual({ ratio: 0, color: '#0000ff' });
    const high = resolveConditionalFormat(rules, { row: 1, col: 0, value: 10 }, stats);
    // The color scale paints over the cell-value fill; the bar is full.
    expect(high?.style.fillColor).toBe('#ffffff');
    expect(high?.bar?.ratio).toBe(1);
    expect(resolveConditionalFormat(rules, { row: 5, col: 0, value: 10 }, stats)).toBeUndefined();
    expect(mixColors('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
  test('rules are stored per sheet, follow the model and are undoable', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const range = { ...cell(controller, 0, 0), rowCount: 2 };
    controller.setConditionalFormat({
      id: 'r1',
      range,
      type: 'cellValue',
      operator: 'equal',
      value1: 'x',
      style: { isBold: true },
    });
    expect(controller.getConditionalFormats()).toHaveLength(1);
    expect(controller.toJSON().conditionalFormats.r1.range).toMatchObject({ rowCount: 2 });
    controller.deleteConditionalFormat('r1');
    expect(controller.getConditionalFormats()).toHaveLength(0);
  });
});

describe('zoom', () => {
  test('scales sizes and positions but stores unzoomed sizes', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const header = controller.getHeaderSize();
    const width = controller.getColWidth(0);
    controller.setZoom(2);
    expect(controller.getZoom()).toBe(2);
    expect(controller.getColWidth(0)).toBe(width * 2);
    expect(controller.getCol(0).len).toBe(width);
    expect(controller.computeCellPosition(cell(controller, 0, 1)).left).toBe(
      header.width + width * 2,
    );
    controller.setZoom(0.1);
    expect(controller.getZoom()).toBe(0.25);
  });
});

describe('sheet protection', () => {
  test('blocks edits but allows sheet management and unprotecting', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const toast = vi.fn();
    controller.on('toastMessage', toast);
    controller.protectSheet(true);
    expect(controller.isSheetProtected()).toBe(true);
    controller.setCellValue('x', cell(controller, 0, 0));
    expect(controller.getCell(cell(controller, 0, 0))).toBeUndefined();
    expect(toast).toHaveBeenCalledTimes(1);
    controller.renameSheet('Safe');
    expect(controller.getSheetInfo()?.name).toBe('Safe');
    controller.protectSheet(false);
    controller.setCellValue('x', cell(controller, 0, 0));
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe('x');
  });
});

describe('moving ranges', () => {
  test('moveRange cuts the source and selects the destination', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([[1, 2]], [[{ isBold: true }, {}]], {
      ...cell(controller, 0, 0),
      colCount: 2,
    });
    controller.moveRange(
      { ...cell(controller, 0, 0), colCount: 2 },
      { ...cell(controller, 3, 3), colCount: 2 },
    );
    expect(controller.getCell(cell(controller, 0, 0))).toBeUndefined();
    expect(controller.getCell(cell(controller, 3, 3))).toMatchObject({ value: 1, isBold: true });
    expect(controller.getCell(cell(controller, 3, 4))?.value).toBe(2);
    expect(controller.getActiveRange().range).toMatchObject({ row: 3, col: 3, colCount: 2 });
  });
});

describe('formula autocomplete', () => {
  test('suggests functions for the token under the caret and shows argument hints', () => {
    const suggestion = getSuggestion('=su', 3)!;
    expect(suggestion.items[0]).toBe('SUBSTITUTE');
    expect(suggestion.items).toContain('SUM');
    expect(applySuggestion('=su', suggestion, 'SUM')).toEqual({ text: '=SUM(', caret: 5 });
    expect(openFunctionAt('=SUM(A1, IF(B1', 14)).toBe('IF');
    expect(getSuggestion('=SUM(A1,', 8)?.hint).toBe('SUM(number1, [number2], ...)');
    expect(getSuggestion('="su', 4)).toBeUndefined();
    expect(getSuggestion('su', 2)).toBeUndefined();
    expect(getSuggestion('=A1', 3)?.items ?? []).toEqual([]);
  });
});

test('justify alignment is still exported through the style map', () => {
  // Guards the shared EHorizontalAlign ordering used by excelizeStyle.
  expect(EHorizontalAlign.JUSTIFY).toBe(3);
});
