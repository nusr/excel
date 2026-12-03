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
  type CanvasOverlayPosition,
  SYNC_FLAG,
  type ControllerEventEmitterType,
} from '../types';
import {
  ROW_TITLE_HEIGHT,
  COL_TITLE_WIDTH,
  controllerLog,
  EventEmitter,
  modelToChangeSet,
} from '../util';
import type { Transaction } from 'yjs';
import { isDateFormat, convertDateToNumber } from '../formula';
import { transaction } from './decorator';
import { Clipboard } from './clipboard';
import { SheetGeometry } from './geometry';
import i18n from '../i18n';

const defaultScrollValue: Omit<ScrollValue, 'row' | 'col'> = {
  top: 0,
  left: 0,
  scrollLeft: 0,
  scrollTop: 0,
};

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
  private readonly handleTransaction = (transaction: Transaction) => {
    if (transaction.local) return;
    for (const key of modelToChangeSet(transaction)) this.changeSet.add(key);
    this.emitChange();
  };
  private sheetViewSize: IWindowSize | null = null;
  private readonly = false;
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
        width: Math.floor(COL_TITLE_WIDTH * 2),
        height: ROW_TITLE_HEIGHT,
      };
    }
    return {
      width: COL_TITLE_WIDTH,
      height: ROW_TITLE_HEIGHT,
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
    const changeSet = new Set(this.changeSet);
    this.changeSet = new Set<ChangeEventType>();
    this.invalidateViewSize(changeSet);
    if (
      changeSet.has('worksheets') ||
      changeSet.has('workbook') ||
      changeSet.has('definedNames') ||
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
  @transaction()
  updateCellStyle(style: Partial<StyleType>, range: IRange): void {
    this.model.updateCellStyle(style, range);
    this.changeSet.add('cellStyle');
    this.emitChange();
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
      this.emit('toastMessage', { type: 'error', message: i18n.t('no-login-editing') });
      return;
    }
    this.model.undo();
    this.invalidateRestoredModel();
    this.changeSet.add('undo');
    this.emitChange();
  }
  redo() {
    if (this.readonly) {
      this.emit('toastMessage', { type: 'error', message: i18n.t('no-login-editing') });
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
    return data.isHide ? 0 : data.len;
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
    return data.isHide ? 0 : data.len;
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
  @transaction()
  addRow(rowIndex: number, count: number, isAbove = false): void {
    this.model.addRow(rowIndex, count, isAbove);
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customHeight');
    this.emitChange();
  }
  @transaction()
  addCol(colIndex: number, count: number, isRight = false): void {
    this.model.addCol(colIndex, count, isRight);
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  @transaction()
  deleteCol(colIndex: number, count: number): void {
    this.model.deleteCol(colIndex, count);
    this.changeSet.add('worksheets');
    this.changeSet.add('workbook');
    this.changeSet.add('customWidth');
    this.emitChange();
  }
  @transaction()
  deleteRow(rowIndex: number, count: number): void {
    this.model.deleteRow(rowIndex, count);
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
    return { ...result, ...data };
  }

  setScroll(data: ScrollValue, sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    let { row, col, ...realData } = data;

    const sheetInfo = this.getSheetInfo(id);
    if (sheetInfo) {
      if (row < 0) {
        row = 0;
      } else if (row >= sheetInfo.rowCount - 1) {
        row = sheetInfo.rowCount - 1;
      }
      if (col < 0) {
        col = 0;
      } else if (col >= sheetInfo.colCount - 1) {
        col = sheetInfo.colCount - 1;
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
    if (check) {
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
