import type { IModel, IPosition, IRange, IWindowSize, ModelJSON, ScrollValue } from '../types';
import { AxisSizes, CELL_HEIGHT, CELL_WIDTH, isCol, isRow, isSheet } from '../util';

export interface GeometryHost {
  readonly model: IModel;
  getCurrentSheetId(): string;
  getHeaderSize(): IWindowSize;
  getScroll(sheetId?: string): ScrollValue;
  getRowHeight(row: number, sheetId?: string): number;
  getColWidth(col: number, sheetId?: string): number;
  getFreeze(sheetId?: string): { row: number; col: number; width: number; height: number };
  getSplit(sheetId?: string): { row: number; col: number; width: number; height: number };
  getZoom(): number;
}

type Axes = {
  snapshot: ModelJSON;
  sheetId: string;
  zoom: number;
  rows: AxisSizes;
  cols: AxisSizes;
};

/**
 * Cell geometry (sizes and positions). Row/column sizes are derived from the cached document
 * snapshot so range sums cost O(log k) for k customized rows/columns instead of O(n).
 */
export class SheetGeometry {
  private axesCache: Axes | undefined;
  constructor(private readonly host: GeometryHost) {}

  private axes(sheetId: string): Axes | undefined {
    const root = this.host.model.getRoot();
    // Sizes may change mid-transaction; fall back to direct reads instead of a full snapshot.
    if (root.doc._transaction) return undefined;
    const snapshot = root.snapshot();
    const zoom = this.host.getZoom();
    if (
      this.axesCache?.snapshot !== snapshot ||
      this.axesCache.sheetId !== sheetId ||
      this.axesCache.zoom !== zoom
    ) {
      const rows = AxisSizes.fromCustomItems(CELL_HEIGHT, snapshot.customHeight, sheetId, zoom);
      const cols = AxisSizes.fromCustomItems(CELL_WIDTH, snapshot.customWidth, sheetId, zoom);
      const filter = this.host.model.getFilter(sheetId);
      const rowCount = this.host.model.getSheetInfo(sheetId)?.rowCount ?? 0;
      if (filter) {
        const end =
          filter.range.rowCount === 0 ? rowCount : filter.range.row + filter.range.rowCount;
        for (let row = filter.range.row + 1; row < Math.min(end, rowCount); row++) {
          if (this.host.model.getRow(row, sheetId).isHide) rows.set(row, 0);
        }
        rows.rebuild();
      }
      this.axesCache = { snapshot, sheetId, zoom, rows, cols };
    }
    return this.axesCache;
  }

  private rowSum(sheetId: string, start: number, end: number) {
    const axes = this.axes(sheetId);
    if (axes) return axes.rows.sum(start, end);
    let total = 0;
    for (let row = start; row < end; row++) total += this.host.getRowHeight(row, sheetId);
    return total;
  }

  private colSum(sheetId: string, start: number, end: number) {
    const axes = this.axes(sheetId);
    if (axes) return axes.cols.sum(start, end);
    let total = 0;
    for (let col = start; col < end; col++) total += this.host.getColWidth(col, sheetId);
    return total;
  }

  getRangeSize(range: IRange): IWindowSize {
    const { row, col, colCount, rowCount } = range;
    let r = row;
    let c = col;
    let endRow = row + rowCount;
    let endCol = col + colCount;
    const sheetId = range.sheetId || this.host.getCurrentSheetId();
    const sheetInfo = this.host.model.getSheetInfo(sheetId);
    if (!sheetInfo) {
      return { width: 0, height: 0 };
    }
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
    return { width: this.colSum(sheetId, c, endCol), height: this.rowSum(sheetId, r, endRow) };
  }

  computeCellPosition(range: IRange): IPosition {
    const { row, col } = range;
    const sheetId = range.sheetId || this.host.getCurrentSheetId();
    const size = this.host.getHeaderSize();
    const scroll = this.host.getScroll(sheetId);
    const split = this.host.getSplit(sheetId);
    if (split.row || split.col) {
      const top = !split.row || row < split.row;
      const left = !split.col || col < split.col;
      const pane = `${top ? 'top' : 'bottom'}${left ? 'Left' : 'Right'}` as
        | 'topLeft'
        | 'topRight'
        | 'bottomLeft'
        | 'bottomRight';
      const paneScroll = scroll.panes?.[pane] ?? {
        row: top ? 0 : split.row,
        col: left ? 0 : split.col,
      };
      return {
        left:
          size.width +
          (left ? 0 : split.width) +
          (col >= paneScroll.col
            ? this.colSum(sheetId, paneScroll.col, col)
            : -this.colSum(sheetId, col, paneScroll.col)),
        top:
          size.height +
          (top ? 0 : split.height) +
          (row >= paneScroll.row
            ? this.rowSum(sheetId, paneScroll.row, row)
            : -this.rowSum(sheetId, row, paneScroll.row)),
      };
    }
    const freeze = this.host.getFreeze(sheetId);
    // Frozen rows/columns sit right after the headers; the rest scrolls below/right of them.
    const left =
      col < freeze.col
        ? size.width + this.colSum(sheetId, 0, col)
        : size.width +
          freeze.width +
          (col >= scroll.col
            ? this.colSum(sheetId, scroll.col, col)
            : -this.colSum(sheetId, col, scroll.col));
    const top =
      row < freeze.row
        ? size.height + this.rowSum(sheetId, 0, row)
        : size.height +
          freeze.height +
          (row >= scroll.row
            ? this.rowSum(sheetId, scroll.row, row)
            : -this.rowSum(sheetId, row, scroll.row));
    return { top, left };
  }

  /** Index of the row or column that contains `offset`, measured from the start of the sheet. */
  getIndexAtOffset(axis: 'row' | 'col', offset: number, sheetId?: string): number {
    const id = sheetId || this.host.getCurrentSheetId();
    const sheetInfo = this.host.model.getSheetInfo(id);
    if (!sheetInfo) return 0;
    const count = axis === 'row' ? sheetInfo.rowCount : sheetInfo.colCount;
    const axes = this.axes(id);
    if (axes) return (axis === 'row' ? axes.rows : axes.cols).indexAt(offset, count);
    let index = 0;
    let rest = offset;
    while (rest > 0 && index < count - 1) {
      const size =
        axis === 'row' ? this.host.getRowHeight(index, id) : this.host.getColWidth(index, id);
      if (size > rest) break;
      rest -= size;
      index++;
    }
    return index;
  }

  getSheetViewSize(): IWindowSize | null {
    const sheetInfo = this.host.model.getSheetInfo();
    if (!sheetInfo) return null;
    const { sheetId, rowCount, colCount } = sheetInfo;
    const header = this.host.getHeaderSize();
    return {
      width: header.width + this.colSum(sheetId, 0, colCount),
      height: header.height + this.rowSum(sheetId, 0, rowCount),
    };
  }
}
