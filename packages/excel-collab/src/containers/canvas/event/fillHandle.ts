import type { EventHandler, EventData, IRange } from '../../../types';
import type { PointerEvent } from 'react';
import { FILL_HANDLE_SIZE, isCol, isRow, isSheet, isSameRange } from '../../../util';

const HIT_SLOP = FILL_HANDLE_SIZE;

function isOnHandle(data: EventData): IRange | undefined {
  const { controller, x, y } = data;
  const { range } = controller.getActiveRange();
  if (isSheet(range) || isRow(range) || isCol(range)) return undefined;
  const position = controller.computeCellPosition(range);
  const size = controller.getCellSize(range);
  const cornerX = position.left + size.width;
  const cornerY = position.top + size.height;
  if (Math.abs(x - cornerX) <= HIT_SLOP && Math.abs(y - cornerY) <= HIT_SLOP) return range;
  return undefined;
}

/** Extends `source` towards the pointer along its dominant axis. */
export function computeFillTarget(source: IRange, position: { row: number; col: number }): IRange {
  const endRow = source.row + source.rowCount - 1;
  const endCol = source.col + source.colCount - 1;
  const rowDistance =
    position.row > endRow
      ? position.row - endRow
      : position.row < source.row
        ? source.row - position.row
        : 0;
  const colDistance =
    position.col > endCol
      ? position.col - endCol
      : position.col < source.col
        ? source.col - position.col
        : 0;
  if (rowDistance === 0 && colDistance === 0) return source;
  if (rowDistance >= colDistance) {
    return position.row > endRow
      ? { ...source, rowCount: position.row - source.row + 1 }
      : { ...source, row: position.row, rowCount: endRow - position.row + 1 };
  }
  return position.col > endCol
    ? { ...source, colCount: position.col - source.col + 1 }
    : { ...source, col: position.col, colCount: endCol - position.col + 1 };
}

/** Drag the small square at the corner of the selection to fill a series. */
export class FillHandleHandler implements EventHandler {
  private source: IRange | undefined;
  private target: IRange | undefined;
  private pointerId = -1;

  getCursor(data: EventData) {
    return this.source || isOnHandle(data) ? 'crosshair' : '';
  }

  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return false;
    const source = isOnHandle(data);
    if (!source) return false;
    this.source = { ...source, sheetId: source.sheetId || data.controller.getCurrentSheetId() };
    this.target = this.source;
    this.pointerId = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    return true;
  }

  pointerMove(data: EventData) {
    if (!this.source) return false;
    if (!data.position) return true;
    const target = computeFillTarget(this.source, data.position);
    if (!this.target || !isSameRange(target, this.target)) {
      this.target = target;
      data.controller.setActiveRange(target);
    }
    return true;
  }

  pointerUp(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    const { source, target } = this;
    if (!source) return false;
    if (event.currentTarget.hasPointerCapture?.(this.pointerId)) {
      event.currentTarget.releasePointerCapture(this.pointerId);
    }
    this.source = undefined;
    this.target = undefined;
    if (target && !isSameRange(source, target)) {
      data.controller.autoFill(source, target);
      data.controller.setActiveRange(target);
    }
    return true;
  }
}
