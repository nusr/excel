import type { EventData, EventHandler } from '../../../types';
import type { PointerEvent } from 'react';
import { OUTLINE_GUTTER_SIZE } from '../../../util';

type OutlineHit = {
  axis: 'row' | 'col';
  index: number;
  groupId: string;
};

function getOutlineHit({ controller, position, x, y }: EventData): OutlineHit | undefined {
  if (!position) return undefined;
  const sheetId = controller.getCurrentSheetId();
  if (x < OUTLINE_GUTTER_SIZE && y >= controller.getHeaderSize().height) {
    const row = position.row;
    const size = controller.getRowHeight(row, sheetId);
    if (size <= 0) return undefined;
    const top = controller.computeCellPosition({
      row,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    }).top;
    const centerY = top + size / 2;
    const group = controller
      .getRow(row, sheetId)
      .outlineGroups?.find(
        (item) =>
          item.start === row &&
          x >= 2 + (item.level - 1) * 2 &&
          x <= 10 + (item.level - 1) * 2 &&
          Math.abs(y - centerY) <= 5,
      );
    return group ? { axis: 'row', index: row, groupId: group.id } : undefined;
  }
  if (y < OUTLINE_GUTTER_SIZE && x >= controller.getHeaderSize().width) {
    const col = position.col;
    const size = controller.getColWidth(col, sheetId);
    if (size <= 0) return undefined;
    const left = controller.computeCellPosition({
      row: 0,
      col,
      rowCount: 1,
      colCount: 1,
      sheetId,
    }).left;
    const centerX = left + size / 2;
    const group = controller
      .getCol(col, sheetId)
      .outlineGroups?.find(
        (item) =>
          item.start === col &&
          Math.abs(x - centerX) <= 5 &&
          y >= 2 + (item.level - 1) * 2 &&
          y <= 10 + (item.level - 1) * 2,
      );
    return group ? { axis: 'col', index: col, groupId: group.id } : undefined;
  }
  return undefined;
}

export class OutlineHandler implements EventHandler {
  getCursor(data: EventData) {
    return getOutlineHit(data) ? 'pointer' : '';
  }
  pointerMove() {
    return false;
  }
  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return false;
    const hit = getOutlineHit(data);
    if (!hit) return false;
    data.controller.toggleOutline(hit.axis, hit.index, hit.groupId);
    return true;
  }
}
