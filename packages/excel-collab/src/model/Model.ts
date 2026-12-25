import {
  StyleType,
  ModelJSON,
  WorksheetType,
  IModel,
  ResultType,
  IRange,
  CustomItem,
  DrawingElement,
  DefinedNameItem,
  WorksheetData,
  EMergeCellType,
  IHooks,
  AutoFilterItem,
  CreateTableOptions,
  ModelScroll,
  SYNC_FLAG,
  ModelEventEmitterType,
  PasteMode,
  PasteOptions,
  FindOptions,
  ReplaceOptions,
  CellMeta,
  ConditionalFormatRule,
  SortKey,
  SeriesDirection,
  SeriesOptions,
  PlacedSnapshot,
  TableItem,
  PivotTableItem,
  TableTotalFunction,
  NamedStyle,
  WorkbookTheme,
  ExternalWorkbookSnapshot,
  VbaProjectParts,
  SmartArtSource,
  SmartArtState,
} from '../types';
import {
  XLSX_MAX_ROW_COUNT,
  XLSX_MAX_COL_COUNT,
  EventEmitter,
  containRange,
  normalizeExternalWorkbookName,
} from '../util';
import { Workbook } from './workbook';
import { RangeMap } from './rangeMap';
import { Drawing } from './drawing';
import { DefinedName } from './definedName';
import { Worksheet } from './worksheet';
import { MergeCell } from './mergeCell';
import { RowManager } from './row';
import { ColManager } from './col';
import { FilterManger } from './filter';
import { ScrollManager } from './scroll';
import { ConditionalFormatManager } from './conditionalFormat';
import { TableManager } from './table';
import { PivotTableManager } from './pivot';
import { CellStyles } from './cellStyles';
import { Doc, UndoManager, type Map as YMap } from 'yjs';
import { SharedRoot, type SharedType } from '../protocol';

/** Accepts only real byte arrays, so a JSON round trip cannot smuggle in a fake payload. */
function normalizeVbaProject(value: unknown): VbaProjectParts | undefined {
  const parts = value as Partial<VbaProjectParts> | undefined;
  const project = parts?.project;
  if (!(project instanceof Uint8Array) || project.length === 0) return undefined;
  const signature = parts?.signature;
  return {
    project,
    ...(signature instanceof Uint8Array && signature.length ? { signature } : {}),
  };
}

/** Accepts only real byte arrays, so a JSON round trip cannot smuggle in a fake payload. */
function normalizeSmartArt(value: unknown): SmartArtState | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result: SmartArtState = {};
  for (const [sheetId, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const sources = list.filter((item): item is SmartArtSource => {
      const source = item as Partial<SmartArtSource> | undefined;
      return (
        typeof source?.uuid === 'string' &&
        typeof source.frame === 'string' &&
        Array.isArray(source.parts) &&
        source.parts.every(
          (part) => typeof part?.name === 'string' && part.bytes instanceof Uint8Array,
        )
      );
    });
    if (sources.length) result[sheetId] = sources;
  }
  return Object.keys(result).length ? result : undefined;
}

