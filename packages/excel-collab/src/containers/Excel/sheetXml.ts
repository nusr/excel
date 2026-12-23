import { unzipSync, zipSync } from 'fflate';
import type {
  AutoFilterItem,
  ConditionalFormatRule,
  FilterCondition,
  FilterValue,
  StyleType,
  ValidationOperator,
  ChartType,
  ChartDisplayOptions,
  DrawingElement,
  Sparkline,
  SparklineType,
  ShapeType,
  WorkbookProtection,
} from '../../types';
import {
  intToColumnName,
  parseReference,
  encodeModernProtectionHash,
  decodeModernProtectionHash,
  encodeUnsupportedProtectionHash,
  decodeUnsupportedProtectionHash,
  isUnsupportedProtectionHash,
  isModernAlgorithm,
} from '../../util';

/**
 * Reads and patches the parts of an .xlsx package that excelize-wasm does not expose:
 * AutoFilter criteria and conditional formatting rules.
 */

type Parts = Record<string, Uint8Array>;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml');
}

function attr(node: Element | null | undefined, name: string): string {
  return node?.getAttribute(name) ?? '';
}

function children(node: Element | null | undefined, local: string): Element[] {
  if (!node) return [];
  return Array.from(node.children).filter((child) => child.localName === local);
}

function descendants(node: ParentNode | null | undefined, local: string): Element[] {
  if (!node) return [];
  return Array.from(node.querySelectorAll('*')).filter((child) => child.localName === local);
}

function resolvePackagePath(base: string, target: string): string {
  const path = target.startsWith('/') ? target.slice(1) : `${base}/${target}`;
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function relationshipTargets(files: Parts, path: string): Record<string, string> {
  const slash = path.lastIndexOf('/');
  const relationshipPath = `${path.slice(0, slash)}/_rels/${path.slice(slash + 1)}.rels`;
  const data = files[relationshipPath];
  if (!data) return {};
  return Object.fromEntries(
    descendants(parseXml(decoder.decode(data)), 'Relationship').map((relationship) => [
      attr(relationship, 'Id'),
      resolvePackagePath(path.slice(0, slash), attr(relationship, 'Target')),
    ]),
  );
}

function childText(node: ParentNode | null | undefined, local: string): string {
  return descendants(node, local)
    .map((item) => item.textContent ?? '')
    .join('')
    .trim();
}

const CHART_ELEMENTS: Record<string, ChartType> = {
  barChart: 'bar',
  lineChart: 'line',
  pieChart: 'pie',
  doughnutChart: 'doughnut',
  scatterChart: 'scatter',
  bubbleChart: 'bubble',
};

function chartType(doc: Document): ChartType | undefined {
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    if (element.localName === 'areaChart') {
      return attr(descendants(element, 'grouping')[0], 'val') === 'stacked'
        ? 'stackedArea'
        : 'area';
    }
    // Excel has no native polar-area chart; filled radar charts are its closest
    // equivalent and how polar-area charts are exported.
    if (element.localName === 'radarChart') {
      return attr(descendants(element, 'radarStyle')[0], 'val') === 'filled'
        ? 'polarArea'
        : 'radar';
    }
    if (
      element.localName === 'barChart' &&
      attr(descendants(element, 'grouping')[0], 'val') === 'stacked'
    ) {
      return 'stackedBar';
    }
    const type = CHART_ELEMENTS[element.localName];
    if (type) return type;
  }
  return undefined;
}

/**
 * When a chart has multiple `<c:*Chart>` groups inside `<c:plotArea>` (a combo / mixed chart),
 * return one ChartType per series (in the series's declared `idx` order), or undefined if the
 * chart has a single group (a regular / non-mixed chart).
 */
export function chartSeriesTypes(doc: Document): ChartType[] | undefined {
  // Map: chart group element → ChartType used for its `<c:ser>` children.
  const GROUP_TYPES: Record<string, ChartType> = {
    barChart: 'bar',
    lineChart: 'line',
    pieChart: 'pie',
    scatterChart: 'scatter',
    radarChart: 'radar',
  };

  const groups: Array<{ type: ChartType; idx: number }> = [];
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    const local = element.localName;
    if (!(local in GROUP_TYPES) && local !== 'areaChart') continue;

    let type: ChartType;
    if (local === 'areaChart') {
      type =
        attr(descendants(element, 'grouping')[0], 'val') === 'stacked' ? 'stackedArea' : 'area';
    } else if (local === 'barChart') {
      type = attr(descendants(element, 'grouping')[0], 'val') === 'stacked' ? 'stackedBar' : 'bar';
    } else if (local === 'radarChart') {
      type =
        attr(descendants(element, 'radarStyle')[0], 'val') === 'filled' ? 'polarArea' : 'radar';
    } else {
      type = GROUP_TYPES[local];
    }

    for (const ser of descendants(element, 'ser')) {
      // OOXML stores the 0-based series index as a <c:idx val="N"/> child element,
      // not as an attribute on <c:ser>.
      const idxChild = descendants(ser, 'idx')[0];
      const idx = idxChild ? Number(attr(idxChild, 'val') || '0') : Number(attr(ser, 'idx') || '0');
      groups.push({ type, idx });
    }
  }

  if (groups.length === 0) return undefined;
  // Sort by ser idx ascending.
  groups.sort((a, b) => a.idx - b.idx);
  // Check whether they're all the same — if so, this isn't really a combo chart.
  const allSame = groups.every((g) => g.type === groups[0].type);
  if (allSame) return undefined;

  // Produce an array keyed by 0-based series index. Pad any missing index (shouldn't happen,
  // but we guard with the primary group's first type).
  const maxIdx = groups[groups.length - 1].idx;
  const result: ChartType[] = Array.from({ length: maxIdx + 1 }, () => groups[0].type);
  for (const g of groups) result[g.idx] = g.type;
  return result;
}

/** Series fill colors live in `ser/spPr/solidFill/srgbClr`; an empty string keeps the default. */
function seriesColor(series: Element): string {
  const value = attr(
    children(children(children(series, 'spPr')[0], 'solidFill')[0], 'srgbClr')[0],
    'val',
  );
  return value ? `#${value.toLowerCase()}` : '';
}

function axisNumber(axis: Element | undefined, local: string): number | undefined {
  const node =
    local === 'majorUnit'
      ? children(axis, local)[0]
      : children(children(axis, 'scaling')[0], local)[0];
  const text = attr(node, 'val');
  const value = Number(text);
  return text && Number.isFinite(value) ? value : undefined;
}

function chartOptions(doc: Document): ChartDisplayOptions {
  const legend = descendants(doc, 'legend')[0];
  const legendPosition = attr(descendants(legend, 'legendPos')[0], 'val');
  const axes = descendants(doc, 'catAx').concat(
    descendants(doc, 'dateAx'),
    descendants(doc, 'valAx'),
  );
  const axis = (local: string) => descendants(doc, local)[0];
  const axisTitle = (node: Element | undefined) => childText(children(node, 'title')[0], 't');
  const labelValue = descendants(doc, 'showVal').some((item) => attr(item, 'val') === '1');
  const seriesColors = descendants(doc, 'ser').map(seriesColor);
  while (seriesColors.length && !seriesColors[seriesColors.length - 1]) seriesColors.pop();
  const valueAxis = axis('valAx');
  const yAxisMin = axisNumber(valueAxis, 'min');
  const yAxisMax = axisNumber(valueAxis, 'max');
  const yAxisMajorUnit = axisNumber(valueAxis, 'majorUnit');
  return {
    showLegend: Boolean(legend),
    ...(legendPosition
      ? {
          legendPosition:
            legendPosition === 't'
              ? 'top'
              : legendPosition === 'l'
                ? 'left'
                : legendPosition === 'r'
                  ? 'right'
                  : 'bottom',
        }
      : {}),
    showXAxis: !axes.some(
      (item) =>
        (item.localName === 'catAx' || item.localName === 'dateAx') &&
        attr(descendants(item, 'delete')[0], 'val') === '1',
    ),
    showYAxis: !axes.some(
      (item) => item.localName === 'valAx' && attr(descendants(item, 'delete')[0], 'val') === '1',
    ),
    ...(axisTitle(axis('catAx')) ? { xAxisTitle: axisTitle(axis('catAx')) } : {}),
    ...(axisTitle(axis('valAx')) ? { yAxisTitle: axisTitle(axis('valAx')) } : {}),
    showDataLabels: labelValue,
    ...(seriesColors.length ? { seriesColors } : {}),
    ...(yAxisMin !== undefined ? { yAxisMin } : {}),
    ...(yAxisMax !== undefined ? { yAxisMax } : {}),
    ...(yAxisMajorUnit !== undefined ? { yAxisMajorUnit } : {}),
  };
}

