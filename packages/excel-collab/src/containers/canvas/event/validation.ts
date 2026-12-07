import type { EventHandler, EventData, ModalValue } from '../../../types';
import type { PointerEvent } from 'react';
import { FILTER_RECT_SIZE } from '../../../util';

/** Clicking the arrow of the active cell opens its list of allowed values. */
export class ValidationHandler implements EventHandler {
  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    const { controller, position } = data;
    if (!position || event.button !== 0) return false;
    const { range } = controller.getActiveRange();
    if (range.rowCount !== 1 || range.colCount !== 1) return false;
    const active = controller.getActiveRange({
      ...position,
      rowCount: 1,
      colCount: 1,
      sheetId: '',
    });
    if (active.range.row !== range.row || active.range.col !== range.col) return false;
    if (!controller.getCell(range)?.validation) return false;
    const size = controller.getCellSize(range);
    const origin = controller.computeCellPosition(range);
    const right = origin.left + size.width;
    const bottom = origin.top + size.height;
    if (data.x > right - FILTER_RECT_SIZE && data.y > bottom - FILTER_RECT_SIZE) {
      event.stopPropagation();
      const result: ModalValue = {
        type: 'validation',
        row: range.row,
        col: range.col,
        x: event.clientX,
        y: event.clientY,
      };
      return result;
    }
    return false;
  }
  pointerMove() {
    return false;
  }
}
