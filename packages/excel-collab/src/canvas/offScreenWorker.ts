import type {
  RequestRender,
  Point,
  IRange,
  CanvasOverlayPosition,
  IPosition,
  IWindowSize,
  WorkerMainView,
  ContentParams,
  ResponseRender,
  ModelCellType,
  SplitPane,
} from '../types';
import { EHorizontalAlign } from '../types';
import {
  clearRect,
  fillRect,
  strokeRect,
  fillText,
  drawLines,
  drawTriangle,
  drawAntLine,
  renderBorderItem,
  renderCell,
  drawSparkline,
  drawConditionalIcon,
} from './util';
import { getThemeColor } from '../theme';
import { getPageBreakIndices } from './pageBreaks';
import { evaluateFormula, shiftFormulaReferences } from '../formula';
import {
  DEFAULT_LINE_WIDTH,
  CELL_HEIGHT,
  CELL_WIDTH,
  OUTLINE_GUTTER_SIZE,
  BORDER_TYPE_MAP,
  FILTER_RECT_SIZE,
  FILL_HANDLE_SIZE,
  COMMENT_MARK_SIZE,
  npx,
  dpr,
  intToColumnName,
  isSheet,
  isCol,
  isRow,
  containRange,
  getWorksheetKey,
  getFilterCriteria,
  AxisSizes,
  resolveConditionalFormat,
  resolveWorkbookCellStyle,
  DEFAULT_WORKBOOK_THEME,
  statsFromSheetData,
  isCommentResolved,
  type RangeStats,
  getCustomWidthOrHeightKey,
} from '../util';
import type { ConditionalFormatRule } from '../types';
import { getHeaderStyle } from './constant';

const lineWidth = Math.max(...Object.values(BORDER_TYPE_MAP));

type RenderState = Omit<RequestRender, 'changeSet' | 'customHeight' | 'customWidth' | 'sheetData'> &
  Required<Pick<RequestRender, 'sheetData'>>;

/**
 * run OffScreenWorker in Web Worker env
 */
