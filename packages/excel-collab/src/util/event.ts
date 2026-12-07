import type { IController, HitInfoResult } from '../types';

function hitAxis(
  offset: number,
  header: number,
  freezeCount: number,
  freezeSize: number,
  scrollStart: number,
  count: number,
  size: (index: number) => number,
): { index: number; margin: number } | undefined {
  let position = header;
  let index = 0;
  // Inside the header strip: report the first visible entry with a negative margin.
  if (offset < header) {
    return { index: freezeCount > 0 ? 0 : Math.max(scrollStart, 0), margin: offset - header };
  }
  if (offset < header + freezeSize) {
    while (index < freezeCount && position + size(index) <= offset) {
      position += size(index);
      index++;
    }
    return index < freezeCount ? { index, margin: offset - position } : undefined;
  }
  position = header + freezeSize;
  index = Math.max(scrollStart, freezeCount);
  while (index < count && position + size(index) <= offset) {
    position += size(index);
    index++;
  }
  if (index >= count) return undefined;
  return { index, margin: offset - position };
}

export function getHitInfo(
  controller: IController,
  x: number,
  y: number,
): HitInfoResult | undefined {
  if (x < 0 || y < 0) {
    return undefined;
  }
  const sheetInfo = controller.getSheetInfo(controller.getCurrentSheetId());
  if (!sheetInfo) {
    return undefined;
  }
  const scroll = controller.getScroll();
  const headerSize = controller.getHeaderSize();
  const freeze = controller.getFreeze();
  const colHit = hitAxis(
    x,
    headerSize.width,
    freeze.col,
    freeze.width,
    scroll.col,
    sheetInfo.colCount,
    (col) => controller.getColWidth(col),
  );
  const rowHit = hitAxis(
    y,
    headerSize.height,
    freeze.row,
    freeze.height,
    scroll.row,
    sheetInfo.rowCount,
    (row) => controller.getRowHeight(row),
  );
  if (!colHit || !rowHit) {
    return undefined;
  }
  return { row: rowHit.index, col: colHit.index, marginX: colHit.margin, marginY: rowHit.margin };
}
