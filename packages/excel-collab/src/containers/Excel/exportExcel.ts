import type { NewFile } from 'excelize-wasm';
import { unzipSync, zipSync } from 'fflate';
import type { IController, ModelCellType } from '../../types';
import {
  saveAs,
  convertWorksheetKey,
  widthOrHeightKeyToData,
  convertToReference,
  intToColumnName,
  FORMULA_PREFIX,
  CSV_SPLITTER,
} from '../../util';
import { numberFormat } from '../../formula/numberFormat';
import { loadExcelize, checkExcelize } from './excelize';
import { toExcelizeStyle } from './excelizeStyle';
import {
  parseInlineListSource,
  getCommentItems,
  getFilterCriteria,
  extractImageType,
  parseReference,
} from '../../util';
import { injectAutoFilters, injectProtectionPasswords } from './sheetXml';
import type { ChartType as ModelChartType, ConditionalFormatRule } from '../../types';

export const EXPORT_FORMATS = {
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    workbookContentType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  },
  xlsm: {
    mime: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    workbookContentType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
  },
  xlam: {
    mime: 'application/vnd.ms-excel.addin.macroEnabled.12',
    workbookContentType: 'application/vnd.ms-excel.addin.macroEnabled.main+xml',
  },
  xltm: {
    mime: 'application/vnd.ms-excel.template.macroEnabled.12',
    workbookContentType: 'application/vnd.ms-excel.template.macroEnabled.main+xml',
  },
  xltx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
    workbookContentType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml',
  },
  csv: { mime: 'text/csv;charset=utf-8;' },
};
export type ExportExtension = keyof typeof EXPORT_FORMATS;
export const EXPORT_EXTENSIONS = Object.keys(EXPORT_FORMATS) as ExportExtension[];

type ExcelizeChartType = keyof typeof import('excelize-wasm').ChartType;
const CHART_TYPES: Record<ModelChartType, ExcelizeChartType | undefined> = {
  bar: 'Col',
  line: 'Line',
  pie: 'Pie',
  scatter: 'Scatter',
  radar: 'Radar',
  doughnut: 'Doughnut',
  bubble: 'Bubble',
  polarArea: undefined,
};

const CF_CRITERIA: Record<string, string> = {
  greaterThan: '>',
  lessThan: '<',
  greaterThanOrEqual: '>=',
  lessThanOrEqual: '<=',
  equal: '==',
  notEqual: '!=',
  between: 'between',
  notBetween: 'not between',
};

function conditionalFormatOption(file: NewFile, rule: ConditionalFormatRule) {
  if (rule.type === 'cellValue') {
    const style = toExcelizeStyle(rule.style);
    const format = Object.keys(style).length
      ? checkExcelize(file.NewConditionalStyle(style)).style
      : undefined;
    return {
      Type: 'cell',
      Criteria: CF_CRITERIA[rule.operator],
      Value: rule.value1,
      ...(rule.value2 !== undefined ? { MinValue: rule.value1, MaxValue: rule.value2 } : {}),
      ...(format === undefined ? {} : { Format: format }),
      ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
    };
  }
  if (rule.type === 'colorScale') {
    return rule.midColor
      ? {
          Type: '3_color_scale',
          Criteria: '=',
          MinType: 'min',
          MidType: 'percentile',
          MidValue: '50',
          MaxType: 'max',
          MinColor: rule.minColor,
          MidColor: rule.midColor,
          MaxColor: rule.maxColor,
        }
      : {
          Type: '2_color_scale',
          Criteria: '=',
          MinType: 'min',
          MaxType: 'max',
          MinColor: rule.minColor,
          MaxColor: rule.maxColor,
        };
  }
  return {
    Type: 'data_bar',
    Criteria: '=',
    MinType: 'min',
    MaxType: 'max',
    BarColor: rule.color,
    BarSolid: true,
  };
}

