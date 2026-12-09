import { createCanvas } from 'canvas';
import { vi } from 'vitest';
import OffScreenWorker from '../offScreenWorker';
import type { RequestRender } from '../../types';
import {
  CELL_HEIGHT,
  CELL_WIDTH,
  DEFAULT_LINE_WIDTH,
  DEFAULT_WORKBOOK_THEME,
  FILTER_RECT_SIZE,
  getCustomWidthOrHeightKey,
  npx,
  setDpr,
} from '../../util';
import { getThemeColor } from '../../theme';

describe('OffScreenWorker rendering regressions', () => {
  let worker: OffScreenWorker;
  let ctx: CanvasRenderingContext2D;
  let data: RequestRender &
    Required<Pick<RequestRender, 'customHeight' | 'customWidth' | 'sheetData'>>;

  beforeEach(() => {
    setDpr(1);
    const canvas = createCanvas(400, 250);
    ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    worker = new OffScreenWorker(canvas as unknown as OffscreenCanvas);
    worker.resize({ width: 400, height: 250 });
    data = {
      changeSet: new Set(['cellStyle']),
      theme: 'light',
      canvasSize: { top: 0, left: 0, width: 400, height: 250 },
      headerSize: { width: 38, height: 22 },
      currentSheetInfo: {
        sheetId: 'sheet',
        name: 'Sheet1',
        rowCount: 4,
        colCount: 4,
        isHide: false,
        sort: 0,
      },
      scroll: { row: 0, col: 0, top: 0, left: 0, scrollTop: 0, scrollLeft: 0 },
      range: { sheetId: 'sheet', row: 0, col: 0, rowCount: 1, colCount: 1 },
      copyRange: undefined,
      customHeight: {},
      customWidth: {},
      currentMergeCells: [],
      sheetData: {},
      autoFilter: undefined,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setDpr(2);
  });

  test('copy outline follows the copied range, not the current selection', () => {
    data.copyRange = { ...data.range, row: 1, col: 1 };
    data.range = { ...data.range, row: 2, col: 2 };
    const stroke = vi.spyOn(ctx, 'strokeRect');
    worker.render(data);
    expect(stroke).toHaveBeenNthCalledWith(
      1,
      npx(38 + CELL_WIDTH + DEFAULT_LINE_WIDTH),
      npx(22 + CELL_HEIGHT + DEFAULT_LINE_WIDTH),
      npx(CELL_WIDTH - DEFAULT_LINE_WIDTH * 2),
      npx(CELL_HEIGHT - DEFAULT_LINE_WIDTH * 2),
    );
  });

  test('a range preceding the viewport uses the dimensions of preceding rows and columns', () => {
    data.scroll = { ...data.scroll, row: 1, col: 1 };
    data.range = { ...data.range, rowCount: 2, colCount: 2 };
    data.customHeight[getCustomWidthOrHeightKey('sheet', 0)] = { len: 30, isHide: false };
    data.customHeight[getCustomWidthOrHeightKey('sheet', 1)] = { len: 50, isHide: false };
    data.customWidth[getCustomWidthOrHeightKey('sheet', 0)] = { len: 40, isHide: false };
    data.customWidth[getCustomWidthOrHeightKey('sheet', 1)] = { len: 90, isHide: false };
    const stroke = vi.spyOn(ctx, 'strokeRect');
    worker.render(data);
    expect(stroke).toHaveBeenLastCalledWith(npx(38 - 40), npx(22 - 30), npx(130), npx(80));
  });

  test('reuses the last sheet data and sizes when a render omits them', () => {
    data.customHeight[getCustomWidthOrHeightKey('sheet', 0)] = { len: 50, isHide: false };
    data.sheetData.sheet_1_1 = { value: 'kept' };
    worker.render(data);
    const { customHeight: _h, customWidth: _w, sheetData: _s, ...rest } = data;
    const fill = vi.spyOn(ctx, 'fillText');
    worker.render({ ...rest, changeSet: new Set(['scroll']) });
    expect(fill).toHaveBeenCalledWith('kept', expect.any(Number), expect.any(Number));
    expect(worker['getRowHeight'](0)).toBe(50);
  });

  test('a render failure does not permanently lock later renders', () => {
    vi.spyOn(ctx, 'clearRect').mockImplementationOnce(() => {
      throw new Error('render failed');
    });
    expect(() => worker.render(data)).toThrow('render failed');
    expect(worker.render(data)).toEqual({ rowMap: {}, colMap: {} });
  });

  test('renders table headers and banded rows even when their cells are empty', () => {
    data.tables = [
      {
        id: 'table',
        name: 'Table1',
        range: { sheetId: 'sheet', row: 0, col: 0, rowCount: 3, colCount: 1 },
        style: 'TableStyleMedium2',
        headerRow: true,
        totalRow: false,
        columns: [{ name: 'Column1' }],
        showRowStripes: true,
      },
    ];

    worker.render(data);

    expect(Array.from(ctx.getImageData(npx(50), npx(30), 1, 1).data)).toEqual([68, 114, 196, 255]);
    const stripeY = npx(30 + CELL_HEIGHT * 2);
    expect(Array.from(ctx.getImageData(npx(50), stripeY, 1, 1).data)).toEqual([234, 240, 248, 255]);
  });

  test('renders named cell styles using the active workbook theme', () => {
    data.sheetData.sheet_0_0 = { value: 'Accent', styleName: 'Accent' };
    data.namedStyles = {
      accent: {
        name: 'Accent',
        style: { fillColor: 'theme:accent1', fontColor: '#FFFFFF' },
      },
    };
    data.workbookTheme = {
      ...DEFAULT_WORKBOOK_THEME,
      colors: { ...DEFAULT_WORKBOOK_THEME.colors, accent1: '#0F6B78' },
    };
    worker.render(data);

    expect(worker['eventData']).toMatchObject({
      namedStyles: data.namedStyles,
      sheetData: data.sheetData,
      workbookTheme: data.workbookTheme,
    });
    expect(Array.from(ctx.getImageData(npx(110), npx(30), 1, 1).data)).toEqual([15, 107, 120, 255]);
  });

  test('evaluates relative formula conditional formats in the render worker', () => {
    data.sheetData.sheet_0_0 = { value: 3 };
    data.conditionalFormats = [
      {
        id: 'formula',
        type: 'expression',
        range: { sheetId: 'sheet', row: 0, col: 0, rowCount: 1, colCount: 1 },
        formula: '=A1>2',
        style: { fillColor: '#FF0000' },
      },
    ];
    data.conditionalFormulaContext = {
      currentSheetId: 'sheet',
      workbook: [data.currentSheetInfo],
      definedNames: {},
    };

    worker.render(data);

    expect(Array.from(ctx.getImageData(npx(50), npx(30), 1, 1).data)).toEqual([255, 0, 0, 255]);
  });

  test('renders split quadrants at their independent pane origins', () => {
    data.currentSheetInfo.splitRow = 1;
    data.currentSheetInfo.splitCol = 1;
    data.sheetData.sheet_0_0 = { value: 'top-left', fillColor: '#FF0000' };
    data.sheetData.sheet_1_1 = { value: 'bottom-right', fillColor: '#0000FF' };
    data.scroll = {
      ...data.scroll,
      row: 1,
      col: 1,
      panes: {
        topLeft: { row: 0, col: 0 },
        topRight: { row: 0, col: 1 },
        bottomLeft: { row: 1, col: 0 },
        bottomRight: { row: 1, col: 1 },
      },
    };
    data.range = { ...data.range, row: 3, col: 3 };

    worker.render(data);

    expect(
      worker['computeCellPosition']({
        row: 1,
        col: 1,
        rowCount: 1,
        colCount: 1,
        sheetId: 'sheet',
      }),
    ).toEqual({
      top: data.headerSize.height + CELL_HEIGHT,
      left: data.headerSize.width + CELL_WIDTH,
    });
    expect(
      Array.from(
        ctx.getImageData(
          npx(data.headerSize.width + CELL_WIDTH - 6),
          npx(data.headerSize.height + CELL_HEIGHT - 3),
          1,
          1,
        ).data,
      ),
    ).toEqual([255, 0, 0, 255]);
    expect(
      Array.from(
        ctx.getImageData(
          npx(data.headerSize.width + 2 * CELL_WIDTH - 5),
          npx(data.headerSize.height + 2 * CELL_HEIGHT - 3),
          1,
          1,
        ).data,
      ),
    ).toEqual([0, 0, 255, 255]);
  });

  test.each([
    { name: 'row-only', splitRow: 1, splitCol: 0, row: 1, col: 0 },
    { name: 'column-only', splitRow: 0, splitCol: 1, row: 0, col: 1 },
  ])('renders a $name split across the full unsplit axis', ({ splitRow, splitCol, row, col }) => {
    data.currentSheetInfo.splitRow = splitRow || undefined;
    data.currentSheetInfo.splitCol = splitCol || undefined;
    data.sheetData[`sheet_${row}_${col}`] = { value: 'split-cell', fillColor: '#0000FF' };
    data.range = { ...data.range, row: 3, col: 3 };
    data.scroll = {
      ...data.scroll,
      row: splitRow,
      col: splitCol,
      panes: {
        topLeft: { row: 0, col: 0 },
        topRight: { row: 0, col: splitCol },
        bottomLeft: { row: splitRow, col: 0 },
        bottomRight: { row: splitRow, col: splitCol },
      },
    };

    worker.render(data);

    const x = data.headerSize.width + (splitCol ? 2 * CELL_WIDTH - 5 : CELL_WIDTH - 5);
    const y = data.headerSize.height + (splitRow ? 2 * CELL_HEIGHT - 3 : CELL_HEIGHT - 3);
    expect(Array.from(ctx.getImageData(npx(x), npx(y), 1, 1).data)).toEqual([0, 0, 255, 255]);
  });

  test('hidden trailing rows and columns do not add a phantom grid cell', () => {
    data.currentSheetInfo.rowCount = 2;
    data.currentSheetInfo.colCount = 2;
    data.customHeight[getCustomWidthOrHeightKey('sheet', 1)] = { len: CELL_HEIGHT, isHide: true };
    data.customWidth[getCustomWidthOrHeightKey('sheet', 1)] = { len: CELL_WIDTH, isHide: true };
    worker.render(data);
    const line = vi.spyOn(ctx, 'lineTo');
    worker['renderGrid'](300, 200);
    expect(line.mock.calls.every(([x, y]) => x <= npx(CELL_WIDTH) && y <= npx(CELL_HEIGHT))).toBe(
      true,
    );
  });

  test('filter icons use their header row and disappear when it scrolls out of view', () => {
    data.autoFilter = {
      range: { ...data.range, row: 2, rowCount: 2 },
      col: 0,
    };
    const stroke = vi.spyOn(ctx, 'strokeRect');
    worker.render(data);
    expect(stroke).toHaveBeenNthCalledWith(
      1,
      npx(38 + CELL_WIDTH - FILTER_RECT_SIZE - DEFAULT_LINE_WIDTH * 4),
      npx(22 + CELL_HEIGHT * 3 - FILTER_RECT_SIZE - DEFAULT_LINE_WIDTH * 4),
      npx(FILTER_RECT_SIZE),
      npx(FILTER_RECT_SIZE),
    );
    stroke.mockClear();
    data.scroll = { ...data.scroll, row: 3 };
    worker.render(data);
    expect(stroke).toHaveBeenCalledTimes(1);
  });

  test('table filter icons render on each table header row', () => {
    const makeTable = (
      id: string,
      row: number,
      filters: Record<string, { type: 'normal'; value: string[] }>,
    ) => ({
      id,
      name: id,
      range: { ...data.range, row, rowCount: 2, colCount: 2 },
      style: 'TableStyleMedium2',
      headerRow: true,
      totalRow: false,
      columns: [{ name: 'Name' }, { name: 'Role' }],
      filters,
      showFirstColumn: false,
      showLastColumn: false,
      showRowStripes: true,
      showColumnStripes: false,
    });
    data.tables = [
      makeTable('first', 0, { '1': { type: 'normal', value: ['Engineer'] } }),
      makeTable('second', 2, {}),
    ];
    const stroke = vi.spyOn(ctx, 'strokeRect');
    worker.render(data);

    for (const [row, col] of [
      [0, 0],
      [0, 1],
      [2, 0],
      [2, 1],
    ]) {
      expect(stroke).toHaveBeenCalledWith(
        npx(38 + CELL_WIDTH * (col + 1) - FILTER_RECT_SIZE - DEFAULT_LINE_WIDTH * 4),
        npx(22 + CELL_HEIGHT * (row + 1) - FILTER_RECT_SIZE - DEFAULT_LINE_WIDTH * 4),
        npx(FILTER_RECT_SIZE),
        npx(FILTER_RECT_SIZE),
      );
    }
  });

  test('custom cell borders do not change the selection outline color', () => {
    data.sheetData.sheet_0_0 = {
      value: '',
      borderBottom: { type: 'thin', color: '#ff0000' },
    };
    const colors: string[] = [];
    const strokeRect = ctx.strokeRect.bind(ctx);
    vi.spyOn(ctx, 'strokeRect').mockImplementation((...args) => {
      colors.push(ctx.strokeStyle as string);
      strokeRect(...args);
    });
    worker.render(data);
    expect(colors.at(-1)).toBe(getThemeColor('primaryColor', 'light'));
  });

  test('formula references follow their sheet and are clipped to frozen panes', () => {
    data.currentSheetInfo.freezeRow = 1;
    data.currentSheetInfo.freezeCol = 1;
    data.scroll = { ...data.scroll, row: 2, col: 2 };
    data.formulaReferences = [
      { range: { ...data.range, rowCount: 4, colCount: 4 }, color: '#d32f2f', active: true },
      { range: { ...data.range, sheetId: 'other' }, color: '#1976d2', active: true },
    ];
    const colors: string[] = [];
    const stroke = ctx.strokeRect.bind(ctx);
    vi.spyOn(ctx, 'strokeRect').mockImplementation((...args) => {
      colors.push(ctx.strokeStyle as string);
      stroke(...args);
    });
    const clip = vi.spyOn(ctx, 'clip');
    const rect = vi.spyOn(ctx, 'rect');
    worker.render(data);
    expect(colors.filter((color) => color === '#d32f2f')).toHaveLength(4);
    expect(colors).not.toContain('#1976d2');
    expect(clip).toHaveBeenCalled();
    expect(rect).toHaveBeenCalledWith(npx(38), npx(22), npx(CELL_WIDTH), npx(CELL_HEIGHT));
    expect(rect).toHaveBeenCalledWith(
      npx(38 + CELL_WIDTH),
      npx(22 + CELL_HEIGHT),
      expect.any(Number),
      expect.any(Number),
    );
  });

  test('draws dashed lines at configured print page boundaries', () => {
    data.customHeight[getCustomWidthOrHeightKey('sheet', 0)] = { len: 600, isHide: false };
    data.customHeight[getCustomWidthOrHeightKey('sheet', 1)] = { len: 600, isHide: false };
    data.currentSheetInfo.pageSetup = {
      paperSize: 1,
      orientation: 'portrait',
      scale: 100,
      fitToWidth: 1,
      fitToHeight: 0,
      printArea: { sheetId: 'sheet', row: 0, col: 0, rowCount: 2, colCount: 4 },
    };
    const setLineDash = vi.spyOn(ctx, 'setLineDash');
    const moveTo = vi.spyOn(ctx, 'moveTo');

    worker.render(data);

    expect(setLineDash).toHaveBeenCalledWith([npx(6), npx(4)]);
    expect(moveTo).toHaveBeenCalledWith(npx(38), npx(22 + 600));
  });
});
