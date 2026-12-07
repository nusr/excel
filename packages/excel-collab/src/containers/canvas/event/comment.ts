import type { EventHandler, EventData, ModalValue } from '../../../types';
import type { PointerEvent } from 'react';
import { COMMENT_MARK_SIZE } from '../../../util';

/** Clicking the red corner mark of a commented cell opens its thread. */
export class CommentHandler implements EventHandler {
  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    const { controller, position } = data;
    if (!position || event.button !== 0) return false;
    const range = { ...position, rowCount: 1, colCount: 1, sheetId: '' };
    if (!controller.getCell(range)?.comment) return false;
    const width = controller.getColWidth(position.col);
    const slop = COMMENT_MARK_SIZE * 2;
    if (position.marginX >= width - slop && position.marginY <= slop) {
      event.stopPropagation();
      const result: ModalValue = {
        type: 'comment',
        row: position.row,
        col: position.col,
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
