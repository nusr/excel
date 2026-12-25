import type {
  DrawingElement,
  ICollaborationProvider,
  IController,
  IRange,
  ModelCellType,
  ModelJSON,
  PageSetup,
  WorksheetType,
} from '../../types';
import {
  AxisSizes,
  CELL_HEIGHT,
  CELL_WIDTH,
  convertWorksheetKey,
  getWorksheetKey,
  resolveConditionalFormat,
  resolveWorkbookCellStyle,
  DEFAULT_WORKBOOK_THEME,
  statsFromSheetData,
} from '../../util';
import {
  drawSparkline,
  fillRect,
  renderBorderItem,
  renderCell,
  strokeRect,
} from '../../canvas/util';
import type { ConditionalFormatRule } from '../../types';
import type { RangeStats } from '../../util/conditionalFormat';
import { saveAs } from '../../util';
import {
  PAGE_SIZES,
  POINTS_PER_PIXEL,
  paginatePageColumns,
  paginatePageRows,
} from '../../canvas/pageBreaks';
export { paginatePageColumns, paginatePageRows, paginateRows } from '../../canvas/pageBreaks';
export { drawDrawing, drawingPlacement, loadDrawingImages, traceShape } from './pdfDrawings';
export { chartDataFromModel, drawChart } from './pdfCharts';
import { drawDrawing, drawingPlacement, loadDrawingImages } from './pdfDrawings';
import { chartDataFromModel } from './pdfCharts';

type Bounds = { top: number; left: number; bottom: number; right: number };
export type { Bounds as PdfBounds };

function usedBounds(model: ModelJSON, sheetId: string): Bounds {
  let top = Infinity;
  let left = Infinity;
  let bottom = -1;
  let right = -1;
  const include = (row: number, col: number, rowCount = 1, colCount = 1) => {
    top = Math.min(top, row);
    left = Math.min(left, col);
    bottom = Math.max(bottom, row + rowCount - 1);
    right = Math.max(right, col + colCount - 1);
  };
  for (const key of Object.keys(model.worksheets)) {
    const position = convertWorksheetKey(key);
    if (position?.sheetId === sheetId) include(position.row, position.col);
  }
  for (const range of Object.values(model.mergeCells)) {
    if (range.sheetId === sheetId) {
      include(range.row, range.col, range.rowCount, range.colCount);
    }
  }
  if (bottom < 0 || right < 0) return { top: 0, left: 0, bottom: 0, right: 0 };
  return { top, left, bottom, right };
}

function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function getSparklineValues(model: ModelJSON, range: IRange): number[] {
  const count = range.rowCount * range.colCount;
  const step = Math.max(1, Math.ceil(count / 1000));
  const values: number[] = [];
  for (let index = 0; index < count; index += step) {
    const row = range.row + Math.floor(index / range.colCount);
    const col = range.col + (index % range.colCount);
    const value = model.worksheets[getWorksheetKey(range.sheetId, row, col)]?.value;
    const numeric = numericValue(value);
    if (numeric !== undefined) values.push(numeric);
  }
  return values;
}

/**
 * Rasterizes one printed page. Exported for tests so they can assert the rendered pixels;
 * production callers go through {@link convertToPDFData}.
 */