export class Model extends EventEmitter<ModelEventEmitterType> implements IModel {
  private readonly workbookManager: Workbook;
  private readonly rangeMapManager: RangeMap;
  private readonly drawingsManager: Drawing;
  private readonly definedNameManager: DefinedName;
  private readonly worksheetManager: Worksheet;
  private readonly conditionalFormatManager: ConditionalFormatManager;
  private readonly mergeCellManager: MergeCell;
  private readonly rowManager: RowManager;
  private readonly colManager: ColManager;
  private readonly filterManager: FilterManger;
  private readonly tableManager: TableManager;
  private readonly pivotTableManager: PivotTableManager;
  private readonly cellStylesManager: CellStyles;
  private readonly scrollManager: ScrollManager;
  private readonly doc: Doc;
  private readonly undoManager: UndoManager;
  private readonly root: SharedRoot;
  private readonly observedTypes = new Set<SharedType>();
  /** Runtime-only snapshots of externally linked workbooks; never persisted or shared. */
  private readonly externalWorkbooks = new Map<
    string,
    { name: string; snapshot: ExternalWorkbookSnapshot }
  >();
  /** Runtime-only VBA parts of the last imported macro-enabled package; never persisted. */
  private vbaProject: VbaProjectParts | undefined;
  /** Runtime-only SmartArt sources of the last imported package; never persisted. */
  private smartArt: SmartArtState | undefined;
  // UndoManager.addToScope copies its whole scope on every call, so newly seen types are
  // registered in one batch per transaction instead of one call per cell.
  private pendingScope: SharedType[] = [];
  private readonly flushScope = () => {
    if (this.pendingScope.length === 0) return;
    const types = this.pendingScope;
    this.pendingScope = [];
    this.undoManager.addToScope(types);
  };
  private sharedTypeCount = -1;
  private readonly observeTypes = () => {
    // Root types are never removed, so an unchanged count means there is nothing new to observe.
    if (this.doc.share.size !== this.sharedTypeCount) {
      for (const type of this.root.types) this.observeType(type);
      this.sharedTypeCount = this.doc.share.size;
    }
    this.flushScope();
  };
  private readonly observeType = (type: SharedType) => {
    if (this.observedTypes.has(type)) return;
    this.observedTypes.add(type);
    type.observeDeep(this.handleModelChange);
    if (type !== this.root.get('worksheets')) this.pendingScope.push(type);
  };
  private readonly handleModelChange: Parameters<YMap<unknown>['observeDeep']>[0] = (event) => {
    this.emit('modelChange', { event });
  };
  constructor(hooks: Pick<IHooks, 'doc' | 'worker'>) {
    super();
    const { doc, worker } = hooks;
    this.doc = doc;
    this.root = new SharedRoot(doc);
    const root = this.getRoot();
    this.undoManager = new UndoManager(
      root.types.filter((type) => type !== root.get('worksheets')),
      {
        trackedOrigins: new Set([SYNC_FLAG.MODEL, SYNC_FLAG.SKIP_UPDATE]),
        captureTimeout: 100,
      },
    );
    this.observeTypes();
    root.onType(this.observeType);
    // Runs before the UndoManager inspects the transaction, so cells created in it are tracked.
    doc.on('beforeObserverCalls', this.flushScope);
    doc.on('afterTransaction', this.observeTypes);

    this.workbookManager = new Workbook(this);
    this.rangeMapManager = new RangeMap(this);
    this.drawingsManager = new Drawing(this);
    this.definedNameManager = new DefinedName(this);
    this.worksheetManager = new Worksheet(this, worker);
    this.conditionalFormatManager = new ConditionalFormatManager(this);
    this.mergeCellManager = new MergeCell(this);
    this.rowManager = new RowManager(this);
    this.colManager = new ColManager(this);
    this.filterManager = new FilterManger(this);
    this.tableManager = new TableManager(this);
    this.pivotTableManager = new PivotTableManager(this);
    this.cellStylesManager = new CellStyles(this);
    this.scrollManager = new ScrollManager(this);
  }
  transaction = <T>(fn: () => T, origin?: SYNC_FLAG): T => {
    return this.doc.transact(fn, origin || SYNC_FLAG.MODEL);
  };
  clearHistory() {
    this.undoManager.clear(true, true);
  }
  getRoot() {
    return this.root;
  }
  destroy() {
    this.doc.off('beforeObserverCalls', this.flushScope);
    this.doc.off('afterTransaction', this.observeTypes);
    this.root.onType();
    this.observedTypes.forEach((type) => type.unobserveDeep(this.handleModelChange));
    this.undoManager.destroy();
    this.worksheetManager.destroy();
  }
  computeFormulas() {
    return this.worksheetManager.computeFormulas();
  }
  /** Runtime-only snapshots of externally linked workbooks; never persisted or shared. */
  setExternalWorkbook(name: string, snapshot: ExternalWorkbookSnapshot | undefined) {
    const key = normalizeExternalWorkbookName(name);
    if (snapshot) this.externalWorkbooks.set(key, { name, snapshot });
    else this.externalWorkbooks.delete(key);
    this.worksheetManager.invalidateFormulas();
  }
  getExternalWorkbooks(): Record<string, ExternalWorkbookSnapshot> {
    return Object.fromEntries(
      [...this.externalWorkbooks].map(([key, item]) => [key, item.snapshot]),
    );
  }
  getExternalWorkbookNames(): string[] {
    return [...this.externalWorkbooks.values()].map((item) => item.name);
  }

