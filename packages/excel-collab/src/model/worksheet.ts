import {
  ModelJSON,
  ModelCellValue,
  Coordinate,
  IRange,
  IModel,
  IWorksheet,
  ResultType,
  StyleType,
  WorksheetData,
  EMergeCellType,
  ModelCellType,
  EHorizontalAlign,
  RequestFormulas,
  ResponseFormulas,
  IHooks,
  SYNC_FLAG,
  PasteMode,
  PasteOptions,
  FindOptions,
  ReplaceOptions,
  CellMeta,
  SortKey,
  ConditionalFormatRule,
  SeriesDirection,
  SeriesOptions,
  PlacedSnapshot,
} from '../types';
import {
  iterateRange,
  FORMULA_PREFIX,
  convertWorksheetKey,
  isFormula,
  TEXT_FLAG,
  DEFAULT_TEXT_FORMAT_CODE,
  MERGE_CELL_LINE_BREAK,
  convertStringToResultType,
  compareSortValues,
  buildFillSeries,
  buildSeriesValues,
  buildTrendValues,
  applyFlashFillPattern,
  inferFlashFillPattern,
  containRange,
  splitCell,
  buildFindPattern,
  isEmptyCell,
  intToColumnName,
  normalizePasteMode,
  applyPasteOperation,
  VALUE_PASTE_MODES,
} from '../util';
import { isEmpty } from 'es-toolkit/compat';
import { isEqual as deepEqual, omit } from 'es-toolkit';
import { shiftFormulaReferences } from '../formula/bindings';
import { numberFormat } from '../formula/numberFormat';
import { proxy } from 'comlink';
import { v4 } from 'uuid';
import type { CellMap, SharedType } from '../protocol';
import type { Transaction } from 'yjs';

// Shared types whose changes can never alter formula results.
const FORMULA_IRRELEVANT_KEYS = [
  'customHeight',
  'customWidth',
  'drawings',
  'autoFilter',
  'mergeCells',
] as const;

function rootType(type: SharedType): SharedType {
  let current = type;
  while (current._item) current = current._item.parent as SharedType;
  return current;
}

/** The cell a content mode writes, given the (possibly transposed) source and the target. */
function buildPastedCell(
  content: PasteMode,
  source: ModelCellType,
  existingCell: ModelCellType | undefined,
  link: string,
): ModelCellType {
  const existing = splitCell(existingCell);
  const pasted = splitCell(source);
  switch (content) {
    case 'link':
      return { ...existing.style, ...existing.meta, value: '', formula: link };
    case 'comments':
      return { ...(existingCell ?? { value: '' }), comment: source.comment };
    case 'validation':
      return { ...(existingCell ?? { value: '' }), validation: source.validation };
    case 'allExceptBorders':
      return { ...omitBorders(source), ...pickBorders(existing.style) };
    case 'formulas':
    case 'formulasAndNumberFormats':
    case 'valuesAndNumberFormats': {
      const { numberFormat: _target, ...style } = existing.style;
      const numberFormat =
        content === 'formulas' ? existing.style.numberFormat : pasted.style.numberFormat;
      return {
        ...style,
        ...(numberFormat === undefined ? {} : { numberFormat }),
        ...existing.meta,
        ...(content === 'valuesAndNumberFormats'
          ? { value: pasted.content.value }
          : pasted.content),
      };
    }
    case 'values':
      // Formula results are pasted as plain values, so drop the source formula.
      return { ...existing.style, ...existing.meta, value: pasted.content.value };
    case 'formats':
      return { ...pasted.style, ...existing.meta, ...existing.content };
    default:
      return source;
  }
}

const BORDER_KEYS = ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'] as const;

function pickBorders(style: Partial<StyleType>): Partial<StyleType> {
  const result: Partial<StyleType> = {};
  for (const key of BORDER_KEYS) if (style[key] !== undefined) result[key] = style[key];
  return result;
}

function omitBorders(cell: ModelCellType): ModelCellType {
  const result = { ...cell };
  for (const key of BORDER_KEYS) delete result[key];
  return result;
}

/**
 * `rect` minus `hole` as up to four rectangles (above, below, left, right). Returns `[rect]`
 * itself when they do not overlap.
 */
function subtractRect(rect: IRange, hole: IRange): IRange[] {
  const top = Math.max(rect.row, hole.row);
  const bottom = Math.min(rect.row + rect.rowCount, hole.row + hole.rowCount);
  const left = Math.max(rect.col, hole.col);
  const right = Math.min(rect.col + rect.colCount, hole.col + hole.colCount);
  if (bottom <= top || right <= left) return [rect];
  const parts: IRange[] = [];
  const end = rect.row + rect.rowCount;
  const endCol = rect.col + rect.colCount;
  if (top > rect.row) parts.push({ ...rect, rowCount: top - rect.row });
  if (bottom < end) parts.push({ ...rect, row: bottom, rowCount: end - bottom });
  if (left > rect.col) {
    parts.push({ ...rect, row: top, rowCount: bottom - top, colCount: left - rect.col });
  }
  if (right < endCol) {
    parts.push({ ...rect, row: top, rowCount: bottom - top, col: right, colCount: endCol - right });
  }
  return parts;
}

