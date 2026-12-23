import type { NewFile } from 'excelize-wasm';
import { unzipSync, zipSync } from 'fflate';
import Papa from 'papaparse';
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
  resolveWorkbookCellStyle,
  DEFAULT_WORKBOOK_THEME,
} from '../../util';
import {
  injectAutoFilters,
  injectConditionalFormatAttributes,
  injectChartOptions,
  injectMixedChartTypes,
  injectPolarAreaRadarStyle,
  injectSeriesColors,
  injectShapeOptions,
  injectOutlineState,
  injectProtectionPasswords,
  injectWorkbookProtection,
  injectTableTotals,
} from './sheetXml';
import type {
  ChartType as ModelChartType,
  ConditionalFormatRule,
  Sparkline,
  SparklineType,
} from '../../types';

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
  polarArea: 'Radar',
  area: 'Area',
  stackedArea: 'AreaStacked',
  stackedBar: 'ColStacked',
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
  const styleFormat = (style: Partial<import('../../types').StyleType>) => {
    const mapped = toExcelizeStyle(style);
    return Object.keys(mapped).length
      ? checkExcelize(file.NewConditionalStyle(mapped)).style
      : undefined;
  };
  if ('style' in rule) {
    const format = styleFormat(rule.style);
    if (rule.type === 'cellValue') {
      return {
        Type: 'cell',
        Criteria: CF_CRITERIA[rule.operator],
        Value: rule.value1,
        ...(rule.value2 !== undefined ? { MinValue: rule.value1, MaxValue: rule.value2 } : {}),
        ...(format === undefined ? {} : { Format: format }),
        ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
      };
    }
    if (rule.type === 'top10') {
      return {
        Type: rule.bottom ? 'bottom' : 'top',
        Criteria: '=',
        Percent: rule.percent ?? false,
        Value: String(rule.rank),
        ...(format === undefined ? {} : { Format: format }),
        ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
      };
    }
    if (rule.type === 'aboveAverage') {
      return {
        Type: 'average',
        Criteria: '=',
        AboveAverage: !rule.below,
        ...(format === undefined ? {} : { Format: format }),
        ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
      };
    }
    if (rule.type === 'duplicateValues') {
      return {
        Type: rule.unique ? 'unique' : 'duplicate',
        Criteria: '=',
        ...(format === undefined ? {} : { Format: format }),
        ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
      };
    }
    if (rule.type === 'expression') {
      return {
        Type: 'formula',
        Criteria: rule.formula.replace(/^=/, ''),
        ...(format === undefined ? {} : { Format: format }),
        ...(rule.stopIfTrue ? { StopIfTrue: true } : {}),
      };
    }
    return undefined;
  }
  if (rule.type === 'iconSet') {
    return {
      Type: 'icon_set',
      Criteria: '=',
      IconStyle: rule.iconSet,
      ReverseIcons: rule.reverse ?? false,
      IconsOnly: rule.showValue === false,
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
    if (cell.spillAnchor) continue;
    const location = convertWorksheetKey(key);
    if (!location || !names[location.sheetId]) continue;
    const { row, col, sheetId } = location;
    const sheet = names[sheetId];
    const axis = `${intToColumnName(col)}${row + 1}`;
    const style = toExcelizeStyle(
      resolveWorkbookCellStyle(
        cell,
        model.namedStyles ?? {},
        model.workbookTheme ?? DEFAULT_WORKBOOK_THEME,
      ),
    );
    const hasMeta = Boolean(cell.hyperlink || cell.comment || cell.validation || cell.sparkline);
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
    if (size.outlineLevel !== undefined) {
      checkExcelize(
        file.SetColOutlineLevel(names[sheetId], column, Math.min(8, size.outlineLevel)),
      );
    }
    checkExcelize(file.SetColVisible(names[sheetId], column, !size.isHide));
    grow(sheetId, 0, rowOrCol);
  }
  for (const [key, size] of Object.entries(model.customHeight)) {
    const { sheetId, rowOrCol } = widthOrHeightKeyToData(key);
    if (!names[sheetId] || rowOrCol < 0) continue;
    checkExcelize(file.SetRowHeight(names[sheetId], rowOrCol + 1, (size.len * 72) / 96));
    if (size.outlineLevel !== undefined) {
      checkExcelize(
        file.SetRowOutlineLevel(names[sheetId], rowOrCol + 1, Math.min(8, size.outlineLevel)),
      );
    }
    checkExcelize(file.SetRowVisible(names[sheetId], rowOrCol + 1, !size.isHide));
    grow(sheetId, rowOrCol, 0);
  }
  const sparklineGroups = new Map<
    string,
    {
      sheetId: string;
      type: SparklineType;
      color: string;
      markers: boolean;
      locations: string[];
      ranges: string[];
    }
  >();
  for (const [key, cell] of Object.entries(model.worksheets)) {
    const location = convertWorksheetKey(key);
    const sparkline: Sparkline | undefined = cell.sparkline;
    if (!location || !sparkline || !names[location.sheetId]) continue;
    const sourceSheet = names[sparkline.source.sheetId];
    if (!sourceSheet) continue;
    const color = (sparkline.color || '#4472C4').replace(/^#/, '');
    const groupKey = JSON.stringify([
      location.sheetId,
      sparkline.type,
      color,
      Boolean(sparkline.markers),
    ]);
    let group = sparklineGroups.get(groupKey);
    if (!group) {
      group = {
        sheetId: location.sheetId,
        type: sparkline.type,
        color,
        markers: Boolean(sparkline.markers),
        locations: [],
        ranges: [],
      };
      sparklineGroups.set(groupKey, group);
    }
    group.locations.push(
      convertToReference({ ...location, rowCount: 1, colCount: 1 }, 'absolute', () => ''),
    );
    group.ranges.push(convertToReference(sparkline.source, 'absolute', (id) => names[id] ?? ''));
    grow(location.sheetId, location.row, location.col);
    grow(
      sparkline.source.sheetId,
      sparkline.source.row + sparkline.source.rowCount - 1,
      sparkline.source.col + sparkline.source.colCount - 1,
    );
  }
  for (const group of sparklineGroups.values()) {
    const type = group.type === 'winLoss' ? 'win_loss' : group.type;
    checkExcelize(
      file.AddSparkline(names[group.sheetId], {
        Location: group.locations,
        Range: group.ranges,
        Type: type,
        SeriesColor: group.color,
        Markers: group.markers,
      }),
    );
  }
  for (const [sheetId, filter] of Object.entries(model.autoFilter)) {
    const name = names[sheetId];
    const sheet = model.workbook[sheetId];
    if (!name || !sheet || !filter?.range) continue;
    const { row, col, rowCount, colCount } = filter.range;
    const tableOwnsFilter = Object.values(model.tables ?? {}).some(
      (table) =>
        table.range.sheetId === sheetId &&
        table.range.row === row &&
        table.range.col === col &&
        table.range.rowCount === rowCount &&
        table.range.colCount === colCount,
    );
    if (tableOwnsFilter) continue;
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
  for (const table of Object.values(model.tables ?? {})) {
    const name = names[table.range.sheetId];
    if (!name) continue;
    const { row, col, rowCount, colCount } = table.range;
    const endRow = row + rowCount - 1;
    const endCol = col + colCount - 1;
    checkExcelize(
      file.AddTable(name, {
        Range: `${intToColumnName(col)}${row + 1}:${intToColumnName(endCol)}${endRow + 1}`,
        Name: table.name,
        StyleName: table.style,
        ShowFirstColumn: table.showFirstColumn,
        ShowLastColumn: table.showLastColumn,
        ShowRowStripes: table.showRowStripes,
        ShowColumnStripes: table.showColumnStripes,
      }),
    );
    grow(table.range.sheetId, endRow, endCol);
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
    } else {
      const splitRow = sheet.splitRow ?? 0;
      const splitCol = sheet.splitCol ?? 0;
      if (splitRow > 0 || splitCol > 0) {
        const scroll = controller.getScroll(sheet.sheetId);
        const bottomRight = scroll.panes?.bottomRight ?? {
          row: splitRow,
          col: splitCol,
        };
        const rowPosition = Array.from({ length: splitRow }, (_, row) =>
          controller.getRowHeight(row, sheet.sheetId),
        ).reduce((total, height) => total + height, 0);
        const colPosition = Array.from({ length: splitCol }, (_, col) =>
          controller.getColWidth(col, sheet.sheetId),
        ).reduce((total, width) => total + width, 0);
        // OOXML split positions use twentieths of a point; canvas dimensions are 96-DPI pixels.
        checkExcelize(
          file.SetPanes(sheet.name, {
            Split: true,
            XSplit: colPosition * 15,
            YSplit: rowPosition * 15,
            TopLeftCell: `${intToColumnName(Math.max(splitCol, bottomRight.col))}${Math.max(splitRow, bottomRight.row) + 1}`,
            ActivePane:
              splitRow > 0 && splitCol > 0
                ? 'bottomRight'
                : splitRow > 0
                  ? 'bottomLeft'
                  : 'topRight',
          }),
        );
      }
    }
    if (sheet.pageSetup) {
      const { pageSetup } = sheet;
      const layout = {
        ...(pageSetup.paperSize === undefined ? {} : { Size: pageSetup.paperSize }),
        ...(pageSetup.orientation === undefined ? {} : { Orientation: pageSetup.orientation }),
        ...(pageSetup.scale === undefined ? {} : { AdjustTo: pageSetup.scale }),
        ...(pageSetup.fitToWidth === undefined ? {} : { FitToWidth: pageSetup.fitToWidth }),
        ...(pageSetup.fitToHeight === undefined ? {} : { FitToHeight: pageSetup.fitToHeight }),
      };
      if (Object.keys(layout).length) checkExcelize(file.SetPageLayout(sheet.name, layout));
      if (pageSetup.margins)
        checkExcelize(
          file.SetPageMargins(sheet.name, {
            Top: pageSetup.margins.top,
            Bottom: pageSetup.margins.bottom,
            Left: pageSetup.margins.left,
            Right: pageSetup.margins.right,
            Header: pageSetup.margins.header,
            Footer: pageSetup.margins.footer,
          }),
        );
      if (pageSetup.headerFooter)
        checkExcelize(
          file.SetHeaderFooter(sheet.name, {
            ...(pageSetup.headerFooter.oddHeader === undefined
              ? {}
              : { OddHeader: pageSetup.headerFooter.oddHeader }),
            ...(pageSetup.headerFooter.oddFooter === undefined
              ? {}
              : { OddFooter: pageSetup.headerFooter.oddFooter }),
            ...(pageSetup.headerFooter.evenHeader === undefined
              ? {}
              : { EvenHeader: pageSetup.headerFooter.evenHeader }),
            ...(pageSetup.headerFooter.evenFooter === undefined
              ? {}
              : { EvenFooter: pageSetup.headerFooter.evenFooter }),
            ...(pageSetup.headerFooter.firstHeader === undefined
              ? {}
              : { FirstHeader: pageSetup.headerFooter.firstHeader }),
            ...(pageSetup.headerFooter.firstFooter === undefined
              ? {}
              : { FirstFooter: pageSetup.headerFooter.firstFooter }),
            ...(pageSetup.headerFooter.differentFirst === undefined
              ? {}
              : { DifferentFirst: pageSetup.headerFooter.differentFirst }),
            ...(pageSetup.headerFooter.differentOddEven === undefined
              ? {}
              : { DifferentOddEven: pageSetup.headerFooter.differentOddEven }),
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
    if (option) {
      const { error } = file.SetConditionalFormat(name, ref, [option]);
      if (error) throw new Error(`Failed to export ${rule.type} conditional format: ${error}`);
    }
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
    } else if (drawing.type === 'shape') {
      const fillColor = drawing.shapeFillColor?.replace('#', '').toUpperCase();
      const lineColor = drawing.shapeLineColor?.replace('#', '').toUpperCase();
      const fontColor = drawing.shapeTextColor?.replace('#', '').toUpperCase();
      checkExcelize(
        file.AddShape(name, {
          Cell: cell,
          Type: drawing.shapeType === 'textBox' ? 'rect' : (drawing.shapeType ?? 'rect'),
          Width: Math.max(1, drawing.width),
          Height: Math.max(1, drawing.height),
          Format: { ...format, Name: drawing.title },
          ...(fillColor ? { Fill: { Type: 'pattern', Pattern: 1, Color: [fillColor] } } : {}),
          Line: lineColor
            ? {
                Type: api.LineSolid,
                Width: drawing.shapeLineWidth ?? 1,
                Fill: { Type: 'pattern', Pattern: 1, Color: [lineColor] },
              }
            : { Type: api.LineNone },
          ...(drawing.shapeText
            ? {
                Paragraph: [
                  {
                    Text: drawing.shapeText,
                    Font: {
                      Size: drawing.shapeFontSize ?? 12,
                      ...(fontColor ? { Color: fontColor } : {}),
                      ...(drawing.shapeFontBold ? { Bold: true } : {}),
                      ...(drawing.shapeFontItalic ? { Italic: true } : {}),
                    },
                  },
                ],
              }
            : {}),
        }),
      );
    } else if (drawing.type === 'chart' && drawing.chartRange) {
      const type = CHART_TYPES[drawing.chartType ?? 'line'];
      if (type === undefined) continue;
      const range = drawing.chartRange;
      const dataSheet = names[range.sheetId] ?? name;
      const quoted = `'${dataSheet.replace(/'/g, "''")}'`;
      const chartOptions = drawing.chartOptions ?? {};
      const series = Array.from({ length: range.rowCount }, (_, i) => {
        const row = range.row + i + 1;
        const first = intToColumnName(range.col);
        const last = intToColumnName(range.col + range.colCount - 1);
        return {
          Name: `Series${i + 1}`,
          Values: `${quoted}!$${first}$${row}:$${last}$${row}`,
        };
      });
      const axisTitle = (text?: string) => (text ? { Paragraph: [{ Text: text }] } : undefined);
      checkExcelize(
        file.AddChart(name, cell, {
          Type: api[type],
          Series: series,
          Title: { Paragraph: [{ Text: drawing.title }] },
          Legend:
            chartOptions.showLegend === false
              ? undefined
              : { Position: chartOptions.legendPosition ?? 'bottom' },
          XAxis: {
            None: chartOptions.showXAxis === false,
            Title: axisTitle(chartOptions.xAxisTitle),
          },
          YAxis: {
            None: chartOptions.showYAxis === false,
            Title: axisTitle(chartOptions.yAxisTitle),
            ...(chartOptions.yAxisMin !== undefined ? { Minimum: chartOptions.yAxisMin } : {}),
            ...(chartOptions.yAxisMax !== undefined ? { Maximum: chartOptions.yAxisMax } : {}),
            ...(chartOptions.yAxisMajorUnit !== undefined
              ? { MajorUnit: chartOptions.yAxisMajorUnit }
              : {}),
          },
          PlotArea: { ShowVal: chartOptions.showDataLabels ?? false },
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
  for (const sheet of sheets) {
    const pageSetup = sheet.pageSetup;
    if (pageSetup?.printArea) {
      checkExcelize(
        file.SetDefinedName({
          Name: '_xlnm.Print_Area',
          Scope: sheet.name,
          RefersTo: convertToReference(pageSetup.printArea, 'absolute', (id) => names[id] ?? ''),
        }),
      );
    }
    if (pageSetup?.repeatRows) {
      const { start, end } = pageSetup.repeatRows;
      const quoted = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet.name)
        ? sheet.name
        : `'${sheet.name.replace(/'/g, "''")}'`;
      checkExcelize(
        file.SetDefinedName({
          Name: '_xlnm.Print_Titles',
          Scope: sheet.name,
          RefersTo: `${quoted}!$${start + 1}:$${end + 1}`,
        }),
      );
    }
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
      const tableOwnsFilter = Object.values(model.tables ?? {}).some(
        (table) =>
          table.range.sheetId === sheetId &&
          table.range.row === item?.range.row &&
          table.range.col === item?.range.col &&
          table.range.rowCount - Number(table.totalRow) === item?.range.rowCount &&
          table.range.colCount === item?.range.colCount,
      );
      return sheetName && item && !tableOwnsFilter
        ? [{ sheetName, item, criteria: getFilterCriteria(item) }]
        : [];
    }),
  );
  const withTableTotals = injectTableTotals(
    withFilters,
    Object.values(model.tables ?? {}).map(({ name, totalRow, columns, filters }) => ({
      name,
      totalRow,
      columns,
      filters,
    })),
  );
  const withConditionalFormatAttributes = injectConditionalFormatAttributes(
    withTableTotals,
    Object.values(model.conditionalFormats ?? {}).flatMap((rule) => {
      if (rule.type !== 'aboveAverage') return [];
      const sheetName = model.workbook[rule.range.sheetId]?.name;
      if (!sheetName) return [];
      const endRow =
        rule.range.row + (rule.range.rowCount || model.workbook[rule.range.sheetId].rowCount) - 1;
      const endCol =
        rule.range.col + (rule.range.colCount || model.workbook[rule.range.sheetId].colCount) - 1;
      return [
        {
          sheetName,
          reference: `${intToColumnName(rule.range.col)}${rule.range.row + 1}:${intToColumnName(endCol)}${endRow + 1}`,
          ...(rule.equal ? { equal: true } : {}),
          ...(rule.stdDev ? { stdDev: rule.stdDev } : {}),
        },
      ];
    }),
  );
  const withSheetProtection = injectProtectionPasswords(
    withConditionalFormatAttributes,
    Object.values(model.workbook).flatMap((sheet) =>
      sheet.isProtected && sheet.protectionHash
        ? [{ sheetName: sheet.name, hash: sheet.protectionHash }]
        : [],
    ),
  );
  const withOutlineState = injectOutlineState(
    withSheetProtection,
    Object.values(model.workbook).map((sheet) => ({
      sheetName: sheet.name,
      collapsedRows: Object.entries(model.customHeight).flatMap(([key, size]) => {
        const { sheetId, rowOrCol } = widthOrHeightKeyToData(key);
        return sheetId === sheet.sheetId
          ? (size.outlineGroups ?? [])
              .filter((group) => group.start === rowOrCol && group.collapsed)
              .map(() => rowOrCol + 1)
          : [];
      }),
      collapsedCols: Object.entries(model.customWidth).flatMap(([key, size]) => {
        const { sheetId, rowOrCol } = widthOrHeightKeyToData(key);
        return sheetId === sheet.sheetId
          ? (size.outlineGroups ?? [])
              .filter((group) => group.start === rowOrCol && group.collapsed)
              .map(() => rowOrCol + 1)
          : [];
      }),
    })),
  );
  const withShapeOptions = injectShapeOptions(
    withOutlineState,
    Object.values(model.workbook).map((sheet) => ({
      sheetName: sheet.name,
      shapes: Object.values(model.drawings ?? {}).flatMap((drawing) =>
        drawing.type === 'shape' && drawing.sheetId === sheet.sheetId
          ? [
              {
                rotation: drawing.imageAngle,
                textBox: drawing.shapeType === 'textBox',
              },
            ]
          : [],
      ),
    })),
  );
  const exportedCharts = Object.values(model.drawings ?? {}).filter(
    (drawing) =>
      drawing.type === 'chart' &&
      drawing.chartRange &&
      CHART_TYPES[drawing.chartType ?? 'line'] !== undefined,
  );
  const withChartOptions = injectChartOptions(
    withShapeOptions,
    exportedCharts.map((drawing) => drawing.chartOptions),
  );
  const withPolarAreaStyle = injectPolarAreaRadarStyle(
    withChartOptions,
    exportedCharts.map((drawing) => drawing.chartType === 'polarArea'),
  );
  const withMixedChartTypes = injectMixedChartTypes(
    withPolarAreaStyle,
    exportedCharts.map((drawing) => ({
      seriesTypes: drawing.chartOptions?.seriesTypes,
      primaryType: drawing.chartType,
    })),
  );
  const withSeriesColors = injectSeriesColors(
    withMixedChartTypes,
    exportedCharts.map((drawing) => drawing.chartOptions?.seriesColors),
  );
  return injectWorkbookProtection(withSeriesColors, model.workbookProtection);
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
  return Papa.unparse(rows, {
    delimiter: CSV_SPLITTER,
    newline: '\r\n',
    quotes: (value) => /[",\r\n]|^\s|\s$/.test(value),
  });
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
