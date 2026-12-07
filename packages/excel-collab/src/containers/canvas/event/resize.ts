import type { EventHandler, EventData, IController } from '../../../types';
import type { PointerEvent } from 'react';
import { CELL_HEIGHT, CELL_WIDTH, DEFAULT_FONT_SIZE, makeFont } from '../../../util';
import { numberFormat } from '../../../formula/numberFormat';

const EDGE = 4;
const DOUBLE_CLICK_TIME = 300;
const MIN_SIZE = 0;
const TEXT_PADDING = 8;

type ResizeHit = { axis: 'row' | 'col'; index: number };
type ResizeState = ResizeHit & { start: number; size: number; pointerId: number };

/** Finds the row/column boundary under a point in the headers, if any. */
export function getResizeHit(data: EventData): ResizeHit | undefined {
  const { controller, x, y, position } = data;
  if (!position) return undefined;
  const header = controller.getHeaderSize();
  const inColHeader = y < header.height && x >= header.width;
  const inRowHeader = x < header.width && y >= header.height;
  if (!inColHeader && !inRowHeader) return undefined;
  if (inColHeader) {
    const width = controller.getColWidth(position.col);
    if (position.marginX >= width - EDGE) return { axis: 'col', index: position.col };
    if (position.marginX <= EDGE && position.col > 0) {
      return { axis: 'col', index: previousVisible(controller, 'col', position.col) };
    }
    return undefined;
  }
  const height = controller.getRowHeight(position.row);
  if (position.marginY >= height - EDGE) return { axis: 'row', index: position.row };
  if (position.marginY <= EDGE && position.row > 0) {
    return { axis: 'row', index: previousVisible(controller, 'row', position.row) };
  }
  return undefined;
}

function previousVisible(controller: IController, axis: 'row' | 'col', index: number) {
  let previous = index - 1;
  const size = (i: number) =>
    axis === 'row' ? controller.getRowHeight(i) : controller.getColWidth(i);
  while (previous > 0 && size(previous) <= 0) previous--;
  return previous;
}

let measureContext: CanvasRenderingContext2D | null | undefined;
function getMeasureContext() {
  if (measureContext === undefined) {
    measureContext =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  return measureContext;
}

/** Width or height that fits the content of a column or row, like Excel's AutoFit. */
export function computeAutoFitSize(controller: IController, hit: ResizeHit): number {
  const sheetId = controller.getCurrentSheetId();
  const ctx = getMeasureContext();
  let result = hit.axis === 'row' ? CELL_HEIGHT : CELL_WIDTH;
  for (const cell of controller.getWorksheet(sheetId)) {
    if ((hit.axis === 'row' ? cell.row : cell.col) !== hit.index) continue;
    const text = numberFormat(cell.value, cell.numberFormat);
    if (!text) continue;
    const fontSize = cell.fontSize || DEFAULT_FONT_SIZE;
    if (hit.axis === 'row') {
      const lines = cell.isWrapText ? 1 : text.split(/\r\n|\r|\n/).length;
      result = Math.max(result, Math.ceil(fontSize * 1.5 * lines) + TEXT_PADDING);
      continue;
    }
    if (!ctx) continue;
    ctx.font = makeFont(
      cell.isItalic ? 'italic' : 'normal',
      cell.isBold ? 'bold' : '500',
      fontSize,
      cell.fontFamily,
    );
    const width = Math.max(...text.split(/\r\n|\r|\n/).map((line) => ctx.measureText(line).width));
    result = Math.max(result, Math.ceil(width) + TEXT_PADDING);
  }
  return result;
}

/** Drag a header boundary to resize; double-click it to auto-fit. */
export class ResizeHandler implements EventHandler {
  private state: ResizeState | undefined;
  private lastDown: { hit: ResizeHit; timeStamp: number } | undefined;

  getCursor(data: EventData) {
    const hit = this.state ?? getResizeHit(data);
    if (!hit) return '';
    return hit.axis === 'col' ? 'col-resize' : 'row-resize';
  }

  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return false;
    const hit = getResizeHit(data);
    if (!hit) return false;
    const { controller } = data;
    const last = this.lastDown;
    this.lastDown = { hit, timeStamp: event.timeStamp };
    if (
      last &&
      last.hit.axis === hit.axis &&
      last.hit.index === hit.index &&
      event.timeStamp - last.timeStamp < DOUBLE_CLICK_TIME
    ) {
      this.lastDown = undefined;
      const size = computeAutoFitSize(controller, hit);
      if (hit.axis === 'row') controller.setRowHeight(hit.index, size);
      else controller.setColWidth(hit.index, size);
      return true;
    }
    const size =
      hit.axis === 'row' ? controller.getRowHeight(hit.index) : controller.getColWidth(hit.index);
    this.state = {
      ...hit,
      size,
      start: hit.axis === 'row' ? data.y : data.x,
      pointerId: event.pointerId,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    return true;
  }

  pointerMove(data: EventData) {
    const state = this.state;
    if (!state) return false;
    const current = state.axis === 'row' ? data.y : data.x;
    const size = Math.max(MIN_SIZE, Math.round(state.size + current - state.start));
    const { controller } = data;
    const old =
      state.axis === 'row'
        ? controller.getRowHeight(state.index)
        : controller.getColWidth(state.index);
    if (size !== old) {
      // Pointer distances are in zoomed pixels; stored sizes are not.
      const stored = Math.round(size / controller.getZoom());
      if (state.axis === 'row') controller.setRowHeight(state.index, stored);
      else controller.setColWidth(state.index, stored);
    }
    return true;
  }

  pointerUp(_data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (!this.state) return false;
    if (event.currentTarget.hasPointerCapture?.(this.state.pointerId)) {
      event.currentTarget.releasePointerCapture(this.state.pointerId);
    }
    this.state = undefined;
    return true;
  }
}