export class Worksheet implements IWorksheet {
  private model: IModel;
  private worker: IHooks['worker'];
  private computation = 0;
  private disposed = false;
  // Bumped whenever a transaction may change formula inputs; formulas are only recomputed
  // when it differs from the version of the last applied computation.
  private formulaInputVersion = 1;
  private computedInput: { version: number; sheetId: string } | undefined;
  private inFlight: Promise<boolean> | undefined;
  private followUp: Promise<boolean> | undefined;
  private readonly trackFormulaInputs = (transaction: Transaction) => {
    if (transaction.origin === SYNC_FLAG.FORMULA_RESULT) return;
    const root = this.model.getRoot();
    const irrelevant = new Set<SharedType>(FORMULA_IRRELEVANT_KEYS.map((key) => root.get(key)));
    const known = new Set<SharedType>([
      root.get('workbook'),
      root.get('worksheets'),
      root.get('definedNames'),
      root.get('tables'),
      root.anchors,
      root.formulas,
    ]);
    for (const [type, keys] of transaction.changed) {
      const top = rootType(type);
      if (irrelevant.has(top)) continue;
      // Remaining root maps are per-cell maps (or metadata): only cell content matters.
      if (top === type && !known.has(type) && !keys.has('content')) continue;
      this.formulaInputVersion++;
      return;
    }
  };
  constructor(model: IModel, worker: IHooks['worker']) {
    this.model = model;
    this.worker = worker;
    model.getRoot().doc.on('afterTransaction', this.trackFormulaInputs);
  }
  destroy() {
    this.disposed = true;
    this.computation++;
    this.model.getRoot().doc.off('afterTransaction', this.trackFormulaInputs);
  }
  /** Marks formula inputs as changed even though the document itself was not touched. */
  invalidateFormulas() {
    this.formulaInputVersion++;
  }

  private get worksheets() {
    return this.model.getRoot().get('worksheets');
  }

  fromJSON(json: ModelJSON): void {
    const data = json.worksheets || {};

    const result: WorksheetData = [];
    for (const [key, cell] of Object.entries(data)) {
      const range = convertWorksheetKey(key);
      if (!range) {
        continue;
      }
      const temp: ModelCellValue = {
        ...range,
        ...cell,
      };
      result.push(temp);
    }
    for (const key of this.worksheets.keys()) this.model.getRoot().deleteCell(key);
    this.worksheets.clear();

    this.setWorksheet(result);
  }
  addMergeCell(range: IRange, type?: EMergeCellType) {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const isMergeContent = type === EMergeCellType.MERGE_CONTENT;
    const dataList: Array<{ value: ModelCellType; row: number; col: number }> = [];
    const info = this.model.getSheetInfo(range.sheetId);
    if (!info) {
      return;
    }
    iterateRange(range, info.rowCount, info.colCount, (row, col) => {
      const cellInfo = this.getCell({
        row,
        col,
        rowCount: 1,
        colCount: 1,
        sheetId,
      });
      if (cellInfo) {
        dataList.push({ value: { ...cellInfo }, row, col });
      }
      return false;
    });
    if (dataList.length === 0) {
      return;
    }
    let list: string[] = [numberFormat(dataList[0].value.value, dataList[0].value?.numberFormat)];
    for (let i = 1; i < dataList.length; i++) {
      const item = dataList[i];
      const key = this.cellKey({ sheetId, row: item.row, col: item.col });
      const oldValue = { ...item.value };
      if (isMergeContent) {
        list.push(numberFormat(oldValue.value, oldValue?.numberFormat));
      }
      this.model.getRoot().deleteCell(key);
    }
    // If it exists formula, only use the first cell data
    if (dataList.some((v) => v.value.formula)) {
      list = [list[0]];
    }
    let realStyle: Partial<StyleType> = omit(dataList[0].value, ['value', 'formula']);
    let value: ResultType = dataList[0].value.value;
    if (type === EMergeCellType.MERGE_CELL || type === EMergeCellType.MERGE_CENTER) {
      realStyle.horizontalAlign = EHorizontalAlign.CENTER;
    } else if (type === EMergeCellType.MERGE_CONTENT) {
      realStyle.isWrapText = true;
    }
    const newRange: IRange = {
      row: range.row,
      col: range.col,
      rowCount: 1,
      colCount: 1,
      sheetId,
    };
    if (isMergeContent) {
      value = list.join(MERGE_CELL_LINE_BREAK);
    }
    if (range.row === dataList[0].row && range.col === dataList[0].col) {
      if (isMergeContent) {
        this.setCellValue(value, newRange);
      }
    } else {
      const key = this.cellKey({ sheetId, row: dataList[0].row, col: dataList[0].col });
      this.model.getRoot().deleteCell(key);
      this.setCellModel(newRange, {
        ...dataList[0].value,
        value,
        ...(isMergeContent && dataList[0].value.formula ? { formula: '' } : {}),
      });
    }
    this.updateCellStyle(realStyle, newRange);
  }
  addRow(rowIndex: number, count: number, isAbove = false): void {
    const order = this.model
      .getRoot()
      .get('workbook')
      .get(this.model.getCurrentSheetId())!
      .get('rows')!;
    order.insert(
      Math.min(order.length, Math.max(0, rowIndex + (isAbove ? 0 : 1))),
      Array.from({ length: count }, () => v4()),
    );
  }
  deleteRow(rowIndex: number, count: number): void {
    const order = this.model
      .getRoot()
      .get('workbook')
      .get(this.model.getCurrentSheetId())!
      .get('rows')!;
    order.delete(rowIndex, Math.min(count, order.length - rowIndex));
  }
  addCol(colIndex: number, count: number, isRight = false): void {
    const order = this.model
      .getRoot()
      .get('workbook')
      .get(this.model.getCurrentSheetId())!
      .get('cols')!;
    order.insert(
      Math.min(order.length, Math.max(0, colIndex + (isRight ? 1 : 0))),
      Array.from({ length: count }, () => v4()),
    );
  }
  deleteCol(colIndex: number, count: number): void {
    const order = this.model
      .getRoot()
      .get('workbook')
      .get(this.model.getCurrentSheetId())!
      .get('cols')!;
    order.delete(colIndex, Math.min(count, order.length - colIndex));
  }
  getWorksheet(sheetId?: string) {
    const id = sheetId || this.model.getCurrentSheetId();
    return this.getWorkData(id);
  }