  /** Runtime-only VBA payload of the imported package; never persisted or shared. */
  setVbaProject(parts: VbaProjectParts | undefined) {
    this.vbaProject = parts;
  }
  getVbaProject(): VbaProjectParts | undefined {
    return this.vbaProject;
  }

  /** Runtime-only SmartArt sources of the imported sheets; never persisted or shared. */
  setSmartArt(sources: SmartArtState | undefined) {
    this.smartArt = sources;
  }
  getSmartArt(): SmartArtState | undefined {
    return this.smartArt;
  }

  getSheetList(): WorksheetType[] {
    return this.workbookManager.getSheetList();
  }
  getActiveRange(r?: IRange) {
    const range = r || this.rangeMapManager.getActiveRange().range;
    const mergeCells = this.getMergeCellList(range.sheetId);
    for (const item of mergeCells) {
      if (containRange(range, item)) {
        const newRange = {
          ...item,
          sheetId: item.sheetId || this.getCurrentSheetId(),
        };
        return {
          range: newRange,
          isMerged: true,
        };
      }
    }
    return {
      range,
      isMerged: false,
    };
  }
  setActiveRange(range: IRange): void {
    range.sheetId = range.sheetId || this.getCurrentSheetId();
    const { range: newRange } = this.getActiveRange(range);
    this.rangeMapManager.setActiveRange(newRange);
  }
  addSheet() {
    const result = this.workbookManager.addSheet();
    this.worksheetManager.setWorksheet([]);
    this.workbookManager.setCurrentSheetId(result.sheetId);
    return result;
  }
  deleteSheet(sheetId?: string): void {
    const id = sheetId || this.getCurrentSheetId();
    const info = this.getSheetInfo(id);
    if (!info) return;
    if (!info.isHide && this.getSheetList().filter((sheet) => !sheet.isHide).length < 2) {
      this.workbookManager.deleteSheet(id);
      return;
    }
    const currentSheetId = this.getCurrentSheetId();
    const newSheetId = this.getNextSheetId(sheetId);
    if (!newSheetId) {
      return;
    }
    this.deleteAll(sheetId, true);
    this.workbookManager.deleteSheet(sheetId);
    this.workbookManager.setCurrentSheetId(id === currentSheetId ? newSheetId : currentSheetId);
  }
  updateSheetInfo(data: Partial<WorksheetType>, sheetId?: string): void {
    this.workbookManager.updateSheetInfo(data, sheetId);
  }
  hideSheet(sheetId?: string): void {
    const newSheetId = this.getNextSheetId(sheetId);
    if (!newSheetId) {
      return;
    }
    this.workbookManager.hideSheet(sheetId);
    this.workbookManager.setCurrentSheetId(newSheetId);
  }
  unhideSheet(sheetId: string): void {
    if (!sheetId) {
      return;
    }
    this.workbookManager.unhideSheet(sheetId);
    this.workbookManager.setCurrentSheetId(sheetId);
  }
  renameSheet(sheetName: string, sheetId?: string): void {
    this.workbookManager.renameSheet(sheetName, sheetId);
  }
  getSheetInfo(sheetId?: string): WorksheetType | undefined {
    return this.workbookManager.getSheetInfo(sheetId);
  }
  setCurrentSheetId(sheetId: string): void {
    this.workbookManager.setCurrentSheetId(sheetId);
  }
  getCurrentSheetId(): string {
    return this.workbookManager.getCurrentSheetId();
  }
  fromJSON = (json: ModelJSON): void => {
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('Invalid ModelJSON: must be a non-null object');
    }
    // VBA parts ride along with an imported workbook but stay out of the shared document.
    this.setVbaProject(normalizeVbaProject(json.vbaProject));
    // SmartArt sources ride along the same way: captured for export, never shared.
    this.setSmartArt(normalizeSmartArt(json.smartArt));
    try {
      this.doc.transact(() => {
        this.workbookManager.fromJSON(json);
        this.rangeMapManager.fromJSON(json);
        this.drawingsManager.fromJSON(json);
        this.definedNameManager.fromJSON(json);
        this.worksheetManager.fromJSON(json);
        this.mergeCellManager.fromJSON(json);
        this.rowManager.fromJSON(json);
        this.colManager.fromJSON(json);
        this.filterManager.fromJSON(json);
        this.tableManager.fromJSON(json);
        this.pivotTableManager.fromJSON(json);
        this.cellStylesManager.fromJSON(json);
        this.conditionalFormatManager.fromJSON(json);
        this.scrollManager.fromJSON(json);
      }, SYNC_FLAG.SKIP_UNDO_REDO);
    } catch (error) {
      // 把内部 crash（TypeError/RangeError）包装成普通 Error，让调用者知道 JSON 有问题
      if (error instanceof TypeError || error instanceof RangeError) {
        throw new Error(`Invalid ModelJSON structure: ${error.message}`);
      }
      throw error;
    }
  };
  toJSON = (): ModelJSON => {
    return {
      ...this.getRoot().toJSON(),
      rangeMap: this.rangeMapManager.toJSON(),
      scroll: this.scrollManager.toJSON(),
    };
  };

  deleteCell(range: IRange) {
    this.worksheetManager.deleteCell(range);
  }

  setCell(value: ResultType[][], style: Array<Array<Partial<StyleType>>>, range: IRange) {
    this.worksheetManager.setCell(value, style, range);
    this.tableManager.expandFromWrite(range);
  }
  setCellValue(value: ResultType, range: IRange) {
    this.worksheetManager.setCellValue(value, range);
    this.tableManager.expandFromWrite(range);
  }

  updateCellStyle(style: Partial<StyleType>, range: IRange): void {
    return this.worksheetManager.updateCellStyle(style, range);
  }
  getNamedStyles(): NamedStyle[] {
    return this.cellStylesManager.getNamedStyles();
  }
  setNamedStyle(style: NamedStyle): void {
    this.cellStylesManager.setNamedStyle(style);
  }
  applyNamedStyle(name: string, range: IRange): boolean {
    return this.cellStylesManager.applyNamedStyle(name, range);
  }
  getWorkbookTheme(): WorkbookTheme {
    return this.cellStylesManager.getWorkbookTheme();
  }
  setWorkbookTheme(theme: WorkbookTheme): void {
    this.cellStylesManager.setWorkbookTheme(theme);
  }
  getCell = (range: IRange) => {
    return this.worksheetManager.getCell(range);
  };
  getWorksheet(sheetId?: string) {
    return this.worksheetManager.getWorksheet(sheetId);
  }
  setWorksheet(data: WorksheetData): void {
    this.worksheetManager.setWorksheet(data);
  }
  addCol(colIndex: number, count: number, isRight = false): void {
    if (count <= 0) {
      return;
    }
    const sheetInfo = this.getSheetInfo();
    if (!sheetInfo) {
      return;
    }
    if (sheetInfo.colCount >= XLSX_MAX_COL_COUNT) {
      return;
    }
    if (
      !Number.isInteger(count) ||
      !Number.isInteger(colIndex) ||
      colIndex < 0 ||
      colIndex >= sheetInfo.colCount
    ) {
      throw new RangeError('Invalid column insertion');
    }
    count = Math.min(count, XLSX_MAX_COL_COUNT - sheetInfo.colCount);
    this.worksheetManager.addCol(colIndex, count, isRight);
  }
  deleteCol(colIndex: number, count: number): void {
    if (count <= 0) {
      return;
    }
    const sheetInfo = this.getSheetInfo();
    if (!sheetInfo) {
      return;
    }
    if (
      !Number.isInteger(count) ||
      !Number.isInteger(colIndex) ||
      colIndex < 0 ||
      colIndex >= sheetInfo.colCount
    ) {
      throw new RangeError('Invalid column deletion');
    }
    count = Math.min(count, sheetInfo.colCount - colIndex, sheetInfo.colCount - 1);
    this.worksheetManager.deleteCol(colIndex, count);
  }

  hideCol(colIndex: number, count: number): void {
    this.colManager.hideCol(colIndex, count);
  }
  getCol(col: number, sheetId?: string): CustomItem {
    return this.colManager.getCol(col, sheetId);
  }
  getColItem(col: number, sheetId?: string): CustomItem {
    return this.colManager.getCol(col, sheetId);
  }
  setColItem(col: number, item: Partial<CustomItem>, sheetId?: string): void {
    this.colManager.setColItem(col, item, sheetId);
  }
  setColWidth(col: number, width: number, sheetId?: string): void {
    this.colManager.setColWidth(col, width, sheetId);
  }

  addRow(rowIndex: number, count: number, isAbove = false): void {
    if (count <= 0) {
      return;
    }
    const sheetInfo = this.getSheetInfo();
    if (!sheetInfo) {
      return;
    }
    if (sheetInfo.rowCount >= XLSX_MAX_ROW_COUNT) {
      return;
    }
    if (
      !Number.isInteger(count) ||
      !Number.isInteger(rowIndex) ||
      rowIndex < 0 ||
      rowIndex >= sheetInfo.rowCount
    ) {
      throw new RangeError('Invalid row insertion');
    }
    count = Math.min(count, XLSX_MAX_ROW_COUNT - sheetInfo.rowCount);
    this.worksheetManager.addRow(rowIndex, count, isAbove);
  }
  deleteRow(rowIndex: number, count: number): void {
    if (count <= 0) {
      return;
    }
    const sheetInfo = this.getSheetInfo();
    if (!sheetInfo) {
      return;
    }
    if (
      !Number.isInteger(count) ||
      !Number.isInteger(rowIndex) ||
      rowIndex < 0 ||
      rowIndex >= sheetInfo.rowCount
    ) {
      throw new RangeError('Invalid row deletion');
    }
    count = Math.min(count, sheetInfo.rowCount - rowIndex, sheetInfo.rowCount - 1);
    this.worksheetManager.deleteRow(rowIndex, count);
  }

  hideRow(rowIndex: number, count: number): void {
    this.rowManager.hideRow(rowIndex, count);
  }
  unhideRow(rowIndex: number, count: number): void {
    this.rowManager.unhideRow(rowIndex, count);
  }
  unhideCol(colIndex: number, count: number): void {
    this.colManager.unhideCol(colIndex, count);
  }
  getRow(row: number, sheetId?: string): CustomItem {
    const result = this.rowManager.getRow(row, sheetId);
    return {
      ...result,
      isHide:
        result.isHide || this.filterManager.isRowFiltered(row, sheetId || this.getCurrentSheetId()),
    };
  }
  getRowItem(row: number, sheetId?: string): CustomItem {
    return this.rowManager.getRow(row, sheetId);
  }
  setRowItem(row: number, item: Partial<CustomItem>, sheetId?: string): void {
    this.rowManager.setRowItem(row, item, sheetId);
  }
  setRowHeight(row: number, height: number, sheetId?: string): void {
    this.rowManager.setRowHeight(row, height, sheetId);
  }
  canRedo(): boolean {
    return this.undoManager.canRedo();
  }
  canUndo(): boolean {
    return this.undoManager.canUndo();
  }
  undo(): void {
    this.flushScope();
    this.undoManager.undo();
  }
  redo(): void {
    this.flushScope();
    this.undoManager.redo();
  }

  pasteRange(fromRange: IRange, isCut: boolean, mode?: PasteMode, options?: PasteOptions): IRange {
    const result = this.worksheetManager.pasteRange(fromRange, isCut, mode, options);
    this.tableManager.expandFromWrite(result);
    return result;
  }
  applyClipboardSnapshot(placed: PlacedSnapshot): void {
    this.worksheetManager.applyClipboardSnapshot(placed);
  }
  sortRange(range: IRange, keys: SortKey[]): void {
    this.worksheetManager.sortRange(range, keys);
  }
  getConditionalFormats(sheetId?: string): ConditionalFormatRule[] {
    return this.conditionalFormatManager.getConditionalFormats(sheetId);
  }
  setConditionalFormat(rule: ConditionalFormatRule): void {
    this.conditionalFormatManager.setConditionalFormat(rule);
  }
  deleteConditionalFormat(id: string): void {
    this.conditionalFormatManager.deleteConditionalFormat(id);
  }
  moveSheet(sheetId: string, beforeSheetId?: string): void {
    this.workbookManager.moveSheet(sheetId, beforeSheetId);
  }
  findCells(options: FindOptions): IRange[] {
    return this.worksheetManager.findCells(options);
  }
  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number {
    return this.worksheetManager.replaceCells(options, ranges);
  }
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void {
    this.worksheetManager.fillSeries(range, direction, options);
    this.tableManager.expandFromWrite(range);
  }
  flashFill(range: IRange): number {
    const result = this.worksheetManager.flashFill(range);
    if (result > 0) this.tableManager.expandFromWrite(range);
    return result;
  }
  removeDuplicates(range: IRange, cols: number[]): number {
    return this.worksheetManager.removeDuplicates(range, cols);
  }
  autoFill(source: IRange, target: IRange): void {
    this.worksheetManager.autoFill(source, target);
    this.tableManager.expandFromWrite(target);
  }
  updateCellMeta(meta: CellMeta, range: IRange): void {
    this.worksheetManager.updateCellMeta(meta, range);
  }
  deleteAll(sheetId?: string, preserveDefinedNames = false): void {
    this.rowManager.deleteAll(sheetId);
    this.colManager.deleteAll(sheetId);
    this.worksheetManager.deleteAll(sheetId);
    this.mergeCellManager.deleteAll(sheetId);
    this.drawingsManager.deleteAll(sheetId);
    if (!preserveDefinedNames) this.definedNameManager.deleteAll(sheetId);
    this.filterManager.deleteAll(sheetId);
    this.tableManager.deleteAll(sheetId);
    this.conditionalFormatManager.deleteAll(sheetId);
  }
  createTable(range: IRange, options?: Partial<CreateTableOptions>): TableItem | undefined {
    return this.tableManager.createTable(range, options);
  }
  getTables(sheetId?: string): TableItem[] {
    return this.tableManager.getTables(sheetId);
  }
  getTableFilter(id: string): AutoFilterItem | undefined {
    return this.tableManager.getTableFilter(id);
  }
  updateTableFilter(id: string, value: Partial<AutoFilterItem>): boolean {
    return this.tableManager.updateTableFilter(id, value);
  }
  updateTable(id: string, value: Partial<Omit<TableItem, 'id'>>): void {
    this.tableManager.updateTable(id, value);
  }
  setTableTotalRow(id: string, enabled: boolean): boolean {
    return this.tableManager.setTableTotalRow(id, enabled);
  }
  setTableTotalFunction(
    id: string,
    columnIndex: number,
    totalFunction: TableTotalFunction | undefined,
  ): boolean {
    return this.tableManager.setTableTotalFunction(id, columnIndex, totalFunction);
  }
  deleteTable(id: string): void {
    this.tableManager.deleteTable(id);
  }
  createPivotTable(
    source: IRange,
    target: IRange,
    options: Omit<PivotTableItem, 'id' | 'source' | 'target'>,
  ): PivotTableItem | undefined {
    return this.pivotTableManager.createPivotTable(source, target, options);
  }
  getPivotTables(sheetId?: string): PivotTableItem[] {
    return this.pivotTableManager.getPivotTables(sheetId);
  }
  getPivotTable(id: string): PivotTableItem | undefined {
    return this.pivotTableManager.getPivotTable(id);
  }
  updatePivotTable(id: string, value: Partial<Omit<PivotTableItem, 'id'>>): void {
    this.pivotTableManager.updatePivotTable(id, value);
  }
  refreshPivotTablesForRange(range: IRange): string[] {
    return this.pivotTableManager.refreshPivotTablesForRange(range);
  }
  refreshPivotTable(id: string): boolean {
    return this.pivotTableManager.refreshPivotTable(id);
  }
  deletePivotTable(id: string): void {
    this.pivotTableManager.deletePivotTable(id);
  }
  getDefineNameList(): DefinedNameItem[] {
    return this.definedNameManager.getDefineNameList();
  }
  getDefineName(range: IRange): string {
    return this.definedNameManager.getDefineName(range);
  }
  setDefineName(range: IRange, name: string) {
    return this.definedNameManager.setDefineName(range, name);
  }
  checkDefineName(name: string): IRange | undefined {
    return this.definedNameManager.checkDefineName(name);
  }

  getDrawingList(sheetId?: string): DrawingElement[] {
    return this.drawingsManager.getDrawingList(sheetId);
  }
  addDrawing(...list: DrawingElement[]) {
    for (const item of list) {
      this.drawingsManager.addDrawing(item);
    }
  }
  updateDrawing(uuid: string, value: Partial<DrawingElement>) {
    this.drawingsManager.updateDrawing(uuid, value);
  }
  deleteDrawing(uuid: string) {
    this.drawingsManager.deleteDrawing(uuid);
  }
  getMergeCellList(sheetId?: string) {
    return this.mergeCellManager.getMergeCellList(sheetId);
  }
  addMergeCell(range: IRange, type = EMergeCellType.MERGE_CENTER) {
    if (!this.validateRange(range) || range.rowCount === 0 || range.colCount === 0) return;
    if (range.colCount === 1 && range.rowCount === 1) {
      return;
    }
    range.sheetId = range.sheetId || this.getCurrentSheetId();
    if (this.mergeCellManager.addMergeCell(range)) {
      this.worksheetManager.addMergeCell(range, type);
    }
  }
  deleteMergeCell(range: IRange): void {
    this.mergeCellManager.deleteMergeCell(range);
  }
  validateRange(range: IRange) {
    return this.rangeMapManager.validateRange(range);
  }
  validateDrawing(data: DrawingElement) {
    return this.drawingsManager.validateDrawing(data);
  }
  validateDefinedName(name: string) {
    return this.definedNameManager.validateDefinedName(name);
  }

  getFilter(sheetId?: string) {
    return this.filterManager.getFilter(sheetId);
  }
  addFilter(range: IRange): void {
    this.filterManager.addFilter(range);
  }
  deleteFilter(sheetId?: string): void {
    this.filterManager.deleteFilter(sheetId);
  }
  updateFilter(sheetId: string, value: Partial<AutoFilterItem>) {
    this.filterManager.updateFilter(sheetId, value);
  }

  getScroll(sheetId?: string) {
    return this.scrollManager.getScroll(sheetId);
  }
  setScroll(value: ModelScroll, sheetId?: string) {
    return this.scrollManager.setScroll(value, sheetId);
  }

  private getNextSheetId(sheetId?: string) {
    const id = sheetId || this.getCurrentSheetId();
    const list = this.getSheetList();
    const index = list.findIndex((item) => item.sheetId === id);
    if (index < 0) {
      return '';
    }
    const isLast = index === list.length - 1;
    let lastIndex = isLast ? (index - 1 + list.length) % list.length : (index + 1) % list.length;
    while (lastIndex !== index) {
      if (list[lastIndex].isHide) {
        lastIndex = isLast
          ? (lastIndex - 1 + list.length) % list.length
          : (lastIndex + 1) % list.length;
      } else {
        break;
      }
    }
    return list[lastIndex].sheetId;
  }
}