export function drawPage(
  model: ModelJSON,
  sheetId: string,
  bounds: Bounds,
  rowHeights: number[],
  colWidths: number[],
  rowIndices: number[],
  colIndices: number[],
  scale: number,
  drawings: DrawingElement[] = [],
  images: Map<string, CanvasImageSource> = new Map(),
) {
  const sheet = model.workbook[sheetId];
  if (!sheet) throw new Error(`Unknown worksheet: ${sheetId}`);
  const pageWidth = colIndices.reduce((sum, col) => sum + colWidths[col], 0) * scale;
  const pageHeight = rowIndices.reduce((sum, row) => sum + rowHeights[row], 0) * scale;
  const canvas = document.createElement('canvas');
  const pixelRatio = Math.max(2, Math.floor(window.devicePixelRatio || 1));
  canvas.width = Math.max(1, Math.ceil(pageWidth * pixelRatio));
  canvas.height = Math.max(1, Math.ceil(pageHeight * pixelRatio));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Everything below is laid out in CSS pixels, so the raster may scale for print sharpness.
  ctx.scale(pixelRatio, pixelRatio);

  const cells: Record<string, ModelCellType> = {};
  for (const [key, cell] of Object.entries(model.worksheets)) {
    const position = convertWorksheetKey(key);
    if (position?.sheetId === sheetId) cells[key] = cell;
  }
  const rules = Object.values(model.conditionalFormats ?? {}).filter(
    (rule) => rule.range.sheetId === sheetId,
  );
  const statsCache = new Map<ConditionalFormatRule, RangeStats | undefined>();
  const merges = Object.values(model.mergeCells).filter((range) => range.sheetId === sheetId);
  const columnOffsets = [0];
  for (const col of colIndices) columnOffsets.push(columnOffsets.at(-1)! + colWidths[col]);
  const rowOffsets = [0];
  for (const row of rowIndices) rowOffsets.push(rowOffsets.at(-1)! + rowHeights[row]);

  for (let pageRow = 0; pageRow < rowIndices.length; pageRow++) {
    const row = rowIndices[pageRow];
    const actualRow = bounds.top + row;
    for (let pageCol = 0; pageCol < colIndices.length; pageCol++) {
      const col = colIndices[pageCol];
      const actualCol = bounds.left + col;
      const merge = merges.find(
        (range) =>
          range.row === actualRow &&
          range.col === actualCol &&
          range.row + range.rowCount > actualRow,
      );
      if (
        merges.some(
          (range) =>
            actualRow >= range.row &&
            actualRow < range.row + range.rowCount &&
            actualCol >= range.col &&
            actualCol < range.col + range.colCount &&
            (actualRow !== range.row || actualCol !== range.col) &&
            rowIndices.includes(range.row - bounds.top),
        )
      ) {
        continue;
      }

      const key = getWorksheetKey(sheetId, actualRow, actualCol);
      const cell = cells[key];
      const width =
        (merge
          ? colIndices
              .filter(
                (index) =>
                  bounds.left + index >= merge.col &&
                  bounds.left + index < merge.col + merge.colCount,
              )
              .reduce((sum, index) => sum + colWidths[index], 0)
          : colWidths[col]) * scale;
      const height =
        (merge
          ? rowIndices
              .filter(
                (index) =>
                  bounds.top + index >= merge.row &&
                  bounds.top + index < merge.row + merge.rowCount,
              )
              .reduce((sum, index) => sum + rowHeights[index], 0)
          : rowHeights[row]) * scale;
      if (width <= 0 || height <= 0) continue;

      const position = {
        left: columnOffsets[pageCol] * scale,
        top: rowOffsets[pageRow] * scale,
        width,
        height,
      };
      const conditional = cell
        ? resolveConditionalFormat(
            rules,
            { row: actualRow, col: actualCol, value: cell.value },
            (rule) => {
              if (!statsCache.has(rule)) {
                statsCache.set(rule, statsFromSheetData(rule, cells, sheetId, sheet));
              }
              return statsCache.get(rule);
            },
          )
        : undefined;
      if (conditional?.bar) {
        ctx.fillStyle = conditional.bar.color;
        fillRect(
          ctx,
          position.left,
          position.top,
          position.width * conditional.bar.ratio,
          position.height,
        );
      }
      if (cell) {
        renderCell(
          ctx,
          position,
          {
            ...cell,
            ...resolveWorkbookCellStyle(
              cell,
              model.namedStyles ?? {},
              model.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
            ),
            ...conditional?.style,
          },
          Boolean(merge),
          'light',
          scale,
        );
        if (cell.sparkline) {
          drawSparkline(
            ctx,
            position,
            cell.sparkline,
            getSparklineValues(model, cell.sparkline.source),
          );
        }
      }
      ctx.strokeStyle = '#D9DDE3';
      ctx.lineWidth = Math.max(1, Math.round(pixelRatio / 2));
      strokeRect(ctx, position.left, position.top, position.width, position.height);
      if (cell) {
        const borderPosition = {
          ...position,
          top: position.top,
          left: position.left,
        };
        renderBorderItem(ctx, borderPosition, cell.borderTop, 'top', 'light');
        renderBorderItem(ctx, borderPosition, cell.borderBottom, 'bottom', 'light');
        renderBorderItem(ctx, borderPosition, cell.borderLeft, 'left', 'light');
        renderBorderItem(ctx, borderPosition, cell.borderRight, 'right', 'light');
      }
    }
  }
  const geometry = { bounds, rowIndices, colIndices, rowHeights, colWidths, scale };
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, pageWidth, pageHeight);
  ctx.clip();
  for (const drawing of drawings) {
    if (drawing.sheetId !== sheetId) continue;
    const placement = drawingPlacement(drawing, geometry);
    if (!placement) continue;
    const chart =
      drawing.type === 'chart' && drawing.chartRange
        ? chartDataFromModel(model, drawing.chartRange)
        : undefined;
    drawDrawing(
      ctx,
      drawing,
      placement,
      drawing.imageSrc ? images.get(drawing.imageSrc) : undefined,
      scale,
      chart,
    );
  }
  ctx.restore();
  return canvas;
}