function chartDataRange(
  doc: Document,
  nameToId: Record<string, string>,
): ReturnType<typeof parseReference> {
  const ranges = descendants(doc, 'f')
    .map((formula) =>
      parseReference((formula.textContent ?? '').replace(/^=/, ''), (name) => nameToId[name] ?? ''),
    )
    .filter((range): range is NonNullable<typeof range> => !!range);
  if (!ranges.length || ranges.some((range) => range.sheetId !== ranges[0].sheetId)) {
    return undefined;
  }
  const first = ranges[0].toIRange();
  const top = Math.min(...ranges.map((range) => range.row));
  const left = Math.min(...ranges.map((range) => range.col));
  const bottom = Math.max(...ranges.map((range) => range.row + range.rowCount));
  const right = Math.max(...ranges.map((range) => range.col + range.colCount));
  return parseReference(
    `${ranges[0].sheetId}!${intToColumnName(left)}${top + 1}:${intToColumnName(right - 1)}${bottom}`,
    () => first.sheetId,
  );
}

function markerPosition(anchor: Element, marker: 'from' | 'to') {
  const node = children(anchor, marker)[0];
  if (!node) return undefined;
  const value = (name: string) => Number(childText(node, name) || 0);
  return {
    col: value('col'),
    row: value('row'),
    x: value('colOff') / 9525,
    y: value('rowOff') / 9525,
  };
}

/** Package path of the drawing part referenced by a worksheet. */
function drawingPartPath(files: Parts, sheetPath: string): string | undefined {
  const sheetXml = files[sheetPath];
  if (!sheetXml) return undefined;
  const sheetRelationships = relationshipTargets(files, sheetPath);
  const drawingRelationId = descendants(
    parseXml(decoder.decode(sheetXml)),
    'drawing',
  )[0]?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  return drawingRelationId ? sheetRelationships[drawingRelationId] : undefined;
}

function parseCharts(
  files: Parts,
  sheetPath: string,
  sheetId: string,
  nameToId: Record<string, string>,
): DrawingElement[] {
  const drawingPath = drawingPartPath(files, sheetPath);
  const drawingData = drawingPath ? files[drawingPath] : undefined;
  if (!drawingPath || !drawingData) return [];

  const drawingDoc = parseXml(decoder.decode(drawingData));
  const drawingRelationships = relationshipTargets(files, drawingPath);
  const result: DrawingElement[] = [];
  for (const anchor of Array.from(drawingDoc.querySelectorAll('*')).filter(
    (element) => element.localName === 'twoCellAnchor' || element.localName === 'oneCellAnchor',
  )) {
    const chart = descendants(anchor, 'chart')[0];
    if (!chart) continue;
    const relationId =
      chart.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id',
      ) || attr(chart, 'r:id');
    const chartPath = drawingRelationships[relationId];
    const chartData = chartPath ? files[chartPath] : undefined;
    if (!chartData) continue;
    const chartDoc = parseXml(decoder.decode(chartData));
    const type = chartType(chartDoc);
    const range = chartDataRange(chartDoc, nameToId);
    const from = markerPosition(anchor, 'from');
    if (!type || !range || !from) continue;
    const to = markerPosition(anchor, 'to');
    const extent = descendants(anchor, 'ext')[0];
    const width = Number(attr(extent, 'cx')) / 9525 || 500;
    const height = Number(attr(extent, 'cy')) / 9525 || 300;
    const title = childText(
      children(children(chartDoc.documentElement, 'chart')[0], 'title')[0],
      't',
    );
    result.push({
      uuid: `imported-chart-${result.length + 1}`,
      title: title || 'Chart',
      type: 'chart',
      sheetId,
      fromRow: from.row,
      fromCol: from.col,
      marginX: from.x,
      marginY: from.y,
      width: to ? Math.max(1, (to.col - from.col) * 64 + to.x - from.x) : width,
      height: to ? Math.max(1, (to.row - from.row) * 20 + to.y - from.y) : height,
      originWidth: width,
      originHeight: height,
      chartType: type,
      chartOptions: {
        ...chartOptions(chartDoc),
        seriesTypes: chartSeriesTypes(chartDoc),
      },
      chartRange: range.toIRange(),
    });
  }
  return result;
}

/** Preset geometry names written by Excel and Excelize. */
const SHAPE_PRESETS: Record<string, ShapeType> = {
  rect: 'rect',
  roundRect: 'roundRect',
  ellipse: 'ellipse',
  triangle: 'triangle',
  diamond: 'diamond',
  rightArrow: 'rightArrow',
  leftArrow: 'leftArrow',
  upArrow: 'upArrow',
  downArrow: 'downArrow',
  pentagon: 'pentagon',
  hexagon: 'hexagon',
  chevron: 'chevron',
  star5: 'star5',
  cloud: 'cloud',
  heart: 'heart',
};

function srgbColor(node: Element | undefined): string | undefined {
  const value = attr(node, 'val');
  return /^[0-9a-f]{6}$/i.test(value) ? `#${value.toUpperCase()}` : undefined;
}

/** Office theme accents, used when a shape fill / line references a theme color. */
const SCHEME_COLORS: Record<string, string> = {
  accent1: '#4472C4',
  accent2: '#ED7D31',
  accent3: '#A5A5A5',
  accent4: '#FFC000',
  accent5: '#5B9BD5',
  accent6: '#70AD47',
  tx1: '#000000',
  tx2: '#44546A',
  bg1: '#FFFFFF',
  bg2: '#E7E6E6',
};

function solidFillColor(node: Element | undefined): string | undefined {
  const rgb = srgbColor(children(node, 'srgbClr')[0]);
  if (rgb) return rgb;
  return SCHEME_COLORS[attr(children(node, 'schemeClr')[0], 'val').toLowerCase()];
}

function anchorGeometry(anchor: Element): { width: number; height: number } | undefined {
  const extent = descendants(anchor, 'ext')[0];
  if (extent) {
    const width = Number(attr(extent, 'cx')) / 9525;
    const height = Number(attr(extent, 'cy')) / 9525;
    if (width > 0 && height > 0) return { width, height };
  }
  const from = markerPosition(anchor, 'from');
  const to = markerPosition(anchor, 'to');
  if (!from || !to) return undefined;
  return {
    width: Math.max(1, (to.col - from.col) * 64 + to.x - from.x),
    height: Math.max(1, (to.row - from.row) * 20 + to.y - from.y),
  };
}

function shapeTextAndFont(sp: Element): {
  text?: string;
  color?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
} {
  const body = children(sp, 'txBody')[0];
  if (!body) return {};
  const text = children(body, 'p')
    .map((paragraph) =>
      descendants(paragraph, 't')
        .map((item) => item.textContent ?? '')
        .join(''),
    )
    .join('\n');
  const run = descendants(body, 'rPr')[0];
  const size = Number(attr(run, 'sz')) / 100;
  const color = solidFillColor(children(run, 'solidFill')[0]);
  return {
    ...(text.trim() ? { text } : {}),
    ...(color ? { color } : {}),
    ...(Number.isFinite(size) && size > 0 ? { fontSize: size } : {}),
    ...(['1', 'true'].includes(attr(run, 'b')) ? { bold: true } : {}),
    ...(['1', 'true'].includes(attr(run, 'i')) ? { italic: true } : {}),
  };
}