  private getWorkData(sheetId: string) {
    const result: WorksheetData = [];
    if (!this.worksheets) {
      return result;
    }
    for (const [key, value] of Object.entries(this.model.getRoot().snapshot().worksheets)) {
      const data = convertWorksheetKey(key);
      if (!data) {
        continue;
      }
      if (data.sheetId === sheetId) {
        result.push({ ...data, ...value });
      }
    }
    return result;
  }

  setWorksheet(data: WorksheetData): void {
    const list = this.validateSheetData(data);
    for (const item of list) {
      const { sheetId, row, col, ...rest } = item;
      this.setCellModel({ sheetId: sheetId, row, col }, rest);
    }
  }
  getCell(range: IRange): ModelCellType | undefined {
    const cell = this.getCellModel(range);
    const cellJSON = cell?.toJSON();
    if (cellJSON?.formula || (cellJSON?.value !== '' && cellJSON?.value !== undefined)) {
      return cellJSON;
    }
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const spill = this.model.getRoot().snapshot().worksheets[
      `${sheetId}_${range.row}_${range.col}`
    ];
    if (spill?.spillAnchor) return spill;
    return cellJSON;
  }
  deleteCell(range: IRange) {
    const id = range.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(id);
    if (!info || !this.worksheets) {
      return;
    }
    const keyList: string[] = [];
    iterateRange(range, info.rowCount, info.colCount, (row, col) => {
      const key = this.cellKey({ sheetId: id, row, col });
      keyList.push(key);
      return false;
    });
    for (const key of keyList) {
      this.model.getRoot().deleteCell(key);
    }
  }
  setCell(value: ResultType[][], style: Array<Array<Partial<StyleType>>>, range: IRange) {
    const { row, col } = range;
    const info = this.model.getSheetInfo(range.sheetId);
    if (!info) return;
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
      throw new RangeError('Cell coordinates are outside the worksheet');
    }
    for (let r = 0; r < value.length; r++) {
      if (row + r >= info.rowCount) break;
      for (let c = 0; c < value[r].length; c++) {
        if (col + c >= info.colCount) break;
        const temp: Coordinate = {
          row: row + r,
          col: col + c,
        };
        if (style[r] && style[r][c]) {
          this.updateStyle(style[r][c], {
            ...temp,
            sheetId: range.sheetId,
            rowCount: 1,
            colCount: 1,
          });
        }
        this.setCellValue(value[r][c], { ...range, ...temp });
      }
    }
  }

  setCellValue(value: ResultType, range: IRange) {
    const old = this.getCellModel(range, true)!;
    if (
      typeof value === 'string' &&
      isFormula(value) &&
      old?.get('numberFormat') !== DEFAULT_TEXT_FORMAT_CODE
    ) {
      this.setCellFormula(value, range);
    } else {
      if (old?.get('formula')) {
        this.setCellFormula('', range);
      }
      this.setValue(value, range);
    }
  }

  updateCellStyle(style: Partial<ModelCellType>, range: IRange): void {
    if (isEmpty(style)) {
      return;
    }
    const info = this.model.getSheetInfo(range.sheetId);
    if (!info) {
      return;
    }
    iterateRange(range, info.rowCount, info.colCount, (row, col) => {
      this.updateStyle(style, {
        row,
        col,
        sheetId: range.sheetId,
        rowCount: 1,
        colCount: 1,
      });
      return false;
    });
  }
  pasteRange(
    fromRange: IRange,
    isCut: boolean,
    mode: PasteMode = 'all',
    options: PasteOptions = {},
  ): IRange {
    const id = this.model.getCurrentSheetId();
    const activeCell = this.model.getActiveRange().range;

    const { row, col, rowCount, colCount, sheetId } = fromRange;
    const realSheetId = sheetId || id;
    const sheetInfo = this.model.getSheetInfo(realSheetId);
    const target = this.model.getSheetInfo(activeCell.sheetId);
    if (!sheetInfo || !target || !this.model.validateRange(fromRange)) return activeCell;
    // Legacy single modes are a content mode plus one switch.
    const { content, options: opts } = normalizePasteMode(mode, options);
    const transpose = Boolean(opts.transpose);
    const sourceRows = rowCount || sheetInfo.rowCount;
    const sourceCols = colCount || sheetInfo.colCount;
    const realRange: IRange = {
      ...activeCell,
      rowCount: Math.min(transpose ? sourceCols : sourceRows, target.rowCount - activeCell.row),
      colCount: Math.min(transpose ? sourceRows : sourceCols, target.colCount - activeCell.col),
    };
    const cells: Array<{
      oldPath: string;
      row: number;
      col: number;
      sourceRow: number;
      sourceCol: number;
      value: ModelCellType;
    }> = [];
    iterateRange(
      {
        ...fromRange,
        rowCount: transpose ? realRange.colCount : realRange.rowCount,
        colCount: transpose ? realRange.rowCount : realRange.colCount,
      },
      sheetInfo.rowCount,
      sheetInfo.colCount,
      (r, c) => {
        const oldPath = this.cellKey({ sheetId: realSheetId, row: r, col: c });
        const newValue = this.model.getRoot().cellJSON(oldPath);
        cells.push({
          oldPath,
          row: activeCell.row + (transpose ? c - col : r - row),
          col: activeCell.col + (transpose ? r - row : c - col),
          sourceRow: r,
          sourceCol: c,
          value: newValue ? { ...newValue } : { value: '' },
        });
        return false;
      },
    );
    if (content === 'columnWidths') {
      for (let c = 0; c < realRange.colCount; c++) {
        const width = this.model.getCol(col + c, realSheetId).len;
        this.model.setColWidth(realRange.col + c, width, realRange.sheetId);
      }
      return realRange;
    }
    const plain = content === 'all' && !transpose && !opts.skipBlanks && !opts.operation;
    const sourceRange: IRange = {
      sheetId: realSheetId,
      row,
      col,
      rowCount: sourceRows,
      colCount: sourceCols,
    };
    // "All" and "Formats" replace the target's conditional formats like Excel; "All merging
    // conditional formats" appends instead. Rules are read before any cell is overwritten.
    const replaceRules = content === 'all' || content === 'formats';
    const copiedRules =
      replaceRules || content === 'allMergingConditionalFormats'
        ? this.copyConditionalFormats(sourceRange, realRange, transpose)
        : [];
    if (replaceRules) {
      this.clearConditionalFormats(realRange);
      // A cut takes its rules along.
      if (isCut && plain) this.clearConditionalFormats(sourceRange);
    }
    for (const rule of copiedRules) this.model.setConditionalFormat(rule);
    if (isCut && plain) {
      for (const cell of cells) this.model.getRoot().deleteCell(cell.oldPath);
    }
    // Reference prefix for "paste link": `Sheet!` only when the source is another sheet.
    const sourceName = sheetInfo.name;
    const sheetPrefix =
      realSheetId === realRange.sheetId
        ? ''
        : /^[A-Za-z_][\w.]*$/.test(sourceName)
          ? `${sourceName}!`
          : `'${sourceName.replaceAll("'", "''")}'!`;
    for (const cell of cells) {
      const targetKey = { sheetId: realRange.sheetId, row: cell.row, col: cell.col };
      if (opts.skipBlanks && isEmptyCell(cell.value)) continue;
      let source = cell.value;
      if (transpose && source.formula) {
        // A transposed formula would point at the wrong cells, so keep only its value.
        const { formula: _formula, ...rest } = source;
        source = rest;
      }
      const existingCell = this.getCell({ ...targetKey, rowCount: 1, colCount: 1 });
      const link = `=${sheetPrefix}${intToColumnName(cell.sourceCol)}${cell.sourceRow + 1}`;
      let next = buildPastedCell(content, source, existingCell, link);
      if (opts.operation && VALUE_PASTE_MODES.has(content)) {
        const value = applyPasteOperation(opts.operation, existingCell?.value ?? '', source.value);
        if (value === undefined) continue;
        const { formula: _formula, ...rest } = next;
        next = { ...rest, value };
      }
      this.setCellModel(targetKey, next);
    }
    return realRange;
  }
  applyClipboardSnapshot(placed: PlacedSnapshot): void {
    const { area } = placed;
    const info = this.model.getSheetInfo(area.sheetId);
    if (!info) return;
    if (placed.replaceRules) this.clearConditionalFormats(area);
    for (const rule of placed.rules) this.model.setConditionalFormat(rule);
    const wanted = new Map(placed.meta.map((item) => [`${item.row}:${item.col}`, item.meta]));
    const write = (row: number, col: number, meta: CellMeta | undefined) => {
      const key = { sheetId: area.sheetId, row, col };
      const existing = this.getCell({ ...key, rowCount: 1, colCount: 1 });
      const { content, style, meta: current } = splitCell(existing);
      if (!meta && Object.keys(current).length === 0) return;
      const keep = placed.replaceAllMeta ? {} : current;
      this.setCellModel(key, { ...style, ...keep, ...meta, ...content });
    };
    if (placed.replaceAllMeta) {
      iterateRange(area, info.rowCount, info.colCount, (row, col) => {
        write(row, col, wanted.get(`${row}:${col}`));
        return false;
      });
      return;
    }
    for (const item of placed.meta) write(item.row, item.col, item.meta);
  }
  /** The rules covering the source, clipped and moved onto the pasted area (not yet saved). */
  private copyConditionalFormats(
    source: IRange,
    pasted: IRange,
    transpose: boolean,
  ): ConditionalFormatRule[] {
    const result: ConditionalFormatRule[] = [];
    for (const rule of this.model.getConditionalFormats(source.sheetId)) {
      const r0 = Math.max(rule.range.row, source.row);
      const c0 = Math.max(rule.range.col, source.col);
      const r1 = Math.min(rule.range.row + rule.range.rowCount, source.row + source.rowCount);
      const c1 = Math.min(rule.range.col + rule.range.colCount, source.col + source.colCount);
      if (r1 <= r0 || c1 <= c0) continue;
      const dr = r0 - source.row;
      const dc = c0 - source.col;
      const range = {
        sheetId: pasted.sheetId || this.model.getCurrentSheetId(),
        row: pasted.row + (transpose ? dc : dr),
        col: pasted.col + (transpose ? dr : dc),
        rowCount: transpose ? c1 - c0 : r1 - r0,
        colCount: transpose ? r1 - r0 : c1 - c0,
      };
      range.rowCount = Math.min(range.rowCount, pasted.row + pasted.rowCount - range.row);
      range.colCount = Math.min(range.colCount, pasted.col + pasted.colCount - range.col);
      if (range.rowCount <= 0 || range.colCount <= 0) continue;
      result.push({ ...rule, id: v4(), range });
    }
    return result;
  }
  /** Removes `area` from every rule of its sheet, splitting rules that only partly overlap. */
  private clearConditionalFormats(area: IRange) {
    const sheetId = area.sheetId || this.model.getCurrentSheetId();
    for (const rule of this.model.getConditionalFormats(sheetId)) {
      const parts = subtractRect(rule.range, area);
      if (parts.length === 1 && parts[0] === rule.range) continue;
      this.model.deleteConditionalFormat(rule.id);
      for (const range of parts) {
        this.model.setConditionalFormat({ ...rule, id: v4(), range: { ...range, sheetId } });
      }
    }
  }
  private cellText(cell: ModelCellType, inFormulas: boolean | undefined): string {
    if (inFormulas) return cell.formula || numberFormat(cell.value, cell.numberFormat);
    return numberFormat(cell.value, cell.numberFormat);
  }
  private matches(text: string, options: FindOptions): boolean {
    const pattern = buildFindPattern(options);
    if (pattern) return pattern.test(text);
    const query = options.matchCase ? options.query : options.query.toLowerCase();
    const haystack = options.matchCase ? text : text.toLowerCase();
    return options.wholeCell ? haystack === query : haystack.includes(query);
  }
  private styleMatches(cell: ModelCellType, style: Partial<StyleType> | undefined): boolean {
    if (!style) return true;
    const own = splitCell(cell).style as Record<string, unknown>;
    return Object.entries(style).every(([key, expected]) => deepEqual(own[key], expected));
  }
  findCells(options: FindOptions): IRange[] {
    const byFormat = Boolean(options.style && Object.keys(options.style).length > 0);
    if (!options.query && !byFormat) return [];
    const currentSheetId = this.model.getCurrentSheetId();
    const sheets =
      options.scope === 'workbook'
        ? this.model.getSheetList().filter((sheet) => !sheet.isHide)
        : [this.model.getSheetInfo(currentSheetId)].filter(Boolean);
    const result: IRange[] = [];
    for (const sheet of sheets) {
      if (!sheet) continue;
      const cells = this.getWorkData(sheet.sheetId)
        .filter(
          (cell) =>
            this.styleMatches(cell, options.style) &&
            (!options.query || this.matches(this.cellText(cell, options.inFormulas), options)),
        )
        .sort((a, b) => a.row - b.row || a.col - b.col);
      for (const cell of cells) {
        result.push({
          sheetId: sheet.sheetId,
          row: cell.row,
          col: cell.col,
          rowCount: 1,
          colCount: 1,
        });
      }
    }
    return result;
  }
  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number {
    const restyle =
      options.replacementStyle && Object.keys(options.replacementStyle).length > 0
        ? options.replacementStyle
        : undefined;
    // Without a query only a format replacement can do anything.
    if (!options.query && !(restyle && options.style && Object.keys(options.style).length)) {
      return 0;
    }
    const targets = ranges ?? this.findCells(options);
    let count = 0;
    for (const range of targets) {
      const cell = this.getCell(range);
      if (!cell) continue;
      const text = this.cellText(cell, options.inFormulas);
      if (!this.styleMatches(cell, options.style)) continue;
      if (options.query && !this.matches(text, options)) continue;
      if (!options.query) {
        this.updateCellStyle(restyle!, range);
        count++;
        continue;
      }
      let next: string;
      const pattern = buildFindPattern(options, true);
      if (pattern) {
        // Regex mode keeps `$1` style group references in the replacement.
        next =
          options.mode === 'regex'
            ? text.replace(pattern, options.replacement)
            : text.replace(pattern, () => options.replacement);
      } else if (options.wholeCell) {
        next = options.replacement;
      } else {
        const flags = options.matchCase ? 'g' : 'gi';
        const plain = new RegExp(options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
        next = text.replace(plain, () => options.replacement);
      }
      if (next === text && !restyle) continue;
      if (next !== text) this.setCellValue(next, range);
      if (restyle) this.updateCellStyle(restyle, range);
      count++;
    }
    return count;
  }
  autoFill(source: IRange, target: IRange): void {
    const sheetId = source.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(sheetId);
    if (!info || !containRange(source, target)) return;
    const down = target.row + target.rowCount > source.row + source.rowCount;
    const up = target.row < source.row;
    const right = target.col + target.colCount > source.col + source.colCount;
    const left = target.col < source.col;
    const vertical = down || up;
    if (!vertical && !right && !left) return;
    const resolveSheet = (name: string) =>
      this.model.getSheetList().find((sheet) => sheet.name.toLowerCase() === name.toLowerCase())
        ?.sheetId;
    const read = (row: number, col: number) =>
      this.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    const write = (row: number, col: number, cell: ModelCellType | undefined, from: Coordinate) => {
      if (row >= info.rowCount || col >= info.colCount) return;
      const key = { sheetId, row, col };
      if (!cell) {
        if (this.getCellModel({ ...key, rowCount: 1, colCount: 1 })) {
          this.model.getRoot().deleteCell(this.cellKey(key));
        }
        return;
      }
      const next = { ...cell };
      if (next.formula) {
        next.formula = shiftFormulaReferences(
          next.formula,
          { row: row - from.row, col: col - from.col },
          { sheetId, row: from.row, col: from.col, resolveSheet },
        );
        next.value = '';
      }
      this.setCellModel(key, next);
    };
    const lines = vertical ? source.colCount : source.rowCount;
    for (let line = 0; line < lines; line++) {
      const along = vertical ? source.rowCount : source.colCount;
      const coordinates: Coordinate[] = [];
      for (let i = 0; i < along; i++) {
        coordinates.push(
          vertical
            ? { row: source.row + i, col: source.col + line }
            : { row: source.row + line, col: source.col + i },
        );
      }
      const backward = vertical ? up : left;
      if (backward) coordinates.reverse();
      const cells = coordinates.map((c) => read(c.row, c.col) ?? { value: '' });
      const count = vertical
        ? target.rowCount - source.rowCount
        : target.colCount - source.colCount;
      const series = buildFillSeries(cells, count, backward);
      for (let k = 0; k < count; k++) {
        const item = series[k];
        const step = backward ? -(k + 1) : k + 1;
        const base = coordinates[coordinates.length - 1];
        const row = vertical ? base.row + step : base.row;
        const col = vertical ? base.col : base.col + step;
        const from = coordinates[item.sourceIndex];
        write(row, col, isEmptyCell(item.cell) ? undefined : item.cell, from);
      }
    }
  }
  flashFill(range: IRange): number {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(sheetId);
    if (
      !info ||
      range.row < 0 ||
      range.col < 0 ||
      range.colCount !== 1 ||
      range.rowCount < 3 ||
      range.col >= info.colCount
    ) {
      return 0;
    }

    const endRow = Math.min(range.row + range.rowCount, info.rowCount);
    if (endRow - range.row < 3) return 0;
    const cellAt = (row: number, col: number) =>
      this.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    const textOf = (value: ModelCellType['value'] | undefined): string | undefined => {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value === '' ? undefined : String(value);
      }
      return undefined;
    };
    const blankRows: number[] = [];
    for (let row = range.row; row < endRow; row++) {
      const target = cellAt(row, range.col);
      if (!target?.formula && (target?.value === undefined || target.value === ''))
        blankRows.push(row);
    }
    if (blankRows.length === 0) return 0;

    const candidates: Array<Array<{ row: number; value: string }>> = [];
    for (const sourceCol of [range.col - 1, range.col + 1]) {
      if (sourceCol < 0 || sourceCol >= info.colCount) continue;
      const inputs: string[] = [];
      const outputs: string[] = [];
      const destinationRows: number[] = [];
      const destinationInputs: string[] = [];

      for (let row = range.row; row < endRow; row++) {
        const source = textOf(cellAt(row, sourceCol)?.value);
        if (source === undefined) continue;
        const target = cellAt(row, range.col);
        if (target?.formula) continue;
        const output = textOf(target?.value);
        if (output === undefined) {
          destinationRows.push(row);
          destinationInputs.push(source);
        } else {
          inputs.push(source);
          outputs.push(output);
        }
      }

      const pattern = inferFlashFillPattern(inputs, outputs);
      if (!pattern || destinationRows.length === 0) continue;
      const predictions: Array<{ row: number; value: string }> = [];
      let valid = true;
      for (let index = 0; index < destinationInputs.length; index++) {
        const value = applyFlashFillPattern(destinationInputs[index], pattern);
        if (value === undefined) {
          valid = false;
          break;
        }
        predictions.push({ row: destinationRows[index], value });
      }
      if (valid) candidates.push(predictions);
    }

    if (candidates.length === 0) return 0;
    const uniqueCandidates = new Map(
      candidates.map((candidate) => [JSON.stringify(candidate), candidate]),
    );
    if (uniqueCandidates.size !== 1) return 0;

    const writes = [...uniqueCandidates.values()][0];
    for (const { row, value } of writes) {
      const target = { sheetId, row, col: range.col, rowCount: 1, colCount: 1 };
      const { formula: _formula, ...cell } = cellAt(row, range.col) ?? { value: '' };
      this.setCellModel(target, { ...cell, value });
    }
    return writes.length;
  }
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(sheetId);
    if (!info) return;
    const alongRows = direction === 'rows';
    const lines = alongRows ? range.rowCount : range.colCount;
    const along = Math.min(
      alongRows ? range.colCount : range.rowCount,
      alongRows ? info.colCount - range.col : info.rowCount - range.row,
    );
    if (along < 2) return;
    for (let line = 0; line < lines; line++) {
      const startRow = alongRows ? range.row + line : range.row;
      const startCol = alongRows ? range.col : range.col + line;
      if (startRow >= info.rowCount || startCol >= info.colCount) break;
      const cellAt = (k: number) =>
        this.getCell({
          sheetId,
          row: alongRows ? startRow : startRow + k,
          col: alongRows ? startCol + k : startCol,
          rowCount: 1,
          colCount: 1,
        });
      const first = cellAt(0);
      const start = first?.value;
      if (typeof start !== 'number' || first?.formula) continue;
      if (options.trend && options.type !== 'date') {
        const known: Array<ModelCellType> = [];
        for (let k = 0; k < along; k++) {
          const item = cellAt(k);
          if (!item || typeof item.value !== 'number' || item.formula) break;
          known.push(item);
        }
        const fitted = buildTrendValues(
          known.map((item) => item.value as number),
          along,
          options.type,
        );
        if (fitted) {
          for (let k = 0; k < fitted.length; k++) {
            const row = alongRows ? startRow : startRow + k;
            const col = alongRows ? startCol + k : startCol;
            const base = known[Math.min(k, known.length - 1)];
            this.setCellModel({ sheetId, row, col }, { ...base, value: fitted[k] });
          }
          continue;
        }
      }
      const values = buildSeriesValues(start, along - 1, options);
      for (let k = 0; k < values.length; k++) {
        const row = alongRows ? startRow : startRow + k + 1;
        const col = alongRows ? startCol + k + 1 : startCol;
        this.setCellModel({ sheetId, row, col }, { ...first, value: values[k] });
      }
    }
  }
  updateCellMeta(meta: CellMeta, range: IRange): void {
    this.updateCellStyle(meta as Partial<ModelCellType>, range);
  }
  sortRange(range: IRange, keys: SortKey[]): void {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(sheetId);
    const valid = keys.filter(
      (key) => key.col >= range.col && key.col < range.col + range.colCount,
    );
    if (!info || range.rowCount < 2 || valid.length === 0) {
      return;
    }
    const endRow = Math.min(range.row + range.rowCount, info.rowCount);
    const endCol = Math.min(range.col + range.colCount, info.colCount);
    const rows: Array<{ keys: ResultType[]; cells: Array<ModelCellType | undefined> }> = [];
    for (let r = range.row; r < endRow; r++) {
      const cells: Array<ModelCellType | undefined> = [];
      for (let c = range.col; c < endCol; c++) {
        cells.push(this.getCell({ sheetId, row: r, col: c, rowCount: 1, colCount: 1 }));
      }
      rows.push({ keys: valid.map((key) => cells[key.col - range.col]?.value ?? ''), cells });
    }
    // Array.prototype.sort is stable, so equal keys keep their original order.
    const sorted = rows.slice().sort((a, b) => {
      for (let i = 0; i < valid.length; i++) {
        const result = compareSortValues(a.keys[i], b.keys[i], valid[i].order);
        if (result !== 0) return result;
      }
      return 0;
    });
    if (sorted.every((row, index) => row === rows[index])) return;
    for (let r = range.row; r < endRow; r++) {
      const { cells } = sorted[r - range.row];
      for (let c = range.col; c < endCol; c++) {
        const target = { sheetId, row: r, col: c };
        const cell = cells[c - range.col];
        if (cell) {
          this.setCellModel(target, cell);
        } else if (this.getCellModel({ ...target, rowCount: 1, colCount: 1 })) {
          this.model.getRoot().deleteCell(this.cellKey(target));
        }
      }
    }
  }
  removeDuplicates(range: IRange, cols: number[]): number {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const info = this.model.getSheetInfo(sheetId);
    const keyCols = cols.filter((col) => col >= range.col && col < range.col + range.colCount);
    if (!info || range.rowCount < 2 || keyCols.length === 0) return 0;
    const endRow = Math.min(range.row + range.rowCount, info.rowCount);
    const endCol = Math.min(range.col + range.colCount, info.colCount);
    const read = (row: number, col: number) =>
      this.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    const seen = new Set<string>();
    const kept: Array<Array<ModelCellType | undefined>> = [];
    for (let r = range.row; r < endRow; r++) {
      // Like Excel, compare what is displayed, ignoring case.
      const key = JSON.stringify(
        keyCols.map((col) => {
          const cell = read(r, col);
          return cell ? numberFormat(cell.value, cell.numberFormat).toLowerCase() : '';
        }),
      );
      if (seen.has(key)) continue;
      seen.add(key);
      const cells: Array<ModelCellType | undefined> = [];
      for (let c = range.col; c < endCol; c++) cells.push(read(r, c));
      kept.push(cells);
    }
    const removed = endRow - range.row - kept.length;
    if (removed === 0) return 0;
    for (let r = range.row; r < endRow; r++) {
      const cells = kept[r - range.row];
      for (let c = range.col; c < endCol; c++) {
        const target = { sheetId, row: r, col: c };
        const cell = cells?.[c - range.col];
        if (cell) {
          this.setCellModel(target, cell);
        } else if (this.getCellModel({ ...target, rowCount: 1, colCount: 1 })) {
          this.model.getRoot().deleteCell(this.cellKey(target));
        }
      }
    }
    return removed;
  }
  deleteAll(sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    if (!this.worksheets) {
      return;
    }
    for (const key of this.worksheets.keys()) {
      if (convertWorksheetKey(key)?.sheetId === id) {
        this.model.getRoot().deleteCell(key);
      }
    }
  }
  private updateStyle(style: Partial<ModelCellType>, range: IRange) {
    const cellModel = this.getCellModel(range, true)!;
    const keyList = Object.keys(style) as Array<keyof Partial<StyleType>>;
    for (const k of keyList) {
      const oldValue = cellModel.get(k);
      const newValue = style[k];
      if (deepEqual(oldValue, newValue)) {
        continue;
      }
      cellModel.set(k, newValue);
    }
  }

  private setValue(value: ResultType, range: IRange): void {
    const cellModel = this.getCellModel(range, true)!;
    const oldValue = cellModel?.get('value');
    if (oldValue === value) {
      return;
    }
    const newValue = convertStringToResultType(value ?? '');
    cellModel?.set('value', newValue);
  }
  private setCellFormula(formula: string, range: IRange) {
    const cellModel = this.getCellModel(range, true)!;
    const oldFormula = this.getCell(range)?.formula;
    if (oldFormula === formula) {
      return;
    }
    cellModel?.set('formula', formula);
    this.model.getRoot().bindFormula(this.cellKey(range), formula);
  }
  private validateSheetData(sheetData: WorksheetData) {
    const result: WorksheetData = [];
    const currentSheetId = this.model.getCurrentSheetId();
    for (const cell of sheetData) {
      if (cell.spillAnchor) continue;
      const sheet = this.model.getSheetInfo(cell.sheetId || currentSheetId);
      if (
        isEmpty(cell) ||
        !sheet ||
        !Number.isInteger(cell.row) ||
        !Number.isInteger(cell.col) ||
        cell.row < 0 ||
        cell.col < 0 ||
        cell.row >= sheet.rowCount ||
        cell.col >= sheet.colCount
      ) {
        continue;
      }
      const persistentCell = { ...cell };
      delete persistentCell.spillValues;
      delete persistentCell.spillAnchor;
      const temp: ModelCellValue = {
        ...persistentCell,
        sheetId: cell.sheetId || currentSheetId,
        value: convertStringToResultType(cell.value ?? ''),
      };
      if (cell.formula) {
        if (!cell.formula.startsWith(FORMULA_PREFIX)) {
          temp.formula = FORMULA_PREFIX + cell.formula;
        }
      }
      result.push(temp);
    }
    return result;
  }
  private cellKey(range: Pick<IRange, 'sheetId' | 'row' | 'col'>) {
    if (
      !Number.isInteger(range.row) ||
      !Number.isInteger(range.col) ||
      range.row < 0 ||
      range.col < 0
    ) {
      throw new RangeError('Cell coordinates are outside the worksheet');
    }
    const id = range.sheetId || this.model.getCurrentSheetId();
    const sheet = this.model.getRoot().get('workbook').get(id);
    const rowId = sheet?.get('rows')?.get(range.row);
    const colId = sheet?.get('cols')?.get(range.col);
    if (rowId === undefined || colId === undefined) {
      throw new RangeError('Cell coordinates are outside the worksheet');
    }
    return `${id}_${rowId}_${colId}`;
  }

  private getCellModel(range: IRange, mustBe = false): CellMap | undefined {
    const { row, col, sheetId } = range;
    const id = sheetId || this.model.getCurrentSheetId();
    if (!id) {
      return undefined;
    }
    const sheet = this.model.getSheetInfo(id);
    if (
      !mustBe &&
      (!sheet ||
        !Number.isInteger(row) ||
        !Number.isInteger(col) ||
        row < 0 ||
        col < 0 ||
        row >= sheet.rowCount ||
        col >= sheet.colCount)
    ) {
      return undefined;
    }

    const key = this.cellKey({ sheetId: id, row, col });
    return this.model.getRoot().cell(key, mustBe);
  }
  private setCellModel(range: Omit<IRange, 'colCount' | 'rowCount'>, data: ModelCellType) {
    const { row, col, sheetId } = range;
    const key = this.cellKey({ sheetId, row, col });
    this.model.getRoot().replaceCell(key, data);
    const cellData = this.model.getRoot().cell(key)!;
    return cellData;
  }
  private computeFormulasCallback(result: ResponseFormulas, expected: RequestFormulas) {
    const { list } = result;
    let check = false;
    for (const item of list) {
      const range = convertWorksheetKey(item.key);
      const old = range ? this.getCellModel({ ...range, rowCount: 1, colCount: 1 }) : undefined;
      const input = expected.worksheets[item.key];
      if (
        !old ||
        !input?.formula ||
        this.getCell({ ...range!, rowCount: 1, colCount: 1 })?.formula !== input.formula
      ) {
        continue;
      }
      const oldValue = old.get('value');
      const oldFormula = old.get('formula');
      const oldSpillValues = old.get('spillValues');
      if (oldFormula && item.newValue === TEXT_FLAG && oldFormula !== oldValue) {
        check = true;
        old.set('value', oldFormula);
        old.set('formula', '');
        input.value = oldFormula;
        input.formula = '';
      } else if (oldValue !== item.newValue || !deepEqual(oldSpillValues, item.spillValues)) {
        check = true;
        this.model
          .getRoot()
          .setComputedValue(this.cellKey(range!), item.newValue, item.spillValues);
        input.value = item.newValue;
      }
    }
    return check;
  }
  /**
   * Requests made while the worker is still computing are coalesced into a single follow-up
   * computation against the latest document state.
   */
  computeFormulas(): Promise<boolean> {
    if (!this.inFlight) return this.computeFormulasNow();
    this.followUp ??= this.inFlight
      .catch(() => false)
      .then(() => {
        this.followUp = undefined;
        return this.computeFormulas();
      });
    return this.followUp;
  }
  private async computeFormulasNow(): Promise<boolean> {
    const currentSheetId = this.model.getCurrentSheetId();
    const input = { version: this.formulaInputVersion, sheetId: currentSheetId };
    if (
      this.computedInput?.version === input.version &&
      this.computedInput.sheetId === input.sheetId
    ) {
      return false;
    }
    const version = ++this.computation;
    const sheetData = this.model.getRoot().snapshot().worksheets;
    const formulaCells: RequestFormulas['worksheets'] = {};
    for (const [key, value] of Object.entries(sheetData ?? {})) {
      if (value.formula) formulaCells[key] = { ...value };
    }
    if (isEmpty(formulaCells)) {
      this.computedInput = input;
      return false;
    }
    const definedNames: RequestFormulas['definedNames'] = {};
    for (const item of this.model.getDefineNameList()) {
      definedNames[item.name] = item.range;
    }
    const data: RequestFormulas = {
      worksheets: sheetData,
      definedNames,
      currentSheetId,
      workbook: this.model.getSheetList(),
      tables: this.model.getTables(),
      iteration: this.model.getRoot().get('workbookSettings').get('settings')?.iteration,
    };
    const externalWorkbooks = this.model.getExternalWorkbooks();
    if (Object.keys(externalWorkbooks).length) data.externalWorkbooks = externalWorkbooks;
    const expected: RequestFormulas = { ...data, worksheets: formulaCells };
    let answered = false;
    const run = Promise.resolve(
      this.worker.computeFormulas(
        data,
        proxy((result: ResponseFormulas) => {
          answered = true;
          // Only one computation is ever in flight, so this answer always belongs to it.
          this.inFlight = undefined;
          if (
            this.disposed ||
            version !== this.computation ||
            input.version !== this.formulaInputVersion
          )
            return false;
          const changed = this.model.transaction(
            () => this.computeFormulasCallback(result, expected),
            SYNC_FLAG.FORMULA_RESULT,
          );
          this.computedInput = input;
          return changed;
        }),
      ),
    );
    if (!answered) {
      this.inFlight = run;
      const clear = () => {
        if (this.inFlight === run) this.inFlight = undefined;
      };
      run.then(clear, clear);
    }
    return run;
  }
}
