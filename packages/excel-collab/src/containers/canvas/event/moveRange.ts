import type { EventHandler, EventData, IRange } from '../../../types';
import type { PointerEvent } from 'react';
import { FILL_HANDLE_SIZE, isCol, isRow, isSheet, isSameRange } from '../../../util';

// Thickness of the grab band along the selection border. It mostly lies inside the selection so
// that clicking a neighbouring cell still selects that cell.
const EDGE = 3;
const OUTSIDE = 1;

/** Whether the pointer rests on the border of the selection (but not on the fill handle). */
function onSelectionBorder(data: EventData): IRange | undefined {
  const { controller, x, y } = data;
  const { range } = controller.getActiveRange();
  if (isSheet(range) || isRow(range) || isCol(range)) return undefined;
  const position = controller.computeCellPosition(range);
  const size = controller.getCellSize(range);
  const right = position.left + size.width;
  const bottom = position.top + size.height;
  if (Math.abs(x - right) <= FILL_HANDLE_SIZE && Math.abs(y - bottom) <= FILL_HANDLE_SIZE) {
    return undefined;
  }
  const inside =
    x >= position.left - OUTSIDE &&
    x <= right + OUTSIDE &&
    y >= position.top - OUTSIDE &&
    y <= bottom + OUTSIDE;
  const nearEdge =
    Math.abs(x - position.left) <= EDGE ||
    Math.abs(x - right) <= EDGE ||
    Math.abs(y - position.top) <= EDGE ||
    Math.abs(y - bottom) <= EDGE;
  return inside && nearEdge ? range : undefined;
}

/** Drag the selection by its border to move the cells somewhere else. */
export class MoveRangeHandler implements EventHandler {
  private source: IRange | undefined;
  private grab: { row: number; col: number } | undefined;
  private target: IRange | undefined;
  private pointerId = -1;

  getCursor(data: EventData) {
    return this.source || onSelectionBorder(data) ? 'move' : '';
  }

  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !data.position) return false;
    const source = onSelectionBorder(data);
    if (!source) return false;
    this.source = { ...source, sheetId: source.sheetId || data.controller.getCurrentSheetId() };
    this.grab = {
      row: Math.min(Math.max(data.position.row, source.row), source.row + source.rowCount - 1),
      col: Math.min(Math.max(data.position.col, source.col), source.col + source.colCount - 1),
    };
    this.target = this.source;
    this.pointerId = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    return true;
  }

  pointerMove(data: EventData) {
    const { source, grab } = this;
    if (!source || !grab) return false;
    if (!data.position) return true;
    const info = data.controller.getSheetInfo(source.sheetId);
    if (!info) return true;
    const row = Math.max(
      0,
      Math.min(source.row + data.position.row - grab.row, info.rowCount - source.rowCount),
    );
    const col = Math.max(
      0,
      Math.min(source.col + data.position.col - grab.col, info.colCount - source.colCount),
    );
    const target = { ...source, row, col };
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
    this.grab = undefined;
    this.target = undefined;
    if (target && !isSameRange(source, target)) {
      data.controller.moveRange(source, target);
    }
    return true;
  }
}