function getPrintBounds(model: ModelJSON, sheetId: string, pageSetup?: PageSetup): Bounds {
  const area = pageSetup?.printArea;
  if (!area) return usedBounds(model, sheetId);
  if (
    area.sheetId !== sheetId ||
    !Number.isInteger(area.row) ||
    !Number.isInteger(area.col) ||
    !Number.isInteger(area.rowCount) ||
    !Number.isInteger(area.colCount) ||
    area.row < 0 ||
    area.col < 0 ||
    area.rowCount <= 0 ||
    area.colCount <= 0
  ) {
    throw new RangeError(`Worksheet "${sheetId}" has an invalid print area`);
  }
  if (area) {
    return {
      top: area.row,
      left: area.col,
      bottom: area.row + area.rowCount - 1,
      right: area.col + area.colCount - 1,
    };
  }
  return usedBounds(model, sheetId);
}

type PagePlan = {
  sheet: WorksheetType;
  bounds: Bounds;
  pageSetup?: PageSetup;
  rowHeights: number[];
  colWidths: number[];
  rowPages: number[][];
  colPages: number[][];
  scale: number;
  pageWidth: number;
  pageHeight: number;
  leftMargin: number;
  rightMargin: number;
  topMargin: number;
};

function headerFooterSections(value: string, sheetName: string, page: number, total: number) {
  const sections: Record<'left' | 'center' | 'right', string> = {
    left: '',
    center: '',
    right: '',
  };
  let section: 'left' | 'center' | 'right' = 'left';
  const parts = value.split(/(&[LCR])/gi);
  if (!/[&][LCR]/i.test(value)) parts.unshift('&L');
  for (const part of parts) {
    if (/^&[LCR]$/i.test(part)) {
      section =
        part[1].toLowerCase() === 'c' ? 'center' : part[1].toLowerCase() === 'r' ? 'right' : 'left';
      continue;
    }
    const literalAmpersand = '\u0000';
    const text = part
      .replace(/&&/g, literalAmpersand)
      .replace(
        /&P(?:([+-])(\d+))?/gi,
        (_match, sign: string | undefined, offset: string | undefined) =>
          String(page + (sign ? (sign === '+' ? 1 : -1) * Number(offset) : 0)),
      )
      .replace(/&N/gi, String(total))
      .replace(/&A/gi, sheetName)
      .replace(/&D/gi, new Date().toLocaleDateString())
      .replace(/&T/gi, new Date().toLocaleTimeString())
      .replace(/&[FZ]/gi, '')
      .replace(/&(?:B|I|E|H|O|S|U|X|Y|K)\b/gi, '')
      .replace(/&\d+/g, '')
      .replace(/&"[^"]*"/g, '')
      .replaceAll(literalAmpersand, '&');
    sections[section] += text;
  }
  return sections;
}

function drawHeaderFooter(
  pdf: import('jspdf').jsPDF,
  value: string | undefined,
  sheetName: string,
  pageNumber: number,
  totalPages: number,
  pageWidth: number,
  y: number,
  pageHeight: number,
  leftMargin: number,
  rightMargin: number,
) {
  if (!value) return;
  const sections = headerFooterSections(value, sheetName, pageNumber, totalPages);
  pdf.setFontSize(9);
  for (const [alignment, text] of Object.entries(sections)) {
    if (!text) continue;
    const width = pdf.getTextWidth(text);
    const x =
      alignment === 'center'
        ? (pageWidth - width) / 2
        : alignment === 'right'
          ? pageWidth - rightMargin - width
          : leftMargin;
    pdf.text(text, x, pageHeight - y);
  }
}

/**
 * Builds the PDF raster. `provider` is optional: it resolves picture sources that are stored as
 * collaboration file keys; when it is missing those pictures are skipped.
 */
