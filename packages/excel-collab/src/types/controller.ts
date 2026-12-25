import {
  IBaseModel,
  ScrollValue,
  WorksheetType,
  IEventEmitter,
  ChangeEventType,
  ModelEventEmitterType,
  IModel,
  PasteMode,
  PasteOptions,
  SortOrder,
  FindOptions,
  ReplaceOptions,
  CellMeta,
  ConditionalFormatRule,
  SplitPane,
  SortKey,
  SeriesDirection,
  SeriesOptions,
  TextToColumnsOptions,
  MentionNotification,
  CustomItem,
} from './model';
import type { ResultType } from './parser';
import { CanvasOverlayPosition, IHooks, DocumentItem } from './components';
import { IRange } from './range';
import { IWindowSize, IPosition } from './event';

export type ControllerEventEmitterType = {
  renderChange: {
    changeSet: Set<ChangeEventType>;
  };
  rangeChange: IRange;
  toastMessage: ModelEventEmitterType['toastMessage'];
  mention: MentionNotification;
};

/**
 * Interface representing a controller with various methods for managing and interacting with a spreadsheet.
 */
export interface IController extends IBaseModel, IEventEmitter<ControllerEventEmitterType> {
  destroy(): void;
  readonly model: IModel;
  /**
   * Retrieves the hooks associated with the controller.
   * @returns {IHooks} The hooks.
   */
  getHooks(): IHooks;

  /**
   * Emits a change event.
   */
  emitChange(): void;

  /**
   * Sets the next active cell based on the given direction.
   * @param direction - The direction to move the active cell ('left', 'right', 'down', 'up').
   */
  setNextActiveCell(direction: 'left' | 'right' | 'down' | 'up'): void;

  /**
   * Gets the size of a cell range.
   * @param range - The range of cells.
   * @returns {IWindowSize} The size of the cell range.
   */
  getCellSize(range: IRange): IWindowSize;

  /**
   * Computes the position of a cell range.
   * @param range - The range of cells.
   * @returns {IPosition} The position of the cell range.
   */
  computeCellPosition(range: IRange): IPosition;

  /**
   * Finds the row or column that contains an offset measured from the start of the sheet.
   * @param axis - Whether to look up a row or a column.
   * @param offset - The distance in pixels from the first row or column.
   * @param sheetId - The ID of the sheet (optional).
   * @returns {number} The index of the row or column, clamped to the sheet.
   */
  getIndexAtOffset(axis: 'row' | 'col', offset: number, sheetId?: string): number;

  groupRows(row: number, count: number, sheetId?: string): string;
  ungroupRows(row: number, count: number, sheetId?: string): boolean;
  groupCols(col: number, count: number, sheetId?: string): string;
  ungroupCols(col: number, count: number, sheetId?: string): boolean;
  toggleOutline(axis: 'row' | 'col', start: number, groupId: string, sheetId?: string): void;
  getOutlineItem(axis: 'row' | 'col', index: number, sheetId?: string): CustomItem;

  /**
   * Pastes content from the clipboard.
   * @param event - The clipboard event (optional).
   * @returns {Promise<void>} A promise that resolves when the paste operation is complete.
   */
  paste(event?: ClipboardEvent): Promise<void>;

  /**
   * Pastes only the values or only the formats of the copied range into the active range.
   * Never removes the source cells, even after a cut.
   */
  /**
   * Pastes the clipboard with a content mode plus optional operation / skip blanks / transpose.
   * The options only apply to ranges copied inside the editor.
   */
  pasteSpecial(mode: PasteMode, options?: PasteOptions): Promise<void>;

  /**
   * Sorts the rows around the active cell by the given column. Uses the filter range when the
   * column is filtered, otherwise the selection or the contiguous data region.
   */
  sortColumn(col: number, order: SortOrder, tableId?: string): void;

  /**
   * Copies a sheet (cells, sizes, merges) right after the source sheet and activates the copy.
   */
  duplicateSheet(sheetId?: string): WorksheetType | undefined;
  /** Copies a sheet to another workbook controller, optionally deleting the source after copy. */
  copySheetTo(target: IController, sheetId?: string, move?: boolean): WorksheetType | undefined;

  /**
   * Moves a sheet in front of another sheet, or to the end when no target is given.
   */
  moveSheet(sheetId: string, beforeSheetId?: string): void;

  /** Finds matching cells; see {@link FindOptions}. */
  findCells(options: FindOptions): IRange[];

  /** Replaces matches in the given cells (or all matches) and returns how many changed. */
  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number;