function parseShape(anchor: Element, sheetId: string): DrawingElement | undefined {
  const sp = children(anchor, 'sp')[0] ?? descendants(anchor, 'sp')[0];
  if (!sp) return undefined;
  const from = markerPosition(anchor, 'from');
  const size = anchorGeometry(anchor);
  if (!from || !size) return undefined;
  const spPr = children(sp, 'spPr')[0];
  const style = children(sp, 'style')[0];
  const fillRef = children(style, 'fillRef')[0];
  let fillColor = solidFillColor(children(spPr, 'solidFill')[0]);
  if (!fillColor && fillRef && attr(fillRef, 'idx') !== '0') {
    fillColor = solidFillColor(fillRef);
  }
  const line = children(spPr, 'ln')[0];
  let lineColor = children(line, 'noFill').length
    ? undefined
    : solidFillColor(children(line, 'solidFill')[0]);
  if (!lineColor && !line) {
    const lineRef = children(style, 'lnRef')[0];
    if (lineRef && attr(lineRef, 'idx') !== '0') lineColor = solidFillColor(lineRef);
  }
  const lineWidth = Number(attr(line, 'w')) / 12700;
  const preset = attr(children(spPr, 'prstGeom')[0], 'prst');
  const textBox = !fillColor && !lineColor;
  const shapeType: ShapeType = textBox ? 'textBox' : (SHAPE_PRESETS[preset] ?? 'rect');
  const text = shapeTextAndFont(sp);
  const rotation = Number(attr(descendants(spPr, 'xfrm')[0], 'rot')) / 60000;
  return {
    uuid: '',
    title: attr(descendants(sp, 'cNvPr')[0], 'name') || 'Shape',
    type: 'shape',
    sheetId,
    fromRow: from.row,
    fromCol: from.col,
    marginX: from.x,
    marginY: from.y,
    width: size.width,
    height: size.height,
    originWidth: size.width,
    originHeight: size.height,
    ...(Number.isFinite(rotation) && rotation ? { imageAngle: rotation } : {}),
    shapeType,
    ...(fillColor ? { shapeFillColor: fillColor } : {}),
    ...(lineColor ? { shapeLineColor: lineColor } : {}),
    ...(Number.isFinite(lineWidth) && lineWidth > 0 ? { shapeLineWidth: lineWidth } : {}),
    ...(text.text ? { shapeText: text.text } : {}),
    ...(text.color ? { shapeTextColor: text.color } : {}),
    ...(text.fontSize ? { shapeFontSize: text.fontSize } : {}),
    ...(text.bold ? { shapeFontBold: true } : {}),
    ...(text.italic ? { shapeFontItalic: true } : {}),
  };
}

/** SmartArt is not editable here, so it is imported as a static placeholder shape. */
function parseSmartArt(anchor: Element, sheetId: string): DrawingElement | undefined {
  const frame = children(anchor, 'graphicFrame')[0];
  if (!frame || !descendants(frame, 'relIds').length) return undefined;
  const from = markerPosition(anchor, 'from');
  const size = anchorGeometry(anchor);
  if (!from || !size) return undefined;
  return {
    uuid: '',
    title: 'SmartArt',
    type: 'shape',
    sheetId,
    fromRow: from.row,
    fromCol: from.col,
    marginX: from.x,
    marginY: from.y,
    width: size.width,
    height: size.height,
    originWidth: size.width,
    originHeight: size.height,
    shapeType: 'rect',
    shapeText: 'SmartArt',
    shapeFillColor: '#DEEBF7',
    shapeLineColor: '#9DC3E6',
    shapeTextColor: '#1F4E79',
    shapeFontSize: 12,
  };
}

function parseShapes(files: Parts, sheetPath: string, sheetId: string): DrawingElement[] {
  const drawingPath = drawingPartPath(files, sheetPath);
  const drawingData = drawingPath ? files[drawingPath] : undefined;
  if (!drawingData) return [];
  const doc = parseXml(decoder.decode(drawingData));
  const result: DrawingElement[] = [];
  for (const anchor of Array.from(doc.querySelectorAll('*')).filter(
    (element) => element.localName === 'twoCellAnchor' || element.localName === 'oneCellAnchor',
  )) {
    const shape = parseShape(anchor, sheetId) ?? parseSmartArt(anchor, sheetId);
    if (shape) result.push(shape);
  }
  return result;
}

/** Maps worksheet names to the package path of their sheet XML. */
export function sheetPaths(files: Parts): Record<string, string> {
  const workbook = files['xl/workbook.xml'];
  const rels = files['xl/_rels/workbook.xml.rels'];
  if (!workbook || !rels) return {};
  const targets: Record<string, string> = {};
  for (const rel of descendants(parseXml(decoder.decode(rels)), 'Relationship')) {
    const target = attr(rel, 'Target');
    targets[attr(rel, 'Id')] = target.startsWith('/')
      ? target.slice(1)
      : `xl/${target.replace(/^\.\//, '')}`;
  }
  const result: Record<string, string> = {};
  for (const sheet of descendants(parseXml(decoder.decode(workbook)), 'sheet')) {
    const id =
      sheet.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id',
      ) || attr(sheet, 'r:id');
    const path = targets[id];
    if (path) result[attr(sheet, 'name')] = path;
  }
  return result;
}

function argb(color: Element | null | undefined): string | undefined {
  const rgb = attr(color, 'rgb');
  if (/^[0-9a-f]{8}$/i.test(rgb)) return `#${rgb.slice(2).toUpperCase()}`;
  if (/^[0-9a-f]{6}$/i.test(rgb)) return `#${rgb.toUpperCase()}`;
  return undefined;
}

/** Differential styles (`<dxfs>`) referenced by conditional formatting rules. */
export function parseDxfs(files: Parts): Array<Partial<StyleType>> {
  const styles = files['xl/styles.xml'];
  if (!styles) return [];
  const doc = parseXml(decoder.decode(styles));
  const dxfs = descendants(doc, 'dxfs')[0];
  return children(dxfs, 'dxf').map((dxf) => {
    const result: Partial<StyleType> = {};
    const font = children(dxf, 'font')[0];
    if (font) {
      if (children(font, 'b').length) result.isBold = true;
      if (children(font, 'i').length) result.isItalic = true;
      const color = argb(children(font, 'color')[0]);
      if (color) result.fontColor = color;
    }
    const fill = children(children(dxf, 'fill')[0], 'patternFill')[0];
    const fillColor = argb(children(fill, 'bgColor')[0]) ?? argb(children(fill, 'fgColor')[0]);
    if (fillColor) result.fillColor = fillColor;
    return result;
  });
}

const OPERATORS: Record<string, string> = {
  equal: 'equal',
  notEqual: 'notEqual',
  greaterThan: 'greaterThan',
  greaterThanOrEqual: 'greaterThanOrEqual',
  lessThan: 'lessThan',
  lessThanOrEqual: 'lessThanOrEqual',
  between: 'between',
  notBetween: 'notBetween',
};

function toValue(text: string): string | number {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) ? n : text;
}

function customCondition(operator: string, value: string): FilterCondition {
  const op = operator || 'equal';
  const wild = /^(\*?)(.*?)(\*?)$/.exec(value);
  if (wild && (wild[1] || wild[3]) && (op === 'equal' || op === 'notEqual')) {
    const text = wild[2].replace(/~([*?])/g, '$1');
    if (wild[1] && wild[3]) {
      return {
        operator: op === 'equal' ? 'contains' : 'notContains',
        value: text,
      };
    }
    if (wild[3]) return { operator: 'startsWith', value: text };
    return { operator: 'endsWith', value: text };
  }
  return {
    operator: (OPERATORS[op] ?? 'equal') as FilterCondition['operator'],
    value: toValue(value),
  };
}

