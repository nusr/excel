import { type EventHandler, type EventData, type ModalValue } from '../../../types';
import { PointerEvent } from 'react';
import { FILTER_RECT_SIZE } from '../../../util';

export class FilterHandler implements EventHandler {
  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (!data.position) {
      return false;
    }
    const { controller, position } = data;
    const { row, col, marginX, marginY } = position;
    const table = controller
      .getTables(controller.getCurrentSheetId())
      .find(
        (item) =>
          row === item.range.row &&
          col >= item.range.col &&
          col < item.range.col + item.range.colCount,
      );
    const filter = table ? controller.getTableFilter(table.id) : controller.getFilter();
    if (!filter || row !== filter.range.row) {
      return false;
    }
    const { range } = filter;
    const endCol = range.colCount
      ? range.col + range.colCount
      : controller.getSheetInfo()?.colCount || 0;
    if (col >= range.col && col < endCol) {
      const height = controller.getRowHeight(row);
      const width = controller.getColWidth(col);
      if (marginX > width - FILTER_RECT_SIZE && marginY > height - FILTER_RECT_SIZE) {
        event.stopPropagation();
        const result: ModalValue = {
          type: 'filter',
          row,
          col,
          x: event.clientX,
          y: event.clientY,
          ...(table ? { tableId: table.id } : {}),
        };
        return result;
      }
    }

    return false;
  }
  pointerMove() {
    return false;
  }
}