export default class OffScreenWorker implements WorkerMainView {
  private readonly canvas: OffscreenCanvas;
  private readonly ctx: OffscreenCanvasRenderingContext2D;
  private width: number = 0;
  private height: number = 0;
  private isRendering = false;
  private rowMap: Record<string, number> = {};
  private colMap: Record<string, number> = {};
  private rowSizes = new AxisSizes(CELL_HEIGHT);
  private colSizes = new AxisSizes(CELL_WIDTH);
  private customHeight: RequestRender['customHeight'];
  private customWidth: RequestRender['customWidth'];
  private zoom = 1;
  private statsCache = new Map<ConditionalFormatRule, RangeStats | undefined>();
  private eventData: RenderState = {
    theme: 'light',
    sheetData: {},
    canvasSize: {
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    },
    headerSize: {
      width: 0,
      height: 0,
    },
    currentSheetInfo: {
      isHide: false,
      rowCount: 0,
      colCount: 0,
      name: '',
      sheetId: '',
      tabColor: '',
      sort: 1,
    },
    scroll: {
      row: 0,
      col: 0,
      top: 0,
      left: 0,
      scrollLeft: 0,
      scrollTop: 0,
    },
    range: {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId: '',
    },
    copyRange: undefined,
    currentMergeCells: [],
    autoFilter: undefined,
    namedStyles: {},
    workbookTheme: DEFAULT_WORKBOOK_THEME,
  };
  constructor(canvas: OffscreenCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    const size = dpr();
    this.ctx.scale(size, size);
  }
  render(data: RequestRender) {
    const { changeSet, customHeight, customWidth, sheetData, sparklineValues, ...rest } = data;
    this.eventData = {
      ...rest,
      sheetData: sheetData ?? this.eventData.sheetData,
      sparklineValues: sparklineValues ?? this.eventData.sparklineValues,
      namedStyles: rest.namedStyles ?? this.eventData.namedStyles ?? {},
      workbookTheme: rest.workbookTheme ?? this.eventData.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
    };
    const sheetId = rest.currentSheetInfo.sheetId;
    const zoom = rest.zoom ?? 1;
    const zoomChanged = zoom !== this.zoom;
    this.zoom = zoom;
    if (customHeight) this.customHeight = customHeight;
    if (customWidth) this.customWidth = customWidth;
    if (customHeight || zoomChanged) {
      this.rowSizes = AxisSizes.fromCustomItems(CELL_HEIGHT, this.customHeight, sheetId, zoom);
    }
    if (customWidth || zoomChanged) {
      this.colSizes = AxisSizes.fromCustomItems(CELL_WIDTH, this.customWidth, sheetId, zoom);
    }
    this.statsCache.clear();
    if (changeSet.size === 0 || this.isRendering) {
      return;
    }

    this.isRendering = true;
    try {
      this.clear();
      const { ctx } = this;
      ctx.strokeStyle = getThemeColor('primaryColor', data.theme);
      ctx.fillStyle = getThemeColor('white', data.theme);
      ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;

      const { width, height } = this.eventData.canvasSize;
      const headerSize = this.eventData.headerSize;
      const split = this.getSplit();
      if (split.row || split.col) {
        return this.renderSplitCanvas(width, height);
      }
      const { endRow, contentHeight } = this.renderRowsHeader(height);
      const { endCol, contentWidth } = this.renderColsHeader(width);
      this.renderGrid(width - headerSize.width, height - headerSize.height);
      this.renderTriangle();

      this.renderMergeCell();

      this.ctx.fillStyle = getThemeColor('selectionColor', this.eventData.theme);
      const params = { endRow, endCol, contentHeight, contentWidth };
      this.ctx.save();
      this.clipToSelectionPane(this.eventData.range, params);
      const result = this.renderSelection(params);
      this.ctx.restore();
      this.renderAntLine(params);
      this.renderContent(params);
      this.renderPageBreaks(params);
      this.renderFreezeLines(params);
      this.renderFormulaReferences(params);
      this.ctx.save();
      this.clipToSelectionPane(this.eventData.range, params);
      this.ctx.lineWidth = lineWidth;
      this.ctx.strokeStyle = getThemeColor('primaryColor', data.theme);
      strokeRect(this.ctx, result.left, result.top, result.width, result.height);
      this.renderFillHandle(result);
      this.renderValidationArrow();
      this.ctx.restore();

      const res: ResponseRender = {
        rowMap: { ...this.rowMap },
        colMap: { ...this.colMap },
      };
      return res;
    } finally {
      this.isRendering = false;
    }
  }
  resize(data: IWindowSize) {
    this.width = data.width;
    this.height = data.height;
    this.canvas.width = npx(data.width);
    this.canvas.height = npx(data.height);
  }
  private clear() {
    clearRect(this.ctx, 0, 0, this.width, this.height);
  }
  private getFreeze() {
    const { rowCount, colCount, freezeRow = 0, freezeCol = 0 } = this.eventData.currentSheetInfo;
    const row = Math.min(freezeRow, Math.max(0, rowCount - 1));
    const col = Math.min(freezeCol, Math.max(0, colCount - 1));
    return {
      row,
      col,
      height: this.rowSizes.sum(0, row),
      width: this.colSizes.sum(0, col),
    };
  }
  private getSplit() {
    const { rowCount, colCount, splitRow = 0, splitCol = 0 } = this.eventData.currentSheetInfo;
    const row = Math.min(splitRow, Math.max(0, rowCount - 1));
    const col = Math.min(splitCol, Math.max(0, colCount - 1));
    return {
      row,
      col,
      height: this.rowSizes.sum(0, row),
      width: this.colSizes.sum(0, col),
    };
  }
  private renderSplitCanvas(width: number, height: number): ResponseRender {
    const header = this.eventData.headerSize;
    const split = this.getSplit();
    const originalScroll = this.eventData.scroll;
    const rowGroups = split.row ? ['top', 'bottom'] : ['top'];
    const colGroups = split.col ? ['Left', 'Right'] : ['Left'];
    this.ctx.fillStyle = getThemeColor('white', this.eventData.theme);
    fillRect(this.ctx, 0, 0, width, height);
    this.renderMergeCell();
    this.renderSplitContent(width, height, rowGroups, colGroups);
    for (const rowGroup of rowGroups) {
      const pane = `${rowGroup}Left` as SplitPane;
      const paneScroll = originalScroll.panes?.[pane] ?? {
        row: rowGroup === 'top' ? 0 : split.row,
        col: 0,
      };
      this.eventData.scroll = { ...originalScroll, ...paneScroll };
      const paneTop = header.height + (rowGroup === 'top' ? 0 : split.height);
      const paneHeight = split.row
        ? rowGroup === 'top'
          ? split.height
          : Math.max(0, height - paneTop)
        : Math.max(0, height - header.height);
      const rowPosition = this.computeCellPosition({
        row: paneScroll.row,
        col: 0,
        rowCount: 1,
        colCount: 1,
        sheetId: this.eventData.currentSheetInfo.sheetId,
      }).top;
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(0, npx(paneTop), npx(header.width), npx(paneHeight));
      this.ctx.clip();
      this.ctx.translate(0, npx(rowPosition - header.height));
      this.renderRowsHeader(height);
      this.ctx.restore();
    }
    for (const colGroup of colGroups) {
      const pane = `top${colGroup}` as SplitPane;
      const paneScroll = originalScroll.panes?.[pane] ?? {
        row: 0,
        col: colGroup === 'Left' ? 0 : split.col,
      };
      this.eventData.scroll = { ...originalScroll, ...paneScroll };
      const paneLeft = header.width + (colGroup === 'Left' ? 0 : split.width);
      const paneWidth = split.col
        ? colGroup === 'Left'
          ? split.width
          : Math.max(0, width - paneLeft)
        : Math.max(0, width - header.width);
      const colPosition = this.computeCellPosition({
        row: 0,
        col: paneScroll.col,
        rowCount: 1,
        colCount: 1,
        sheetId: this.eventData.currentSheetInfo.sheetId,
      }).left;
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(npx(paneLeft), 0, npx(paneWidth), npx(header.height));
      this.ctx.clip();
      this.ctx.translate(npx(colPosition - header.width), 0);
      this.renderColsHeader(width);
      this.ctx.restore();
    }
    this.eventData.scroll = originalScroll;
    this.renderTriangle();

    const params: ContentParams = {
      endRow: this.eventData.currentSheetInfo.rowCount,
      endCol: this.eventData.currentSheetInfo.colCount,
      contentHeight: height,
      contentWidth: width,
    };
    const { ctx } = this;
    ctx.fillStyle = getThemeColor('selectionColor', this.eventData.theme);
    this.clipToSelectionPane(this.eventData.range, params);
    const selection = this.renderSelection(params);
    ctx.save();
    this.renderAntLine(params);
    this.renderFormulaReferences(params);
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = getThemeColor('primaryColor', this.eventData.theme);
    strokeRect(ctx, selection.left, selection.top, selection.width, selection.height);
    this.renderFillHandle(selection);
    this.renderValidationArrow();
    ctx.restore();
    this.renderSplitLines(width, height);
    this.renderPageBreaks(params);
    return { rowMap: { ...this.rowMap }, colMap: { ...this.colMap } };
  }
  private renderSplitContent(
    width: number,
    height: number,
    rowGroups: string[],
    colGroups: string[],
  ) {
    const originalScroll = this.eventData.scroll;
    const header = this.eventData.headerSize;
    const split = this.getSplit();
    const sheet = this.eventData.currentSheetInfo;
    const maxWidth = Math.floor(width - header.width);
    const maxHeight = Math.floor(height - header.height);
    this.rowMap = {};
    this.colMap = {};
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'top';
    const rowMin = new Map([
      ['top', 0],
      ['bottom', split.row],
    ]);
    const rowMax = new Map([
      ['top', split.row ? split.row - 1 : sheet.rowCount - 1],
      ['bottom', sheet.rowCount - 1],
    ]);
    const colMin = new Map([
      ['Left', 0],
      ['Right', split.col],
    ]);
    const colMax = new Map([
      ['Left', split.col ? split.col - 1 : sheet.colCount - 1],
      ['Right', sheet.colCount - 1],
    ]);
    for (const rowGroup of rowGroups) {
      for (const colGroup of colGroups) {
        const pane = `${rowGroup}${colGroup}` as SplitPane;
        const paneScroll = originalScroll.panes?.[pane] ?? {
          row: rowGroup === 'top' ? 0 : split.row,
          col: colGroup === 'Left' ? 0 : split.col,
        };
        this.eventData.scroll = { ...originalScroll, ...paneScroll };
        const rows = this.visibleAxis('row', height).indices.filter(
          (row) => row >= (rowMin.get(rowGroup) ?? 0) && row <= (rowMax.get(rowGroup) ?? -1),
        );
        const cols = this.visibleAxis('col', width).indices.filter(
          (col) => col >= (colMin.get(colGroup) ?? 0) && col <= (colMax.get(colGroup) ?? -1),
        );
        const paneTop = header.height + (rowGroup === 'bottom' ? split.height : 0);
        const paneLeft = header.width + (colGroup === 'Right' ? split.width : 0);
        const paneHeight = split.row
          ? rowGroup === 'top'
            ? split.height
            : Math.max(0, height - paneTop)
          : Math.max(0, height - header.height);
        const paneWidth = split.col
          ? colGroup === 'Left'
            ? split.width
            : Math.max(0, width - paneLeft)
          : Math.max(0, width - header.width);
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.rect(npx(paneLeft), npx(paneTop), npx(paneWidth), npx(paneHeight));
        this.ctx.clip();
        this.ctx.strokeStyle = getThemeColor('borderColor', this.eventData.theme);
        this.ctx.lineWidth = DEFAULT_LINE_WIDTH;
        this.ctx.beginPath();
        for (const row of rows) {
          const top = this.computeCellPosition({
            row,
            col: colMin.get(colGroup) ?? 0,
            rowCount: 1,
            colCount: 1,
            sheetId: sheet.sheetId,
          }).top;
          this.ctx.moveTo(npx(paneLeft), npx(top));
          this.ctx.lineTo(npx(paneLeft + paneWidth), npx(top));
        }
        for (const col of cols) {
          const left = this.computeCellPosition({
            row: rowMin.get(rowGroup) ?? 0,
            col,
            rowCount: 1,
            colCount: 1,
            sheetId: sheet.sheetId,
          }).left;
          this.ctx.moveTo(npx(left), npx(paneTop));
          this.ctx.lineTo(npx(left), npx(paneTop + paneHeight));
        }
        this.ctx.stroke();
        for (const row of rows) {
          for (const col of cols) {
            const mergeCell = this.eventData.currentMergeCells.find(
              (item) => item.row === row && item.col === col,
            );
            this.renderCell(row, col, mergeCell, maxWidth, maxHeight);
          }
        }
        this.ctx.restore();
      }
    }
    this.eventData.scroll = originalScroll;
  }
  private renderSplitLines(width: number, height: number) {
    const split = this.getSplit();
    const header = this.eventData.headerSize;
    this.ctx.save();
    this.ctx.strokeStyle = getThemeColor('black', this.eventData.theme);
    this.ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;
    const lines: Point[] = [];
    if (split.row) {
      const y = header.height + split.height;
      lines.push([0, y], [width, y]);
    }
    if (split.col) {
      const x = header.width + split.width;
      lines.push([x, 0], [x, height]);
    }
    drawLines(this.ctx, lines);
    this.ctx.restore();
  }
  /**
   * Rows (or columns) drawn on screen: the frozen ones first, then the scrolled ones until
   * `limit` pixels are used. `end` is the index right after the last scrolled entry.
   */
  private visibleAxis(axis: 'row' | 'col', limit: number) {
    const freeze = this.getFreeze();
    const sheet = this.eventData.currentSheetInfo;
    const count = axis === 'row' ? sheet.rowCount : sheet.colCount;
    const frozen = axis === 'row' ? freeze.row : freeze.col;
    const header =
      axis === 'row' ? this.eventData.headerSize.height : this.eventData.headerSize.width;
    const size = (index: number) =>
      axis === 'row' ? this.getRowHeight(index) : this.getColWidth(index);
    const indices: number[] = [];
    const offsets: number[] = [];
    let position = header;
    for (let i = 0; i < frozen && position < limit; i++) {
      indices.push(i);
      offsets.push(position);
      position += size(i);
    }
    const start = Math.max(
      frozen,
      axis === 'row' ? this.eventData.scroll.row : this.eventData.scroll.col,
    );
    let i = start;
    for (; i < count && position < limit; i++) {
      indices.push(i);
      offsets.push(position);
      position += size(i);
    }
    return { indices, offsets, end: i, size: i >= count ? position : limit, start };
  }
  /** Keeps drawing for a cell range out of the frozen panes it does not belong to. */
  private clipToSelectionPane(range: IRange, params: ContentParams) {
    const freeze = this.getFreeze();
    if (!freeze.row && !freeze.col) return;
    const header = this.eventData.headerSize;
    const left =
      !isRow(range) && !isSheet(range) && range.col >= freeze.col ? header.width + freeze.width : 0;
    const top =
      !isCol(range) && !isSheet(range) && range.row >= freeze.row
        ? header.height + freeze.height
        : 0;
    const { ctx } = this;
    ctx.beginPath();
    ctx.rect(0, 0, npx(params.contentWidth), npx(header.height));
    ctx.rect(0, 0, npx(header.width), npx(params.contentHeight));
    ctx.rect(npx(left), npx(top), npx(params.contentWidth - left), npx(params.contentHeight - top));
    ctx.clip();
  }
  private renderFreezeLines({ contentWidth, contentHeight }: ContentParams) {
    const freeze = this.getFreeze();
    if (!freeze.row && !freeze.col) return;
    const header = this.eventData.headerSize;
    this.ctx.save();
    this.ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;
    this.ctx.strokeStyle = getThemeColor('black', this.eventData.theme);
    const list: Point[] = [];
    if (freeze.row) {
      const y = header.height + freeze.height;
      list.push([0, y], [contentWidth, y]);
    }
    if (freeze.col) {
      const x = header.width + freeze.width;
      list.push([x, 0], [x, contentHeight]);
    }
    drawLines(this.ctx, list);
    this.ctx.restore();
  }
  private renderPageBreaks({ contentWidth, contentHeight }: ContentParams) {
    const sheet = this.eventData.currentSheetInfo;
    const pageSetup = sheet.pageSetup;
    const printArea = pageSetup?.printArea;
    let bounds = { top: Infinity, left: Infinity, bottom: -1, right: -1 };
    const include = (row: number, col: number, rowCount = 1, colCount = 1) => {
      bounds.top = Math.min(bounds.top, row);
      bounds.left = Math.min(bounds.left, col);
      bounds.bottom = Math.max(bounds.bottom, row + rowCount - 1);
      bounds.right = Math.max(bounds.right, col + colCount - 1);
    };

    if (printArea) {
      if (
        printArea.sheetId !== sheet.sheetId ||
        !Number.isInteger(printArea.row) ||
        !Number.isInteger(printArea.col) ||
        !Number.isInteger(printArea.rowCount) ||
        !Number.isInteger(printArea.colCount) ||
        printArea.row < 0 ||
        printArea.col < 0 ||
        printArea.rowCount <= 0 ||
        printArea.colCount <= 0
      ) {
        return;
      }
      include(printArea.row, printArea.col, printArea.rowCount, printArea.colCount);
    } else {
      const sheetPrefix = `${sheet.sheetId}_`;
      for (const key of Object.keys(this.eventData.sheetData)) {
        if (!key.startsWith(sheetPrefix)) continue;
        const match = /^(\d+)_(\d+)$/.exec(key.slice(sheetPrefix.length));
        if (match) include(Number(match[1]), Number(match[2]));
      }
      for (const range of this.eventData.currentMergeCells) {
        include(range.row, range.col, range.rowCount, range.colCount);
      }
      if (bounds.bottom < 0 || bounds.right < 0) {
        bounds = { top: 0, left: 0, bottom: 0, right: 0 };
      }
    }

    const rowHeights = Array.from({ length: bounds.bottom - bounds.top + 1 }, (_, index) =>
      this.getRowHeight(bounds.top + index),
    );
    const colWidths = Array.from({ length: bounds.right - bounds.left + 1 }, (_, index) =>
      this.getColWidth(bounds.left + index),
    );
    if (!rowHeights.some((height) => height > 0)) rowHeights[0] = CELL_HEIGHT;
    if (!colWidths.some((width) => width > 0)) colWidths[0] = CELL_WIDTH;
    const repeatedRows = pageSetup?.repeatRows
      ? {
          start: pageSetup.repeatRows.start - bounds.top,
          end: pageSetup.repeatRows.end - bounds.top,
        }
      : undefined;
    const breaks = getPageBreakIndices(rowHeights, colWidths, pageSetup, repeatedRows);
    if (!breaks || (!breaks.rows.length && !breaks.cols.length)) return;

    const header = this.eventData.headerSize;
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(
      npx(header.width),
      npx(header.height),
      npx(Math.max(0, contentWidth - header.width)),
      npx(Math.max(0, contentHeight - header.height)),
    );
    this.ctx.clip();
    this.ctx.strokeStyle = getThemeColor('primaryColor', this.eventData.theme);
    this.ctx.globalAlpha = 0.65;
    this.ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;
    this.ctx.setLineDash([npx(6), npx(4)]);
    this.ctx.beginPath();
    for (const row of breaks.rows) {
      const top = this.computeCellPosition({
        row: bounds.top + row,
        col: bounds.left,
        rowCount: 1,
        colCount: 1,
        sheetId: sheet.sheetId,
      }).top;
      this.ctx.moveTo(npx(header.width), npx(top));
      this.ctx.lineTo(npx(contentWidth), npx(top));
    }
    for (const col of breaks.cols) {
      const left = this.computeCellPosition({
        row: bounds.top,
        col: bounds.left + col,
        rowCount: 1,
        colCount: 1,
        sheetId: sheet.sheetId,
      }).left;
      this.ctx.moveTo(npx(left), npx(header.height));
      this.ctx.lineTo(npx(left), npx(contentHeight));
    }
    this.ctx.stroke();
    this.ctx.restore();
  }
  private renderFormulaReferences({ contentWidth, contentHeight }: ContentParams) {
    const { headerSize, scroll, currentSheetInfo } = this.eventData;
    const freeze = this.getFreeze();
    const rowPanes = [
      ...(freeze.row ? [{ frozen: true, start: headerSize.height, size: freeze.height }] : []),
      { frozen: false, start: headerSize.height + freeze.height, size: contentHeight },
    ];
    const colPanes = [
      ...(freeze.col ? [{ frozen: true, start: headerSize.width, size: freeze.width }] : []),
      { frozen: false, start: headerSize.width + freeze.width, size: contentWidth },
    ];
    for (const reference of this.eventData.formulaReferences ?? []) {
      const { range, color, active } = reference;
      if (range.sheetId !== currentSheetInfo.sheetId) continue;
      if (range.row >= currentSheetInfo.rowCount || range.col >= currentSheetInfo.colCount)
        continue;
      const width = this.colSizes.sum(
        range.col,
        Math.min(range.col + range.colCount, currentSheetInfo.colCount),
      );
      const height = this.rowSizes.sum(
        range.row,
        Math.min(range.row + range.rowCount, currentSheetInfo.rowCount),
      );
      if (width <= 0 || height <= 0) continue;
      for (const rowPane of rowPanes) {
        for (const colPane of colPanes) {
          const rowOrigin = rowPane.frozen ? 0 : Math.max(freeze.row, scroll.row);
          const colOrigin = colPane.frozen ? 0 : Math.max(freeze.col, scroll.col);
          const left =
            colPane.start +
            (range.col >= colOrigin
              ? this.colSizes.sum(colOrigin, range.col)
              : -this.colSizes.sum(range.col, colOrigin));
          const top =
            rowPane.start +
            (range.row >= rowOrigin
              ? this.rowSizes.sum(rowOrigin, range.row)
              : -this.rowSizes.sum(range.row, rowOrigin));
          this.ctx.save();
          this.ctx.beginPath();
          this.ctx.rect(
            npx(colPane.start),
            npx(rowPane.start),
            npx(colPane.size),
            npx(rowPane.size),
          );
          this.ctx.clip();
          this.ctx.strokeStyle = color;
          this.ctx.lineWidth = DEFAULT_LINE_WIDTH * (active ? 3 : 1);
          strokeRect(this.ctx, left, top, width, height);
          this.ctx.restore();
        }
      }
    }
  }
  private renderFillHandle(selection: CanvasOverlayPosition) {
    const range = this.eventData.range;
    if (isSheet(range) || isRow(range) || isCol(range)) return;
    const size = FILL_HANDLE_SIZE;
    const x = selection.left + selection.width - size / 2;
    const y = selection.top + selection.height - size / 2;
    this.ctx.fillStyle = getThemeColor('white', this.eventData.theme);
    fillRect(this.ctx, x - 1, y - 1, size + 2, size + 2);
    this.ctx.fillStyle = getThemeColor('primaryColor', this.eventData.theme);
    fillRect(this.ctx, x, y, size, size);
  }
  private renderValidationArrow() {
    const range = this.eventData.range;
    if (range.rowCount !== 1 || range.colCount !== 1) return;
    const key = getWorksheetKey(this.eventData.currentSheetInfo.sheetId, range.row, range.col);
    if (!this.eventData.sheetData[key]?.validation) return;
    const { range: cell } = this.getActiveRange();
    const position = this.computeCellPosition(cell);
    const size = this.getCellSize(cell);
    if (size.width <= 0 || size.height <= 0) return;
    this.renderFilter(position.left + size.width, position.top + size.height, false);
  }

