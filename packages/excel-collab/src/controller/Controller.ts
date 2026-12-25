import {
  type ModelJSON,
  type StyleType,
  type ChangeEventType,
  type IController,
  type IHooks,
  type IModel,
  type WorksheetType,
  type IWindowSize,
  type ScrollValue,
  type IRange,
  type ResultType,
  type DrawingElement,
  type IPosition,
  type DefinedNameItem,
  type WorksheetData,
  type EMergeCellType,
  type AutoFilterItem,
  type CreateTableOptions,
  type TableItem,
  type PivotTableItem,
  type TableTotalFunction,
  type CanvasOverlayPosition,
  SYNC_FLAG,
  type ControllerEventEmitterType,
  type PasteMode,
  type PasteOptions,
  type SortOrder,
  type FindOptions,
  type ReplaceOptions,
  type CellMeta,
  type ConditionalFormatRule,
  type SortKey,
  type SeriesDirection,
  type SeriesOptions,
  type TextToColumnsOptions,
  type DataValidationItem,
  type RequestFormulas,
  type SplitPane,
  type NamedStyle,
  type WorkbookTheme,
  type IterationSettings,
  type PageSetup,
  type WorkbookProtection,
  type OutlineGroup,
  type CustomItem,
  type ExternalWorkbookSnapshot,
} from '../types';
import {
  ROW_TITLE_HEIGHT,
  COL_TITLE_WIDTH,
  OUTLINE_GUTTER_SIZE,
  EventEmitter,
  modelToChangeSet,
  getCurrentRegion,
  hasHeaderRow,
  isCol,
  isRow,
  getWorksheetKey,
  convertWorksheetKey,
  widthOrHeightKeyToData,
  getCustomWidthOrHeightKey,
  containRange,
  parseInlineListSource,
  parseReference,
  iterateRange,
  checkValidationValue,
  toComparable,
  convertStringToResultType,
  MIN_ZOOM,
  MAX_ZOOM,
  DEFAULT_NAMED_STYLES,
  DEFAULT_WORKBOOK_THEME,
  resolveWorkbookCellStyle,
  legacyPasswordHash,
  decodeModernProtectionHash,
  isUnsupportedProtectionHash,
} from '../util';
import { numberFormat } from '../formula/numberFormat';
import { readExternalWorkbookSnapshot } from '../containers/Excel/externalWorkbook';
import { renameFormulaSheetReferences } from '../formula/renameFormulaSheetReferences';
import { Scanner } from '../formula/scanner';
import {
  formatStructuredReference,
  parseStructuredReference,
} from '../formula/structuredReference';
import type { Transaction } from 'yjs';
import { isDateFormat, convertDateToNumber } from '../formula/numberFormat';
import { containsSpillCell, transaction } from './decorator';
import { Clipboard } from './clipboard';
import { SheetGeometry } from './geometry';
import i18n from '../i18n';
import { splitTextToColumns } from '../util/textToColumns';
import { v4 } from 'uuid';
import debug from 'debug';

const controllerLog = debug('controller');

const defaultScrollValue: Omit<ScrollValue, 'row' | 'col'> = {
  top: 0,
  left: 0,
  scrollLeft: 0,
  scrollTop: 0,
};

function adjustPrintRange(
  start: number,
  end: number,
  index: number,
  count: number,
  insert: boolean,
): { start: number; end: number } | undefined {
  if (insert) {
    if (index <= start) return { start: start + count, end: end + count };
    if (index <= end) return { start, end: end + count };
    return { start, end };
  }
  const deletionEnd = index + count - 1;
  const removedBefore = Math.max(0, Math.min(deletionEnd, start - 1) - index + 1);
  const removedInside = Math.max(0, Math.min(end, deletionEnd) - Math.max(start, index) + 1);
  const remaining = end - start + 1 - removedInside;
  if (!remaining) return undefined;
  const nextStart = start - removedBefore;
  return { start: nextStart, end: nextStart + remaining - 1 };
}

function adjustPageSetup(
  pageSetup: PageSetup,
  axis: 'row' | 'col',
  index: number,
  count: number,
  insert: boolean,
): PageSetup {
  const next = { ...pageSetup };
  if (axis === 'row' && pageSetup.repeatRows) {
    const updated = adjustPrintRange(
      pageSetup.repeatRows.start,
      pageSetup.repeatRows.end,
      index,
      count,
      insert,
    );
    if (updated) next.repeatRows = updated;
    else delete next.repeatRows;
  }
  if (pageSetup.printArea) {
    const area = pageSetup.printArea;
    const start = axis === 'row' ? area.row : area.col;
    const end = start + (axis === 'row' ? area.rowCount : area.colCount) - 1;
    const updated = adjustPrintRange(start, end, index, count, insert);
    if (updated) {
      next.printArea = {
        ...area,
        ...(axis === 'row'
          ? { row: updated.start, rowCount: updated.end - updated.start + 1 }
          : { col: updated.start, colCount: updated.end - updated.start + 1 }),
      };
    } else delete next.printArea;
  }
  return next;
}

