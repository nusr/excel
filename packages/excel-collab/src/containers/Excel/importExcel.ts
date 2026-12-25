import type { NewFile, DataValidation } from 'excelize-wasm';
import type {
  ModelJSON,
  ModelCellType,
  DataValidationItem,
  OutlineGroup,
  PageSetup,
  PivotGroupField,
  TableItem,
  ValidationOperator,
} from '../../types';
import {
  getWorksheetKey,
  getCustomWidthOrHeightKey,
  parseReference,
  convertFileToTextOrBase64,
  intToColumnName,
  FORMULA_PREFIX,
  DEFAULT_ROW_COUNT,
  XLSX_MAX_ROW_COUNT,
  XLSX_MAX_COL_COUNT,
} from '../../util';
import { loadExcelize, checkExcelize, type Excelize } from './excelize';
import { fromExcelizeStyle } from './excelizeStyle';
import {
  readSheetExtras,
  parseAutoFilter,
  parseConditionalFormats,
  parseProtectionPassword,
} from './sheetXml';
import { readPivotTables, type ParsedPivotTable, type PivotFieldGroupingSpec } from './pivotXml';
import { v4 } from 'uuid';
import Papa from 'papaparse';

type ExcelInput = File | Blob | ArrayBuffer | Uint8Array | ArrayLike<number>;

const DEFAULT_COL_COUNT = 200;

export const IMPORT_ACCEPT = '.xlsx,.xlsm,.xlam,.xltm,.xltx,.csv';
const FILTER_DATABASE_NAME = '_xlnm._filterdatabase';

function emptyModel(): ModelJSON {
  return {
    workbook: {},
    mergeCells: {},
    customHeight: {},
    customWidth: {},
    definedNames: {},
    currentSheetId: '',
    drawings: {},
    rangeMap: {},
    worksheets: {},
    autoFilter: {},
    tables: {},
    conditionalFormats: {},
    scroll: {},
  };
}

async function toUint8Array(file: ExcelInput): Promise<Uint8Array> {
  if ('arrayBuffer' in Object(file) && typeof (file as Blob).arrayBuffer === 'function') {
    return new Uint8Array(await (file as Blob).arrayBuffer());
  }
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
        else reject(new TypeError('Expected binary spreadsheet data'));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }
  if (file instanceof ArrayBuffer) return new Uint8Array(file);
  return new Uint8Array(file as ArrayLike<number>);
}

function coordinates(reference: string): { row: number; col: number } {
  const range = parseReference(reference);
  if (!range) throw new Error(`Invalid cell reference: ${reference}`);
  return { row: range.row, col: range.col };
}

function findSplitBoundary(
  position: number,
  count: number,
  sizeAt: (index: number) => number,
): number {
  if (position <= 0) return 0;
  // Snap the OOXML position, measured in twentieths of a point, to the nearest grid boundary.
  let extent = 0;
  let boundary = 0;
  let distance = position;
  for (let index = 0; index < count; index++) {
    extent += sizeAt(index) * 20;
    if (Math.abs(extent - position) < distance) {
      boundary = index + 1;
      distance = Math.abs(extent - position);
    }
    if (extent >= position) break;
  }
  return boundary;
}