/** Parses AutoFilter criteria, keyed by the column index relative to the filter range. */
export function parseAutoFilter(
  sheetXml: Document,
): { ref: string; filters: Record<number, FilterValue> } | undefined {
  const node = descendants(sheetXml, 'autoFilter')[0];
  if (!node) return undefined;
  const filters: Record<number, FilterValue> = {};
  for (const column of children(node, 'filterColumn')) {
    const colId = Number(attr(column, 'colId'));
    const values = children(column, 'filters')[0];
    const custom = children(column, 'customFilters')[0];
    const color = children(column, 'colorFilter')[0];
    if (values) {
      const list = children(values, 'filter').map((item) => toValue(attr(item, 'val')));
      if (attr(values, 'blank') === '1') list.push('');
      filters[colId] = { type: 'normal', value: list };
    } else if (custom) {
      const conditions = children(custom, 'customFilter').map((item) =>
        customCondition(attr(item, 'operator'), attr(item, 'val')),
      );
      filters[colId] = {
        type: 'custom',
        operator: attr(custom, 'and') === '1' ? 'and' : 'or',
        conditions,
      };
    } else if (color) {
      filters[colId] = {
        type: 'color',
        colorType: attr(color, 'cellColor') === '0' ? 'fontColor' : 'fillColor',
        value: '',
      };
    }
  }
  return { ref: attr(node, 'ref'), filters };
}

const CF_OPERATORS: Record<string, ValidationOperator> = {
  greaterThan: 'greaterThan',
  lessThan: 'lessThan',
  greaterThanOrEqual: 'greaterThanOrEqual',
  lessThanOrEqual: 'lessThanOrEqual',
  equal: 'equal',
  notEqual: 'notEqual',
  between: 'between',
  notBetween: 'notBetween',
};

export function parseConditionalFormats(
  sheetXml: Document,
  dxfs: Array<Partial<StyleType>>,
  sheetId: string,
): ConditionalFormatRule[] {
  const result: ConditionalFormatRule[] = [];
  for (const block of descendants(sheetXml, 'conditionalFormatting')) {
    for (const sqref of attr(block, 'sqref').split(/\s+/).filter(Boolean)) {
      const range = parseReference(sqref)?.toIRange();
      if (!range) continue;
      const target = {
        ...range,
        sheetId,
        rowCount: Math.max(1, range.rowCount),
        colCount: Math.max(1, range.colCount),
      };
      for (const rule of children(block, 'cfRule')) {
        const type = attr(rule, 'type');
        const id = `${sheetId}:${sqref}:${attr(rule, 'priority') || result.length}`;
        const stop = attr(rule, 'stopIfTrue') === '1' ? { stopIfTrue: true } : {};
        if (type === 'cellIs') {
          const operator = CF_OPERATORS[attr(rule, 'operator')];
          const formulas = children(rule, 'formula').map((f) => f.textContent ?? '');
          if (!operator || !formulas[0]) continue;
          result.push({
            id,
            range: target,
            type: 'cellValue',
            operator,
            value1: formulas[0].replace(/^"(.*)"$/, '$1'),
            ...(formulas[1] ? { value2: formulas[1].replace(/^"(.*)"$/, '$1') } : {}),
            style: dxfs[Number(attr(rule, 'dxfId'))] ?? {},
            ...stop,
          });
        } else if (type === 'colorScale') {
          const colors = children(children(rule, 'colorScale')[0], 'color').map(argb);
          if (colors.length < 2) continue;
          result.push({
            id,
            range: target,
            type: 'colorScale',
            minColor: colors[0] ?? '#F8696B',
            maxColor: colors[colors.length - 1] ?? '#63BE7B',
            ...(colors.length > 2 && colors[1] ? { midColor: colors[1] } : {}),
            ...stop,
          });
        } else if (type === 'dataBar') {
          const color = argb(children(children(rule, 'dataBar')[0], 'color')[0]);
          result.push({
            id,
            range: target,
            type: 'dataBar',
            color: color ?? '#638EC6',
            ...stop,
          });
        } else if (type === 'top10') {
          const rank = Number(attr(rule, 'rank') || 10);
          if (!Number.isInteger(rank) || rank < 1) continue;
          result.push({
            id,
            range: target,
            type: 'top10',
            rank,
            ...(['1', 'true'].includes(attr(rule, 'percent')) ? { percent: true } : {}),
            ...(['1', 'true'].includes(attr(rule, 'bottom')) ? { bottom: true } : {}),
            style: dxfs[Number(attr(rule, 'dxfId'))] ?? {},
            ...stop,
          });
        } else if (type === 'aboveAverage') {
          const stdDev = Number(attr(rule, 'stdDev') || 0);
          result.push({
            id,
            range: target,
            type: 'aboveAverage',
            ...(['0', 'false'].includes(attr(rule, 'aboveAverage')) ? { below: true } : {}),
            ...(['1', 'true'].includes(attr(rule, 'equalAverage')) ? { equal: true } : {}),
            ...(Number.isInteger(stdDev) && stdDev > 0 ? { stdDev } : {}),
            style: dxfs[Number(attr(rule, 'dxfId'))] ?? {},
            ...stop,
          });
        } else if (type === 'duplicateValues' || type === 'uniqueValues') {
          result.push({
            id,
            range: target,
            type: 'duplicateValues',
            ...(type === 'uniqueValues' ? { unique: true } : {}),
            style: dxfs[Number(attr(rule, 'dxfId'))] ?? {},
            ...stop,
          });
        } else if (type === 'expression') {
          const formula = children(rule, 'formula')[0]?.textContent?.trim();
          if (!formula) continue;
          result.push({
            id,
            range: target,
            type: 'expression',
            formula,
            style: dxfs[Number(attr(rule, 'dxfId'))] ?? {},
            ...stop,
          });
        } else if (type === 'iconSet') {
          const iconSet = attr(children(rule, 'iconSet')[0], 'iconSet') || '3Arrows';
          if (!['3Arrows', '3TrafficLights1', '3Symbols', '4Arrows', '5Arrows'].includes(iconSet)) {
            continue;
          }
          const iconNode = children(rule, 'iconSet')[0];
          result.push({
            id,
            range: target,
            type: 'iconSet',
            iconSet: iconSet as Extract<ConditionalFormatRule, { type: 'iconSet' }>['iconSet'],
            ...(['1', 'true'].includes(attr(iconNode, 'reverse')) ? { reverse: true } : {}),
            ...(['0', 'false'].includes(attr(iconNode, 'showValue')) ? { showValue: false } : {}),
            ...stop,
          });
        }
      }
    }
  }
  return result;
}

export function parseSparklines(
  sheetXml: Document,
  sheetId: string,
  nameToId: Record<string, string>,
): Array<{ row: number; col: number; sparkline: Sparkline }> {
  const result: Array<{ row: number; col: number; sparkline: Sparkline }> = [];
  for (const node of descendants(sheetXml, 'sparkline')) {
    let group: Element | null = node.parentElement;
    while (group && group.localName !== 'sparklineGroup') group = group.parentElement;
    if (!group) continue;

    const source = parseReference(childText(node, 'f'), (name) => nameToId[name] ?? '');
    const location = parseReference(childText(node, 'sqref'), (name) => nameToId[name] ?? '');
    if (!source || !location || source.rowCount < 1 || source.colCount < 1) continue;
    const sourceSheetId = source.sheetId || sheetId;
    const locationSheetId = location.sheetId || sheetId;
    if (locationSheetId !== sheetId || location.rowCount !== 1 || location.colCount !== 1) {
      continue;
    }

    const groupType = attr(group, 'type');
    const type: SparklineType =
      groupType === 'column'
        ? 'column'
        : groupType === 'winLoss' || groupType === 'win_loss'
          ? 'winLoss'
          : 'line';
    const color = argb(descendants(group, 'colorSeries')[0]);
    result.push({
      row: location.row,
      col: location.col,
      sparkline: {
        source: { ...source.toIRange(), sheetId: sourceSheetId },
        type,
        ...(color ? { color } : {}),
        ...(['1', 'true'].includes(attr(group, 'displayMarkers') || attr(group, 'markers'))
          ? { markers: true }
          : {}),
      },
    });
  }
  return result;
}