export class Controller extends EventEmitter<ControllerEventEmitterType> implements IController {
  private scrollValue: Record<string, Omit<ScrollValue, 'row' | 'col'>> = {};
  readonly model: IModel;
  private changeSet = new Set<ChangeEventType>();
  private floatElementUuid = '';
  private readonly clipboard: Clipboard;
  private readonly geometry: SheetGeometry;
  private readonly hooks: IHooks;
  private disposed = false;
  private formulaRun: Promise<boolean> | undefined;
  // Set when a change is reported while a transaction is still open; flushed once it commits.
  private pendingEmit = false;
  private readonly handleTransaction = (transaction: Transaction) => {
    if (transaction.local) {
      if (!this.pendingEmit) return;
    } else {
      for (const key of modelToChangeSet(transaction)) this.changeSet.add(key);
    }
    this.pendingEmit = false;
    this.emitChange();
  };
  private sheetViewSize: IWindowSize | null = null;
  private readonly = false;
  private zoom = 1;
  private canvasSize: CanvasOverlayPosition = {
    top: 0,
    left: 0,
    width: 0,
    height: 0,
  };
  constructor(model: IModel, hooks: IHooks) {
    super();
    this.model = model;
    this.hooks = hooks;
    this.geometry = new SheetGeometry(this);
    this.clipboard = new Clipboard({
      model,
      getActiveRange: (r) => this.getActiveRange(r),
      setActiveRange: (range) => this.setActiveRange(range),
      getSheetInfo: (sheetId) => this.getSheetInfo(sheetId),
      getCurrentSheetId: () => this.getCurrentSheetId(),
      getDrawingList: (sheetId) => this.getDrawingList(sheetId),
      addDrawing: (...data) => this.addDrawing(...data),
      getCellSize: (range) => this.getCellSize(range),
      getRow: (row, sheetId) => this.getRow(row, sheetId),
      getCol: (col, sheetId) => this.getCol(col, sheetId),
      validateRange: (range) => this.validateRange(range),
      getReadOnly: () => this.readonly,
      emitChange: () => this.emitChange(),
      transaction: (fn) => this.transaction(fn),
      isDisposed: () => this.disposed,
      getFloatElementUuid: () => this.floatElementUuid,
      setFloatElementUuid: (uuid) => {
        this.floatElementUuid = uuid;
      },
      markChanged: (key) => this.changeSet.add(key),
    });
    hooks.doc.on('afterTransaction', this.handleTransaction);
  }
  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.hooks.doc.off('afterTransaction', this.handleTransaction);
    this.model.destroy();
  }
  setReadOnly(readOnly: boolean): void {
    this.readonly = readOnly;
  }
  getReadOnly(): boolean {
    return this.readonly;
  }
  setCanvasSize(size: CanvasOverlayPosition) {
    this.canvasSize = { ...size };
  }
  getCanvasSize(): CanvasOverlayPosition {
    return { ...this.canvasSize };
  }
  private setSheetViewSize() {
    this.sheetViewSize = this.geometry.getSheetViewSize();
  }
  getSheetViewSize() {
    if (!this.sheetViewSize) {
      this.setSheetViewSize();
    }
    return { ...(this.sheetViewSize || { width: 0, height: 0 }) };
  }
  getHeaderSize() {
    const { row } = this.model.getScroll();
    if (row > 9999) {
      return {
        width: Math.floor(COL_TITLE_WIDTH * 2) + OUTLINE_GUTTER_SIZE,
        height: ROW_TITLE_HEIGHT + OUTLINE_GUTTER_SIZE,
      };
    }
    return {
      width: COL_TITLE_WIDTH + OUTLINE_GUTTER_SIZE,
      height: ROW_TITLE_HEIGHT + OUTLINE_GUTTER_SIZE,
    };
  }
  clearHistory() {
    this.model.clearHistory();
  }
  getHooks() {
    return this.hooks;
  }
  validateDefinedName(name: string): boolean {
    return this.model.validateDefinedName(name);
  }
  validateDrawing(item: DrawingElement): boolean {
    return this.model.validateDrawing(item);
  }
  validateRange(range: IRange): boolean {
    return this.model.validateRange(range);
  }
  getCurrentSheetId(): string {
    return this.model.getCurrentSheetId();
  }
  getSheetList(): WorksheetType[] {
    return this.model.getSheetList();
  }
  getSheetInfo(sheetId?: string) {
    return this.model.getSheetInfo(sheetId);
  }
  transaction = <T>(fn: () => T, origin?: SYNC_FLAG): T => {
    return this.model.transaction(fn, origin);
  };
  private invalidateViewSize(changeSet: Set<ChangeEventType>) {
    if (
      changeSet.has('autoFilter') ||
      ((changeSet.has('worksheets') || changeSet.has('cellStyle')) && this.getFilter())
    ) {
      changeSet.add('customHeight');
    }
    if (
      ['customHeight', 'customWidth', 'currentSheetId', 'workbook', 'scroll'].some((key) =>
        changeSet.has(key as ChangeEventType),
      )
    ) {
      this.sheetViewSize = null;
    }
  }
  emitChange() {
    if (this.disposed) return;
    // Listeners read the cached document snapshot, which is only valid (and only reflects
    // the latest formula inputs) after the transaction commits.
    if (this.hooks.doc._transaction) {
      this.pendingEmit = true;
      return;
    }
    const changeSet = new Set(this.changeSet);
    this.changeSet = new Set<ChangeEventType>();
    this.invalidateViewSize(changeSet);
    if (
      changeSet.has('worksheets') ||
      changeSet.has('workbook') ||
      changeSet.has('definedNames') ||
      changeSet.has('tables') ||
      changeSet.has('currentSheetId')
    ) {
      void this.scheduleFormulas();
    }
    if (changeSet.size > 0) {
      controllerLog('emitChange', changeSet);
      this.emit('renderChange', { changeSet });
    }
  }
  private async scheduleFormulas() {
    // The model coalesces requests made while a computation is in flight into one shared
    // follow-up run; only handle each shared result once.
    const run = this.model.computeFormulas();
    if (run === this.formulaRun) return;
    this.formulaRun = run;
    try {
      const result = await run;
      if (result && !this.disposed) {
        controllerLog('computeFormulas');
        const formulaChanges = new Set<ChangeEventType>(['worksheets']);
        this.invalidateViewSize(formulaChanges);
        this.emit('renderChange', { changeSet: formulaChanges });
      }
    } catch (cause: unknown) {
      if (this.disposed) return;
      console.error('Formula computation failed', cause);
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('formula-computation-failed', {
          message: cause instanceof Error ? cause.message : String(cause),
        }),
      });
    }
  }
  getActiveRange(r?: IRange) {
    return this.model.getActiveRange(r);
  }
  setNextActiveCell(direction: 'left' | 'right' | 'down' | 'up') {
    const { range, isMerged } = this.getActiveRange();
    let startCol = range.col;
    let startRow = range.row;
    const sheetInfo = this.getSheetInfo(range.sheetId);
    if (!sheetInfo) {
      return;
    }
    const result: IRange = {
      ...range,
      rowCount: 1,
      colCount: 1,
    };
    if (direction === 'left') {
      startCol--;
      while (startCol > 0 && this.getColWidth(startCol) <= 0) {
        startCol--;
      }
      result.col = startCol;
    }
    if (direction === 'right') {
      if (isMerged) {
        startCol = range.col + range.colCount;
      } else {
        startCol++;
      }
      while (startCol < sheetInfo.colCount && this.getColWidth(startCol) <= 0) {
        startCol++;
      }
      result.col = startCol;
    }
    if (direction === 'up') {
      startRow--;
      while (startRow > 0 && this.getRowHeight(startRow) <= 0) {
        startRow--;
      }
      result.row = startRow;
    }
    if (direction === 'down') {
      if (isMerged) {
        startRow = range.row + range.rowCount;
      } else {
        startRow++;
      }

      while (startRow < sheetInfo.rowCount && this.getRowHeight(startRow) <= 0) {
        startRow++;
      }
      result.row = startRow;
    }
    this.setActiveRange(result);
  }
  setActiveRange(range: IRange): void {
    const requested = { ...range };
    if (!this.validateRange(requested)) return;
    this.model.setActiveRange(requested);
    this.changeSet.add('rangeMap');
    this.emit('rangeChange', { ...this.model.getActiveRange(requested).range });
    this.emitChange();
  }
  setCurrentSheetId(id: string): void {
    this.model.setCurrentSheetId(id);
    this.changeSet.add('currentSheetId');
    this.changeSet.add('customHeight');
    this.changeSet.add('scroll');
    this.emitChange();
  }

  getWorksheet(sheetId?: string) {
    return this.model.getWorksheet(sheetId);
  }
  @transaction()
  setWorksheet(data: WorksheetData): void {
    this.model.setWorksheet(data);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  @transaction()
  addSheet() {
    const result = this.model.addSheet();
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.changeSet.add('currentSheetId');
    this.emitChange();
    return result;
  }
  @transaction(SYNC_FLAG.SKIP_UNDO_REDO)
  addFirstSheet() {
    return this.addSheet();
  }
  @transaction()
  deleteSheet(sheetId?: string) {
    this.model.deleteSheet(sheetId);
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.changeSet.add('currentSheetId');
    this.emitChange();
  }
  @transaction()
  updateSheetInfo(data: Partial<WorksheetType>, sheetId?: string): void {
    this.model.updateSheetInfo(data, sheetId);
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  hideSheet(sheetId?: string): void {
    this.model.hideSheet(sheetId);
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.changeSet.add('currentSheetId');
    this.emitChange();
  }
  @transaction()
  unhideSheet(sheetId: string): void {
    this.model.unhideSheet(sheetId);
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.changeSet.add('currentSheetId');
    this.emitChange();
  }
  @transaction()
  renameSheet(sheetName: string, sheetId?: string): void {
    this.model.renameSheet(sheetName, sheetId);
    this.changeSet.add('workbook');
    this.emitChange();
  }
  @transaction()
  moveSheet(sheetId: string, beforeSheetId?: string): void {
    this.model.moveSheet(sheetId, beforeSheetId);
    this.changeSet.add('workbook');
    this.emitChange();
  }
  @transaction()
  duplicateSheet(sheetId?: string): WorksheetType | undefined {
    const sourceId = sheetId || this.getCurrentSheetId();
    const source = this.getSheetInfo(sourceId);
    if (!source) return undefined;
    const snapshot = this.model.toJSON();
    const copy = this.model.addSheet();
    if (!copy) return undefined;
    const names = new Set(this.getSheetList().map((sheet) => sheet.name.toLowerCase()));
    let index = 2;
    while (names.has(`${source.name} (${index})`.toLowerCase())) index++;
    this.model.updateSheetInfo(
      {
        name: `${source.name} (${index})`,
        rowCount: source.rowCount,
        colCount: source.colCount,
        ...(source.tabColor ? { tabColor: source.tabColor } : {}),
        ...(source.pageSetup
          ? {
              pageSetup: {
                ...source.pageSetup,
                ...(source.pageSetup.printArea
                  ? {
                      printArea: {
                        ...source.pageSetup.printArea,
                        sheetId: copy.sheetId,
                      },
                    }
                  : {}),
              },
            }
          : {}),
      },
      copy.sheetId,
    );
    const cells: WorksheetData = [];
    for (let row = 0; row < source.rowCount; row++) {
      for (let col = 0; col < source.colCount; col++) {
        const cell = snapshot.worksheets[getWorksheetKey(sourceId, row, col)];
        if (cell) cells.push({ ...cell, sheetId: copy.sheetId, row, col });
      }
      const height = snapshot.customHeight[getCustomWidthOrHeightKey(sourceId, row)];
      if (height) {
        this.model.setRowHeight(row, height.len, copy.sheetId);
        if (height.isHide) this.model.hideRow(row, 1);
      }
    }
    for (let col = 0; col < source.colCount; col++) {
      const width = snapshot.customWidth[getCustomWidthOrHeightKey(sourceId, col)];
      if (width) {
        this.model.setColWidth(col, width.len, copy.sheetId);
        if (width.isHide) this.model.hideCol(col, 1);
      }
    }
    this.model.setWorksheet(cells);
    for (const range of Object.values(snapshot.mergeCells)) {
      if (range.sheetId === sourceId) {
        this.model.addMergeCell({ ...range, sheetId: copy.sheetId });
      }
    }
    const next = this.getSheetList().find((sheet) => sheet.sort > source.sort);
    if (next && next.sheetId !== copy.sheetId) this.model.moveSheet(copy.sheetId, next.sheetId);
    for (const key of [
      'workbook',
      'worksheets',
      'cellStyle',
      'customHeight',
      'customWidth',
      'mergeCells',
      'currentSheetId',
    ] as const)
      this.changeSet.add(key);
    this.emitChange();
    return this.getSheetInfo(copy.sheetId);
  }
  copySheetTo(
    target: IController,
    sheetId = this.getCurrentSheetId(),
    move = false,
  ): WorksheetType | undefined {
    const sourceSheet = this.getSheetInfo(sheetId);
    if (!sourceSheet) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sheet-is-not-exist'),
      });
      return undefined;
    }
    if (target === this) return this.duplicateSheet(sheetId);
    if (target.getReadOnly()) {
      target.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return undefined;
    }
    if (move && this.getReadOnly()) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return undefined;
    }
    if (target.isWorkbookStructureProtected()) {
      target.emit('toastMessage', {
        type: 'error',
        message: i18n.t('workbook-is-protected'),
      });
      return undefined;
    }
    if (move && this.isWorkbookStructureProtected()) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('workbook-is-protected'),
      });
      return undefined;
    }
    if (move && this.isSheetProtected(sheetId)) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sheet-is-protected'),
      });
      return undefined;
    }
    if (move && this.getSheetList().filter((sheet) => !sheet.isHide).length < 2) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('a-workbook-must-contains-at-least-one-visible-worksheet'),
      });
      return undefined;
    }

    const source = this.toJSON();
    const destination = target.toJSON();
    const newId = v4();
    const names = new Set(target.getSheetList().map((sheet) => sheet.name.toLocaleLowerCase()));
    let name = sourceSheet.name;
    let suffix = 2;
    while (names.has(name.toLocaleLowerCase())) name = `${sourceSheet.name} (${suffix++})`;
    const copy: WorksheetType = {
      ...sourceSheet,
      sheetId: newId,
      name,
      sort: Math.max(0, ...target.getSheetList().map((sheet) => sheet.sort)) + 1,
      ...(sourceSheet.pageSetup
        ? {
            pageSetup: {
              ...sourceSheet.pageSetup,
              ...(sourceSheet.pageSetup.printArea
                ? {
                    printArea: {
                      ...sourceSheet.pageSetup.printArea,
                      sheetId: newId,
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
    const namedStyles = { ...destination.namedStyles };
    const copiedStyleNames = new Map<string, string>();
    const usedStyleNames = new Set(
      Object.values(namedStyles).map((style) => style.name.toLowerCase()),
    );
    const copyStyleReference = (styleName: string) => {
      if (this === target) return styleName;
      const key = styleName.toLowerCase();
      const existing = copiedStyleNames.get(key);
      if (existing) return existing;
      const sourceStyle =
        source.namedStyles?.[key] ??
        Object.values(source.namedStyles ?? {}).find((style) => style.name.toLowerCase() === key) ??
        DEFAULT_NAMED_STYLES.find((style) => style.name.toLowerCase() === key);
      if (!sourceStyle) return styleName;
      const base = `${sourceStyle.name} (${sourceSheet.name})`.slice(0, 255);
      let copiedName = base;
      for (let suffix = 2; usedStyleNames.has(copiedName.toLowerCase()); suffix++) {
        copiedName = `${base.slice(0, 255 - String(suffix).length)}${suffix}`;
      }
      usedStyleNames.add(copiedName.toLowerCase());
      copiedStyleNames.set(key, copiedName);
      namedStyles[copiedName.toLowerCase()] = {
        name: copiedName,
        style: resolveWorkbookCellStyle(
          { styleName: sourceStyle.name },
          source.namedStyles ?? {},
          source.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
        ),
      };
      return copiedName;
    };
    const rangeOnCopy = (range: IRange) => ({
      ...range,
      ...(range.sheetId === sheetId ? { sheetId: newId } : {}),
    });
    const worksheets = { ...destination.worksheets };
    for (const [key, cell] of Object.entries(source.worksheets)) {
      const coordinate = convertWorksheetKey(key);
      if (!coordinate || coordinate.sheetId !== sheetId) continue;
      const copiedCell = {
        ...cell,
        ...(cell.formula
          ? {
              formula: renameFormulaSheetReferences(cell.formula, sourceSheet.name, name),
            }
          : {}),
      };
      if (cell.styleName) copiedCell.styleName = copyStyleReference(cell.styleName);
      worksheets[getWorksheetKey(newId, coordinate.row, coordinate.col)] = copiedCell;
    }
    const customSize = (
      sourceSizes: ModelJSON['customHeight'],
      destinationSizes: ModelJSON['customHeight'],
    ) => {
      const result = { ...destinationSizes };
      for (const [key, value] of Object.entries(sourceSizes)) {
        const parsed = widthOrHeightKeyToData(key);
        if (parsed.sheetId === sheetId) {
          result[getCustomWidthOrHeightKey(newId, parsed.rowOrCol)] = value;
        }
      }
      return result;
    };
    const mergeCells = { ...destination.mergeCells };
    for (const range of Object.values(source.mergeCells)) {
      if (range.sheetId === sheetId) mergeCells[v4()] = rangeOnCopy(range);
    }
    const conditionalFormats = { ...destination.conditionalFormats };
    for (const rule of Object.values(source.conditionalFormats)) {
      if (rule.range.sheetId === sheetId) {
        const id = v4();
        conditionalFormats[id] = {
          ...rule,
          id,
          range: rangeOnCopy(rule.range),
        };
      }
    }
    const drawings = { ...destination.drawings };
    for (const drawing of Object.values(source.drawings)) {
      if (drawing.sheetId !== sheetId) continue;
      drawings[v4()] = {
        ...drawing,
        sheetId: newId,
        ...(drawing.chartRange ? { chartRange: rangeOnCopy(drawing.chartRange) } : {}),
      };
    }
    const autoFilter = { ...destination.autoFilter };
    if (source.autoFilter[sheetId]) {
      autoFilter[newId] = {
        ...source.autoFilter[sheetId],
        range: rangeOnCopy(source.autoFilter[sheetId].range),
      };
    }
    const tables = { ...destination.tables };
    const usedTableNames = new Set(
      Object.values(destination.tables ?? {}).map((table) => table.name.toLowerCase()),
    );
    for (const table of Object.values(source.tables ?? {})) {
      if (table.range.sheetId !== sheetId) continue;
      const id = v4();
      const base = table.name;
      let name = base;
      for (let suffix = 2; usedTableNames.has(name.toLowerCase()); suffix++) {
        name = `${base.slice(0, 250)}_${suffix}`;
      }
      usedTableNames.add(name.toLowerCase());
      tables[id] = { ...table, id, name, range: rangeOnCopy(table.range) };
    }

    target.fromJSON({
      ...destination,
      workbook: { ...destination.workbook, [newId]: copy },
      worksheets,
      mergeCells,
      customHeight: customSize(source.customHeight, destination.customHeight),
      customWidth: customSize(source.customWidth, destination.customWidth),
      drawings,
      autoFilter,
      tables,
      conditionalFormats,
      ...(Object.keys(namedStyles).length ? { namedStyles } : {}),
      scroll: {
        ...destination.scroll,
        ...(source.scroll[sheetId] ? { [newId]: source.scroll[sheetId] } : {}),
      },
    });
    if (move) this.deleteSheet(sheetId);
    return target.getSheetInfo(newId);
  }
  @transaction(SYNC_FLAG.SKIP_UNDO_REDO)
  fromJSON(json: ModelJSON): void {
    this.clipboard.reset();
    this.floatElementUuid = '';
    this.scrollValue = {};
    this.changeSet.add('currentSheetId');
    this.changeSet.add('cellStyle');
    this.changeSet.add('definedNames');
    this.changeSet.add('mergeCells');
    this.changeSet.add('autoFilter');
    this.changeSet.add('tables');
    this.changeSet.add('namedStyles');
    this.changeSet.add('workbookTheme');
    this.changeSet.add('drawings');
    this.changeSet.add('workbook');
    this.changeSet.add('worksheets');
    this.changeSet.add('rangeMap');
    this.changeSet.add('scroll');
    this.changeSet.add('customHeight');
    this.changeSet.add('customWidth');
    this.model.fromJSON(json);
    this.emitChange();
  }
  toJSON(): ModelJSON {
    return this.model.toJSON();
  }
  @transaction()
  setCell(value: ResultType[][], style: Array<Array<Partial<StyleType>>>, range: IRange): void {
    this.model.setCell(value, style, range);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  @transaction()
  deleteCell(range: IRange) {
    this.model.deleteCell(range);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  @transaction()
  setCellValue(value: ResultType, range: IRange) {
    const cell = this.getCell(range);
    if (
      isDateFormat(cell?.numberFormat) &&
      typeof value === 'string' &&
      !isNaN(Date.parse(value))
    ) {
      const v = convertDateToNumber(new Date(value));
      if (v === undefined) {
        return;
      }
      this.model.setCellValue(v, range);
    } else {
      this.model.setCellValue(value, range);
    }
    this.changeSet.add('worksheets');
    this.emitChange();
  }
  findCells(options: FindOptions): IRange[] {
    return this.model.findCells(options);
  }
  @transaction()
  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number {
    const count = this.model.replaceCells(options, ranges);
    if (count > 0) {
      this.changeSet.add('worksheets');
      if (options.replacementStyle) this.changeSet.add('cellStyle');
      this.emitChange();
    }
    return count;
  }
  @transaction()
  autoFill(source: IRange, target: IRange): void {
    this.model.autoFill(source, target);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  @transaction()
  flashFill(range: IRange): number {
    const count = this.model.flashFill(range);
    if (count === 0) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('flash-fill-no-pattern'),
      });
      return 0;
    }
    this.changeSet.add('worksheets');
    this.emitChange();
    return count;
  }
  @transaction()
  removeDuplicates(range: IRange, cols: number[]): number {
    const sheetId = range.sheetId || this.getCurrentSheetId();
    const target = { ...range, sheetId };
    // Rows move up, so merged cells inside would be left behind (same rule as sorting).
    if (this.getMergeCellList(sheetId).some((merge) => containRange(merge, target))) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('remove-duplicates-merged-cells'),
      });
      return 0;
    }
    const removed = this.model.removeDuplicates(target, cols);
    this.emit('toastMessage', {
      type: 'success',
      message: i18n.t('duplicates-removed', { count: removed }),
    });
    if (removed > 0) {
      this.changeSet.add('worksheets');
      this.changeSet.add('cellStyle');
      this.emitChange();
    }
    return removed;
  }
  @transaction()
  textToColumns(range: IRange, options: TextToColumnsOptions): boolean {
    const sheetId = range.sheetId || this.getCurrentSheetId();
    const sheet = this.getSheetInfo(sheetId);
    if (!sheet || range.colCount !== 1 || range.rowCount < 1) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('text-to-columns-one-column'),
      });
      return false;
    }
    const values = Array.from({ length: range.rowCount }, (_, index) =>
      splitTextToColumns(
        String(this.getCell({ ...range, row: range.row + index, sheetId })?.value ?? ''),
        options,
      ),
    );
    const width = Math.max(1, ...values.map((row) => row.length));
    const target = { ...range, sheetId, colCount: width };
    if (
      range.col + width > sheet.colCount ||
      !this.isRangeEditable(target) ||
      values.some((row, rowIndex) =>
        row.slice(1).some((_, colIndex) => {
          const targetCell = this.getCell({
            row: range.row + rowIndex,
            col: range.col + colIndex + 1,
            rowCount: 1,
            colCount: 1,
            sheetId,
          });
          return (
            targetCell?.formula !== undefined ||
            (targetCell?.value !== '' && targetCell?.value !== undefined)
          );
        }),
      )
    ) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('text-to-columns-overwrite'),
      });
      return false;
    }
    values.forEach((row, rowIndex) => {
      row.forEach((value, colIndex) => {
        this.model.setCellValue(value, {
          row: range.row + rowIndex,
          col: range.col + colIndex,
          rowCount: 1,
          colCount: 1,
          sheetId,
        });
      });
    });
    this.changeSet.add('worksheets');
    this.emitChange();
    return true;
  }
  @transaction()
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void {
    this.model.fillSeries(range, direction, options);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  @transaction()
  updateCellMeta(meta: CellMeta, range: IRange): void {
    this.model.updateCellMeta(meta, range);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  getValidationOptions(range: IRange): string[] | undefined {
    const validation = this.getCell(range)?.validation;
    if (validation?.type !== 'list') return undefined;
    const inline = parseInlineListSource(validation.source);
    if (inline) return inline;
    const source = parseReference(
      validation.source.trim(),
      (name) =>
        this.getSheetList().find((sheet) => sheet.name.toLowerCase() === name.toLowerCase())
          ?.sheetId ?? '',
    )?.toIRange();
    if (!source) return [];
    const sheetId = source.sheetId || range.sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(sheetId);
    if (!info) return [];
    const options: string[] = [];
    iterateRange(source, info.rowCount, info.colCount, (row, col) => {
      const cell = this.getCell({
        sheetId,
        row,
        col,
        rowCount: 1,
        colCount: 1,
      });
      const text = cell ? numberFormat(cell.value, cell.numberFormat) : '';
      if (text !== '' && !options.includes(text)) options.push(text);
      return false;
    });
    return options;
  }
  @transaction()
  setFreeze(row: number, col: number, sheetId?: string): void {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    if (!info) return;
    const freezeRow = Math.max(0, Math.min(Math.floor(row), info.rowCount - 1));
    const freezeCol = Math.max(0, Math.min(Math.floor(col), info.colCount - 1));
    this.model.updateSheetInfo(
      { freezeRow, freezeCol, splitRow: undefined, splitCol: undefined },
      id,
    );
    const scroll = this.getScroll(id);
    // The scrollable area starts right after the frozen panes.
    this.setScroll(
      {
        ...scroll,
        row: Math.max(scroll.row, freezeRow),
        col: Math.max(scroll.col, freezeCol),
        panes: undefined,
      },
      id,
    );
    this.changeSet.add('workbook');
    this.changeSet.add('scroll');
    this.emitChange();
  }
  @transaction()
  setSplit(row: number, col: number, sheetId?: string): void {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    if (!info) return;
    const splitRow = Math.max(0, Math.min(Math.floor(row), info.rowCount - 1));
    const splitCol = Math.max(0, Math.min(Math.floor(col), info.colCount - 1));
    this.model.updateSheetInfo(
      {
        freezeRow: undefined,
        freezeCol: undefined,
        splitRow: splitRow || undefined,
        splitCol: splitCol || undefined,
      },
      id,
    );
    const panes =
      splitRow || splitCol
        ? {
            topLeft: { row: 0, col: 0 },
            topRight: { row: 0, col: splitCol },
            bottomLeft: { row: splitRow, col: 0 },
            bottomRight: { row: splitRow, col: splitCol },
          }
        : undefined;
    const current = this.getScroll(id);
    this.setScroll({ ...current, row: splitRow, col: splitCol, panes }, id);
    this.changeSet.add('workbook');
    this.changeSet.add('scroll');
    this.emitChange();
  }
  getSplit(sheetId?: string) {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    const row = Math.min(info?.splitRow ?? 0, Math.max(0, (info?.rowCount ?? 1) - 1));
    const col = Math.min(info?.splitCol ?? 0, Math.max(0, (info?.colCount ?? 1) - 1));
    if (!info || (!row && !col)) return { row: 0, col: 0, width: 0, height: 0 };
    const size = this.geometry.getRangeSize({
      sheetId: id,
      row: 0,
      col: 0,
      rowCount: row || 1,
      colCount: col || 1,
    });
    return {
      row,
      col,
      width: col ? size.width : 0,
      height: row ? size.height : 0,
    };
  }
  scrollPane(pane: SplitPane, deltaX: number, deltaY: number, sheetId?: string): void {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    const split = this.getSplit(id);
    if (!info || (!split.row && !split.col)) return;
    const scroll = this.getScroll(id);
    const panes = scroll.panes ?? {
      topLeft: { row: 0, col: 0 },
      topRight: { row: 0, col: split.col },
      bottomLeft: { row: split.row, col: 0 },
      bottomRight: { row: split.row, col: split.col },
    };
    const current = panes[pane];
    const top = pane.startsWith('top');
    const left = pane.endsWith('Left');
    const rowMin = top ? 0 : split.row;
    const rowMax = top ? Math.max(0, split.row - 1) : info.rowCount - 1;
    const colMin = left ? 0 : split.col;
    const colMax = left ? Math.max(0, split.col - 1) : info.colCount - 1;
    const rowOffset =
      this.geometry.getRangeSize({
        sheetId: id,
        row: 0,
        col: 0,
        rowCount: current.row,
        colCount: 1,
      }).height + deltaY;
    const colOffset =
      this.geometry.getRangeSize({
        sheetId: id,
        row: 0,
        col: 0,
        rowCount: 1,
        colCount: current.col,
      }).width + deltaX;
    const next = {
      row:
        split.row && deltaY
          ? Math.max(
              rowMin,
              Math.min(rowMax, this.getIndexAtOffset('row', Math.max(0, rowOffset), id)),
            )
          : current.row,
      col:
        split.col && deltaX
          ? Math.max(
              colMin,
              Math.min(colMax, this.getIndexAtOffset('col', Math.max(0, colOffset), id)),
            )
          : current.col,
    };
    const nextPanes = { ...panes, [pane]: next };
    const bottomRight = nextPanes.bottomRight;
    this.setScroll(
      {
        ...scroll,
        row: bottomRight.row,
        col: bottomRight.col,
        panes: nextPanes,
      },
      id,
    );
  }
  getFreeze(sheetId?: string) {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    const row = Math.min(info?.freezeRow ?? 0, Math.max(0, (info?.rowCount ?? 1) - 1));
    const col = Math.min(info?.freezeCol ?? 0, Math.max(0, (info?.colCount ?? 1) - 1));
    if (!info || (!row && !col)) return { row: 0, col: 0, width: 0, height: 0 };
    const size = this.geometry.getRangeSize({
      sheetId: id,
      row: 0,
      col: 0,
      rowCount: row || 1,
      colCount: col || 1,
    });
    return {
      row,
      col,
      width: col ? size.width : 0,
      height: row ? size.height : 0,
    };
  }
  @transaction()
  sortColumn(col: number, order: SortOrder, tableId?: string): void {
    const sheetId = this.getCurrentSheetId();
    const info = this.getSheetInfo(sheetId);
    if (!info || col < 0 || col >= info.colCount) return;
    const getCell = (row: number, c: number) =>
      this.model.getCell({ sheetId, row, col: c, rowCount: 1, colCount: 1 });
    const table = tableId ? this.getTables(sheetId).find((item) => item.id === tableId) : undefined;
    if (
      tableId &&
      (!table || col < table.range.col || col >= table.range.col + table.range.colCount)
    )
      return;
    const active = this.getActiveRange().range;
    const filter = this.getFilter(sheetId);
    let range: IRange;
    const header = {
      sheetId,
      row: filter?.range.row ?? 0,
      col,
      rowCount: 1,
      colCount: 1,
    };
    if (table) {
      range = {
        sheetId,
        row: table.range.row + 1,
        col: table.range.col,
        rowCount: table.range.rowCount - 1 - Number(table.totalRow),
        colCount: table.range.colCount,
      };
    } else if (filter && containRange(header, filter.range)) {
      // The first row of a filtered range is its header.
      const { row, col: start, rowCount, colCount } = filter.range;
      range = {
        sheetId,
        row: row + 1,
        col: start,
        rowCount: (rowCount || info.rowCount - row) - 1,
        colCount: colCount || info.colCount - start,
      };
    } else if (!isRow(active) && !isCol(active) && (active.rowCount > 1 || active.colCount > 1)) {
      range = { ...active, sheetId };
    } else {
      const start = {
        row: isCol(active) ? 0 : active.row,
        col: isRow(active) ? 0 : col,
      };
      const region = getCurrentRegion(getCell, start, info);
      range = { ...region, sheetId };
      if (hasHeaderRow(getCell, region, col)) {
        range.row++;
        range.rowCount--;
      }
    }
    if (col < range.col || col >= range.col + range.colCount || range.rowCount < 2) return;
    // Merged cells are not re-anchored when rows move, so refuse to sort through them.
    if (this.getMergeCellList(sheetId).some((merge) => containRange(merge, range))) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sort-merged-cells'),
      });
      return;
    }
    if (containsSpillCell([range], this)) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('spill-cell-read-only'),
      });
      return;
    }
    this.model.sortRange(range, [{ col, order }]);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  /** Moves the cells of `source` so that its top-left lands on `target` (cut + paste). */
  @transaction()
  moveRange(source: IRange, target: IRange): void {
    const sheetId = source.sheetId || this.getCurrentSheetId();
    const destination = { ...target, sheetId: target.sheetId || sheetId };
    if (!this.validateRange(destination)) return;
    this.model.setActiveRange({ ...destination, rowCount: 1, colCount: 1 });
    this.model.pasteRange({ ...source, sheetId }, true, 'all');
    this.changeSet.add('conditionalFormats');
    this.model.setActiveRange(destination);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.changeSet.add('rangeMap');
    this.emit('rangeChange', { ...destination });
    this.emitChange();
  }
  @transaction()
  sortRangeBy(range: IRange, keys: SortKey[]): void {
    const sheetId = range.sheetId || this.getCurrentSheetId();
    if (this.getMergeCellList(sheetId).some((merge) => containRange(merge, range))) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sort-merged-cells'),
      });
      return;
    }
    this.model.sortRange({ ...range, sheetId }, keys);
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  getConditionalFormats(sheetId?: string): ConditionalFormatRule[] {
    return this.model.getConditionalFormats(sheetId);
  }
  @transaction()
  setConditionalFormat(rule: ConditionalFormatRule): void {
    this.model.setConditionalFormat(rule);
    this.changeSet.add('conditionalFormats');
    this.emitChange();
  }
  @transaction()
  deleteConditionalFormat(id: string): void {
    this.model.deleteConditionalFormat(id);
    this.changeSet.add('conditionalFormats');
    this.emitChange();
  }
  /**
   * Sets protection synchronously. Unprotecting only works here for sheets without a password
   * or with a legacy hash; sheets imported with a modern (SHA) hash need `unprotectSheet`.
   */
  protectSheet(isProtected: boolean, password?: string, sheetId?: string): boolean {
    const id = sheetId || this.getCurrentSheetId();
    const sheet = this.getSheetInfo(id);
    if (!sheet) return false;
    if (isProtected) {
      this.setSheetProtection(true, password ? legacyPasswordHash(password) : undefined, id);
      return true;
    }
    if (sheet.protectionHash) {
      if (
        decodeModernProtectionHash(sheet.protectionHash) ||
        isUnsupportedProtectionHash(sheet.protectionHash)
      ) {
        return false;
      }
      if (legacyPasswordHash(password ?? '') !== sheet.protectionHash) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
    }
    this.setSheetProtection(false, undefined, id);
    return true;
  }
  async unprotectSheet(password = '', sheetId?: string): Promise<boolean> {
    const id = sheetId || this.getCurrentSheetId();
    const sheet = this.getSheetInfo(id);
    if (!sheet) return false;
    if (!sheet.isProtected) return true;
    if (sheet.protectionHash) {
      let ok = false;
      try {
        ok = await this.hooks.worker.verifyProtectionPassword(sheet.protectionHash, password);
      } catch {
        ok = false;
      }
      if (this.disposed) return false;
      const latest = this.getSheetInfo(id);
      if (!latest) return false;
      if (!latest.isProtected) return true;
      if (latest.protectionHash !== sheet.protectionHash) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
      if (!ok) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
    }
    this.setSheetProtection(false, undefined, id);
    return true;
  }
  @transaction(SYNC_FLAG.SKIP_UNDO_REDO)
  private setSheetProtection(isProtected: boolean, hash: string | undefined, sheetId: string) {
    this.model.updateSheetInfo(
      { isProtected, protectionHash: isProtected ? hash : undefined },
      sheetId,
    );
    this.changeSet.add('workbook');
    this.emitChange();
  }
  isSheetProtected(sheetId?: string): boolean {
    return Boolean(this.getSheetInfo(sheetId || this.getCurrentSheetId())?.isProtected);
  }
  isRangeEditable(range: IRange): boolean {
    const sheetId = range.sheetId || this.getCurrentSheetId();
    if (!this.isSheetProtected(sheetId)) return true;
    const sheet = this.getSheetInfo(sheetId);
    if (!sheet) return false;
    const startRow = Math.max(0, range.row);
    const startCol = Math.max(0, range.col);
    const endRow = Math.min(sheet.rowCount, range.row + (range.rowCount || sheet.rowCount));
    const endCol = Math.min(sheet.colCount, range.col + (range.colCount || sheet.colCount));
    for (let row = startRow; row < endRow; row++) {
      for (let col = startCol; col < endCol; col++) {
        if (this.getCell({ row, col, rowCount: 1, colCount: 1, sheetId })?.locked !== false) {
          return false;
        }
      }
    }
    return true;
  }
  hasProtectionPassword(sheetId?: string): boolean {
    const sheet = this.getSheetInfo(sheetId || this.getCurrentSheetId());
    return Boolean(sheet?.isProtected && sheet.protectionHash);
  }
  protectWorkbook(
    isProtected: boolean,
    password?: string,
    options?: { lockStructure?: boolean; lockWindows?: boolean },
  ): boolean {
    if (this.getReadOnly()) {
      controllerLog('no auth method: protectWorkbook');
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return false;
    }
    const current = this.model.toJSON().workbookProtection ?? {};
    if (isProtected) {
      const lockStructure = options ? (options.lockStructure ?? false) : true;
      const lockWindows = options?.lockWindows ?? false;
      if (!lockStructure && !lockWindows) return false;
      if (lockStructure && current.lockStructure) return false;
      if (lockWindows && current.lockWindows) return false;
      this.setWorkbookProtection({
        ...(current.lockStructure ? { lockStructure: true } : {}),
        ...(current.lockWindows ? { lockWindows: true } : {}),
        ...(lockStructure ? { lockStructure: true } : {}),
        ...(lockWindows ? { lockWindows: true } : {}),
        protectionHash: password ? legacyPasswordHash(password) : current.protectionHash,
      });
      return true;
    }
    if (!current.lockStructure && !current.lockWindows) return true;
    if (current.protectionHash) {
      if (
        decodeModernProtectionHash(current.protectionHash) ||
        isUnsupportedProtectionHash(current.protectionHash)
      ) {
        return false;
      }
      if (legacyPasswordHash(password ?? '') !== current.protectionHash) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
    }
    this.setWorkbookProtection({
      lockStructure: undefined,
      lockWindows: undefined,
      protectionHash: undefined,
    });
    return true;
  }
  async unprotectWorkbook(password = ''): Promise<boolean> {
    if (this.getReadOnly()) {
      controllerLog('no auth method: unprotectWorkbook');
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return false;
    }
    const current = this.model.toJSON().workbookProtection ?? {};
    if (!current.lockStructure && !current.lockWindows) return true;
    if (current.protectionHash) {
      let ok = false;
      try {
        ok = await this.hooks.worker.verifyProtectionPassword(current.protectionHash, password);
      } catch {
        ok = false;
      }
      if (this.disposed) return false;
      const latest = this.model.toJSON().workbookProtection ?? {};
      if (!latest.lockStructure && !latest.lockWindows) return true;
      if (latest.protectionHash !== current.protectionHash) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
      if (!ok) {
        this.emit('toastMessage', {
          type: 'error',
          message: i18n.t('wrong-password'),
        });
        return false;
      }
    }
    const latest = this.model.toJSON().workbookProtection ?? {};
    this.setWorkbookProtection({
      ...latest,
      lockStructure: undefined,
      lockWindows: undefined,
      protectionHash: undefined,
    });
    return true;
  }
  isWorkbookStructureProtected(): boolean {
    return Boolean(this.model.getRoot().get('workbookProtection').get('lockStructure'));
  }
  isWorkbookWindowsProtected(): boolean {
    return Boolean(this.model.getRoot().get('workbookProtection').get('lockWindows'));
  }
  hasWorkbookProtectionPassword(): boolean {
    const protection = this.model.getRoot().get('workbookProtection');
    return Boolean(
      protection.get('protectionHash') &&
      (protection.get('lockStructure') || protection.get('lockWindows')),
    );
  }
  @transaction(SYNC_FLAG.SKIP_UNDO_REDO)
  private setWorkbookProtection(protection: WorkbookProtection) {
    const workbookProtection = this.model.getRoot().get('workbookProtection');
    workbookProtection.clear();
    if (protection.lockStructure !== undefined)
      workbookProtection.set('lockStructure', protection.lockStructure);
    if (protection.lockWindows !== undefined)
      workbookProtection.set('lockWindows', protection.lockWindows);
    if (protection.protectionHash !== undefined)
      workbookProtection.set('protectionHash', protection.protectionHash);
    this.changeSet.add('workbook');
    this.emitChange();
  }
  private formulaRequest(): RequestFormulas {
    const definedNames: RequestFormulas['definedNames'] = {};
    for (const item of this.model.getDefineNameList()) definedNames[item.name] = item.range;
    const externalWorkbooks = this.model.getExternalWorkbooks();
    return {
      worksheets: this.model.getRoot().snapshot().worksheets,
      definedNames,
      currentSheetId: this.getCurrentSheetId(),
      workbook: this.getSheetList(),
      tables: this.model.getTables(),
      ...(Object.keys(externalWorkbooks).length ? { externalWorkbooks } : {}),
    };
  }
  async evaluateFormula(
    formula: string,
    range: IRange,
    override?: { range: IRange; value: ResultType },
  ): Promise<ResultType> {
    const data = this.formulaRequest();
    if (override) {
      const key = getWorksheetKey(
        override.range.sheetId || this.getCurrentSheetId(),
        override.range.row,
        override.range.col,
      );
      data.worksheets = {
        ...data.worksheets,
        [key]: {
          ...data.worksheets[key],
          value: override.value,
          formula: undefined,
        },
      };
    }
    return this.hooks.worker.evaluateFormula(data, formula, {
      sheetId: range.sheetId || this.getCurrentSheetId(),
      row: range.row,
      col: range.col,
    });
  }
  /**
   * Registers an externally linked workbook so formulas such as `=[Book2.xlsx]Sheet1!A1` resolve.
   *
   * The workbook is kept as a **read-only value snapshot**: cell values are copied as Excel last
   * saved them and formulas inside it are never recalculated. Names are matched
   * case-insensitively and a leading path is ignored, so `C:\a\Book2.xlsx` matches a registered
   * `Book2.xlsx`. The snapshot lives only in memory — it is not persisted with the document nor
   * shared with collaborators.
   *
   * @param name - The workbook name, e.g. `Book2.xlsx`.
   * @param data - The XLSX bytes.
   * @returns `false` when the bytes cannot be read as a spreadsheet.
   */
  async addExternalWorkbook(name: string, data: ArrayBuffer): Promise<boolean> {
    if (!name.trim() || this.disposed) return false;
    let snapshot: ExternalWorkbookSnapshot;
    try {
      snapshot = await readExternalWorkbookSnapshot(data);
    } catch (cause) {
      controllerLog('addExternalWorkbook failed', cause);
      return false;
    }
    if (this.disposed) return false;
    this.model.setExternalWorkbook(name, snapshot);
    await this.scheduleFormulas();
    return true;
  }
  /** Unregisters an external workbook; references to it resolve to `#REF!` again. */
  removeExternalWorkbook(name: string): void {
    if (this.disposed) return;
    this.model.setExternalWorkbook(name, undefined);
    void this.scheduleFormulas();
  }
  /** Names of the registered external workbooks, in registration order. */
  getExternalWorkbookNames(): string[] {
    return this.model.getExternalWorkbookNames();
  }
  /**
   * Checks a manual entry against the cell's validation. `custom` rules are evaluated in the
   * worker, so the result is asynchronous; the other kinds resolve immediately.
   */
  async validateCellInput(range: IRange, value: string): Promise<boolean> {
    const validation: DataValidationItem | undefined = this.getCell(range)?.validation;
    if (!validation || value === '') return true;
    if (validation.type === 'list') {
      return (this.getValidationOptions(range) ?? []).includes(value);
    }
    if (validation.type === 'custom') {
      const result = await this.evaluateFormula(validation.formula, range, {
        range,
        value: convertStringToResultType(value),
      });
      return Boolean(result) && result !== '' && !String(result).startsWith('#');
    }
    const resolve = (text: string | undefined): number | undefined => {
      if (text === undefined || text === '') return undefined;
      // Plain numbers and dates are literals; only `=B1` / `B1` style text is a reference.
      const looksLikeReference =
        text.startsWith('=') || /^(?:[^!]+!)?\$?[A-Za-z]{1,3}\$?\d+$/.test(text.trim());
      const reference = looksLikeReference
        ? parseReference(
            text.replace(/^=/, ''),
            (name) =>
              this.getSheetList().find((sheet) => sheet.name.toLowerCase() === name.toLowerCase())
                ?.sheetId ?? '',
          )?.toIRange()
        : undefined;
      const raw = reference
        ? this.getCell({
            ...reference,
            sheetId: reference.sheetId || range.sheetId,
          })?.value
        : text;
      return typeof raw === 'number'
        ? raw
        : toComparable(String(raw ?? ''), validation.type === 'date');
    };
    const entry =
      validation.type === 'textLength'
        ? value.length
        : toComparable(value, validation.type === 'date');
    return checkValidationValue(
      validation,
      entry,
      resolve(validation.value1),
      resolve(validation.value2),
    );
  }
  @transaction()
  updateCellStyle(style: Partial<StyleType>, range: IRange): void {
    this.model.updateCellStyle(style, range);
    this.changeSet.add('cellStyle');
    this.emitChange();
  }
  getNamedStyles(): NamedStyle[] {
    return this.model.getNamedStyles();
  }
  @transaction()
  setNamedStyle(style: NamedStyle): void {
    this.model.setNamedStyle(style);
    this.changeSet.add('namedStyles');
    this.emitChange();
  }
  @transaction()
  applyNamedStyle(name: string, range: IRange): boolean {
    const target = {
      ...range,
      sheetId: range.sheetId || this.getCurrentSheetId(),
    };
    if (!this.validateRange(target) || !this.isRangeEditable(target)) return false;
    const applied = this.model.applyNamedStyle(name, target);
    if (applied) {
      this.changeSet.add('cellStyle');
      this.emitChange();
    }
    return applied;
  }
  getWorkbookTheme(): WorkbookTheme {
    return this.model.getWorkbookTheme();
  }
  @transaction()
  setWorkbookTheme(theme: WorkbookTheme): void {
    this.model.setWorkbookTheme(theme);
    this.changeSet.add('workbookTheme');
    this.emitChange();
  }
  getIterationSettings(): IterationSettings | undefined {
    return this.model.getRoot().get('workbookSettings').get('settings')?.iteration;
  }
  @transaction()
  setIterationSettings(settings: IterationSettings): void {
    const current = this.model.getRoot().get('workbookSettings').get('settings') ?? {};
    this.model
      .getRoot()
      .get('workbookSettings')
      .set('settings', { ...current, iteration: settings });
    this.changeSet.add('workbookSettings');
    this.emitChange();
    // Trigger immediate recalculation since cycle behaviour may have changed.
    this.model.computeFormulas();
  }
  getCell = (range: IRange) => {
    const result = this.model.getCell(range);
    return result;
  };
  canRedo(): boolean {
    return this.model.canRedo();
  }
  canUndo(): boolean {
    return this.model.canUndo();
  }
  undo() {
    if (this.readonly) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return;
    }
    if (this.isSheetProtected()) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sheet-is-protected'),
      });
      return;
    }
    this.model.undo();
    this.invalidateRestoredModel();
    this.changeSet.add('undo');
    this.emitChange();
  }
  redo() {
    if (this.readonly) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('no-login-editing'),
      });
      return;
    }
    if (this.isSheetProtected()) {
      this.emit('toastMessage', {
        type: 'error',
        message: i18n.t('sheet-is-protected'),
      });
      return;
    }
    this.model.redo();
    this.invalidateRestoredModel();
    this.changeSet.add('redo');
    this.emitChange();
  }
  private invalidateRestoredModel() {
    for (const key of [
      'worksheets',
      'workbook',
      'customWidth',
      'customHeight',
      'definedNames',
      'mergeCells',
      'autoFilter',
      'tables',
      'drawings',
      'cellStyle',
    ] as const)
      this.changeSet.add(key);
  }
  getCol(col: number, sheetId?: string) {
    return this.model.getCol(col, sheetId);
  }
  getColWidth(col: number, sheetId?: string): number {
    const data = this.model.getCol(col, sheetId);
    return data.isHide ? 0 : data.len * this.zoom;
  }
  getZoom(): number {
    return this.zoom;
  }
  setZoom(zoom: number): void {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 100) / 100));
    if (next === this.zoom) return;
    this.zoom = next;
    this.sheetViewSize = null;
    this.changeSet.add('customHeight');
    this.changeSet.add('customWidth');
    this.changeSet.add('scroll');
    this.emitChange();
  }
  @transaction()
  setColWidth(col: number, width: number, sheetId?: string): void {
    this.model.setColWidth(col, width, sheetId);
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  getRow(row: number, sheetId?: string) {
    return this.model.getRow(row, sheetId);
  }
  getRowHeight(row: number, sheetId?: string): number {
    const data = this.model.getRow(row, sheetId);
    return data.isHide ? 0 : data.len * this.zoom;
  }
  @transaction()
  setRowHeight(row: number, height: number, sheetId?: string) {
    this.model.setRowHeight(row, height, sheetId);
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  getCellSize(range: IRange): IWindowSize {
    return this.geometry.getRangeSize(range);
  }
  computeCellPosition(range: IRange): IPosition {
    return this.geometry.computeCellPosition(range);
  }
  getIndexAtOffset(axis: 'row' | 'col', offset: number, sheetId?: string): number {
    return this.geometry.getIndexAtOffset(axis, offset, sheetId);
  }
  @transaction()
  addRow(rowIndex: number, count: number, isAbove = false): void {
    const sheetId = this.getCurrentSheetId();
    const before = this.getSheetInfo(sheetId);
    const pageSetup = before?.pageSetup;
    const insertionIndex = rowIndex + (isAbove ? 0 : 1);
    this.model.addRow(rowIndex, count, isAbove);
    const inserted = this.getSheetInfo(sheetId)!.rowCount - (before?.rowCount ?? 0);
    if (inserted > 0) {
      this.adjustOutlineGroups('row', sheetId, {
        type: 'insert',
        index: insertionIndex,
        count: inserted,
      });
    }
    if (pageSetup && inserted > 0) {
      this.model.updateSheetInfo(
        {
          pageSetup: adjustPageSetup(pageSetup, 'row', insertionIndex, inserted, true),
        },
        sheetId,
      );
    }
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  addCol(colIndex: number, count: number, isRight = false): void {
    const sheetId = this.getCurrentSheetId();
    const before = this.getSheetInfo(sheetId);
    const pageSetup = before?.pageSetup;
    const insertionIndex = colIndex + (isRight ? 1 : 0);
    this.model.addCol(colIndex, count, isRight);
    const inserted = this.getSheetInfo(sheetId)!.colCount - (before?.colCount ?? 0);
    if (inserted > 0) {
      this.adjustOutlineGroups('col', sheetId, {
        type: 'insert',
        index: insertionIndex,
        count: inserted,
      });
    }
    if (pageSetup && inserted > 0) {
      this.model.updateSheetInfo(
        {
          pageSetup: adjustPageSetup(pageSetup, 'col', insertionIndex, inserted, true),
        },
        sheetId,
      );
    }
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  @transaction()
  deleteCol(colIndex: number, count: number): void {
    const sheetId = this.getCurrentSheetId();
    const before = this.getSheetInfo(sheetId);
    const pageSetup = before?.pageSetup;
    this.model.deleteCol(colIndex, count);
    const deleted = (before?.colCount ?? 0) - (this.getSheetInfo(sheetId)?.colCount ?? 0);
    if (deleted > 0) {
      this.adjustOutlineGroups('col', sheetId, {
        type: 'delete',
        index: colIndex,
        count: deleted,
      });
    }
    if (pageSetup && deleted > 0) {
      this.model.updateSheetInfo(
        {
          pageSetup: adjustPageSetup(pageSetup, 'col', colIndex, deleted, false),
        },
        sheetId,
      );
    }
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  @transaction()
  deleteRow(rowIndex: number, count: number): void {
    const sheetId = this.getCurrentSheetId();
    const before = this.getSheetInfo(sheetId);
    const pageSetup = before?.pageSetup;
    this.model.deleteRow(rowIndex, count);
    const deleted = (before?.rowCount ?? 0) - (this.getSheetInfo(sheetId)?.rowCount ?? 0);
    if (deleted > 0) {
      this.adjustOutlineGroups('row', sheetId, {
        type: 'delete',
        index: rowIndex,
        count: deleted,
      });
    }
    if (pageSetup && deleted > 0) {
      this.model.updateSheetInfo(
        {
          pageSetup: adjustPageSetup(pageSetup, 'row', rowIndex, deleted, false),
        },
        sheetId,
      );
    }
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  hideCol(colIndex: number, count: number): void {
    this.model.hideCol(colIndex, count);
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  getOutlineItem(axis: 'row' | 'col', index: number, sheetId: string) {
    return axis === 'row'
      ? this.model.getRowItem(index, sheetId)
      : this.model.getColItem(index, sheetId);
  }
  private setOutlineItem(
    axis: 'row' | 'col',
    index: number,
    item: Partial<ReturnType<typeof this.getOutlineItem>>,
    sheetId: string,
  ) {
    if (axis === 'row') this.model.setRowItem(index, item, sheetId);
    else this.model.setColItem(index, item, sheetId);
  }
  private collectOutlineGroups(
    axis: 'row' | 'col',
    start: number,
    end: number,
    sheetId: string,
  ): OutlineGroup[] {
    const groups = new Map<string, OutlineGroup>();
    for (let index = start; index <= end; index++) {
      for (const group of this.getOutlineItem(axis, index, sheetId).outlineGroups ?? []) {
        groups.set(group.id, group);
      }
    }
    return [...groups.values()];
  }
  private applyOutlineGroups(
    axis: 'row' | 'col',
    groups: OutlineGroup[],
    removedIds: Set<string>,
    affectedStart: number,
    affectedEnd: number,
    sheetId: string,
  ) {
    const ordered = [...groups].sort(
      (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start,
    );
    const leveled: OutlineGroup[] = [];
    for (const group of ordered) {
      const parents = leveled.filter(
        (candidate) =>
          candidate.start <= group.start &&
          candidate.end >= group.end &&
          (candidate.start < group.start || candidate.end > group.end),
      );
      leveled.push({
        ...group,
        level: parents.length ? Math.max(...parents.map((parent) => parent.level)) + 1 : 1,
      });
    }
    if (leveled.some((group) => group.level > 8)) {
      throw new RangeError('Outline nesting cannot exceed eight levels');
    }
    const byId = new Map(leveled.map((group) => [group.id, group]));
    const start = Math.min(affectedStart, ...leveled.map((group) => group.start));
    const end = Math.max(affectedEnd, ...leveled.map((group) => group.end));
    for (let index = start; index <= end; index++) {
      const item = this.getOutlineItem(axis, index, sheetId);
      const nextGroups = (item.outlineGroups ?? [])
        .filter((group) => !removedIds.has(group.id))
        .map((group) => byId.get(group.id) ?? group);
      for (const group of leveled) {
        if (
          index >= group.start &&
          index <= group.end &&
          !nextGroups.some((existing) => existing.id === group.id)
        ) {
          nextGroups.push(group);
        }
      }
      const outlineLevel = nextGroups.reduce((max, group) => Math.max(max, group.level), 0);
      const hiddenByOutline = nextGroups.some(
        (group) => group.collapsed && index > group.start && index <= group.end,
      );
      const manuallyHidden = item.manuallyHidden ?? (item.isHide && !item.hiddenByOutline);
      this.setOutlineItem(
        axis,
        index,
        {
          outlineGroups: nextGroups.length ? nextGroups : undefined,
          outlineLevel: outlineLevel || undefined,
          hiddenByOutline: hiddenByOutline || undefined,
          manuallyHidden: manuallyHidden || undefined,
          isHide: manuallyHidden || hiddenByOutline,
        },
        sheetId,
      );
    }
  }
  private adjustOutlineGroups(
    axis: 'row' | 'col',
    sheetId: string,
    mutation: { type: 'insert' | 'delete'; index: number; count: number },
  ) {
    const root = this.model.getRoot();
    const axisName = axis === 'row' ? 'rows' : 'cols';
    const sizeMap = root.get(axis === 'row' ? 'customHeight' : 'customWidth');
    const order = root.get('workbook').get(sheetId)?.get(axisName);
    if (!sizeMap || !order) return;

    const outlineEntries = [...sizeMap.entries()].filter(
      ([key, item]) => key.startsWith(`${sheetId}_`) && item.outlineGroups?.length,
    );
    if (!outlineEntries.length) return;
    const positionByKey = new Map(
      order.toArray().map((itemId, index) => [`${sheetId}_${itemId}`, index]),
    );
    const members: Array<{ index: number; item: CustomItem }> = [];
    const groupsById = new Map<string, OutlineGroup>();
    for (const [key, item] of outlineEntries) {
      const index = positionByKey.get(key);
      if (index === undefined || !item.outlineGroups?.length) continue;
      members.push({ index, item });
      for (const group of item.outlineGroups) groupsById.set(group.id, group);
    }

    const deleteEnd = mutation.index + mutation.count - 1;
    const groups: OutlineGroup[] = [];
    for (const group of groupsById.values()) {
      if (mutation.type === 'insert') {
        if (mutation.index <= group.start) {
          groups.push({
            ...group,
            start: group.start + mutation.count,
            end: group.end + mutation.count,
          });
        } else if (mutation.index <= group.end) {
          groups.push({ ...group, end: group.end + mutation.count });
        } else {
          groups.push(group);
        }
        continue;
      }

      if (deleteEnd < group.start) {
        groups.push({
          ...group,
          start: group.start - mutation.count,
          end: group.end - mutation.count,
        });
      } else if (mutation.index > group.end) {
        groups.push(group);
      } else {
        const prefixEnd = Math.min(group.end, mutation.index - 1);
        const suffixStart = Math.max(group.start, deleteEnd + 1);
        if (prefixEnd < group.start && suffixStart > group.end) continue;
        groups.push({
          ...group,
          start: prefixEnd >= group.start ? group.start : suffixStart - mutation.count,
          end: suffixStart <= group.end ? group.end - mutation.count : prefixEnd,
        });
      }
    }

    groups.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
    const affectedIndices = new Set(members.map(({ index }) => index));
    if (mutation.type === 'insert') {
      for (let index = mutation.index; index < mutation.index + mutation.count; index++) {
        affectedIndices.add(index);
      }
    }
    for (const index of affectedIndices) {
      const item = this.getOutlineItem(axis, index, sheetId);
      const outlineGroups = groups.filter((group) => index >= group.start && index <= group.end);
      const outlineLevel = outlineGroups.reduce((max, group) => Math.max(max, group.level), 0);
      const hiddenByOutline = outlineGroups.some((group) => group.collapsed && index > group.start);
      const manuallyHidden = item.manuallyHidden ?? (item.isHide && !item.hiddenByOutline);
      this.setOutlineItem(
        axis,
        index,
        {
          outlineGroups: outlineGroups.length ? outlineGroups : undefined,
          outlineLevel: outlineLevel || undefined,
          hiddenByOutline: hiddenByOutline || undefined,
          manuallyHidden: manuallyHidden || undefined,
          isHide: manuallyHidden || hiddenByOutline,
        },
        sheetId,
      );
    }
  }
  private createOutlineGroup(axis: 'row' | 'col', start: number, count: number, sheetId?: string) {
    const id = sheetId ?? this.getCurrentSheetId();
    const sheet = this.getSheetInfo(id);
    const limit = sheet ? (axis === 'row' ? sheet.rowCount : sheet.colCount) : undefined;
    if (
      !sheet ||
      limit === undefined ||
      !Number.isInteger(start) ||
      !Number.isInteger(count) ||
      count < 2 ||
      start < 0 ||
      start + count > limit
    ) {
      throw new RangeError(`Invalid ${axis} outline range`);
    }
    const end = start + count - 1;
    const groups = this.collectOutlineGroups(axis, start, end, id);
    for (const group of groups) {
      const overlaps = group.start <= end && group.end >= start;
      const contains =
        (group.start <= start && group.end >= end) || (start <= group.start && end >= group.end);
      if (overlaps && !contains) throw new RangeError('Outline groups cannot partially overlap');
      if (group.start === start && group.end === end) {
        throw new RangeError('An outline group already exists for this range');
      }
    }
    const group: OutlineGroup = {
      id: v4(),
      start,
      end,
      level: 1,
      collapsed: false,
    };
    this.applyOutlineGroups(axis, [...groups, group], new Set(), start, end, id);
    return group.id;
  }
  private removeOutlineGroups(axis: 'row' | 'col', start: number, count: number, sheetId?: string) {
    const id = sheetId ?? this.getCurrentSheetId();
    const sheet = this.getSheetInfo(id);
    const limit = sheet ? (axis === 'row' ? sheet.rowCount : sheet.colCount) : undefined;
    if (
      !sheet ||
      limit === undefined ||
      !Number.isInteger(start) ||
      !Number.isInteger(count) ||
      count <= 0 ||
      start < 0 ||
      start + count > limit
    ) {
      throw new RangeError(`Invalid ${axis} outline range`);
    }
    const end = start + count - 1;
    const groups = this.collectOutlineGroups(axis, start, end, id);
    const removed = groups.filter((group) => group.start >= start && group.end <= end);
    if (!removed.length) return false;
    const removedIds = new Set(removed.map((group) => group.id));
    this.applyOutlineGroups(
      axis,
      groups.filter((group) => !removedIds.has(group.id)),
      removedIds,
      start,
      end,
      id,
    );
    return true;
  }
  @transaction()
  groupRows(row: number, count: number, sheetId?: string): string {
    const id = sheetId ?? this.getCurrentSheetId();
    const groupId = this.createOutlineGroup('row', row, count, id);
    this.changeSet.add('customHeight');
    this.emitChange();
    return groupId;
  }
  @transaction()
  ungroupRows(row: number, count: number, sheetId?: string): boolean {
    const changed = this.removeOutlineGroups('row', row, count, sheetId);
    if (changed) {
      this.changeSet.add('customHeight');
      this.emitChange();
    }
    return changed;
  }
  @transaction()
  groupCols(col: number, count: number, sheetId?: string): string {
    const id = sheetId ?? this.getCurrentSheetId();
    const groupId = this.createOutlineGroup('col', col, count, id);
    this.changeSet.add('customWidth');
    this.emitChange();
    return groupId;
  }
  @transaction()
  ungroupCols(col: number, count: number, sheetId?: string): boolean {
    const changed = this.removeOutlineGroups('col', col, count, sheetId);
    if (changed) {
      this.changeSet.add('customWidth');
      this.emitChange();
    }
    return changed;
  }
  @transaction()
  toggleOutline(axis: 'row' | 'col', start: number, groupId: string, sheetId?: string): void {
    const id = sheetId ?? this.getCurrentSheetId();
    const group = this.getOutlineItem(axis, start, id).outlineGroups?.find(
      (item) => item.id === groupId,
    );
    if (!group || group.start !== start) throw new RangeError('Outline group no longer exists');
    const groups = this.collectOutlineGroups(axis, group.start, group.end, id).map((item) =>
      item.id === groupId ? { ...item, collapsed: !group.collapsed } : item,
    );
    this.applyOutlineGroups(axis, groups, new Set(), group.start, group.end, id);
    this.changeSet.add(axis === 'row' ? 'customHeight' : 'customWidth');
    this.emitChange();
  }
  @transaction()
  hideRow(rowIndex: number, count: number): void {
    this.model.hideRow(rowIndex, count);
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  unhideRow(rowIndex: number, count: number): void {
    this.model.unhideRow(rowIndex, count);
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  unhideCol(colIndex: number, count: number): void {
    this.model.unhideCol(colIndex, count);
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  getScroll(sheetId?: string): ScrollValue {
    const id = sheetId || this.model.getCurrentSheetId();
    const data = this.model.getScroll(id);
    const result = this.scrollValue[id] || { ...defaultScrollValue };
    const scroll = { ...result, ...data };
    const split = this.getSplit(id);
    if ((split.row || split.col) && !scroll.panes) {
      return {
        ...scroll,
        panes: {
          topLeft: { row: 0, col: 0 },
          topRight: { row: 0, col: split.col },
          bottomLeft: { row: split.row, col: 0 },
          bottomRight: {
            row: Math.max(split.row, scroll.row),
            col: Math.max(split.col, scroll.col),
          },
        },
      };
    }
    return scroll;
  }

  setScroll(data: ScrollValue, sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    const split = this.getSplit(id);
    const currentScroll = this.getScroll(id);
    const nextData =
      (split.row || split.col) && !data.panes
        ? {
            ...data,
            panes: {
              ...(currentScroll.panes ?? {
                topLeft: { row: 0, col: 0 },
                topRight: { row: 0, col: split.col },
                bottomLeft: { row: split.row, col: 0 },
                bottomRight: { row: split.row, col: split.col },
              }),
              bottomRight: { row: data.row, col: data.col },
            },
          }
        : data;
    let { row, col, ...realData } = nextData;

    const sheetInfo = this.getSheetInfo(id);
    if (sheetInfo) {
      if (split.row || split.col) {
        row = Math.max(split.row, Math.min(sheetInfo.rowCount - 1, row));
        col = Math.max(split.col, Math.min(sheetInfo.colCount - 1, col));
      } else {
        const freeze = this.getFreeze(id);
        if (row < freeze.row) {
          row = freeze.row;
        } else if (row >= sheetInfo.rowCount - 1) {
          row = sheetInfo.rowCount - 1;
        }
        if (col < freeze.col) {
          col = freeze.col;
        } else if (col >= sheetInfo.colCount - 1) {
          col = sheetInfo.colCount - 1;
        }
      }
    }

    this.scrollValue[id] = realData;

    const check = this.model.setScroll(
      {
        row,
        col,
      },
      id,
    );
    const panesChanged = (['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).some(
      (pane) =>
        currentScroll.panes?.[pane]?.row !== realData.panes?.[pane]?.row ||
        currentScroll.panes?.[pane]?.col !== realData.panes?.[pane]?.col,
    );
    if (check || panesChanged) {
      this.changeSet.add('scroll');
    }
    this.emitChange();
  }
  @transaction()
  async paste(event?: ClipboardEvent): Promise<void> {
    if (this.disposed) return;
    event?.preventDefault?.();
    if (!(await this.clipboard.paste(event)) || this.disposed) return;
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    this.changeSet.add('conditionalFormats');
    this.emitChange();
  }
  @transaction()
  async pasteSpecial(mode: PasteMode, options?: PasteOptions): Promise<void> {
    if (this.disposed) return;
    if (!(await this.clipboard.paste(undefined, mode, options)) || this.disposed) return;
    this.changeSet.add('worksheets');
    this.changeSet.add('cellStyle');
    if (mode === 'all' || mode === 'formats' || mode === 'allMergingConditionalFormats') {
      this.changeSet.add('conditionalFormats');
    }
    this.emitChange();
  }
  copy(event?: ClipboardEvent): Promise<void> {
    return this.clipboard.copy(event);
  }
  cut(event?: ClipboardEvent): Promise<void> {
    return this.clipboard.cut(event);
  }
  getCopyRange() {
    return this.clipboard.getCopyRange();
  }
  @transaction()
  setCopyRange(range: IRange | undefined) {
    this.clipboard.setCopyRange(range);
  }
  @transaction()
  deleteAll(sheetId?: string): void {
    this.model.deleteAll(sheetId);
    this.changeSet.add('definedNames');
    this.changeSet.add('mergeCells');
    this.changeSet.add('cellStyle');
    this.changeSet.add('autoFilter');
    this.changeSet.add('drawings');
    this.changeSet.add('customHeight');
    this.changeSet.add('customWidth');
    this.changeSet.add('worksheets');
    this.emitChange();
  }
  getDefineName(range: IRange): string {
    return this.model.getDefineName(range);
  }
  getDefineNameList(): DefinedNameItem[] {
    return this.model.getDefineNameList();
  }
  @transaction()
  setDefineName(range: IRange, name: string) {
    const r = this.model.setDefineName(range, name);
    this.changeSet.add('definedNames');
    this.emitChange();
    return r;
  }
  checkDefineName(name: string): IRange | undefined {
    return this.model.checkDefineName(name);
  }
  getDrawingList(sheetId?: string): DrawingElement[] {
    return this.model.getDrawingList(sheetId);
  }
  @transaction()
  addDrawing(...data: DrawingElement[]) {
    this.model.addDrawing(...data);
    this.changeSet.add('drawings');
    this.emitChange();
  }
  @transaction()
  updateDrawing(uuid: string, value: Partial<DrawingElement>) {
    this.model.updateDrawing(uuid, value);
    this.changeSet.add('drawings');
    this.emitChange();
  }
  @transaction()
  deleteDrawing(uuid: string) {
    this.model.deleteDrawing(uuid);
    this.changeSet.add('drawings');
    this.emitChange();
  }
  getMergeCellList(sheetId?: string) {
    return this.model.getMergeCellList(sheetId);
  }
  @transaction()
  addMergeCell(range: IRange, type?: EMergeCellType): void {
    this.model.addMergeCell(range, type);
    this.changeSet.add('mergeCells');
    this.emitChange();
  }
  @transaction()
  deleteMergeCell(range: IRange): void {
    this.model.deleteMergeCell(range);
    this.changeSet.add('mergeCells');
    this.emitChange();
  }
  setFloatElementUuid(uuid: string) {
    this.floatElementUuid = uuid;
  }
  getFilter(sheetId?: string): AutoFilterItem | undefined {
    return this.model.getFilter(sheetId);
  }
  getTables(sheetId?: string): TableItem[] {
    return this.model.getTables(sheetId);
  }
  getTableFilter(id: string): AutoFilterItem | undefined {
    return this.model.getTableFilter(id);
  }
  @transaction()
  updateTableFilter(id: string, value: Partial<AutoFilterItem>): boolean {
    if (!this.model.updateTableFilter(id, value)) return false;
    this.changeSet.add('tables');
    this.changeSet.add('worksheets');
    this.emitChange();
    return true;
  }
  @transaction()
  createTable(range: IRange, options?: Partial<CreateTableOptions>): TableItem | undefined {
    const table = this.model.createTable(range, options);
    if (!table) return undefined;
    this.changeSet.add('tables');
    this.changeSet.add('worksheets');
    this.changeSet.add('autoFilter');
    this.emitChange();
    return table;
  }
  @transaction()
  updateTable(id: string, value: Partial<Omit<TableItem, 'id'>>): void {
    const previous = this.model.getTables().find((table) => table.id === id);
    this.model.updateTable(id, value);
    const updated = this.model.getRoot().table(id);
    if (previous && updated) {
      this.updateStructuredReferences(previous, updated);
    }
    this.changeSet.add('tables');
    this.emitChange();
  }

  private updateStructuredReferences(previous: TableItem, updated: TableItem): void {
    const oldName = previous.name.toLowerCase();
    const renamed = oldName !== updated.name.toLowerCase();
    const renamedColumns = previous.columns.some(
      (column, index) => column.name !== updated.columns[index]?.name,
    );
    if (!renamed && !renamedColumns) return;

    const dataStart = previous.range.row + Number(previous.headerRow);
    const dataEnd = previous.range.row + previous.range.rowCount - Number(previous.totalRow);
    const cells = this.model.getRoot().snapshot().worksheets;
    for (const [key, cell] of Object.entries(cells)) {
      if (!cell?.formula) continue;
      const coordinate = convertWorksheetKey(key);
      if (!coordinate) continue;
      const inTable =
        coordinate.sheetId === previous.range.sheetId &&
        coordinate.row >= dataStart &&
        coordinate.row < dataEnd;
      const scanner = new Scanner(cell.formula);
      scanner.scan();
      let formula = cell.formula;
      for (const span of [...scanner.structuredReferences].reverse()) {
        const reference = parseStructuredReference(span.value);
        if (!reference) continue;
        const refersToTable = reference.tableName
          ? reference.tableName.toLowerCase() === oldName
          : inTable;
        if (!refersToTable) continue;

        const columnIndex = reference.columnName
          ? previous.columns.findIndex(
              (column) => column.name.toLowerCase() === reference.columnName?.toLowerCase(),
            )
          : -1;
        const columnName =
          columnIndex >= 0 ? updated.columns[columnIndex]?.name : reference.columnName;
        formula =
          formula.slice(0, span.start) +
          formatStructuredReference({
            ...reference,
            tableName: reference.tableName ? updated.name : '',
            columnName,
          }) +
          formula.slice(span.end);
      }
      if (formula !== cell.formula) {
        this.model.setCell([[formula]], [], {
          ...coordinate,
          rowCount: 1,
          colCount: 1,
        });
        this.changeSet.add('worksheets');
      }
    }
  }
  @transaction()
  setTableTotalRow(id: string, enabled: boolean): boolean {
    if (!this.model.setTableTotalRow(id, enabled)) return false;
    this.changeSet.add('tables');
    this.changeSet.add('worksheets');
    this.changeSet.add('autoFilter');
    this.emitChange();
    return true;
  }
  @transaction()
  setTableTotalFunction(
    id: string,
    columnIndex: number,
    totalFunction: TableTotalFunction | undefined,
  ): boolean {
    if (!this.model.setTableTotalFunction(id, columnIndex, totalFunction)) return false;
    this.changeSet.add('tables');
    this.changeSet.add('worksheets');
    this.emitChange();
    return true;
  }
  @transaction()
  deleteTable(id: string): void {
    this.model.deleteTable(id);
    this.changeSet.add('tables');
    this.changeSet.add('autoFilter');
    this.emitChange();
  }
  // Pivot tables --------------------------------------------------------------
  getPivotTables(sheetId?: string): PivotTableItem[] {
    return this.model.getPivotTables(sheetId);
  }
  getPivotTable(id: string): PivotTableItem | undefined {
    return this.model.getPivotTable(id);
  }
  @transaction()
  createPivotTable(
    source: IRange,
    target: IRange,
    options: Omit<PivotTableItem, 'id' | 'source' | 'target'>,
  ): PivotTableItem | undefined {
    const pt = this.model.createPivotTable(source, target, options);
    if (pt) {
      this.changeSet.add('pivotTables');
      this.emitChange();
    }
    return pt;
  }
  @transaction()
  updatePivotTable(id: string, value: Partial<Omit<PivotTableItem, 'id'>>): void {
    this.model.updatePivotTable(id, value);
    this.changeSet.add('pivotTables');
    this.emitChange();
  }
  refreshPivotTable(id: string): boolean {
    return this.model.refreshPivotTable(id);
  }
  refreshPivotTablesForRange(range: IRange): string[] {
    return this.model.refreshPivotTablesForRange(range);
  }
  @transaction()
  deletePivotTable(id: string): void {
    this.model.deletePivotTable(id);
    this.changeSet.add('pivotTables');
    this.emitChange();
  }
  @transaction()
  addFilter(range: IRange): void {
    this.model.addFilter(range);
    this.changeSet.add('autoFilter');
    this.emitChange();
  }
  @transaction()
  deleteFilter(sheetId?: string): void {
    this.model.deleteFilter(sheetId);
    this.changeSet.add('autoFilter');
    this.emitChange();
  }
  @transaction()
  updateFilter(sheetId: string, value: Partial<AutoFilterItem>) {
    this.model.updateFilter(sheetId, value);
    this.changeSet.add('autoFilter');
    this.emitChange();
  }
}
