import type {
  EventType,
  MainView,
  IController,
  RequestInit,
  ResponseRender,
  RequestRender,
  IWindowSize,
  ModelJSON,
} from '../types';
import { DEFAULT_WORKBOOK_THEME, dpr, getWorksheetKey } from '../util';
import { getTheme } from '../theme';
import { transfer, proxy } from 'comlink';
import { getEditorStores } from '../containers/store';

function pickSheet<T>(data: Record<string, T>, sheetId: string, pattern: RegExp) {
  const prefix = `${sheetId}_`;
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith(prefix) && pattern.test(key.slice(prefix.length))) result[key] = value;
  }
  return result;
}

function sparklineValues(
  cells: ModelJSON['worksheets'],
  sheetData: ModelJSON['worksheets'],
): Record<string, number[]> {
  const result: Record<string, number[]> = {};
  for (const [key, cell] of Object.entries(sheetData)) {
    const sparkline = cell.sparkline;
    if (!sparkline) continue;
    const { source } = sparkline;
    if (source.rowCount <= 0 || source.colCount <= 0) continue;
    const count = source.rowCount * source.colCount;
    const step = Math.max(1, Math.ceil(count / 1000));
    const values: number[] = [];
    for (let index = 0; index < count; index += step) {
      const row = source.row + Math.floor(index / source.colCount);
      const col = source.col + (index % source.colCount);
      const value = cells[getWorksheetKey(source.sheetId, row, col)]?.value;
      if (typeof value === 'number' && Number.isFinite(value)) values.push(value);
      else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
        values.push(Number(value));
      }
    }
    result[key] = values;
  }
  return result;
}

export class MainCanvas implements MainView {
  private readonly controller: IController;
  private readonly canvas: HTMLCanvasElement;
  private lastSent: { snapshot: ModelJSON; sheetId: string } | undefined;
  constructor(controller: IController, canvas: HTMLCanvasElement) {
    this.controller = controller;
    this.canvas = canvas;
    const offscreen = canvas?.transferControlToOffscreen?.();
    const worker = this.controller.getHooks().worker;
    if (offscreen) {
      const data: RequestInit = {
        canvas: offscreen,
        dpr: dpr(),
      };
      worker.init(transfer(data, [data.canvas]));
    }
  }
  private readonly renderCallback = (result: ResponseRender, sheetId: string) => {
    if (!this.controller.getSheetInfo(sheetId)) {
      return;
    }
    const { rowMap, colMap } = result;
    const rowKeys = Object.keys(rowMap);
    const colKeys = Object.keys(colMap);
    if (colKeys.length === 0 && rowKeys.length === 0) {
      return;
    }
    // The worker measures in zoomed pixels; sizes are stored unzoomed.
    const zoom = this.controller.getZoom();
    this.controller.transaction(() => {
      for (const [row, h] of Object.entries(rowMap)) {
        const r = parseInt(row, 10);
        const next = Math.round(h / zoom);
        if (this.controller.getRow(r, sheetId).len === next) {
          continue;
        }

        this.controller.setRowHeight(r, next, sheetId);
      }
      for (const [col, w] of Object.entries(colMap)) {
        const c = parseInt(col, 10);
        const next = Math.round(w / zoom);
        if (this.controller.getCol(c, sheetId).len === next) {
          continue;
        }

        this.controller.setColWidth(c, next, sheetId);
      }
    });
  };
  async render(data: EventType) {
    const { controller } = this;
    const currentId = controller.getCurrentSheetId();
    const sheetInfo = controller.getSheetInfo(currentId);
    if (!sheetInfo) {
      return;
    }
    const copyRange = controller.getCopyRange();
    const snapshot = controller.model.getRoot().snapshot();
    const filter = controller.getFilter(currentId);
    const eventData: RequestRender = {
      changeSet: data.changeSet,
      theme: getTheme(),
      canvasSize: controller.getCanvasSize(),
      headerSize: controller.getHeaderSize(),
      currentSheetInfo: sheetInfo,
      scroll: controller.getScroll(currentId),
      range: controller.getActiveRange().range,
      copyRange,
      currentMergeCells: controller.getMergeCellList(currentId),
      autoFilter: filter,
      tables: controller.getTables(currentId),
      namedStyles: snapshot.namedStyles ?? {},
      workbookTheme: snapshot.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
      zoom: controller.getZoom(),
      conditionalFormats: controller.getConditionalFormats(currentId),
      conditionalFormulaContext: {
        definedNames: snapshot.definedNames,
        currentSheetId: currentId,
        workbook: Object.values(snapshot.workbook),
      },
      formulaReferences: getEditorStores(controller).core.getState().formulaReferences,
    };
    // Sheet data only changes with the document, so skip re-sending it on scroll/selection.
    if (this.lastSent?.snapshot !== snapshot || this.lastSent.sheetId !== currentId) {
      const customHeight = pickSheet(snapshot.customHeight, currentId, /^\d+$/);
      if (filter) {
        const end =
          filter.range.rowCount === 0
            ? sheetInfo.rowCount
            : filter.range.row + filter.range.rowCount;
        for (let row = filter.range.row + 1; row < end; row++) {
          const size = controller.getRow(row, currentId);
          if (size.isHide) customHeight[`${currentId}_${row}`] = size;
        }
      }
      eventData.customHeight = customHeight;
      eventData.customWidth = pickSheet(snapshot.customWidth, currentId, /^\d+$/);
      const sheetData = pickSheet(snapshot.worksheets, currentId, /^\d+_\d+$/);
      eventData.sheetData = sheetData;
      eventData.sparklineValues = sparklineValues(snapshot.worksheets, sheetData);
      this.lastSent = { snapshot, sheetId: currentId };
    }

    return this.controller.getHooks().worker.render(
      eventData,
      proxy((result: ResponseRender) => this.renderCallback(result, currentId)),
    );
  }
  resize() {
    const { canvas } = this;
    const { width, height } = this.controller.getCanvasSize();
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const eventData: IWindowSize = {
      width,
      height,
    };
    this.controller.getHooks().worker.resize(eventData);
  }
}