/** Legacy password hash of a protected sheet, if the file carries one. */
/**
 * Password hash of a protected sheet: the legacy `password` attribute, or a modern
 * `algorithmName` / `hashValue` / `saltValue` / `spinCount` set encoded for the model.
 * Algorithms we cannot verify stay opaque so protection cannot be removed without
 * verification and XLSX export can preserve the hash.
 */
export function parseProtectionPassword(doc: Document): string | undefined {
  const node = descendants(doc, 'sheetProtection')[0];
  if (!node) return undefined;
  return parseProtectionHash(node, 'password');
}

function parseProtectionHash(node: Element, passwordAttribute: string): string | undefined {
  const algorithmName = attr(node, 'algorithmName');
  const hashValue = attr(node, 'hashValue');
  const saltValue = attr(node, 'saltValue');
  const spinCountValue = attr(node, 'spinCount');
  const spinCount = Number(spinCountValue || 0);
  if (algorithmName && hashValue) {
    if (isModernAlgorithm(algorithmName) && Number.isInteger(spinCount) && spinCount >= 0) {
      return encodeModernProtectionHash({
        algorithmName,
        hashValue,
        saltValue,
        spinCount,
      });
    }
    const attributes = Object.fromEntries(
      ['algorithmName', 'hashValue', 'saltValue', 'spinCount']
        .filter((name) => node.hasAttribute(name))
        .map((name) => [name, attr(node, name)]),
    );
    return encodeUnsupportedProtectionHash({
      algorithmName,
      hashValue,
      ...attributes,
    });
  }
  return attr(node, passwordAttribute) || undefined;
}

export function parseWorkbookProtection(doc: Document): WorkbookProtection | undefined {
  const node = descendants(doc, 'workbookProtection')[0];
  if (!node) return undefined;
  const enabled = (name: string) => ['1', 'true'].includes(attr(node, name).toLowerCase());
  const protectionHash = parseProtectionHash(node, 'workbookPassword');
  const result: WorkbookProtection = {
    ...(enabled('lockStructure') ? { lockStructure: true } : {}),
    ...(enabled('lockWindows') ? { lockWindows: true } : {}),
    ...(protectionHash ? { protectionHash } : {}),
  };
  return Object.keys(result).length ? result : undefined;
}

export function readSheetExtras(data: Uint8Array) {
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  const dxfs = parseDxfs(files);
  const tables = Object.fromEntries(
    Object.entries(files)
      .filter(([path]) => /^xl\/tables\/table\d+\.xml$/.test(path))
      .flatMap(([, bytes]) => {
        const tableDoc = parseXml(decoder.decode(bytes));
        const table = tableDoc.documentElement;
        const name = attr(table, 'name');
        if (!name) return [];
        const filter = parseAutoFilter(tableDoc);
        const columns = children(children(table, 'tableColumns')[0], 'tableColumn').map(
          (column) => ({
            name: attr(column, 'name'),
            totalFunction: attr(column, 'totalsRowFunction') || undefined,
          }),
        );
        return [
          [
            name,
            {
              totalRow:
                Number(attr(table, 'totalsRowCount')) > 0 || attr(table, 'totalsRowShown') === '1',
              columns,
              filters: Object.fromEntries(
                Object.entries(filter?.filters ?? {}).map(([column, criterion]) => [
                  String(column),
                  criterion,
                ]),
              ),
            },
          ],
        ];
      }),
  );
  return {
    sheet(name: string) {
      const path = paths[name];
      const xml = path ? files[path] : undefined;
      return xml ? parseXml(decoder.decode(xml)) : undefined;
    },
    pageMargins(name: string) {
      const path = paths[name];
      const xml = path ? files[path] : undefined;
      const node = xml
        ? children(parseXml(decoder.decode(xml)).documentElement, 'pageMargins')[0]
        : undefined;
      if (!node) return undefined;
      const values = ['top', 'bottom', 'left', 'right', 'header', 'footer'].map((key) => {
        const value = Number(attr(node, key));
        return Number.isFinite(value) ? value : undefined;
      });
      if (values.some((value) => value === undefined)) return undefined;
      const [top, bottom, left, right, header, footer] = values as number[];
      return { top, bottom, left, right, header, footer };
    },
    pageLayout(name: string) {
      const path = paths[name];
      const xml = path ? files[path] : undefined;
      const node = xml
        ? children(parseXml(decoder.decode(xml)).documentElement, 'pageSetup')[0]
        : undefined;
      if (!node) return undefined;
      const number = (key: string) => {
        const value = Number(attr(node, key));
        return Number.isFinite(value) ? value : undefined;
      };
      const orientation = attr(node, 'orientation');
      return {
        ...(number('paperSize') === undefined ? {} : { paperSize: number('paperSize') }),
        ...(orientation === 'portrait' || orientation === 'landscape' ? { orientation } : {}),
        ...(number('scale') === undefined ? {} : { scale: number('scale') }),
        ...(number('fitToWidth') === undefined ? {} : { fitToWidth: number('fitToWidth') }),
        ...(number('fitToHeight') === undefined ? {} : { fitToHeight: number('fitToHeight') }),
      };
    },
    headerFooter(name: string) {
      const path = paths[name];
      const xml = path ? files[path] : undefined;
      const node = xml
        ? children(parseXml(decoder.decode(xml)).documentElement, 'headerFooter')[0]
        : undefined;
      if (!node) return undefined;
      const text = (key: string) => children(node, key)[0]?.textContent ?? undefined;
      const flag = (key: string) => {
        const value = attr(node, key);
        return value === '1' || value === 'true';
      };
      return {
        ...(text('oddHeader') === undefined ? {} : { oddHeader: text('oddHeader') }),
        ...(text('oddFooter') === undefined ? {} : { oddFooter: text('oddFooter') }),
        ...(text('evenHeader') === undefined ? {} : { evenHeader: text('evenHeader') }),
        ...(text('evenFooter') === undefined ? {} : { evenFooter: text('evenFooter') }),
        ...(text('firstHeader') === undefined ? {} : { firstHeader: text('firstHeader') }),
        ...(text('firstFooter') === undefined ? {} : { firstFooter: text('firstFooter') }),
        ...(attr(node, 'differentFirst') === '' ? {} : { differentFirst: flag('differentFirst') }),
        ...(attr(node, 'differentOddEven') === ''
          ? {}
          : { differentOddEven: flag('differentOddEven') }),
      };
    },
    workbookProtection() {
      const xml = files['xl/workbook.xml'];
      return xml ? parseWorkbookProtection(parseXml(decoder.decode(xml))) : undefined;
    },
    charts(sheetName: string, sheetId: string, nameToId: Record<string, string>) {
      const path = paths[sheetName];
      return path ? parseCharts(files, path, sheetId, nameToId) : [];
    },
    shapes(sheetName: string, sheetId: string) {
      const path = paths[sheetName];
      return path ? parseShapes(files, path, sheetId) : [];
    },
    sparklines(sheetName: string, sheetId: string, nameToId: Record<string, string>) {
      const path = paths[sheetName];
      const xml = path ? files[path] : undefined;
      return xml ? parseSparklines(parseXml(decoder.decode(xml)), sheetId, nameToId) : [];
    },
    tables,
    dxfs,
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const WILDCARD_OPERATORS: Record<string, (value: string) => { operator: string; val: string }> = {
  contains: (v) => ({ operator: 'equal', val: `*${v}*` }),
  notContains: (v) => ({ operator: 'notEqual', val: `*${v}*` }),
  startsWith: (v) => ({ operator: 'equal', val: `${v}*` }),
  endsWith: (v) => ({ operator: 'equal', val: `*${v}` }),
};

function filterColumnXml(colId: number, filter: FilterValue): string {
  if (filter.type === 'normal') {
    const blank = filter.value.includes('') ? ' blank="1"' : '';
    const items = filter.value
      .filter((value) => value !== '')
      .map((value) => `<filter val="${escapeXml(String(value))}"/>`)
      .join('');
    return `<filterColumn colId="${colId}"><filters${blank}>${items}</filters></filterColumn>`;
  }
  if (filter.type === 'color') {
    return `<filterColumn colId="${colId}"><colorFilter cellColor="${filter.colorType === 'fontColor' ? 0 : 1}"/></filterColumn>`;
  }
  const conditions =
    filter.type === 'custom'
      ? filter.conditions
      : filter.value.map((item) => ({
          operator: item.type,
          value: item.value,
        }));
  const and = filter.type === 'custom' && filter.operator === 'or' ? '' : ' and="1"';
  const items = conditions
    .slice(0, 2)
    .map((condition) => {
      const text = String(condition.value ?? '');
      if (condition.operator === 'empty') return `<customFilter operator="equal" val=""/>`;
      if (condition.operator === 'notEmpty') return `<customFilter operator="notEqual" val=""/>`;
      const wildcard = WILDCARD_OPERATORS[condition.operator];
      const { operator, val } = wildcard
        ? wildcard(text)
        : { operator: OPERATORS[condition.operator] ?? 'equal', val: text };
      return `<customFilter operator="${operator}" val="${escapeXml(val)}"/>`;
    })
    .join('');
  if (!items) return '';
  return `<filterColumn colId="${colId}"><customFilters${and}>${items}</customFilters></filterColumn>`;
}

/**
 * Writes filter criteria into the `<autoFilter>` elements excelize created. Returns the
 * package unchanged when there is nothing to add.
 */
/** Applies per-sheet text edits to the worksheet XML parts; re-zips only when something changed. */
export function editSheetXml(
  data: Uint8Array,
  edits: Array<{
    sheetName: string;
    edit: (xml: string) => string | undefined;
  }>,
): Uint8Array {
  if (edits.length === 0) return data;
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  let changed = false;
  for (const { sheetName, edit } of edits) {
    const path = paths[sheetName];
    if (!path || !files[path]) continue;
    const xml = decoder.decode(files[path]);
    const next = edit(xml);
    if (next === undefined || next === xml) continue;
    files[path] = encoder.encode(next);
    changed = true;
  }
  return changed ? zipSync(files) : data;
}

export function injectConditionalFormatAttributes(
  data: Uint8Array,
  rules: Array<{ sheetName: string; reference: string; equal?: boolean; stdDev?: number }>,
): Uint8Array {
  const grouped = new Map<string, Map<string, Array<{ equal?: boolean; stdDev?: number }>>>();
  for (const rule of rules) {
    const sheetRules = grouped.get(rule.sheetName) ?? new Map();
    const rangeRules = sheetRules.get(rule.reference) ?? [];
    rangeRules.push(rule);
    sheetRules.set(rule.reference, rangeRules);
    grouped.set(rule.sheetName, sheetRules);
  }
  return editSheetXml(
    data,
    Array.from(grouped, ([sheetName, entries]) => ({
      sheetName,
      edit(xml: string) {
        let next = xml;
        for (const [reference, items] of entries) {
          let index = 0;
          next = next.replace(
            /<conditionalFormatting\b([^>]*?)>([\s\S]*?)<\/conditionalFormatting>/g,
            (block, attrs: string, content: string) => {
              const sqref = /\bsqref="([^"]+)"/.exec(attrs)?.[1];
              if (!sqref?.split(/\s+/).includes(reference)) return block;
              const updated = content.replace(
                /<cfRule\b([^>]*?)(\/?>)/g,
                (node, ruleAttrs: string, end: string) => {
                  if (/\btype="aboveAverage"/.test(ruleAttrs) === false) return node;
                  const target = items[index++];
                  if (!target) return node;
                  let changed = ruleAttrs;
                  const set = (name: string, value: string) => {
                    const expression = new RegExp(`\\b${name}="[^"]*"`);
                    changed = expression.test(changed)
                      ? changed.replace(expression, `${name}="${value}"`)
                      : `${changed} ${name}="${value}"`;
                  };
                  if (target.equal) set('equalAverage', '1');
                  if (target.stdDev) set('stdDev', String(target.stdDev));
                  return `<cfRule${changed}${end}`;
                },
              );
              return `<conditionalFormatting${attrs}>${updated}</conditionalFormatting>`;
            },
          );
        }
        return next === xml ? undefined : next;
      },
    })),
  );
}