function readCell(
  file: NewFile,
  api: Excelize,
  sheet: string,
  axis: string,
  mergedFollower: boolean,
  styleNames: Record<number, string>,
): ModelCellType | undefined {
  const raw = mergedFollower
    ? ''
    : checkExcelize(file.GetCellValue(sheet, axis, { RawCellValue: true })).value;
  const formula = mergedFollower ? '' : checkExcelize(file.GetCellFormula(sheet, axis)).formula;
  const styleId = checkExcelize(file.GetCellStyle(sheet, axis)).style;
  const link = checkExcelize(file.GetCellHyperLink(sheet, axis));
  const hyperlink =
    link.ok && link.location
      ? {
          hyperlink: /^[a-z][a-z0-9+.-]*:/i.test(link.location)
            ? link.location
            : `#${link.location}`,
        }
      : {};
  if (raw === '' && !formula && !styleId && !link.ok) return undefined;
  const type = checkExcelize(file.GetCellType(sheet, axis)).cellType;
  let value: ModelCellType['value'] = raw;
  if (type === api.CellTypeBool) value = raw === '1' || raw.toLowerCase() === 'true';
  else if (
    (type === api.CellTypeNumber ||
      type === api.CellTypeUnset ||
      type === api.CellTypeDate ||
      type === api.CellTypeFormula) &&
    raw !== '' &&
    Number.isFinite(Number(raw))
  ) {
    value = Number(raw);
  }
  return {
    value,
    ...hyperlink,
    ...(styleId ? fromExcelizeStyle(checkExcelize(file.GetStyle(styleId)).style) : {}),
    // The resolved formatting above stays as Excelize read it; `styleName` only re-attaches the
    // named style the cell was written with.
    ...(styleNames[styleId] ? { styleName: styleNames[styleId] } : {}),
    ...(formula
      ? {
          formula: formula.startsWith(FORMULA_PREFIX) ? formula : FORMULA_PREFIX + formula,
        }
      : {}),
  };
}

type SheetExtras = ReturnType<typeof readSheetExtras>;

const VALIDATION_TYPES = new Set(['whole', 'decimal', 'date', 'textLength']);
const VALIDATION_OPERATORS = new Set([
  'between',
  'notBetween',
  'equal',
  'notEqual',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
]);

function toValidationItem(validation: DataValidation): DataValidationItem | undefined {
  const formula1 = validation.Formula1?.trim() ?? '';
  if (validation.Type === 'list') {
    return { type: 'list', source: formula1.replace(/^"(.*)"$/s, '$1') };
  }
  if (validation.Type === 'custom') return { type: 'custom', formula: `=${formula1}` };
  if (VALIDATION_TYPES.has(validation.Type ?? '')) {
    const operator: ValidationOperator = VALIDATION_OPERATORS.has(validation.Operator ?? '')
      ? (validation.Operator as ValidationOperator)
      : 'between';
    return {
      type: validation.Type as 'whole' | 'decimal' | 'date' | 'textLength',
      operator,
      value1: formula1,
      ...(validation.Formula2 ? { value2: validation.Formula2.trim() } : {}),
    };
  }
  return undefined;
}

function restoreOutlineGroups(
  axis: 'row' | 'col',
  sheetId: string,
  levels: number[],
  visibility: boolean[],
  sizes: ModelJSON['customHeight'] | ModelJSON['customWidth'],
) {
  const groups: OutlineGroup[] = [];
  const maxLevel = Math.min(8, Math.max(0, ...levels));
  for (let level = 1; level <= maxLevel; level++) {
    let start = -1;
    const append = (end: number) => {
      if (start < 0) return;
      const collapsed = visibility.slice(start + 1, end + 1).some((visible) => !visible);
      groups.push({
        id: `xlsx-${axis}-${level}-${start}-${end}`,
        start,
        end,
        level,
        collapsed,
      });
      start = -1;
    };
    for (let index = 0; index <= levels.length; index++) {
      if (index < levels.length && levels[index] >= level) {
        if (start < 0) start = index;
      } else {
        append(index - 1);
      }
    }
  }
  for (const group of groups) {
    for (let index = group.start; index <= group.end; index++) {
      const key = getCustomWidthOrHeightKey(sheetId, index);
      const item = sizes[key];
      if (!item) continue;
      item.outlineGroups = [...(item.outlineGroups ?? []), group];
      item.outlineLevel = levels[index];
    }
  }
  for (let index = 0; index < levels.length; index++) {
    const item = sizes[getCustomWidthOrHeightKey(sheetId, index)];
    if (!item?.outlineGroups?.length) continue;
    item.hiddenByOutline = item.outlineGroups.some(
      (group) => group.collapsed && index > group.start && index <= group.end,
    );
    item.manuallyHidden = !visibility[index] && !item.hiddenByOutline;
  }
}