export async function convertToPDFData(
  controller: IController,
  provider?: Partial<Pick<ICollaborationProvider, 'downloadFile'>>,
): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const model = controller.toJSON();
  const docId = controller.getHooks().doc.guid;
  const downloadFile = provider?.downloadFile?.bind(provider);
  const resolveSource = downloadFile
    ? (source: string): Promise<string | undefined> =>
        /^(data:|blob:|https?:)/i.test(source)
          ? Promise.resolve(source)
          : downloadFile(docId, source)
    : undefined;
  const images = await loadDrawingImages(model, resolveSource);
  const sheets = Object.values(model.workbook)
    .filter((sheet) => !sheet.isHide)
    .sort((a, b) => a.sort - b.sort);
  if (!sheets.length) throw new Error('A workbook must contain at least one visible worksheet');
  const plans: PagePlan[] = [];
  for (const sheet of sheets) {
    const pageSetup = sheet.pageSetup;
    const bounds = getPrintBounds(model, sheet.sheetId, pageSetup);
    if ((bounds.bottom - bounds.top + 1) * (bounds.right - bounds.left + 1) > 2_000_000) {
      throw new Error(`Worksheet "${sheet.name}" is too large to export as PDF`);
    }
    const rowSizes = AxisSizes.fromCustomItems(CELL_HEIGHT, model.customHeight, sheet.sheetId);
    const colSizes = AxisSizes.fromCustomItems(CELL_WIDTH, model.customWidth, sheet.sheetId);
    const rowHeights: number[] = Array.from(
      { length: bounds.bottom - bounds.top + 1 },
      (_, index) => rowSizes.get(bounds.top + index),
    );
    const colWidths: number[] = Array.from({ length: bounds.right - bounds.left + 1 }, (_, index) =>
      colSizes.get(bounds.left + index),
    );
    if (!rowHeights.some((height) => height > 0)) rowHeights[0] = CELL_HEIGHT;
    if (!colWidths.some((width) => width > 0)) colWidths[0] = CELL_WIDTH;
    const totalWidth = colWidths.reduce((sum, width) => sum + width, 0);
    const totalHeight = rowHeights.reduce((sum, height) => sum + height, 0);
    const paperSize = pageSetup?.paperSize ?? 9;
    const paper = PAGE_SIZES[paperSize];
    if (!paper) throw new RangeError(`Unsupported paper size index: ${paperSize}`);
    if (
      pageSetup?.orientation !== undefined &&
      pageSetup.orientation !== 'portrait' &&
      pageSetup.orientation !== 'landscape'
    ) {
      throw new RangeError(`Worksheet "${sheet.name}" has an invalid page orientation`);
    }
    const [paperWidth, paperHeight] = paper;
    const landscape =
      pageSetup?.orientation === 'landscape' ||
      (pageSetup?.orientation !== 'portrait' && totalWidth > totalHeight);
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
    if (marginValues.some((value) => !Number.isFinite(value) || value < 0)) {
      throw new RangeError(`Worksheet "${sheet.name}" has invalid page margins`);
    }
    const availableWidth = (pageWidth - leftMargin - rightMargin) / POINTS_PER_PIXEL;
    const availableHeight = (pageHeight - topMargin - bottomMargin) / POINTS_PER_PIXEL;
    if (availableWidth <= 0 || availableHeight <= 0) {
      throw new RangeError(`Worksheet "${sheet.name}" has no printable page area`);
    }
    const requestedScale = (pageSetup?.scale ?? 100) / 100;
    const fitToWidth = pageSetup?.fitToWidth ?? 1;
    const fitToHeight = pageSetup?.fitToHeight ?? 0;
    if (
      !Number.isFinite(requestedScale) ||
      requestedScale < 0.1 ||
      requestedScale > 4 ||
      !Number.isInteger(fitToWidth) ||
      fitToWidth < 0 ||
      !Number.isInteger(fitToHeight) ||
      fitToHeight < 0
    ) {
      throw new RangeError(`Worksheet "${sheet.name}" has invalid page scaling`);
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
    const repeatRows = pageSetup?.repeatRows
      ? {
          start: pageSetup.repeatRows.start - bounds.top,
          end: pageSetup.repeatRows.end - bounds.top,
        }
      : undefined;
    const pages = paginatePageRows(
      rowHeights,
      availableHeight / scale,
      repeatRows &&
        repeatRows.start >= 0 &&
        repeatRows.end < rowHeights.length &&
        repeatRows.start <= repeatRows.end
        ? repeatRows
        : undefined,
    );
    if (
      pageSetup?.repeatRows &&
      (!Number.isInteger(pageSetup.repeatRows.start) ||
        !Number.isInteger(pageSetup.repeatRows.end) ||
        pageSetup.repeatRows.start < 0 ||
        pageSetup.repeatRows.end < pageSetup.repeatRows.start)
    ) {
      throw new RangeError(`Worksheet "${sheet.name}" has invalid repeated title rows`);
    }
    const colPages = paginatePageColumns(colWidths, availableWidth / scale);
    const colPageCount = fitToWidth > 0 ? Math.min(fitToWidth, colPages.length) : colPages.length;
    plans.push({
      sheet,
      bounds,
      pageSetup,
      rowHeights,
      colWidths,
      rowPages: pages,
      colPages: colPages.slice(0, colPageCount),
      scale,
      pageWidth,
      pageHeight,
      leftMargin,
      rightMargin,
      topMargin,
    });
  }

  const firstPlan = plans[0];
  if (!firstPlan) throw new Error('A workbook must contain at least one visible worksheet');
  const pdf = new jsPDF({
    unit: 'pt',
    orientation: firstPlan.pageWidth > firstPlan.pageHeight ? 'landscape' : 'portrait',
    format: [firstPlan.pageWidth, firstPlan.pageHeight],
    compress: true,
    putOnlyUsedFonts: true,
  });
  let firstPage = true;

  for (const plan of plans) {
    const {
      sheet,
      bounds,
      pageSetup,
      rowHeights,
      colWidths,
      rowPages,
      colPages,
      scale,
      pageWidth,
      pageHeight,
      leftMargin,
      rightMargin,
      topMargin,
    } = plan;
    let sheetPageNumber = 0;
    const drawings = Object.values(model.drawings ?? {}).filter(
      (drawing) => drawing.sheetId === sheet.sheetId,
    );
    for (const colIndices of colPages) {
      for (const rowIndices of rowPages) {
        sheetPageNumber++;
        if (!firstPage) {
          pdf.addPage([pageWidth, pageHeight], pageWidth > pageHeight ? 'landscape' : 'portrait');
        }
        firstPage = false;
        const canvas = drawPage(
          model,
          sheet.sheetId,
          bounds,
          rowHeights,
          colWidths,
          rowIndices,
          colIndices,
          scale,
          drawings,
          images,
        );
        const imageWidth =
          colIndices.reduce((sum, col) => sum + colWidths[col], 0) * scale * POINTS_PER_PIXEL;
        const imageHeight =
          rowIndices.reduce((sum, row) => sum + rowHeights[row], 0) * scale * POINTS_PER_PIXEL;
        pdf.addImage(canvas, 'PNG', leftMargin, topMargin, imageWidth, imageHeight);
        const footer = pageSetup?.headerFooter;
        const header =
          footer?.differentFirst && sheetPageNumber === 1
            ? footer.firstHeader
            : footer?.differentOddEven && sheetPageNumber % 2 === 0
              ? (footer.evenHeader ?? footer.oddHeader)
              : footer?.oddHeader;
        const pageFooter =
          footer?.differentFirst && sheetPageNumber === 1
            ? footer.firstFooter
            : footer?.differentOddEven && sheetPageNumber % 2 === 0
              ? (footer.evenFooter ?? footer.oddFooter)
              : footer?.oddFooter;
        drawHeaderFooter(
          pdf,
          header,
          sheet.name,
          sheetPageNumber,
          rowPages.length * colPages.length,
          pageWidth,
          pageHeight - (pageSetup?.margins?.header ?? 0.3) * 72 - 10,
          pageHeight,
          leftMargin,
          rightMargin,
        );
        drawHeaderFooter(
          pdf,
          pageFooter,
          sheet.name,
          sheetPageNumber,
          rowPages.length * colPages.length,
          pageWidth,
          (pageSetup?.margins?.footer ?? 0.3) * 72,
          pageHeight,
          leftMargin,
          rightMargin,
        );
      }
    }
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}

export async function exportPDF(
  fileName: string,
  controller: IController,
  provider?: Partial<Pick<ICollaborationProvider, 'downloadFile'>>,
): Promise<void> {
  const data = await convertToPDFData(controller, provider);
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  saveAs(new Blob([buffer], { type: 'application/pdf' }), `${fileName}.pdf`);
}