export function injectAutoFilters(
  data: Uint8Array,
  filters: Array<{
    sheetName: string;
    item: AutoFilterItem;
    criteria: Record<string, FilterValue>;
  }>,
): Uint8Array {
  return editSheetXml(
    data,
    filters
      .filter((entry) => Object.keys(entry.criteria).length > 0)
      .map(({ sheetName, item, criteria }) => ({
        sheetName,
        edit: (xml) => {
          const columns = Object.entries(criteria)
            .map(([col, filter]) => filterColumnXml(Number(col) - item.range.col, filter))
            .join('');
          if (!columns) return undefined;
          // Excelize writes either `<autoFilter ref=".."/>` or an empty element pair.
          return xml.replace(
            /<autoFilter\b([^>]*?)(?:\/>|>\s*<\/autoFilter>)/,
            (_, attrs: string) => `<autoFilter${attrs}>${columns}</autoFilter>`,
          );
        },
      })),
  );
}

export function injectTableTotals(
  data: Uint8Array,
  tables: Array<{
    name: string;
    totalRow: boolean;
    columns: Array<{ totalFunction?: string }>;
    filters?: Record<string, FilterValue>;
  }>,
): Uint8Array {
  if (
    !tables.some(
      (table) =>
        table.totalRow ||
        table.columns.some((column) => column.totalFunction) ||
        Object.keys(table.filters ?? {}).length > 0,
    )
  )
    return data;
  const totalsByName = new Map(tables.map((table) => [table.name, table]));
  const files = unzipSync(data);
  let changed = false;
  for (const [path, bytes] of Object.entries(files)) {
    if (!/^xl\/tables\/table\d+\.xml$/.test(path)) continue;
    const xml = decoder.decode(bytes);
    const root = xml.match(/<table\b([^>]*)>/);
    const name = root?.[1].match(/\bname="([^"]*)"/)?.[1];
    const table = name ? totalsByName.get(name) : undefined;
    if (!root || !table) continue;

    let updated = xml.replace(/<table\b([^>]*)>/, (_, attrs: string) => {
      let next = attrs.replace(/\s+totalsRowCount="[^"]*"/g, '');
      next = next.replace(/\s+totalsRowShown="[^"]*"/g, '');
      if (table.totalRow) next += ' totalsRowCount="1" totalsRowShown="1"';
      return `<table${next}>`;
    });
    let columnIndex = 0;
    updated = updated.replace(
      /<tableColumn\b([^>]*?)(\/?)>/g,
      (_, attrs: string, close: string) => {
        const totalFunction = table.columns[columnIndex++]?.totalFunction;
        let next = attrs.replace(/\s+totalsRowFunction="[^"]*"/g, '');
        if (table.totalRow && totalFunction) {
          next += ` totalsRowFunction="${escapeXml(totalFunction)}"`;
        }
        return `<tableColumn${next}${close}>`;
      },
    );
    const filterColumns = Object.entries(table.filters ?? {})
      .map(([column, filter]) => filterColumnXml(Number(column), filter))
      .join('');
    if (filterColumns) {
      updated = updated.replace(
        /<autoFilter\b([^>]*?)(?:\/>|>\s*<\/autoFilter>)/,
        (_, attrs: string) => `<autoFilter${attrs}>${filterColumns}</autoFilter>`,
      );
    }
    if (updated !== xml) {
      files[path] = encoder.encode(updated);
      changed = true;
    }
  }
  return changed ? zipSync(files) : data;
}