  /** Fills `target` from `source` as a series (drag of the fill handle, Ctrl+D on steroids). */
  autoFill(source: IRange, target: IRange): void;
  /** Fills the selection from its first row / column with an explicit numeric or date series. */
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void;
  /** Infers a text pattern from examples in a single selected column and fills its blank cells. */
  flashFill(range: IRange): number;
  /** Removes rows of `range` whose `cols` repeat an earlier row; returns how many were removed. */
  removeDuplicates(range: IRange, cols: number[]): number;
  /** Splits the selected single column into adjacent cells; refuses to overwrite existing data. */
  textToColumns(range: IRange, options: TextToColumnsOptions): boolean;

  /** Sets or clears hyperlink / comment / data validation on a range. */
  updateCellMeta(meta: CellMeta, range: IRange): void;

  /** Resolves the options of a cell's list validation, or undefined when it has none. */
  getValidationOptions(range: IRange): string[] | undefined;

  /**
   * Freezes the first `row` rows and `col` columns of a sheet. Zero for both unfreezes.
   */
  setFreeze(row: number, col: number, sheetId?: string): void;

  /** Frozen row/column counts and their pixel size, used by layout and hit testing. */
  getFreeze(sheetId?: string): { row: number; col: number; width: number; height: number };
  /** Sets or clears scrollable split boundaries; unlike freeze panes, all quadrants scroll. */
  setSplit(row: number, col: number, sheetId?: string): void;
  /** Split boundaries and their pixel positions. */
  getSplit(sheetId?: string): { row: number; col: number; width: number; height: number };
  /** Scrolls only the selected split pane. */
  scrollPane(pane: SplitPane, deltaX: number, deltaY: number, sheetId?: string): void;

  /** Moves the cells of `source` so that its top-left lands on `target`. */
  moveRange(source: IRange, target: IRange): void;

  /** Sorts a range by several columns; later keys break ties. */
  sortRangeBy(range: IRange, keys: SortKey[]): void;

  getConditionalFormats(sheetId?: string): ConditionalFormatRule[];
  /** Adds a rule, or replaces the one with the same id. */
  setConditionalFormat(rule: ConditionalFormatRule): void;
  deleteConditionalFormat(id: string): void;

  /** Blocks (or re-allows) edits on a sheet. Not part of the undo history. */
  /**
   * Protects the sheet (optionally with a password) or lifts the protection. Returns false
   * when the password needed to unprotect does not match, or when the sheet carries a modern
   * (SHA) hash, which only `unprotectSheet` can verify.
   */
  protectSheet(isProtected: boolean, password?: string, sheetId?: string): boolean;
  /** Lifts protection after verifying the password against a legacy or modern hash. */
  unprotectSheet(password?: string, sheetId?: string): Promise<boolean>;
  isSheetProtected(sheetId?: string): boolean;
  /** True when every cell in the range is unlocked, or the sheet is not protected. */
  isRangeEditable(range: IRange): boolean;
  hasProtectionPassword(sheetId?: string): boolean;
  /**
   * Protects workbook structure (adding, deleting, hiding, renaming or moving sheets)
   * and optionally the window layout (freeze and split panes). When `options` is
   * omitted only the structure is locked.
   */
  protectWorkbook(
    isProtected: boolean,
    password?: string,
    options?: { lockStructure?: boolean; lockWindows?: boolean },
  ): boolean;
  /** Removes workbook protection (structure and windows) after verifying a legacy or modern hash. */
  unprotectWorkbook(password?: string): Promise<boolean>;
  isWorkbookStructureProtected(): boolean;
  isWorkbookWindowsProtected(): boolean;
  hasWorkbookProtectionPassword(): boolean;

  /** Evaluates a formula in the worker, optionally with one cell's value replaced. */
  evaluateFormula(
    formula: string,
    range: IRange,
    override?: { range: IRange; value: ResultType },
  ): Promise<ResultType>;
  /** Whether a manual entry satisfies the cell's data validation. */
  validateCellInput(range: IRange, value: string): Promise<boolean>;

  /**
   * Registers an externally linked workbook so formulas such as `=[Book2.xlsx]Sheet1!A1` resolve.
   *
   * The workbook is kept as a **read-only value snapshot**: cell values are copied as Excel last
   * saved them and formulas inside it are never recalculated. Names are matched
   * case-insensitively and a leading path is ignored. The snapshot lives only in memory — it is
   * not persisted with the document nor shared with collaborators.
   *
   * @param name - The workbook name, e.g. `Book2.xlsx`.
   * @param data - The XLSX bytes.
   * @returns `false` when the bytes cannot be read as a spreadsheet.
   */
  addExternalWorkbook(name: string, data: ArrayBuffer): Promise<boolean>;
  /** Unregisters an external workbook; references to it resolve to `#REF!` again. */
  removeExternalWorkbook(name: string): void;
  /** Names of the registered external workbooks, in registration order. */
  getExternalWorkbookNames(): string[];