  private renderRowsHeader(height: number) {
    const headerSize = this.eventData.headerSize;
    this.ctx.save();
    const range = this.eventData.range;
    fillRect(this.ctx, 0, headerSize.height, headerSize.width, height);
    Object.assign(this.ctx, getHeaderStyle(this.eventData.theme));
    const pointList: Point[] = [];
    const visible = this.visibleAxis('row', height);
    for (let n = 0; n < visible.indices.length; n++) {
      const i = visible.indices[n];
      const rowHeight = this.getRowHeight(i);
      let temp = visible.offsets[n];
      if (n === 0) {
        temp += DEFAULT_LINE_WIDTH / 2;
      }
      pointList.push([0, temp], [headerSize.width, temp]);
      if (rowHeight > 0) {
        const check = this.isHighlightRow(range, i);
        this.ctx.fillStyle = check
          ? getThemeColor('primaryColor', this.eventData.theme)
          : getThemeColor('black', this.eventData.theme);

        const labelX = OUTLINE_GUTTER_SIZE + (headerSize.width - OUTLINE_GUTTER_SIZE) / 2;
        fillText(this.ctx, String(i + 1), labelX, temp + rowHeight / 2);
      }
      this.renderRowOutline(i, temp, rowHeight);
    }
    const y = visible.size;
    pointList.push([0, y], [headerSize.width, y]);
    pointList.push([0, 0], [0, y]);
    drawLines(this.ctx, pointList);
    this.ctx.restore();

    return { endRow: visible.end, contentHeight: Math.floor(y) };
  }
  private renderColsHeader(width: number) {
    const headerSize = this.eventData.headerSize;
    const { colCount } = this.eventData.currentSheetInfo;
    const range = this.eventData.range;
    const pointList: Point[] = [];
    this.ctx.save();
    fillRect(this.ctx, headerSize.width, 0, width, headerSize.height);
    Object.assign(this.ctx, getHeaderStyle(this.eventData.theme));

    const freeze = this.getFreeze();
    const filterItems = [
      ...(this.eventData.autoFilter ? [this.eventData.autoFilter] : []),
      ...(this.eventData.tables ?? []).map((table) => ({
        range: {
          ...table.range,
          rowCount: table.range.rowCount - Number(table.totalRow),
        },
        filters: Object.fromEntries(
          Object.entries(table.filters ?? {}).map(([column, criterion]) => [
            String(table.range.col + Number(column)),
            criterion,
          ]),
        ),
      })),
    ].map((filter) => {
      const filterHeight = this.getRowHeight(filter.range.row);
      const visible =
        filterHeight > 0 &&
        (filter.range.row < freeze.row || filter.range.row >= this.eventData.scroll.row);
      return {
        ...filter,
        bottom: visible ? this.computeCellPosition(filter.range).top + filterHeight : 0,
      };
    });

    const visible = this.visibleAxis('col', width);
    for (let n = 0; n < visible.indices.length; n++) {
      const i = visible.indices[n];
      const colWidth = this.getColWidth(i);
      const x = visible.offsets[n];
      let temp = x;
      if (n === 0) {
        temp += DEFAULT_LINE_WIDTH / 2;
      }
      pointList.push([temp, 0], [temp, headerSize.height]);
      if (colWidth > 0) {
        const check = this.isHighlightCol(range, i);
        this.ctx.fillStyle = check
          ? getThemeColor('primaryColor', this.eventData.theme)
          : getThemeColor('black', this.eventData.theme);
        const labelY = OUTLINE_GUTTER_SIZE + (headerSize.height - OUTLINE_GUTTER_SIZE) / 2;
        fillText(this.ctx, intToColumnName(i), temp + colWidth / 2, labelY);
      }
      this.renderColOutline(i, temp, colWidth);
      if (colWidth > 0) {
        for (const filter of filterItems) {
          if (
            filter.bottom > headerSize.height &&
            filter.bottom <= this.eventData.canvasSize.height &&
            i >= filter.range.col &&
            i < (filter.range.colCount ? filter.range.col + filter.range.colCount : colCount)
          ) {
            this.renderFilter(x + colWidth, filter.bottom, !!getFilterCriteria(filter)[i]);
          }
        }
      }
    }
    const x = visible.size;
    pointList.push([x, 0], [x, headerSize.height]);
    pointList.push([0, 0], [x, 0]);
    drawLines(this.ctx, pointList);
    this.ctx.restore();
    return {
      endCol: visible.end,
      contentWidth: Math.floor(x),
    };
  }
  private renderFilter(endX: number, endY: number, isFilter: boolean) {
    const width = FILTER_RECT_SIZE;
    const gap = DEFAULT_LINE_WIDTH * 4;
    const x = endX - width - gap;
    const y = endY - width - gap;

    this.ctx.fillStyle = isFilter
      ? getThemeColor('primaryColor', this.eventData.theme)
      : getThemeColor('borderColor', this.eventData.theme);
    this.ctx.strokeStyle = isFilter
      ? getThemeColor('primaryColor', this.eventData.theme)
      : getThemeColor('borderColor', this.eventData.theme);
    strokeRect(this.ctx, x, y, width, width);

    drawTriangle(
      this.ctx,
      [x + width / 4, y + (width * 3) / 8],
      [x + (width * 3) / 4, y + (width * 3) / 8],
      [x + width / 2, y + (width * 5) / 8],
    );
  }
  private renderGrid(width: number, height: number): void {
    const headerSize = this.eventData.headerSize;
    this.ctx.save();
    this.ctx.lineWidth = DEFAULT_LINE_WIDTH;
    this.ctx.strokeStyle = getThemeColor('borderColor', this.eventData.theme);
    this.ctx.translate(npx(headerSize.width), npx(headerSize.height));
    const pointList: Point[] = [];
    const rows = this.visibleAxis('row', headerSize.height + height);
    const cols = this.visibleAxis('col', headerSize.width + width);
    const y = rows.size - headerSize.height;
    const x = cols.size - headerSize.width;
    rows.indices.forEach((row, n) => {
      if (this.getRowHeight(row) > 0) {
        pointList.push(
          [0, rows.offsets[n] - headerSize.height],
          [x, rows.offsets[n] - headerSize.height],
        );
      }
    });
    cols.indices.forEach((col, n) => {
      if (this.getColWidth(col) > 0) {
        pointList.push(
          [cols.offsets[n] - headerSize.width, 0],
          [cols.offsets[n] - headerSize.width, y],
        );
      }
    });
    pointList.push([0, y], [x, y]);
    pointList.push([x, 0], [x, y]);
    drawLines(this.ctx, pointList);
    this.ctx.restore();
  }
  private renderTriangle(): void {
    const headerSize = this.eventData.headerSize;
    this.ctx.save();

    fillRect(this.ctx, 0, 0, headerSize.width, headerSize.height);
    this.ctx.fillStyle = getThemeColor('triangleFillColor', this.eventData.theme);

    const offset = 2;
    const minY = OUTLINE_GUTTER_SIZE + Math.floor(offset);
    const maxY = Math.floor(headerSize.height - offset);
    const minX = OUTLINE_GUTTER_SIZE + Math.floor((headerSize.width - OUTLINE_GUTTER_SIZE) * 0.4);
    const maxX = Math.floor(headerSize.width - offset);

    drawTriangle(this.ctx, [maxX, minY], [minX, maxY], [maxX, maxY]);

    this.ctx.restore();
  }
  private getOutlineGroups(axis: 'row' | 'col', index: number) {
    const sheetId = this.eventData.currentSheetInfo.sheetId;
    const sizes = axis === 'row' ? this.customHeight : this.customWidth;
    return sizes?.[getCustomWidthOrHeightKey(sheetId, index)]?.outlineGroups ?? [];
  }
  private drawOutlineButton(x: number, y: number, collapsed: boolean) {
    const size = 8;
    this.ctx.fillStyle = getThemeColor('white', this.eventData.theme);
    fillRect(this.ctx, x, y, size, size);
    this.ctx.strokeStyle = getThemeColor('borderColor', this.eventData.theme);
    strokeRect(this.ctx, x, y, size, size);
    this.ctx.beginPath();
    this.ctx.moveTo(npx(x + 2), npx(y + size / 2));
    this.ctx.lineTo(npx(x + size - 2), npx(y + size / 2));
    if (collapsed) {
      this.ctx.moveTo(npx(x + size / 2), npx(y + 2));
      this.ctx.lineTo(npx(x + size / 2), npx(y + size - 2));
    }
    this.ctx.stroke();
  }
  private renderRowOutline(row: number, top: number, height: number) {
    if (height <= 0) return;
    const groups = this.getOutlineGroups('row', row);
    for (const group of groups) {
      const x = 2 + (group.level - 1) * 2;
      const center = top + height / 2;
      this.ctx.strokeStyle = getThemeColor('borderColor', this.eventData.theme);
      this.ctx.beginPath();
      this.ctx.moveTo(npx(x + 4), npx(top));
      this.ctx.lineTo(npx(x + 4), npx(top + height));
      this.ctx.stroke();
      if (group.start === row) {
        this.drawOutlineButton(x, center - 4, group.collapsed);
      }
    }
  }
  private renderColOutline(col: number, left: number, width: number) {
    if (width <= 0) return;
    const groups = this.getOutlineGroups('col', col);
    for (const group of groups) {
      const y = 2 + (group.level - 1) * 2;
      const center = left + width / 2;
      this.ctx.strokeStyle = getThemeColor('borderColor', this.eventData.theme);
      this.ctx.beginPath();
      this.ctx.moveTo(npx(left), npx(y + 4));
      this.ctx.lineTo(npx(left + width), npx(y + 4));
      this.ctx.stroke();
      if (group.start === col) {
        this.drawOutlineButton(center - 4, y, group.collapsed);
      }
    }
  }
  private getRowHeight(row: number) {
    return this.rowSizes.get(row);
  }
  private getColWidth(col: number) {
    return this.colSizes.get(col);
  }
  private isHighlightRow(range: IRange, row: number): boolean {
    if (isSheet(range)) {
      return true;
    }
    if (isCol(range)) {
      return true;
    }
    if (row >= range.row && row < range.row + range.rowCount) {
      return true;
    }
    return false;
  }