/**
 * Excelize only accepts plain-text passwords, while the model keeps a hash, so the legacy
 * `password` or the modern algorithm / hash / salt / spin attributes are written directly.
 */
export function injectProtectionPasswords(
  data: Uint8Array,
  sheets: Array<{ sheetName: string; hash: string }>,
): Uint8Array {
  return editSheetXml(
    data,
    sheets.map(({ sheetName, hash }) => ({
      sheetName,
      edit: (xml) =>
        xml.replace(/<sheetProtection\b([^>]*?)(\/?)>/, (_, attrs: string, close: string) => {
          const rest = attrs.replace(
            /\s+(?:password|algorithmName|hashValue|saltValue|spinCount)="[^"]*"/g,
            '',
          );
          const head = protectionHashAttributes(hash);
          return `<sheetProtection ${head}${rest}${close}>`;
        }),
    })),
  );
}

export function injectOutlineState(
  data: Uint8Array,
  sheets: Array<{ sheetName: string; collapsedRows: number[]; collapsedCols: number[] }>,
): Uint8Array {
  const edits = sheets.map(({ sheetName, collapsedRows, collapsedCols }) => {
    const rowMarkers = new Set(collapsedRows);
    const colMarkers = new Set(collapsedCols);
    return {
      sheetName,
      edit(xml: string) {
        const setCollapsed = (tag: string, value: boolean) => {
          const clean = tag.replace(/\s+collapsed="[^"]*"/g, '');
          return value ? clean.replace(/\/?>$/, (close) => ` collapsed="1"${close}`) : clean;
        };
        let next = xml.replace(/<row\b[^>]*\/?>/g, (tag) => {
          const row = Number(/\br="(\d+)"/.exec(tag)?.[1]);
          return setCollapsed(tag, rowMarkers.has(row));
        });
        next = next.replace(/<col\b[^>]*\/?>/g, (tag) => {
          const min = Number(/\bmin="(\d+)"/.exec(tag)?.[1]);
          const max = Number(/\bmax="(\d+)"/.exec(tag)?.[1]);
          const collapsed = [...colMarkers].some((col) => col >= min && col <= max);
          return setCollapsed(tag, collapsed);
        });
        return next === xml ? undefined : next;
      },
    };
  });
  return editSheetXml(data, edits);
}

export function injectChartOptions(
  data: Uint8Array,
  charts: Array<ChartDisplayOptions | undefined>,
): Uint8Array {
  const files = unzipSync(data);
  let changed = false;
  charts.forEach((options, index) => {
    if (options?.showLegend !== false) return;
    const path = `xl/charts/chart${index + 1}.xml`;
    const chart = files[path];
    if (!chart) throw new Error(`Excelize returned a workbook without ${path}`);
    const xml = decoder.decode(chart);
    const updated = xml.replace(/<legend\b[^>]*>[\s\S]*?<\/legend>/, '');
    if (updated !== xml) {
      files[path] = encoder.encode(updated);
      changed = true;
    }
  });
  return changed ? zipSync(files) : data;
}

/** Excelize writes every shape's text left/top aligned and without rotation. */
export function injectShapeOptions(
  data: Uint8Array,
  sheets: Array<{ sheetName: string; shapes: Array<{ rotation?: number; textBox?: boolean }> }>,
): Uint8Array {
  const targets = sheets.filter((sheet) => sheet.shapes.length > 0);
  if (!targets.length) return data;
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  let changed = false;
  for (const { sheetName, shapes } of targets) {
    const sheetPath = paths[sheetName];
    if (!sheetPath) continue;
    const path = drawingPartPath(files, sheetPath);
    if (!path || !files[path]) continue;
    const doc = parseXml(decoder.decode(files[path]));
    const anchors = Array.from(doc.querySelectorAll('*')).filter(
      (element) => element.localName === 'twoCellAnchor' || element.localName === 'oneCellAnchor',
    );
    let index = 0;
    let updated = false;
    for (const anchor of anchors) {
      const sp = children(anchor, 'sp')[0];
      if (!sp) continue;
      const options = shapes[index++];
      if (!options) break;
      const xfrm = descendants(sp, 'xfrm')[0];
      if (xfrm && options.rotation) {
        xfrm.setAttribute('rot', String(Math.round(options.rotation * 60000)));
        updated = true;
      }
      const bodyPr = descendants(sp, 'bodyPr')[0];
      if (bodyPr) {
        bodyPr.setAttribute('wrap', 'square');
        bodyPr.setAttribute('anchor', options.textBox ? 't' : 'ctr');
        updated = true;
      }
      for (const paragraph of descendants(sp, 'p')) {
        let paragraphProperties = children(paragraph, 'pPr')[0];
        if (!paragraphProperties) {
          if (options.textBox) continue;
          const prefix = paragraph.prefix ? `${paragraph.prefix}:` : '';
          paragraphProperties = doc.createElementNS(paragraph.namespaceURI, `${prefix}pPr`);
          paragraph.insertBefore(paragraphProperties, paragraph.firstChild);
        }
        paragraphProperties.setAttribute('algn', options.textBox ? 'l' : 'ctr');
        updated = true;
      }
    }
    if (!updated) continue;
    files[path] = encoder.encode(new XMLSerializer().serializeToString(doc));
    changed = true;
  }
  return changed ? zipSync(files) : data;
}

