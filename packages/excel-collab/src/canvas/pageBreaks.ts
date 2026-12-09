import type { PageSetup } from '../types';

export const POINTS_PER_PIXEL = 0.75;
export const PAGE_SIZES: Record<number, readonly [number, number]> = {
  1: [612, 792],
  3: [792, 1224],
  5: [612, 1008],
  8: [841.89, 1190.55],
  9: [595.28, 841.89],
  11: [419.53, 595.28],
  14: [612, 936],
  17: [792, 1224],
  18: [612, 792],
  43: [283.46, 419.53],
};

export function paginateRows(heights: number[], pageHeight: number): Array<[number, number]> {
  const pages: Array<[number, number]> = [];
  let start = 0;
  while (start < heights.length) {
    let end = start;
    let height = 0;
    while (end < heights.length && (height + heights[end] <= pageHeight || end === start)) {
      height += heights[end];
      end++;
    }
    pages.push([start, end]);
    start = end;
  }
  return pages.length ? pages : [[0, 1]];
}

export function paginatePageRows(
  heights: number[],
  pageHeight: number,
  repeatRows?: { start: number; end: number },
): number[][] {
  const repeated = new Set(
    heights.flatMap((_, index) =>
      repeatRows && index >= repeatRows.start && index <= repeatRows.end ? [index] : [],
    ),
  );
  const pages: number[][] = [];
  let cursor = 0;
  while (cursor < heights.length) {
    const titles = pages.length ? [...repeated] : [];
    const titleHeight = titles.reduce((sum, row) => sum + heights[row], 0);
    const remaining = Array.from({ length: heights.length - cursor }, (_, i) => cursor + i).filter(
      (row) => !pages.length || !repeated.has(row),
    );
    const capacity = Math.max(0, pageHeight - titleHeight);
    const body: number[] = [];
    let used = 0;
    for (const row of remaining) {
      const height = heights[row];
      if (body.length && used + height > capacity) break;
      body.push(row);
      used += height;
      if (used >= capacity) break;
    }
    if (!body.length) {
      if (!titles.length && cursor < heights.length) body.push(cursor);
      else break;
    }
    const rows = [...new Set([...titles, ...body])].sort((a, b) => a - b);
    if (!rows.length) break;
    pages.push(rows);
    cursor = Math.max(cursor + 1, ...body.map((row) => row + 1));
  }
  return pages.length ? pages : [[0]];
}

export function paginatePageColumns(widths: number[], pageWidth: number): number[][] {
  return paginateRows(widths, pageWidth).map(([start, end]) =>
    Array.from({ length: end - start }, (_, index) => start + index),
  );
}

export function getPageBreakIndices(
  rowHeights: number[],
  colWidths: number[],
  pageSetup?: PageSetup,
  repeatRows?: { start: number; end: number },
): { rows: number[]; cols: number[] } | undefined {
  const paperSize = PAGE_SIZES[pageSetup?.paperSize ?? 9];
  if (!paperSize) return undefined;

  const totalWidth = colWidths.reduce((sum, width) => sum + width, 0);
  const totalHeight = rowHeights.reduce((sum, height) => sum + height, 0);
  const [paperWidth, paperHeight] = paperSize;
  const orientation = pageSetup?.orientation;
  if (orientation !== undefined && orientation !== 'portrait' && orientation !== 'landscape') {
    return undefined;
  }
  const landscape =
    orientation === 'landscape' || (orientation !== 'portrait' && totalWidth > totalHeight);
  const pageWidth = landscape ? paperHeight : paperWidth;
  const pageHeight = landscape ? paperWidth : paperHeight;
  const margins = pageSetup?.margins;
  const leftMargin = (margins?.left ?? 0.5) * 72;
  const rightMargin = (margins?.right ?? 0.5) * 72;
  const topMargin = (margins?.top ?? 0.5) * 72;
  const bottomMargin = (margins?.bottom ?? 0.5) * 72;
  const marginValues = [
    leftMargin,
    rightMargin,
    topMargin,
    bottomMargin,
    (margins?.header ?? 0.3) * 72,
    (margins?.footer ?? 0.3) * 72,
  ];
  if (marginValues.some((value) => !Number.isFinite(value) || value < 0)) return undefined;

  const availableWidth = (pageWidth - leftMargin - rightMargin) / POINTS_PER_PIXEL;
  const availableHeight = (pageHeight - topMargin - bottomMargin) / POINTS_PER_PIXEL;
  const requestedScale = (pageSetup?.scale ?? 100) / 100;
  const fitToWidth = pageSetup?.fitToWidth ?? 1;
  const fitToHeight = pageSetup?.fitToHeight ?? 0;
  if (
    availableWidth <= 0 ||
    availableHeight <= 0 ||
    !Number.isFinite(requestedScale) ||
    requestedScale < 0.1 ||
    requestedScale > 4 ||
    !Number.isInteger(fitToWidth) ||
    fitToWidth < 0 ||
    !Number.isInteger(fitToHeight) ||
    fitToHeight < 0
  ) {
    return undefined;
  }

  const widthScale =
    fitToWidth > 0
      ? (availableWidth * fitToWidth) / Math.max(totalWidth, 1)
      : Number.POSITIVE_INFINITY;
  const heightScale =
    fitToHeight > 0
      ? (availableHeight * fitToHeight) / Math.max(totalHeight, 1)
      : Number.POSITIVE_INFINITY;
  const scale =
    fitToWidth > 0 || fitToHeight > 0 ? Math.min(1, widthScale, heightScale) : requestedScale;
  const repeatedRows =
    repeatRows &&
    repeatRows.start >= 0 &&
    repeatRows.end < rowHeights.length &&
    repeatRows.start <= repeatRows.end
      ? repeatRows
      : undefined;
  const rowPages = paginatePageRows(rowHeights, availableHeight / scale, repeatedRows);
  const colPages = paginatePageColumns(colWidths, availableWidth / scale);
  const visibleColPages = fitToWidth > 0 ? colPages.slice(0, fitToWidth) : colPages;
  const repeated = new Set(
    repeatedRows
      ? Array.from(
          { length: repeatedRows.end - repeatedRows.start + 1 },
          (_, index) => repeatedRows.start + index,
        )
      : [],
  );

  return {
    rows: rowPages.slice(1).flatMap((page) => {
      const firstBodyRow = page.find((row) => !repeated.has(row));
      return firstBodyRow === undefined ? [] : [firstBodyRow];
    }),
    cols: visibleColPages.slice(1).flatMap((page) => (page.length ? [page[0]] : [])),
  };
}