  private isHighlightCol(range: IRange, col: number): boolean {
    if (isSheet(range)) {
      return true;
    }

    if (isRow(range)) {
      return true;
    }
    if (col >= range.col && col < range.col + range.colCount) {
      return true;
    }
    return false;
  }

  private renderAntLine({ contentWidth, contentHeight }: ContentParams) {
    const range = this.eventData.copyRange;
    if (!range || range.sheetId !== this.eventData.currentSheetInfo.sheetId) {
      return;
    }
    const header = this.eventData.headerSize;
    const position = this.computeCellPosition(range);
    let left = header.width;
    let top = header.height;
    let width = contentWidth - left;
    let height = contentHeight - top;
    if (!isSheet(range) && !isRow(range)) {
      left = position.left;
      width = this.colSizes.sum(range.col, range.col + range.colCount);
    }
    if (!isSheet(range) && !isCol(range)) {
      top = position.top;
      height = this.rowSizes.sum(range.row, range.row + range.rowCount);
    }
    this.ctx.lineWidth = lineWidth;
    this.ctx.strokeStyle = getThemeColor('primaryColor', this.eventData.theme);
    drawAntLine(this.ctx, left, top, width, height);
  }
  private renderMergeCell() {
    const mergeCells = this.eventData.currentMergeCells;
    if (mergeCells.length === 0) {
      return;
    }
    const activeCell = this.eventData.range;
    for (const range of mergeCells) {
      if (activeCell.row === range.row && activeCell.col === range.col) {
        continue;
      }
      this.clearRect(range);
    }
  }
  /* jscpd:ignore-start */
  private getCellSize(range: IRange): IWindowSize {
    let { row, col, colCount, rowCount } = range;
    let r = row;
    let c = col;
    let endRow = row + rowCount;
    let endCol = col + colCount;
    const sheetInfo = this.eventData.currentSheetInfo;
    if (isSheet(range)) {
      c = 0;
      endCol = sheetInfo.colCount;
      r = 0;
      endRow = sheetInfo.rowCount;
    } else if (isCol(range)) {
      r = 0;
      endRow = sheetInfo.rowCount;
    } else if (isRow(range)) {
      c = 0;
      endCol = sheetInfo.colCount;
    }
    return { width: this.colSizes.sum(c, endCol), height: this.rowSizes.sum(r, endRow) };
  }
  private computeCellPosition(range: IRange): IPosition {
    const { row, col } = range;
    const size = this.eventData.headerSize;
    const scroll = this.eventData.scroll;
    const split = this.getSplit();
    if (split.row || split.col) {
      const top = !split.row || row < split.row;
      const left = !split.col || col < split.col;
      const pane = `${top ? 'top' : 'bottom'}${left ? 'Left' : 'Right'}` as SplitPane;
      const paneScroll = scroll.panes?.[pane] ?? {
        row: top ? 0 : split.row,
        col: left ? 0 : split.col,
      };
      return {
        left:
          size.width +
          (left ? 0 : split.width) +
          (col >= paneScroll.col
            ? this.colSizes.sum(paneScroll.col, col)
            : -this.colSizes.sum(col, paneScroll.col)),
        top:
          size.height +
          (top ? 0 : split.height) +
          (row >= paneScroll.row
            ? this.rowSizes.sum(paneScroll.row, row)
            : -this.rowSizes.sum(row, paneScroll.row)),
      };
    }
    const freeze = this.getFreeze();

    const left =
      col < freeze.col
        ? size.width + this.colSizes.sum(0, col)
        : size.width +
          freeze.width +
          (col >= scroll.col
            ? this.colSizes.sum(scroll.col, col)
            : -this.colSizes.sum(col, scroll.col));
    const top =
      row < freeze.row
        ? size.height + this.rowSizes.sum(0, row)
        : size.height +
          freeze.height +
          (row >= scroll.row
            ? this.rowSizes.sum(scroll.row, row)
            : -this.rowSizes.sum(row, scroll.row));
    return { top, left };
  }
  private getActiveRange(r?: IRange) {
    const range = r || this.eventData.range;
    const mergeCells = this.eventData.currentMergeCells;
    for (const item of mergeCells) {
      if (containRange(range, item)) {
        const newRange = {
          ...item,
          sheetId: item.sheetId,
        };
        return {
          range: newRange,
          isMerged: true,
        };
      }
    }
    return {
      range,
      isMerged: false,
    };
  }
  /* jscpd:ignore-end */
  private clearRect(range: IRange) {
    const cellSize = this.getCellSize(range);
    if (cellSize.width <= 0 || cellSize.height <= 0) {
      return;
    }
    const activeCell = this.computeCellPosition(range);
    const lineWidth = DEFAULT_LINE_WIDTH;
    clearRect(
      this.ctx,
      activeCell.left + lineWidth,
      activeCell.top + lineWidth,
      cellSize.width - lineWidth * 2,
      cellSize.height - lineWidth * 2,
    );
  }
  private renderContent(params: ContentParams) {
    const { endCol, endRow, contentHeight, contentWidth } = params;
    const { ctx } = this;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;
    const headerSize = this.eventData.headerSize;
    const freeze = this.getFreeze();
    const scrollRow = Math.max(this.eventData.scroll.row, freeze.row);
    const scrollCol = Math.max(this.eventData.scroll.col, freeze.col);

    const maxWidth = Math.floor(contentWidth - headerSize.width);
    const maxHeight = Math.floor(contentHeight - headerSize.height);

    this.rowMap = {};
    this.colMap = {};

    const mergeCells = new Map<string, IRange>();
    for (const item of this.eventData.currentMergeCells) {
      const key = `${item.row}_${item.col}`;
      if (!mergeCells.has(key)) mergeCells.set(key, item);
    }
    const frozenRows = Array.from({ length: freeze.row }, (_, i) => i);
    const frozenCols = Array.from({ length: freeze.col }, (_, i) => i);
    const scrolledRows: number[] = [];
    for (let row = scrollRow; row < endRow; row++) scrolledRows.push(row);
    const scrolledCols: number[] = [];
    for (let col = scrollCol; col < endCol; col++) scrolledCols.push(col);
    const panes: Array<{ rows: number[]; cols: number[]; clip?: CanvasOverlayPosition }> = [
      {
        rows: scrolledRows,
        cols: scrolledCols,
        clip:
          freeze.row || freeze.col
            ? {
                left: headerSize.width + freeze.width,
                top: headerSize.height + freeze.height,
                width: contentWidth,
                height: contentHeight,
              }
            : undefined,
      },
    ];
    if (freeze.row) {
      panes.push({
        rows: frozenRows,
        cols: scrolledCols,
        clip: {
          left: headerSize.width + freeze.width,
          top: headerSize.height,
          width: contentWidth,
          height: freeze.height,
        },
      });
    }
    if (freeze.col) {
      panes.push({
        rows: scrolledRows,
        cols: frozenCols,
        clip: {
          left: headerSize.width,
          top: headerSize.height + freeze.height,
          width: freeze.width,
          height: contentHeight,
        },
      });
    }
    if (freeze.row && freeze.col) {
      panes.push({
        rows: frozenRows,
        cols: frozenCols,
        clip: {
          left: headerSize.width,
          top: headerSize.height,
          width: freeze.width,
          height: freeze.height,
        },
      });
    }
    for (const pane of panes) {
      ctx.save();
      if (pane.clip) {
        ctx.beginPath();
        ctx.rect(
          npx(pane.clip.left),
          npx(pane.clip.top),
          npx(pane.clip.width),
          npx(pane.clip.height),
        );
        ctx.clip();
      }
      for (const rowIndex of pane.rows) {
        for (const colIndex of pane.cols) {
          const mergeCell = mergeCells.get(`${rowIndex}_${colIndex}`);
          this.renderCell(rowIndex, colIndex, mergeCell, maxWidth, maxHeight);
        }
      }
      ctx.restore();
    }
  }
  private conditionalDecoration(row: number, col: number, cellInfo: { value: unknown }) {
    const rules = this.eventData.conditionalFormats;
    if (!rules?.length) return undefined;
    const sheet = this.eventData.currentSheetInfo;
    const statsFor = (rule: ConditionalFormatRule) => {
      if (!this.statsCache.has(rule)) {
        this.statsCache.set(
          rule,
          statsFromSheetData(rule, this.eventData.sheetData, sheet.sheetId, sheet),
        );
      }
      return this.statsCache.get(rule);
    };
    return resolveConditionalFormat(
      rules,
      { row, col, value: cellInfo.value },
      statsFor,
      undefined,
      (rule) => {
        const formula = shiftFormulaReferences(
          rule.formula,
          { row: row - rule.range.row, col: col - rule.range.col },
          {
            sheetId: sheet.sheetId,
            row: rule.range.row,
            col: rule.range.col,
            resolveSheet: (name) =>
              this.eventData.conditionalFormulaContext?.workbook.find(
                (item) => item.name.toLowerCase() === name.toLowerCase(),
              )?.sheetId,
          },
        );
        const context = this.eventData.conditionalFormulaContext;
        if (!context) return false;
        const value = evaluateFormula(
          { ...context, worksheets: this.eventData.sheetData },
          formula,
          { sheetId: sheet.sheetId, row, col },
        );
        return value === true || (typeof value === 'number' && value !== 0);
      },
    );
  }
  /** Number of columns a center-across-selection cell spans: itself plus empty same-aligned cells. */
  private centerAcrossSpan(row: number, col: number): number {
    const sheet = this.eventData.currentSheetInfo;
    let span = 1;
    while (col + span < sheet.colCount) {
      const next = this.eventData.sheetData[getWorksheetKey(sheet.sheetId, row, col + span)];
      if (
        !next ||
        next.horizontalAlign !== EHorizontalAlign.CENTER_CONTINUOUS ||
        (next.value !== '' && next.value !== undefined)
      ) {
        break;
      }
      span++;
    }
    return span;
  }
  private tableStyle(row: number, col: number): Partial<ModelCellType> {
    const sheetId = this.eventData.currentSheetInfo.sheetId;
    const table = this.eventData.tables?.find((item) =>
      containRange({ sheetId, row, col, rowCount: 1, colCount: 1 }, item.range),
    );
    if (!table) return {};
    const rowIndex = row - table.range.row;
    const colIndex = col - table.range.col;
    const light = table.style.toLowerCase().includes('light');
    const dark = table.style.toLowerCase().includes('dark');
    if (table.headerRow && rowIndex === 0) {
      return {
        fillColor: light ? '#D9EAF7' : dark ? '#1F1F1F' : '#4472C4',
        fontColor: light ? '#1F1F1F' : '#FFFFFF',
        isBold: true,
      };
    }
    if (table.totalRow && rowIndex === table.range.rowCount - 1) {
      return { fillColor: light ? '#EAF2F8' : dark ? '#333333' : '#D9E2F3', isBold: true };
    }
    const rowStripe =
      table.showRowStripes !== false &&
      rowIndex > 0 &&
      rowIndex < table.range.rowCount - Number(table.totalRow) &&
      rowIndex % 2 === 0;
    const colStripe = table.showColumnStripes && colIndex >= 0 && colIndex % 2 === 1;
    const style: Partial<ModelCellType> = {};
    if (rowStripe || colStripe) style.fillColor = light ? '#F3F8FC' : dark ? '#2B2B2B' : '#EAF0F8';
    if (
      (table.showFirstColumn && colIndex === 0) ||
      (table.showLastColumn && colIndex === table.range.colCount - 1)
    )
      style.isBold = true;
    return style;
  }
  private renderCell(
    row: number,
    col: number,
    mergeCell: IRange | undefined,
    maxWidth: number,
    maxHeight: number,
  ) {
    const { ctx } = this;
    const range: IRange = {
      row: row,
      col: col,
      rowCount: 1,
      colCount: 1,
      sheetId: '',
    };
    const key = getWorksheetKey(this.eventData.currentSheetInfo.sheetId, row, col);
    const storedCell = this.eventData.sheetData[key];
    const tableStyle = this.tableStyle(row, col);
    if (!storedCell && Object.keys(tableStyle).length === 0) {
      return;
    }
    const cellInfo: ModelCellType = storedCell ?? { value: '' };
    const cellSize = this.getCellSize(mergeCell || range);
    if (cellSize.width <= 0 || cellSize.height <= 0) {
      return;
    }
    const position = this.computeCellPosition(range);
    ctx.lineWidth = DEFAULT_LINE_WIDTH * 2;
    const theme = this.eventData.theme;
    let box = {
      top: position.top,
      left: position.left,
      width: Math.min(cellSize.width, maxWidth),
      height: Math.min(cellSize.height, maxHeight),
    };
    const decoration = this.conditionalDecoration(row, col, cellInfo);
    let drawInfo: ModelCellType = {
      ...cellInfo,
      ...resolveWorkbookCellStyle(
        cellInfo,
        this.eventData.namedStyles ?? {},
        this.eventData.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
        tableStyle,
      ),
    };
    if (decoration) drawInfo = { ...drawInfo, ...decoration.style };
    if (decoration?.icon && !decoration.icon.showValue) drawInfo = { ...drawInfo, value: '' };
    let availableWidth = cellSize.width;
    if (
      !mergeCell &&
      drawInfo.horizontalAlign === EHorizontalAlign.CENTER_CONTINUOUS &&
      cellInfo.value !== ''
    ) {
      const span = this.centerAcrossSpan(row, col);
      if (span > 1) {
        // The fill stays on this cell; only the text is centered over the whole span.
        if (drawInfo.fillColor) {
          ctx.fillStyle = drawInfo.fillColor;
          fillRect(ctx, box.left, box.top, box.width, box.height);
        }
        const spanSize = this.getCellSize({ ...range, colCount: span });
        box = { ...box, width: Math.min(spanSize.width, maxWidth) };
        availableWidth = spanSize.width;
        drawInfo = { ...drawInfo, fillColor: undefined };
      }
    }
    if (decoration?.bar && box.width > 0) {
      const barWidth = Math.max(0, box.width - DEFAULT_LINE_WIDTH * 4) * decoration.bar.ratio;
      ctx.fillStyle = decoration.bar.color;
      fillRect(
        ctx,
        box.left + DEFAULT_LINE_WIDTH * 2,
        box.top + DEFAULT_LINE_WIDTH * 2,
        barWidth,
        Math.max(0, box.height - DEFAULT_LINE_WIDTH * 4),
      );
    }
    const size = renderCell(ctx, box, drawInfo, Boolean(mergeCell), theme, this.zoom);
    if (decoration?.icon) drawConditionalIcon(ctx, box, decoration.icon);
    if (cellInfo.sparkline) {
      drawSparkline(ctx, box, cellInfo.sparkline, this.eventData.sparklineValues?.[key] ?? []);
    }
    const height = Math.max(this.rowMap[row] ?? 0, size.height);
    const width = Math.max(this.colMap[col] ?? 0, size.width);
    if (height >= CELL_HEIGHT) {
      this.rowMap[row] = height;
    }
    // Columns only widen to fit overflowing content; a manually set width is kept otherwise.
    if (width >= CELL_WIDTH && size.width > availableWidth) {
      this.colMap[col] = width;
    }
    const cellPosition = {
      top: position.top,
      left: position.left,
      height: Math.max(height, cellSize.height),
      width: Math.max(width, cellSize.width),
    };

    renderBorderItem(ctx, cellPosition, cellInfo.borderTop, 'top', theme);
    renderBorderItem(ctx, cellPosition, cellInfo.borderBottom, 'bottom', theme);
    renderBorderItem(ctx, cellPosition, cellInfo.borderLeft, 'left', theme);
    renderBorderItem(ctx, cellPosition, cellInfo.borderRight, 'right', theme);
    renderBorderItem(ctx, cellPosition, cellInfo.borderDiagonalUp, 'diagonalUp', theme);
    renderBorderItem(ctx, cellPosition, cellInfo.borderDiagonalDown, 'diagonalDown', theme);
    if (cellInfo.comment) {
      const right = position.left + cellSize.width;
      ctx.fillStyle = getThemeColor(
        isCommentResolved(cellInfo.comment) ? 'commentResolvedColor' : 'commentMarkColor',
        theme,
      );
      drawTriangle(
        ctx,
        [right - COMMENT_MARK_SIZE, position.top],
        [right, position.top],
        [right, position.top + COMMENT_MARK_SIZE],
      );
    }
  }
  private renderSelection(params: ContentParams): CanvasOverlayPosition {
    const range = this.eventData.range;
    if (isSheet(range)) {
      const result = this.renderSelectAll(params);
      return result;
    }
    if (isCol(range)) {
      const result = this.renderSelectCol(params);
      return result;
    }
    if (isRow(range)) {
      const result = this.renderSelectRow(params);
      return result;
    }
    return this.renderSelectRange();
  }