/** Excelize does not write per-series fills, so the colors are injected into each `ser`. */
export function injectSeriesColors(
  data: Uint8Array,
  charts: Array<ChartDisplayOptions['seriesColors'] | undefined>,
): Uint8Array {
  const files = unzipSync(data);
  let changed = false;
  charts.forEach((colors, index) => {
    if (!colors?.some((color) => color)) return;
    const path = `xl/charts/chart${index + 1}.xml`;
    const chart = files[path];
    if (!chart) throw new Error(`Excelize returned a workbook without ${path}`);
    const xml = decoder.decode(chart);
    let series = -1;
    const updated = xml.replace(/<ser>([\s\S]*?)<\/ser>/g, (block, body: string) => {
      series += 1;
      const color = colors[series]?.replace(/^#/, '').toUpperCase();
      if (!color) return block;
      const fill = `<spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></spPr>`;
      if (body.includes('</tx>')) return block.replace('</tx>', `</tx>${fill}`);
      return block.replace('</order>', `</order>${fill}`);
    });
    if (updated !== xml) {
      files[path] = encoder.encode(updated);
      changed = true;
    }
  });
  return changed ? zipSync(files) : data;
}

/** Excel has no native polar-area chart; it is exported as a radar chart whose
 * style is rewritten to "filled", the closest Excel equivalent. */
export function injectPolarAreaRadarStyle(data: Uint8Array, polarArea: boolean[]): Uint8Array {
  const files = unzipSync(data);
  let changed = false;
  polarArea.forEach((polar, index) => {
    if (!polar) return;
    const path = `xl/charts/chart${index + 1}.xml`;
    const chart = files[path];
    if (!chart) throw new Error(`Excelize returned a workbook without ${path}`);
    const xml = decoder.decode(chart);
    const radarStyle = /<((?:[A-Za-z0-9]+):)?radarStyle\b[^>]*>/.exec(xml)?.[0];
    let updated = xml;
    if (radarStyle) {
      updated = xml.replace(radarStyle, () => radarStyle.replace(/\bval="[^"]*"/, 'val="filled"'));
    } else {
      const radarChart = /<((?:[A-Za-z0-9]+):)?radarChart\b[^>]*>/.exec(xml)?.[0];
      const prefix = radarChart
        ? (/<((?:[A-Za-z0-9]+):)?radarChart/.exec(radarChart)?.[1] ?? '')
        : '';
      if (radarChart) {
        updated = xml.replace(radarChart, () => `${radarChart}<${prefix}radarStyle val="filled"/>`);
      }
    }
    if (updated !== xml) {
      files[path] = encoder.encode(updated);
      changed = true;
    }
  });
  return changed ? zipSync(files) : data;
}

/**
 * Excel's AddChart() always produces a single `<c:*Chart>` group inside `<c:plotArea>`.
 * A "combo" chart in OOXML is a plotArea containing **multiple** chart groups
 * (`<c:barChart>`, `<c:lineChart>`, ...) each with its own `<c:axId>` / `<c:ser>` elements.
 *
 * Given the desired series-to-type mapping, this function rewrites every chart file so that
 * each series ends up in the correct chart-type group. Chart types that don't share axes with
 * others (pie / radar / scatter / polarArea) can't actually combine — in that case we keep the
 * first type as the root and the rest as warnings only.
 */
export function injectMixedChartTypes(
  data: Uint8Array,
  charts: Array<{ seriesTypes?: ChartType[]; primaryType?: ChartType }>,
): Uint8Array {
  const files = unzipSync(data);
  let changed = false;
  charts.forEach(({ seriesTypes, primaryType }, index) => {
    if (!seriesTypes || seriesTypes.length === 0) return;
    const effective = seriesTypes.map((t) => t ?? primaryType).filter(Boolean) as ChartType[];
    if (effective.length === 0) return;
    const allSame = effective.every((t) => t === effective[0]);
    if (allSame) return;

    const path = `xl/charts/chart${index + 1}.xml`;
    const raw = files[path];
    if (!raw) return;
    const xml = decoder.decode(raw);

    const CHART_TAG: Partial<Record<ChartType, string>> = {
      bar: 'barChart',
      stackedBar: 'barChart',
      line: 'lineChart',
      area: 'lineChart',
      stackedArea: 'lineChart',
      scatter: 'scatterChart',
      pie: 'pieChart',
      radar: 'radarChart',
      polarArea: 'radarChart',
    };

    const doc = parseXml(xml);
    const plotArea = doc.querySelector('plotArea') ?? doc.querySelector('\\:plotArea');
    if (!plotArea) return;

    const ns = /<(\w+):plotArea\b/.exec(xml)?.[1] ?? '';
    const tag = (local: string) => (ns ? `${ns}:${local}` : local);
    const chartGroupTags = Array.from(new Set(Object.values(CHART_TAG))).map((t) => tag(t));

    const existingGroup = Array.from(plotArea.children).find((el) =>
      chartGroupTags.includes(el.tagName),
    ) as Element | undefined;
    if (!existingGroup) return;

    const nsPrefix = ns ? `${ns}:` : '';
    const serElements = Array.from(existingGroup.children).filter(
      (el) => el.tagName === tag('ser'),
    );

    const groups = new Map<string, number[]>();
    const fallbackTag = existingGroup.tagName.replace(nsPrefix, '');
    effective.forEach((t, i) => {
      const realIdx = i + 1;
      const requestedTag = CHART_TAG[t] ?? fallbackTag;
      const arr = groups.get(requestedTag) ?? [];
      arr.push(realIdx);
      groups.set(requestedTag, arr);
    });

    const cloneEmpty = (tagName: string): Element => {
      const fullTag = tag(tagName);
      const el = doc.createElementNS(existingGroup.namespaceURI ?? null, fullTag);
      for (const child of Array.from(existingGroup.children)) {
        if (child.tagName !== tag('ser')) el.appendChild(child.cloneNode(true));
      }
      return el;
    };

    const axIdsBefore = Array.from(plotArea.children).filter((el) => el.tagName === tag('axId'));
    const firstAxIdVal = Number(axIdsBefore[0]?.getAttribute('val') ?? 1);
    const CARTESIAN = new Set(['barChart', 'lineChart', 'scatterChart']);

    plotArea.innerHTML = '';

    groups.forEach((serIndices, groupTag) => {
      const newGroup = cloneEmpty(groupTag);
      const idxSet = new Set(serIndices);
      for (const ser of serElements) {
        const idx = Number(ser.getAttribute('idx')) + 1;
        if (idxSet.has(idx)) newGroup.appendChild(ser.cloneNode(true));
      }
      if (CARTESIAN.has(groupTag)) {
        const catAx = doc.createElementNS(existingGroup.namespaceURI ?? null, tag('axId'));
        catAx.setAttribute('val', String(firstAxIdVal));
        const valAx = doc.createElementNS(existingGroup.namespaceURI ?? null, tag('axId'));
        valAx.setAttribute('val', String(firstAxIdVal + 1));
        newGroup.appendChild(catAx);
        newGroup.appendChild(valAx);
      }
      plotArea.appendChild(newGroup);
    });

    axIdsBefore.forEach((ax) => plotArea.appendChild(ax));

    const serializer = new XMLSerializer();
    const updated = serializer.serializeToString(doc);
    if (updated !== xml) {
      files[path] = encoder.encode(updated);
      changed = true;
    }
  });
  return changed ? zipSync(files) : data;
}

export function injectWorkbookProtection(
  data: Uint8Array,
  protection?: WorkbookProtection,
): Uint8Array {
  const files = unzipSync(data);
  const workbook = files['xl/workbook.xml'];
  if (!workbook) throw new Error('Excelize returned a workbook without xl/workbook.xml');
  let xml = decoder.decode(workbook);
  const tag = /<workbookProtection\b[^>]*(?:\/>|>[\s\S]*?<\/workbookProtection>)/;
  const lockStructure = protection?.lockStructure === true;
  const lockWindows = protection?.lockWindows === true;
  if (!lockStructure && !lockWindows) {
    xml = xml.replace(tag, '');
  } else {
    const attrs = [
      ...(lockStructure ? ['lockStructure="1"'] : []),
      ...(lockWindows ? ['lockWindows="1"'] : []),
    ];
    if (protection?.protectionHash) {
      attrs.push(protectionHashAttributes(protection.protectionHash, 'workbookPassword'));
    }
    const replacement = `<workbookProtection ${attrs.join(' ')}/>`;
    if (tag.test(xml)) xml = xml.replace(tag, replacement);
    else {
      const insertionPoint = xml.search(/<(?:bookViews|sheets)\b/);
      if (insertionPoint < 0) throw new Error('Workbook XML has no sheet collection');
      xml = `${xml.slice(0, insertionPoint)}${replacement}${xml.slice(insertionPoint)}`;
    }
  }
  files['xl/workbook.xml'] = encoder.encode(xml);
  return zipSync(files);
}

function protectionHashAttributes(hash: string, legacyAttribute = 'password'): string {
  if (isUnsupportedProtectionHash(hash)) {
    const unsupported = decodeUnsupportedProtectionHash(hash);
    if (!unsupported) throw new Error('Invalid unsupported protection hash metadata');
    const names = ['algorithmName', 'hashValue', 'saltValue', 'spinCount'] as const;
    return names
      .flatMap((name) => {
        const value = unsupported[name];
        return value === undefined ? [] : [`${name}="${escapeXml(value)}"`];
      })
      .join(' ');
  }
  const modern = decodeModernProtectionHash(hash);
  if (modern) {
    return (
      `algorithmName="${modern.algorithmName}" hashValue="${escapeXml(modern.hashValue)}" ` +
      `saltValue="${escapeXml(modern.saltValue)}" spinCount="${modern.spinCount}"`
    );
  }
  return `${legacyAttribute}="${escapeXml(hash)}"`;
}