export function convertWorkbookToModel(
  file: NewFile,
  api: Excelize,
  extras?: SheetExtras,
): ModelJSON {
  checkExcelize(file);
  const result = emptyModel();
  const workbookProtection = extras?.workbookProtection();
  if (workbookProtection) result.workbookProtection = workbookProtection;
  const workbookTheme = extras?.workbookTheme();
  if (workbookTheme) result.workbookTheme = workbookTheme;
  const namedStyles = extras?.namedStyles();
  if (namedStyles?.namedStyles.length) {
    result.namedStyles = Object.fromEntries(
      namedStyles.namedStyles.map((style) => [style.name.toLowerCase(), style]),
    );
  }
  const styleNames = namedStyles?.styleNames ?? {};
  const names = file.GetSheetList().list;
  const nameToId = Object.fromEntries(names.map((name, index) => [name, String(index + 1)]));
  names.forEach((name, index) => {
    const sheetId = nameToId[name];
    const rows = checkExcelize(file.GetRows(name, { RawCellValue: true })).result;
    const dimension = checkExcelize(file.GetSheetDimension(name)).dimension;
    const end = coordinates(dimension.split(':').at(-1) || 'A1');
    const props = checkExcelize(file.GetSheetProps(name)).props;
    const layout = extras?.pageLayout(name);
    const headerFooter = extras?.headerFooter(name);
    const pageSetup: PageSetup = {
      ...(layout?.paperSize === undefined ? {} : { paperSize: layout.paperSize }),
      ...(layout?.orientation === 'portrait' || layout?.orientation === 'landscape'
        ? { orientation: layout.orientation }
        : {}),
      ...(layout?.scale === undefined ? {} : { scale: layout.scale }),
      ...(layout?.fitToWidth === undefined ? {} : { fitToWidth: layout.fitToWidth }),
      ...(layout?.fitToHeight === undefined ? {} : { fitToHeight: layout.fitToHeight }),
      ...(extras?.pageMargins(name) ? { margins: extras.pageMargins(name) } : {}),
      ...(headerFooter && Object.keys(headerFooter).length
        ? {
            headerFooter: {
              ...(headerFooter.oddHeader === undefined
                ? {}
                : { oddHeader: headerFooter.oddHeader }),
              ...(headerFooter.oddFooter === undefined
                ? {}
                : { oddFooter: headerFooter.oddFooter }),
              ...(headerFooter.evenHeader === undefined
                ? {}
                : { evenHeader: headerFooter.evenHeader }),
              ...(headerFooter.evenFooter === undefined
                ? {}
                : { evenFooter: headerFooter.evenFooter }),
              ...(headerFooter.firstHeader === undefined
                ? {}
                : { firstHeader: headerFooter.firstHeader }),
              ...(headerFooter.firstFooter === undefined
                ? {}
                : { firstFooter: headerFooter.firstFooter }),
              ...(headerFooter.differentFirst === undefined
                ? {}
                : { differentFirst: headerFooter.differentFirst }),
              ...(headerFooter.differentOddEven === undefined
                ? {}
                : { differentOddEven: headerFooter.differentOddEven }),
            },
          }
        : {}),
    };
    let rowCount = Math.max(DEFAULT_ROW_COUNT, rows.length, end.row + 1);
    let colCount = rows.reduce(
      (count, row) => Math.max(count, row.length),
      Math.max(DEFAULT_COL_COUNT, end.col + 1),
    );
    const merges = checkExcelize(file.GetMergeCells(name, true)).mergeCells;
    const mergedRanges: Array<{
      row: number;
      col: number;
      endRow: number;
      endCol: number;
    }> = [];
    for (const merge of merges) {
      const start = coordinates(merge.GetStartAxis());
      const finish = coordinates(merge.GetEndAxis());
      mergedRanges.push({ ...start, endRow: finish.row, endCol: finish.col });
      result.mergeCells[`${name}!${merge.GetStartAxis()}:${merge.GetEndAxis()}`] = {
        row: start.row,
        col: start.col,
        rowCount: finish.row - start.row + 1,
        colCount: finish.col - start.col + 1,
        sheetId,
      };
      rowCount = Math.max(rowCount, finish.row + 1);
      colCount = Math.max(colCount, finish.col + 1);
    }
    rowCount = Math.min(rowCount, XLSX_MAX_ROW_COUNT);
    colCount = Math.min(colCount, XLSX_MAX_COL_COUNT);
    result.workbook[sheetId] = {
      sheetId,
      name,
      sort: index,
      rowCount,
      colCount,
      isHide: !checkExcelize(file.GetSheetVisible(name)).visible,
      tabColor: props.TabColorRGB ? `#${props.TabColorRGB.slice(-6)}` : undefined,
      ...(Object.keys(pageSetup).length ? { pageSetup } : {}),
    };
    const rowOutlineLevels = Array.from({ length: rowCount }, () => 0);
    const rowVisibility = Array.from({ length: rowCount }, () => true);
    for (let row = 0; row < rowCount; row++) {
      const height = checkExcelize(file.GetRowHeight(name, row + 1)).height;
      const visible = checkExcelize(file.GetRowVisible(name, row + 1)).visible;
      const outlineLevel = Math.max(
        0,
        Math.min(8, checkExcelize(file.GetRowOutlineLevel(name, row + 1)).level),
      );
      rowOutlineLevels[row] = outlineLevel;
      rowVisibility[row] = visible;
      if (height !== (props.DefaultRowHeight || 15) || !visible || outlineLevel > 0) {
        result.customHeight[getCustomWidthOrHeightKey(sheetId, row)] = {
          len: Math.round((height * 96) / 72),
          isHide: !visible,
          ...(outlineLevel > 0 ? { outlineLevel, manuallyHidden: !visible } : {}),
        };
      }
      const usedCols = Math.max(rows[row]?.length ?? 0, row <= end.row ? end.col + 1 : 0);
      for (let col = 0; col < Math.min(usedCols, colCount); col++) {
        const mergedFollower = mergedRanges.some(
          (range) =>
            row >= range.row &&
            row <= range.endRow &&
            col >= range.col &&
            col <= range.endCol &&
            (row !== range.row || col !== range.col),
        );
        const cell = readCell(
          file,
          api,
          name,
          `${intToColumnName(col)}${row + 1}`,
          mergedFollower,
          styleNames,
        );
        if (cell) result.worksheets[getWorksheetKey(sheetId, row, col)] = cell;
      }
    }
    for (const comment of checkExcelize(file.GetComments(name)).comments ?? []) {
      const text = comment.Text || comment.Paragraph?.map((run) => run.Text ?? '').join('') || '';
      if (!comment.Cell || !text) continue;
      const { row, col } = coordinates(comment.Cell);
      if (row >= rowCount || col >= colCount) continue;
      const key = getWorksheetKey(sheetId, row, col);
      result.worksheets[key] = {
        ...(result.worksheets[key] ?? { value: '' }),
        comment: text,
      };
    }
    // The wasm binding returns `dataValidations` although its typings say `dataValidation`.
    const validations = checkExcelize(file.GetDataValidations(name)) as {
      dataValidation?: DataValidation[];
      dataValidations?: DataValidation[];
    };
    for (const validation of validations.dataValidations ?? validations.dataValidation ?? []) {
      if (!validation.Sqref || !validation.Formula1) continue;
      const item = toValidationItem(validation);
      if (!item) continue;
      for (const ref of validation.Sqref.split(/\s+/)) {
        const range = parseReference(ref);
        if (!range) continue;
        const endRow = Math.min(range.row + Math.max(1, range.rowCount), rowCount);
        const endCol = Math.min(range.col + Math.max(1, range.colCount), colCount);
        for (let row = range.row; row < endRow; row++) {
          for (let col = range.col; col < endCol; col++) {
            const key = getWorksheetKey(sheetId, row, col);
            result.worksheets[key] = {
              ...(result.worksheets[key] ?? { value: '' }),
              validation: item,
            };
          }
        }
      }
    }
    const panes = checkExcelize(file.GetPanes(name)).panes;
    if (panes?.Freeze) {
      const sheet = result.workbook[sheetId];
      if (panes.YSplit) sheet.freezeRow = Math.min(panes.YSplit, rowCount - 1);
      if (panes.XSplit) sheet.freezeCol = Math.min(panes.XSplit, colCount - 1);
    } else if (panes?.Split) {
      const sheet = result.workbook[sheetId];
      const sheetXml = extras?.sheet(name);
      const hiddenRows = new Set(
        Array.from(sheetXml?.getElementsByTagNameNS('*', 'row') ?? [])
          .filter(
            (row) => row.getAttribute('hidden') === '1' || row.getAttribute('hidden') === 'true',
          )
          .map((row) => Number(row.getAttribute('r')) - 1),
      );
      const hiddenColumns = Array.from(sheetXml?.getElementsByTagNameNS('*', 'col') ?? [])
        .filter(
          (col) => col.getAttribute('hidden') === '1' || col.getAttribute('hidden') === 'true',
        )
        .map((col) => ({
          min: Number(col.getAttribute('min')) - 1,
          max: Number(col.getAttribute('max')) - 1,
        }));
      const splitRow = Math.min(
        findSplitBoundary(panes.YSplit ?? 0, rowCount, (row) => {
          if (hiddenRows.has(row)) return 0;
          return checkExcelize(file.GetRowHeight(name, row + 1)).height;
        }),
        rowCount - 1,
      );
      const splitCol = Math.min(
        findSplitBoundary(panes.XSplit ?? 0, colCount, (col) => {
          if (hiddenColumns.some(({ min, max }) => col >= min && col <= max)) return 0;
          const column = intToColumnName(col);
          return checkExcelize(file.GetColWidth(name, column)).width * 5.25;
        }),
        colCount - 1,
      );
      if (splitRow) sheet.splitRow = splitRow;
      if (splitCol) sheet.splitCol = splitCol;
      const topLeft = panes.TopLeftCell ? coordinates(panes.TopLeftCell) : undefined;
      if (splitRow || splitCol) {
        result.scroll[sheetId] = {
          row: Math.max(splitRow, topLeft?.row ?? splitRow),
          col: Math.max(splitCol, topLeft?.col ?? splitCol),
        };
      }
    }
    const protection = file.GetSheetProtection(name);
    if (!protection.error && protection.opts && Object.keys(protection.opts).length > 0) {
      result.workbook[sheetId].isProtected = true;
    }
    for (const cell of checkExcelize(file.GetPictureCells(name)).cells ?? []) {
      const { row, col } = coordinates(cell);
      for (const picture of checkExcelize(file.GetPictures(name, cell)).pictures ?? []) {
        if (!picture.File?.length) continue;
        const ext = picture.Extension.replace(/^\./, '').toLowerCase() || 'png';
        const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
        const bytes = picture.File;
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        const uuid = v4();
        result.drawings[uuid] = {
          uuid,
          title: picture.Format?.Name || cell,
          type: 'floating-picture',
          sheetId,
          fromRow: row,
          fromCol: col,
          marginX: picture.Format?.OffsetX ?? 0,
          marginY: picture.Format?.OffsetY ?? 0,
          // Pixel sizes are not exposed; the viewer resizes the image once it is decoded.
          width: 0,
          height: 0,
          originWidth: 0,
          originHeight: 0,
          imageSrc: `data:${mime};base64,${btoa(binary)}`,
        };
      }
    }
    for (const drawing of extras?.charts(name, sheetId, nameToId) ?? []) {
      const uuid = v4();
      result.drawings[uuid] = { ...drawing, uuid };
    }
    const shapes = extras?.shapes(name, sheetId) ?? [];
    const shapeIds: string[] = [];
    for (const drawing of shapes) {
      const uuid = v4();
      shapeIds.push(uuid);
      result.drawings[uuid] = { ...drawing, uuid };
    }
    // SmartArt parts stay runtime-only: they ride along with the model JSON so export can write
    // the original diagram back, but `toJSON` never returns them.
    for (const capture of extras?.smartArt(name, sheetId) ?? []) {
      const uuid = shapeIds[capture.placeholderIndex];
      if (!uuid) continue;
      result.smartArt ??= {};
      (result.smartArt[sheetId] ??= []).push({
        uuid,
        frame: capture.frame,
        relationshipIds: capture.relationshipIds,
        parts: capture.parts,
      });
    }
    result.tables ??= {};
    for (const table of checkExcelize(file.GetTables(name)).tables) {
      const reference = table.Range.includes('!') ? table.Range : `${name}!${table.Range}`;
      const range = parseReference(reference, (sheetName) => nameToId[sheetName] || '')?.toIRange();
      if (!range || range.sheetId !== sheetId || range.rowCount < 1 || range.colCount < 1) continue;
      const tableName = table.Name || `Table${Object.keys(result.tables).length + 1}`;
      const tableMetadata = extras?.tables[tableName];
      const columns = Array.from({ length: range.colCount }, (_, index) => {
        const key = getWorksheetKey(sheetId, range.row, range.col + index);
        const value = result.worksheets[key]?.value;
        const name = tableMetadata?.columns[index]?.name;
        const totalFunction = tableMetadata?.columns[index]?.totalFunction;
        return {
          name:
            name || (value === undefined || value === '' ? `Column${index + 1}` : String(value)),
          ...(totalFunction ? { totalFunction } : {}),
        };
      });
      const id = v4();
      const item: TableItem = {
        id,
        name: tableName,
        range,
        style: table.StyleName || 'TableStyleMedium2',
        headerRow: true,
        totalRow: tableMetadata?.totalRow ?? false,
        columns,
        filters: tableMetadata?.filters ?? {},
        showFirstColumn: table.ShowFirstColumn ?? false,
        showLastColumn: table.ShowLastColumn ?? false,
        showRowStripes: table.ShowRowStripes ?? true,
        showColumnStripes: table.ShowColumnStripes ?? false,
      };
      result.tables[id] = item;
    }
    for (const { row, col, sparkline } of extras?.sparklines(name, sheetId, nameToId) ?? []) {
      if (row < 0 || col < 0 || row >= XLSX_MAX_ROW_COUNT || col >= XLSX_MAX_COL_COUNT) continue;
      result.worksheets[getWorksheetKey(sheetId, row, col)] = {
        ...(result.worksheets[getWorksheetKey(sheetId, row, col)] ?? { value: '' }),
        sparkline,
      };
      result.workbook[sheetId].rowCount = Math.max(result.workbook[sheetId].rowCount, row + 1);
      result.workbook[sheetId].colCount = Math.max(result.workbook[sheetId].colCount, col + 1);
    }
    const sheetXml = extras?.sheet(name);
    if (extras && sheetXml) {
      const filter = parseAutoFilter(sheetXml);
      if (filter) {
        const range = parseReference(filter.ref)?.toIRange();
        if (range && (range.rowCount > 1 || range.colCount > 1)) {
          const filters = Object.fromEntries(
            Object.entries(filter.filters).map(([col, value]) => [
              String(range.col + Number(col)),
              value,
            ]),
          );
          result.autoFilter[sheetId] = {
            range: { ...range, sheetId },
            ...(Object.keys(filters).length ? { filters } : {}),
          };
        }
      }
      for (const rule of parseConditionalFormats(sheetXml, extras.dxfs, sheetId)) {
        result.conditionalFormats[rule.id] = rule;
      }
      const hash = parseProtectionPassword(sheetXml);
      if (hash && result.workbook[sheetId].isProtected) {
        result.workbook[sheetId].protectionHash = hash;
      }
    }
    const colOutlineLevels = Array.from({ length: colCount }, () => 0);
    const colVisibility = Array.from({ length: colCount }, () => true);
    for (let col = 0; col < colCount; col++) {
      const column = intToColumnName(col);
      const width = checkExcelize(file.GetColWidth(name, column)).width;
      const visible = checkExcelize(file.GetColVisible(name, column)).visible;
      const outlineLevel = Math.max(
        0,
        Math.min(8, checkExcelize(file.GetColOutlineLevel(name, column)).level),
      );
      colOutlineLevels[col] = outlineLevel;
      colVisibility[col] = visible;
      if (width !== (props.DefaultColWidth || 9.140625) || !visible || outlineLevel > 0) {
        result.customWidth[getCustomWidthOrHeightKey(sheetId, col)] = {
          len: Math.round(width * 7),
          isHide: !visible,
          ...(outlineLevel > 0 ? { outlineLevel, manuallyHidden: !visible } : {}),
        };
      }
    }
    restoreOutlineGroups('row', sheetId, rowOutlineLevels, rowVisibility, result.customHeight);
    restoreOutlineGroups('col', sheetId, colOutlineLevels, colVisibility, result.customWidth);
  });
  const active = checkExcelize(file.GetActiveSheetIndex()).index;
  result.currentSheetId = nameToId[names[active]] ?? nameToId[names[0]] ?? '';
  for (const item of checkExcelize(file.GetDefinedName()).definedNames) {
    if (!item.Name || !item.RefersTo) continue;
    const range = parseReference(item.RefersTo.replace(/^=/, ''), (name) => nameToId[name] || '');
    if (!range) continue;
    // Excel stores each sheet's AutoFilter range as the built-in _FilterDatabase name.
    const builtInName = item.Name.toLowerCase();
    if (builtInName === '_xlnm.print_area' || builtInName === '_xlnm.print_titles') {
      const sheetId = nameToId[item.Scope ?? ''] || range.sheetId;
      const sheet = result.workbook[sheetId];
      if (!sheet) continue;
      const target = range.toIRange();
      const pageSetup = (sheet.pageSetup ??= {});
      if (builtInName === '_xlnm.print_area' && target.rowCount > 0 && target.colCount > 0) {
        pageSetup.printArea = { ...target, sheetId };
      } else if (builtInName === '_xlnm.print_titles' && target.rowCount > 0) {
        pageSetup.repeatRows = {
          start: target.row,
          end: target.row + target.rowCount - 1,
        };
      }
      continue;
    }
    if (builtInName === FILTER_DATABASE_NAME) {
      const filterRange = range.toIRange();
      if (
        filterRange.sheetId &&
        !result.autoFilter[filterRange.sheetId] &&
        (filterRange.rowCount > 1 || filterRange.colCount > 1)
      ) {
        result.autoFilter[filterRange.sheetId] = { range: filterRange };
      }
      continue;
    }
    if (builtInName.startsWith('_xlnm.')) continue;
    result.definedNames[item.Name.toLowerCase()] = range.toIRange();
  }
  return result;
}