  private renderSelectRange() {
    const headerSize = this.eventData.headerSize;
    const range = this.eventData.range;

    const activeCell = this.computeCellPosition({
      row: range.row,
      col: range.col,
      rowCount: 1,
      colCount: 1,
      sheetId: '',
    });
    const endCellRow = range.row + range.rowCount - 1;
    const endCellCol = range.col + range.colCount - 1;

    const temp = {
      row: endCellRow,
      col: endCellCol,
      rowCount: 1,
      colCount: 1,
      sheetId: '',
    };
    const endCell = this.computeCellPosition(temp);
    const endCellSize = this.getCellSize(temp);
    const width = endCell.left + endCellSize.width - activeCell.left;
    const height = endCell.top + endCellSize.height - activeCell.top;

    // col header
    fillRect(this.ctx, activeCell.left, 0, width, headerSize.height);
    // row header
    fillRect(this.ctx, 0, activeCell.top, headerSize.width, height);
    const check = range.rowCount > 1 || range.colCount > 1;
    if (check) {
      // main
      fillRect(this.ctx, activeCell.left, activeCell.top, width, height);
    }

    const list: Point[] = [
      [activeCell.left, headerSize.height],
      [activeCell.left + width, headerSize.height],
    ];
    list.push([headerSize.width, activeCell.top], [headerSize.width, activeCell.top + height]);
    drawLines(this.ctx, list);
    if (check) {
      this.renderActiveCell();
    }
    return {
      left: activeCell.left,
      top: activeCell.top,
      width,
      height,
    };
  }
  private renderSelectAll(params: ContentParams): CanvasOverlayPosition {
    const { contentHeight, contentWidth } = params;
    const headerSize = this.eventData.headerSize;
    // main
    fillRect(this.ctx, 0, 0, contentWidth, contentHeight);
    this.renderActiveCell();
    const width = contentWidth - headerSize.width;
    const height = contentHeight - headerSize.height;
    return {
      left: headerSize.width,
      top: headerSize.height,
      width,
      height,
    };
  }
  private renderSelectCol({ contentHeight }: ContentParams) {
    const headerSize = this.eventData.headerSize;
    const range = this.eventData.range;
    const activeCell = this.computeCellPosition(range);

    const strokeWidth = this.colSizes.sum(range.col, range.col + range.colCount);
    const realHeight = contentHeight - headerSize.height;

    // col header
    fillRect(this.ctx, activeCell.left, 0, strokeWidth, contentHeight);

    // row header
    fillRect(this.ctx, 0, activeCell.top, headerSize.width, realHeight);

    const list: Point[] = [
      [headerSize.width, headerSize.height],
      [headerSize.width, contentHeight],
    ];
    // row header highlight line
    drawLines(this.ctx, list);
    this.renderActiveCell();
    return {
      left: activeCell.left,
      top: headerSize.height,
      width: strokeWidth,
      height: realHeight,
    };
  }
  private renderSelectRow({ contentWidth }: ContentParams) {
    const headerSize = this.eventData.headerSize;
    const range = this.eventData.range;
    const activeCell = this.computeCellPosition(range);
    const strokeHeight = this.rowSizes.sum(range.row, range.row + range.rowCount);
    const realWidth = contentWidth - headerSize.width - DEFAULT_LINE_WIDTH;
    // col header
    fillRect(this.ctx, activeCell.left, 0, realWidth, headerSize.height);

    // row header
    fillRect(this.ctx, 0, activeCell.top, contentWidth, strokeHeight);

    const list: Point[] = [
      [activeCell.left, headerSize.height],
      [contentWidth, headerSize.height],
    ];
    // col header highlight line
    drawLines(this.ctx, list);
    this.renderActiveCell();
    return {
      left: headerSize.width,
      top: activeCell.top,
      width: realWidth,
      height: strokeHeight,
    };
  }

  private renderActiveCell() {
    const range = this.eventData.range;
    const temp = this.getActiveRange({
      row: range.row,
      col: range.col,
      rowCount: 1,
      colCount: 1,
      sheetId: range.sheetId,
    }).range;
    this.clearRect(temp);
  }
}