/** `Sheet1!A1` style location for an internal link, with the sheet name validated. */
function internalLocation(target: string, names: Record<string, string>, current: string) {
  const range = parseReference(target, (sheetName) =>
    Object.values(names).some((name) => name.toLowerCase() === sheetName.toLowerCase())
      ? sheetName
      : '',
  );
  if (!range) return undefined;
  const sheet = target.includes('!')
    ? target.slice(0, target.lastIndexOf('!')).replace(/^'|'$/g, '')
    : current;
  const quoted = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
  return `${quoted}!${intToColumnName(range.col)}${range.row + 1}`;
}

export async function convertToWorkbook(controller: IController): Promise<NewFile> {
  const api = await loadExcelize();
  const file = checkExcelize(api.NewFile());
  const model = controller.toJSON();
  const sheets = Object.values(model.workbook).sort((a, b) => a.sort - b.sort);
  if (!sheets.length) throw new Error('A workbook must contain at least one sheet');
  const defaultSheet = file.GetSheetList().list[0];
  const names = Object.fromEntries(sheets.map((sheet) => [sheet.sheetId, sheet.name]));
  // Temporary names avoid collisions with Excelize's initial Sheet1.
  const temporary = new Set(sheets.map((sheet) => sheet.name));
  let staging = '__excelize_initial__';
  while (temporary.has(staging)) staging += '_';
  checkExcelize(file.SetSheetName(defaultSheet, staging));
  for (const sheet of sheets) checkExcelize(file.NewSheet(sheet.name));
  checkExcelize(file.DeleteSheet(staging));
  const styles = new Map<string, number>();
  const bounds = new Map(sheets.map((sheet) => [sheet.sheetId, { row: 0, col: 0 }]));
  const grow = (sheetId: string, row: number, col: number) => {
    const size = bounds.get(sheetId);
    if (size) {
      size.row = Math.max(size.row, row);
      size.col = Math.max(size.col, col);
    }
  };
  for (const [key, cell] of Object.entries(model.worksheets)) {
    const location = convertWorksheetKey(key);
    if (!location || !names[location.sheetId]) continue;
    const { row, col, sheetId } = location;
    const sheet = names[sheetId];
    const axis = `${intToColumnName(col)}${row + 1}`;
    const style = toExcelizeStyle(cell);
    const hasMeta = Boolean(cell.hyperlink || cell.comment || cell.validation);
    if (cell.value === '' && !cell.formula && !Object.keys(style).length && !hasMeta) continue;
    if (cell.value !== '' || cell.formula || !hasMeta) {
      checkExcelize(file.SetCellValue(sheet, axis, cell.value ?? ''));
    }
    if (cell.formula) {
      checkExcelize(
        file.SetCellFormula(
          sheet,
          axis,
          cell.formula.startsWith(FORMULA_PREFIX) ? cell.formula : FORMULA_PREFIX + cell.formula,
        ),
      );
    }
    if (cell.hyperlink) {
      const internal = cell.hyperlink.startsWith('#');
      const location = internal
        ? internalLocation(cell.hyperlink.slice(1), names, sheet)
        : cell.hyperlink;
      if (location) {
        checkExcelize(
          file.SetCellHyperLink(sheet, axis, location, internal ? 'Location' : 'External'),
        );
      }
    }
    const thread = getCommentItems(cell.comment);
    if (thread.length) {
      const [first, ...replies] = thread;
      const text = [first.text, ...replies.map((item) => `${item.author || '?'}: ${item.text}`)]
        .join('\n')
        .slice(0, 32000);
      checkExcelize(file.AddComment(sheet, { Cell: axis, Author: first.author, Text: text }));
    }
    const validation = cell.validation;
    if (validation?.type === 'list' && validation.source.trim()) {
      const inline = parseInlineListSource(validation.source);
      checkExcelize(
        file.AddDataValidation(sheet, {
          Type: 'list',
          Sqref: axis,
          Formula1: inline ? `"${inline.join(',')}"` : validation.source.trim(),
          AllowBlank: true,
          ShowErrorMessage: true,
        }),
      );
    } else if (validation?.type === 'custom' && validation.formula.trim()) {
      checkExcelize(
        file.AddDataValidation(sheet, {
          Type: 'custom',
          Sqref: axis,
          Formula1: validation.formula.trim().replace(/^=/, ''),
          AllowBlank: true,
          ShowErrorMessage: true,
        }),
      );
    } else if (validation && validation.type !== 'list' && validation.type !== 'custom') {
      checkExcelize(
        file.AddDataValidation(sheet, {
          Type: validation.type,
          Sqref: axis,
          Operator: validation.operator,
          Formula1: validation.value1.replace(/^=/, ''),
          ...(validation.value2 ? { Formula2: validation.value2.replace(/^=/, '') } : {}),
          AllowBlank: true,
          ShowErrorMessage: true,
        }),
      );
    }
    if (Object.keys(style).length) {
      const serialized = JSON.stringify(style);
      let id = styles.get(serialized);
      if (id === undefined) {
        id = checkExcelize(file.NewStyle(style)).style;
        styles.set(serialized, id);
      }
      checkExcelize(file.SetCellStyle(sheet, axis, axis, id));
    }
    grow(sheetId, row, col);
  }
  for (const range of Object.values(model.mergeCells)) {
    const name = names[range.sheetId];
    if (!name) continue;
    const endRow = range.row + range.rowCount - 1;
    const endCol = range.col + range.colCount - 1;
    checkExcelize(
      file.MergeCell(
        name,
        `${intToColumnName(range.col)}${range.row + 1}`,
        `${intToColumnName(endCol)}${endRow + 1}`,
      ),
    );
    grow(range.sheetId, endRow, endCol);
  }
  for (const [key, size] of Object.entries(model.customWidth)) {
    const { sheetId, rowOrCol } = widthOrHeightKeyToData(key);
    if (!names[sheetId] || rowOrCol < 0) continue;
    const column = intToColumnName(rowOrCol);
    checkExcelize(file.SetColWidth(names[sheetId], column, column, size.len / 7));
    checkExcelize(file.SetColVisible(names[sheetId], column, !size.isHide));
    grow(sheetId, 0, rowOrCol);
  }
  for (const [key, size] of Object.entries(model.customHeight)) {
    const { sheetId, rowOrCol } = widthOrHeightKeyToData(key);
    if (!names[sheetId] || rowOrCol < 0) continue;
    checkExcelize(file.SetRowHeight(names[sheetId], rowOrCol + 1, (size.len * 72) / 96));
    checkExcelize(file.SetRowVisible(names[sheetId], rowOrCol + 1, !size.isHide));
    grow(sheetId, rowOrCol, 0);
  }
  for (const [sheetId, filter] of Object.entries(model.autoFilter)) {
    const name = names[sheetId];
    const sheet = model.workbook[sheetId];
    if (!name || !sheet || !filter?.range) continue;
    const { row, col, rowCount, colCount } = filter.range;
    const size = bounds.get(sheetId)!;
    // Whole-row/column filters extend to the used area of the sheet.
    const endRow = rowCount ? row + rowCount - 1 : Math.max(row, size.row);
    const endCol = colCount ? col + colCount - 1 : Math.max(col, size.col);
    checkExcelize(
      file.AutoFilter(
        name,
        `${intToColumnName(col)}${row + 1}:${intToColumnName(endCol)}${endRow + 1}`,
        [],
      ),
    );
    grow(sheetId, endRow, endCol);
  }
  for (const sheet of sheets) {
    const size = bounds.get(sheet.sheetId)!;
    checkExcelize(
      file.SetSheetDimension(sheet.name, `A1:${intToColumnName(size.col)}${size.row + 1}`),
    );
    if (sheet.tabColor)
      checkExcelize(
        file.SetSheetProps(sheet.name, { TabColorRGB: sheet.tabColor.replace(/^#/, '') }),
      );
    const freezeRow = sheet.freezeRow ?? 0;
    const freezeCol = sheet.freezeCol ?? 0;
    if (freezeRow > 0 || freezeCol > 0) {
      checkExcelize(
        file.SetPanes(sheet.name, {
          Freeze: true,
          XSplit: freezeCol,
          YSplit: freezeRow,
          TopLeftCell: `${intToColumnName(freezeCol)}${freezeRow + 1}`,
          ActivePane:
            freezeRow > 0 && freezeCol > 0
              ? 'bottomRight'
              : freezeRow > 0
                ? 'bottomLeft'
                : 'topRight',
        }),
      );
    }
    if (sheet.isProtected) {
      checkExcelize(
        file.ProtectSheet(sheet.name, { SelectLockedCells: true, SelectUnlockedCells: true }),
      );
    }
  }
  for (const rule of Object.values(model.conditionalFormats ?? {})) {
    const name = names[rule.range.sheetId];
    if (!name) continue;
    const info = model.workbook[rule.range.sheetId];
    const endRow = rule.range.row + (rule.range.rowCount || info.rowCount) - 1;
    const endCol = rule.range.col + (rule.range.colCount || info.colCount) - 1;
    const ref = `${intToColumnName(rule.range.col)}${rule.range.row + 1}:${intToColumnName(endCol)}${endRow + 1}`;
    const option = conditionalFormatOption(file, rule);
    if (option) checkExcelize(file.SetConditionalFormat(name, ref, [option]));
    grow(rule.range.sheetId, endRow, endCol);
  }
  for (const drawing of Object.values(model.drawings ?? {})) {
    const name = names[drawing.sheetId];
    if (!name) continue;
    const cell = `${intToColumnName(drawing.fromCol)}${drawing.fromRow + 1}`;
    const format = {
      OffsetX: Math.round(drawing.marginX),
      OffsetY: Math.round(drawing.marginY),
      ScaleX: drawing.originWidth ? drawing.width / drawing.originWidth : 1,
      ScaleY: drawing.originHeight ? drawing.height / drawing.originHeight : 1,
    };
    if (drawing.type === 'floating-picture' && drawing.imageSrc) {
      const image = extractImageType(drawing.imageSrc);
      if (!image.base64) continue;
      const bytes = Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0));
      checkExcelize(
        file.AddPictureFromBytes(name, cell, {
          Extension: image.ext || '.png',
          File: bytes,
          Format: format,
          InsertType: api.PictureInsertTypePlaceOverCells,
        }),
      );
    } else if (drawing.type === 'chart' && drawing.chartRange) {
      const type = CHART_TYPES[drawing.chartType ?? 'line'];
      if (type === undefined) continue;
      const range = drawing.chartRange;
      const dataSheet = names[range.sheetId] ?? name;
      const quoted = `'${dataSheet.replace(/'/g, "''")}'`;
      const series = Array.from({ length: range.rowCount }, (_, i) => {
        const row = range.row + i + 1;
        const first = intToColumnName(range.col);
        const last = intToColumnName(range.col + range.colCount - 1);
        return {
          Name: `Series${i + 1}`,
          Values: `${quoted}!$${first}$${row}:$${last}$${row}`,
        };
      });
      checkExcelize(
        file.AddChart(name, cell, {
          Type: api[type],
          Series: series,
          Title: { Paragraph: [{ Text: drawing.title }] },
          Dimension: { Width: Math.round(drawing.width), Height: Math.round(drawing.height) },
          Format: { OffsetX: format.OffsetX, OffsetY: format.OffsetY },
        }),
      );
    }
  }
  const activeIndex = sheets.findIndex(
    (sheet) => sheet.sheetId === model.currentSheetId && !sheet.isHide,
  );
  checkExcelize(
    file.SetActiveSheet(
      activeIndex >= 0
        ? activeIndex
        : Math.max(
            0,
            sheets.findIndex((sheet) => !sheet.isHide),
          ),
    ),
  );
  for (const sheet of sheets) checkExcelize(file.SetSheetVisible(sheet.name, !sheet.isHide));
  for (const [name, range] of Object.entries(model.definedNames)) {
    checkExcelize(
      file.SetDefinedName({
        Name: name,
        RefersTo: convertToReference(range, 'absolute', (id) => names[id] ?? ''),
      }),
    );
  }
  return file;
}

export async function convertToXLSXData(controller: IController): Promise<Uint8Array> {
  const file = await convertToWorkbook(controller);
  const { buffer } = checkExcelize(file.WriteToBuffer());
  let data: Uint8Array;
  if (ArrayBuffer.isView(buffer)) {
    data = Uint8Array.from(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
  } else if (buffer instanceof ArrayBuffer) data = new Uint8Array(buffer);
  else throw new TypeError('Excelize returned an unsupported workbook buffer');
  const model = controller.toJSON();
  const withFilters = injectAutoFilters(
    data,
    Object.entries(model.autoFilter ?? {}).flatMap(([sheetId, item]) => {
      const sheetName = model.workbook[sheetId]?.name;
      return sheetName && item ? [{ sheetName, item, criteria: getFilterCriteria(item) }] : [];
    }),
  );
  return injectProtectionPasswords(
    withFilters,
    Object.values(model.workbook).flatMap((sheet) =>
      sheet.isProtected && sheet.protectionHash
        ? [{ sheetName: sheet.name, hash: sheet.protectionHash }]
        : [],
    ),
  );
}

function convertWorkbookContentType(data: Uint8Array, contentType: string): Uint8Array {
  const files = unzipSync(data);
  const contentTypes = files['[Content_Types].xml'];
  if (!contentTypes) throw new Error('Excelize returned an invalid workbook');

  const xml = new TextDecoder().decode(contentTypes);
  let updated = false;
  const updatedXml = xml.replace(/<Override\b[^>]*>(?:<\/Override>)?/g, (tag) => {
    if (!/\bPartName="\/xl\/workbook\.xml"/.test(tag)) return tag;
    updated = true;
    return tag.replace(/\bContentType="[^"]+"/, `ContentType="${contentType}"`);
  });
  if (!updated) throw new Error('Excelize returned a workbook without a content type');

  files['[Content_Types].xml'] = new TextEncoder().encode(updatedXml);
  return zipSync(files);
}

export async function convertToData(controller: IController, format: string): Promise<Uint8Array> {
  if (!Object.hasOwn(EXPORT_FORMATS, format)) {
    throw new Error(`Unsupported export format: ${format}`);
  }
  if (format === 'csv') {
    return new TextEncoder().encode(`\uFEFF${exportToCsv(controller)}`);
  }
  const data = await convertToXLSXData(controller);
  if (format === 'xlsx') return data;
  const contentType = EXPORT_FORMATS[format as Exclude<ExportExtension, 'csv'>].workbookContentType;
  return convertWorkbookContentType(data, contentType);
}

export function exportToCsv(controller: IController): string {
  const sheetId = controller.getCurrentSheetId();
  const sheet = controller.getSheetInfo(sheetId);
  if (!sheet) return '';
  const rows: string[][] = [];
  for (let row = 0; row < sheet.rowCount; row++) {
    const values: string[] = [];
    for (let col = 0; col < sheet.colCount; col++) {
      const cell: ModelCellType | undefined = controller.getCell({
        row,
        col,
        rowCount: 1,
        colCount: 1,
        sheetId,
      });
      const value = numberFormat(cell?.value, cell?.numberFormat);
      const safeValue =
        typeof cell?.value === 'string' && /^[\t\r\n ]*[=+\-@]/.test(value) ? `'${value}` : value;
      values.push(safeValue);
    }
    while (values.length && values.at(-1) === '') values.pop();
    rows.push(values);
  }
  while (rows.length && rows.at(-1)!.length === 0) rows.pop();
  return rows
    .map((row) =>
      row
        .map((value) =>
          /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value,
        )
        .join(CSV_SPLITTER),
    )
    .join('\r\n');
}

export async function exportExcel(
  fileName: string,
  controller: IController,
  ext: ExportExtension,
): Promise<void> {
  if (!Object.hasOwn(EXPORT_FORMATS, ext)) throw new Error(`Unsupported export format: ${ext}`);
  const data: BlobPart = (await convertToData(controller, ext)).slice().buffer;
  saveAs(new Blob([data], { type: EXPORT_FORMATS[ext].mime }), `${fileName}.${ext}`);
}
