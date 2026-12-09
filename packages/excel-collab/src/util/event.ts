import type { IController, HitInfoResult, SplitPane } from '../types';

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

function hitSplitAxis(
  offset: number,
  origin: number,
  scrollStart: number,
  min: number,
  max: number,
  size: (index: number) => number,
): { index: number; margin: number } | undefined {
  let position = origin;
  let index = scrollStart;
  if (offset < origin) return { index, margin: offset - origin };
  while (index <= max && position + size(index) <= offset) {
    position += size(index);
    index++;
  }
  if (index < min || index > max) return undefined;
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
  const split = controller.getSplit?.() ?? { row: 0, col: 0, width: 0, height: 0 };
  if (split.row || split.col) {
    const pane = `${!split.row || y < headerSize.height + split.height ? 'top' : 'bottom'}${
      !split.col || x < headerSize.width + split.width ? 'Left' : 'Right'
    }` as SplitPane;
    const paneScroll = scroll.panes?.[pane] ?? {
      row: pane.startsWith('top') ? 0 : split.row,
      col: pane.endsWith('Left') ? 0 : split.col,
    };
    const top = pane.startsWith('top');
    const left = pane.endsWith('Left');
    const rowMin = top ? 0 : split.row;
    const rowMax = top ? Math.max(0, split.row - 1) : sheetInfo.rowCount - 1;
    const colMin = left ? 0 : split.col;
    const colMax = left ? Math.max(0, split.col - 1) : sheetInfo.colCount - 1;
    const rowOrigin = headerSize.height + (top ? 0 : split.height);
    const colOrigin = headerSize.width + (left ? 0 : split.width);
    const colHit = hitSplitAxis(x, colOrigin, paneScroll.col, colMin, colMax, (col) =>
      controller.getColWidth(col),
    );
    const rowHit = hitSplitAxis(y, rowOrigin, paneScroll.row, rowMin, rowMax, (row) =>
      controller.getRowHeight(row),
    );
    if (!colHit || !rowHit) return undefined;
    return { row: rowHit.index, col: colHit.index, marginX: colHit.margin, marginY: rowHit.margin };
  }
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