  /** View zoom factor (1 = 100%). Scales row heights, column widths and text; not persisted. */
  getZoom(): number;
  setZoom(zoom: number): void;

  /**
   * Copies content to the clipboard.
   * @param event - The clipboard event (optional).
   * @returns {Promise<void>} A promise that resolves when the copy operation is complete.
   */
  copy(event?: ClipboardEvent): Promise<void>;

  /**
   * Cuts content to the clipboard.
   * @param event - The clipboard event (optional).
   * @returns {Promise<void>} A promise that resolves when the cut operation is complete.
   */
  cut(event?: ClipboardEvent): Promise<void>;

  /**
   * Gets the range of cells to be copied.
   * @returns {IRange | undefined} The range of cells to be copied, or undefined if no range is set.
   */
  getCopyRange(): IRange | undefined;

  /**
   * Sets the range of cells to be copied.
   * @param range - The range of cells to be copied, or undefined to clear the copy range.
   */
  setCopyRange(range: IRange | undefined): void;

  /**
   * Sets the scroll position.
   * @param scroll - The scroll value.
   * @param sheetId - The ID of the sheet (optional).
   */
  setScroll(scroll: ScrollValue, sheetId?: string): void;

  /**
   * Gets the scroll position.
   * @param sheetId - The ID of the sheet (optional).
   * @returns {ScrollValue} The scroll value.
   */
  getScroll(sheetId?: string): ScrollValue;

  /**
   * Sets the UUID of the floating element.
   * @param uuid - The UUID of the floating element.
   */
  setFloatElementUuid(uuid: string): void;

  /**
   * Gets the height of a row.
   * @param row - The row number.
   * @param sheetId - The ID of the sheet (optional).
   * @returns {number} The height of the row.
   */
  getRowHeight(row: number, sheetId?: string): number;

  /**
   * Gets the width of a column.
   * @param col - The column number.
   * @param sheetId - The ID of the sheet (optional).
   * @returns {number} The width of the column.
   */
  getColWidth(col: number, sheetId?: string): number;

  /**
   * Gets the size of the sheet view.
   * @returns {IWindowSize} The size of the sheet view.
   */
  getSheetViewSize(): IWindowSize;

  /**
   * Gets the size of the header.
   * @returns {IWindowSize} The size of the header.
   */
  getHeaderSize(): IWindowSize;

  /**
   * Sets the size of the canvas.
   * @param size - The size of the canvas.
   */
  setCanvasSize(size: CanvasOverlayPosition): void;

  /**
   * Gets the size of the canvas.
   * @returns {CanvasOverlayPosition} The size of the canvas.
   */
  getCanvasSize(): CanvasOverlayPosition;

  /**
   * Adds the first sheet to the workbook.
   * @returns {WorksheetType | undefined} The first sheet, or undefined if it could not be added.
   */
  addFirstSheet(): WorksheetType | undefined;
  /**
   * Sets the read-only status of the collaboration provider.
   * @param readOnly - A boolean indicating the read-only status.
   */
  setReadOnly(readOnly: boolean): void;

  /**
   * Gets the read-only status of the collaboration provider.
   * @returns A boolean indicating the read-only status.
   */
  getReadOnly(): boolean;
}

/**
 * Interface representing a collaboration provider for document handling and synchronization.
 */
export interface ICollaborationProvider {
  /**
   * Uploads a file to the collaboration provider.
   * @param file - The file to be uploaded.
   * @param base64 - The base64 representation of the file.
   * @returns A promise that resolves to a string representing the file path.
   */
  uploadFile(docId: string, file: File, base64: string): Promise<string>;

  /**
   * Downloads a file from the collaboration provider.
   * @param filePath - The path of the file to be downloaded.
   * @returns A promise that resolves to a string representing the file content.
   */
  downloadFile(docId: string, filePath: string): Promise<string>;

  /**
   * Adds a new document to the collaboration provider.
   */
  addDocument(id: string): Promise<void>;

  /**
   * Updates an existing document in the collaboration provider.
   */
  updateDocument(id: string, data: Pick<DocumentItem, 'name' | 'content'>): Promise<void>;

  /**
   * Retrieves a document from the collaboration provider.
   * @returns A promise that resolves to a DocumentItem or undefined if not found.
   */
  getDocument(id: string): Promise<DocumentItem | undefined>;
}