function quoteSheetName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/**
 * Turns the pivot parts of the package into `PivotTableItem`s so the model registers them on
 * `fromJSON`. Tables that reference a missing sheet or have no value field are dropped.
 */
function restorePivotTables(model: ModelJSON, parsed: ParsedPivotTable[]): void {
  const sheetIds = new Map(
    Object.values(model.workbook).map((sheet) => [sheet.name, sheet.sheetId] as const),
  );
  const resolve = (name: string) => sheetIds.get(name) ?? '';
  for (const table of parsed) {
    const sourceSheetId = resolve(table.sourceSheetName);
    const targetSheetId = resolve(table.sheetName);
    if (!sourceSheetId || !targetSheetId || table.valueFields.length === 0) continue;
    const source = parseReference(
      `${quoteSheetName(table.sourceSheetName)}!${table.sourceRef}`,
      resolve,
    );
    const target = parseReference(`${quoteSheetName(table.sheetName)}!${table.targetRef}`, resolve);
    if (!source || !target || source.rowCount < 1 || source.colCount < 1) continue;
    const id = v4();
    model.pivotTables ??= {};
    model.pivotTables[id] = {
      id,
      name: table.name,
      source: source.toIRange(),
      target: target.toIRange(),
      headerRow: table.headerRow,
      rowFields: table.rowFields.map((col) => axisField(col, table.groupings ?? [])),
      colFields: table.colFields.map((col) => axisField(col, table.groupings ?? [])),
      valueFields: table.valueFields,
      ...(table.filterFields?.length ? { filterFields: table.filterFields } : {}),
      showGrandTotals: table.showGrandTotals,
      ...(table.sortBy ? { sortBy: table.sortBy } : {}),
      ...(table.layout ? { layout: table.layout } : {}),
      ...(table.calculatedFields?.length ? { calculatedFields: table.calculatedFields } : {}),
      refreshOnCalc: true,
    };
  }
}

function parseLegacyCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === ',' || char === '\r' || char === '\n')) {
      row.push(field);
      field = '';
      if (char !== ',') {
        rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index++;
      }
    } else field += char;
  }
  if (quoted) throw new Error('Unclosed quoted CSV field');
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  let quoted = false;
  let fieldStarted = false;
  let closedQuote = false;
  let newline: '\r\n' | '\r' | '\n' | undefined;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') index++;
        else {
          quoted = false;
          closedQuote = true;
        }
      }
    } else if (char === '"') {
      if (fieldStarted || closedQuote) return parseLegacyCsv(text);
      quoted = true;
      fieldStarted = true;
    } else if (char === ',' || char === '\r' || char === '\n') {
      fieldStarted = false;
      closedQuote = false;
      if (char !== ',') {
        const separator = char === '\r' && text[index + 1] === '\n' ? '\r\n' : char;
        if (separator === '\r\n') index++;
        if (newline && newline !== separator) return parseLegacyCsv(text);
        newline = separator;
      }
    } else {
      if (closedQuote) return parseLegacyCsv(text);
      fieldStarted = true;
    }
  }
  const parsed = Papa.parse<string[]>(text, {
    delimiter: ',',
    ...(newline ? { newline } : {}),
  });
  if (parsed.errors.length) {
    if (parsed.errors.some((error) => error.code === 'MissingQuotes')) {
      throw new Error('Unclosed quoted CSV field');
    }
    throw new Error(`Invalid CSV: ${parsed.errors[0].message}`);
  }
  // The legacy importer does not append an empty record after a final separator
  // or an otherwise empty quoted final record.
  if (/[\r\n]$/.test(text) || (/(?:^|[\r\n])""$/.test(text) && parsed.data.at(-1)?.length === 1)) {
    parsed.data.pop();
  }
  return parsed.data;
}

export function importCsv(text: string): ModelJSON {
  const result = emptyModel();
  const rows = parseCsv(text);
  result.currentSheetId = '1';
  result.workbook['1'] = {
    sheetId: '1',
    name: 'Sheet1',
    isHide: false,
    sort: 0,
    rowCount: Math.max(DEFAULT_ROW_COUNT, rows.length),
    colCount: rows.reduce((count, row) => Math.max(count, row.length), DEFAULT_COL_COUNT),
  };
  rows.forEach((row, r) =>
    row.forEach((raw, c) => {
      if (!raw) return;
      let value: ModelCellType['value'] = raw;
      if (/^(true|false)$/i.test(raw)) value = raw.toLowerCase() === 'true';
      else if (
        /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) &&
        Number.isFinite(Number(raw))
      )
        value = Number(raw);
      result.worksheets[getWorksheetKey('1', r, c)] = { value };
    }),
  );
  return result;
}

/** A pivot axis field, carrying the grouping the cache recorded for that column. */
function axisField(col: number, groupings: PivotFieldGroupingSpec[]): PivotGroupField {
  const grouping = groupings.find((item) => item.col === col)?.grouping;
  return grouping ? { col, grouping } : { col };
}

export async function importExcel(file: ExcelInput): Promise<ModelJSON> {
  if (typeof File !== 'undefined' && file instanceof File) {
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
      return importCsv(await convertFileToTextOrBase64(file, false));
    }
    if (!/\.(xlsx|xlsm|xlam|xltm|xltx)$/i.test(file.name)) {
      throw new Error(`Unsupported spreadsheet format: ${file.name}`);
    }
  }
  const bytes = await toUint8Array(file);
  const api = await loadExcelize();
  let extras: SheetExtras | undefined;
  try {
    extras = readSheetExtras(bytes);
  } catch {
    // Criteria and conditional formats are optional; a damaged package still imports.
    extras = undefined;
  }
  const model = convertWorkbookToModel(checkExcelize(api.OpenReader(bytes)), api, extras);
  restorePivotTables(model, readPivotTables(bytes));
  // Macros stay runtime-only state on the model: the raw parts ride along with the model JSON so
  // export can write them back, but `toJSON` never returns them and nothing here executes them.
  const vbaProject = extras?.vbaProject();
  if (vbaProject) model.vbaProject = vbaProject;
  return model;
}
