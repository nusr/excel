import { unzipSync, zipSync } from 'fflate';
import { EUnderLine, type EHorizontalAlign, type EVerticalAlign } from '../../types';
import type {
  AutoFilterItem,
  BorderType,
  ConditionalFormatRule,
  FilterCondition,
  FilterValue,
  NamedStyle,
  StyleType,
  ValidationOperator,
  ChartType,
  ChartDisplayOptions,
  DrawingElement,
  Sparkline,
  SparklineType,
  ShapeType,
  WorkbookProtection,
  WorkbookTheme,
  VbaProjectParts,
  SmartArtPart,
  SmartArtRole,
  SmartArtSource,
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
  DEFAULT_FORMAT_CODE,
  DEFAULT_WORKBOOK_THEME,
  NUMBER_FORMAT_LIST,
} from '../../util';
import { BORDER_TYPES, HORIZONTAL, VERTICAL } from './excelizeStyle';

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

/** `<part>_rels/<name>.rels` for a package part. */
function relationshipPartPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return `${path.slice(0, slash)}/_rels/${path.slice(slash + 1)}.rels`;
}

function relationshipTargets(files: Parts, path: string): Record<string, string> {
  const slash = path.lastIndexOf('/');
  const data = files[relationshipPartPath(path)];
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
  spacing?: number;
  runs?: Array<{ text: string; color?: string }>;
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
  const run = descendants(body, 'rPr')[0] ?? descendants(body, 'defRPr')[0];
  const size = Number(attr(run, 'sz')) / 100;
  const color = solidFillColor(children(run, 'solidFill')[0]);
  // `spc` is stored in hundredths of a point; the model keeps points.
  const spacing = Number(attr(run, 'spc')) / 100;
  // Rich text: several runs inside one paragraph, each with its own color. The flattened `text`
  // above keeps the whole line; the runs keep the pieces so the editor can paint them separately.
  const paragraphs = children(body, 'p');
  const runs =
    paragraphs.length === 1
      ? children(paragraphs[0], 'r')
          .map((item) => {
            const value = descendants(item, 't')
              .map((piece) => piece.textContent ?? '')
              .join('');
            const runColor = solidFillColor(children(children(item, 'rPr')[0], 'solidFill')[0]);
            return { text: value, ...(runColor ? { color: runColor } : {}) };
          })
          .filter((item) => item.text !== '')
      : [];
  const coloredRuns =
    runs.length > 1 && runs.filter((item) => item.color).length > 1 ? runs : undefined;
  return {
    ...(text.trim() ? { text } : {}),
    ...(color ? { color } : {}),
    ...(Number.isFinite(size) && size > 0 ? { fontSize: size } : {}),
    ...(['1', 'true'].includes(attr(run, 'b')) ? { bold: true } : {}),
    ...(['1', 'true'].includes(attr(run, 'i')) ? { italic: true } : {}),
    ...(Number.isFinite(spacing) && spacing ? { spacing } : {}),
    ...(coloredRuns ? { runs: coloredRuns } : {}),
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
    ...(text.spacing ? { shapeTextSpacing: text.spacing } : {}),
    ...(text.runs ? { shapeTextRuns: text.runs } : {}),
  };
}

/** SmartArt is not editable here, so it is imported as a static placeholder shape. */
const RELATIONSHIPS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAWING_NAMESPACE = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const DIAGRAMS_DIR = 'xl/diagrams';
const SMART_ART_ROLES: SmartArtRole[] = ['data', 'layout', 'quickStyle', 'colors'];
/** `dgm:relIds` attribute holding the id of each diagram part. */
const SMART_ART_REL_IDS: Record<SmartArtRole, string> = {
  data: 'dm',
  layout: 'lo',
  quickStyle: 'qs',
  colors: 'cs',
};
const SMART_ART_RELATIONSHIP_TYPES: Record<SmartArtRole, string> = {
  data: `${RELATIONSHIPS_NS}/diagramData`,
  layout: `${RELATIONSHIPS_NS}/diagramLayout`,
  quickStyle: `${RELATIONSHIPS_NS}/diagramQuickStyle`,
  colors: `${RELATIONSHIPS_NS}/diagramColors`,
};
const SMART_ART_CONTENT_TYPES: Record<SmartArtPart['kind'], string> = {
  data: 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml',
  layout: 'application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml',
  quickStyle: 'application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml',
  colors: 'application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml',
  other: 'application/vnd.openxmlformats-officedocument.drawingml.diagramDrawing+xml',
};

/** SmartArt captured at import, plus the placeholder it was turned into. */
type SmartArtCapture = Omit<SmartArtSource, 'uuid'> & {
  /** Index of the placeholder among the drawings the sheet produced. */
  placeholderIndex: number;
};

function anchorElements(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll('*')).filter(
    (element) => element.localName === 'twoCellAnchor' || element.localName === 'oneCellAnchor',
  );
}

function relationshipAttr(node: Element | undefined, name: string): string {
  if (!node) return '';
  return node.getAttributeNS(RELATIONSHIPS_NS, name) || attr(node, `r:${name}`);
}

/** Serializes a single element, namespace declarations included, so it can be parsed on its own. */
function standaloneXml(element: Element): string {
  return new XMLSerializer().serializeToString(element);
}

/** Content types the package declares per part, so copies keep the type the source used. */
function contentTypeOverrides(files: Parts): Record<string, string> {
  const data = files[CONTENT_TYPES_PART];
  if (!data) return {};
  const result: Record<string, string> = {};
  for (const override of descendants(parseXml(decoder.decode(data)), 'Override')) {
    const partName = attr(override, 'PartName').replace(/^\//, '');
    if (partName) result[partName] = attr(override, 'ContentType');
  }
  return result;
}

/**
 * Reads everything needed to write a SmartArt diagram back: the `<xdr:graphicFrame>` markup, the
 * `dgm:relIds` ids it uses and the diagram parts those ids point at. Editing a diagram is not
 * supported, so the bytes are only carried across the round trip.
 */
function captureSmartArt(
  files: Parts,
  drawingPath: string,
  anchor: Element,
): Omit<SmartArtSource, 'uuid'> | undefined {
  const frame = children(anchor, 'graphicFrame')[0];
  const relIds = descendants(frame, 'relIds')[0];
  if (!frame || !relIds) return undefined;
  const targets = relationshipTargets(files, drawingPath);
  const overrides = contentTypeOverrides(files);
  const parts: SmartArtPart[] = [];
  const seen = new Set<string>();
  const add = (path: string, kind: SmartArtPart['kind']) => {
    const bytes = files[path];
    if (!bytes || seen.has(path)) return;
    seen.add(path);
    const contentType = overrides[path];
    parts.push({
      name: path.slice(DIAGRAMS_DIR.length + 1),
      kind,
      bytes,
      ...(contentType ? { contentType } : {}),
    });
  };
  const relationshipIds: Partial<Record<SmartArtRole, string>> = {};
  for (const role of SMART_ART_ROLES) {
    const id = relationshipAttr(relIds, SMART_ART_REL_IDS[role]);
    const path = targets[id];
    if (!id || !path) continue;
    relationshipIds[role] = id;
    add(path, role);
    const relsPath = relationshipPartPath(path);
    if (!files[relsPath]) continue;
    add(relsPath, 'other');
    // A diagram data part points at its pre-rendered drawing through its own relationships.
    for (const target of Object.values(relationshipTargets(files, path))) {
      if (target.startsWith(`${DIAGRAMS_DIR}/`)) add(target, 'other');
    }
  }
  if (!parts.some((part) => part.kind === 'data')) return undefined;
  return { frame: standaloneXml(frame), relationshipIds, parts };
}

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

function parseDrawing(
  files: Parts,
  sheetPath: string,
  sheetId: string,
): { drawings: DrawingElement[]; smartArt: SmartArtCapture[] } {
  const drawingPath = drawingPartPath(files, sheetPath);
  const drawingData = drawingPath ? files[drawingPath] : undefined;
  if (!drawingPath || !drawingData) return { drawings: [], smartArt: [] };
  const drawings: DrawingElement[] = [];
  const smartArt: SmartArtCapture[] = [];
  for (const anchor of anchorElements(parseXml(decoder.decode(drawingData)))) {
    const shape = parseShape(anchor, sheetId);
    if (shape) {
      drawings.push(shape);
      continue;
    }
    const placeholder = parseSmartArt(anchor, sheetId);
    if (!placeholder) continue;
    const capture = captureSmartArt(files, drawingPath, anchor);
    if (capture) smartArt.push({ ...capture, placeholderIndex: drawings.length });
    drawings.push(placeholder);
  }
  return { drawings, smartArt };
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

const THEME_PART = 'xl/theme/theme1.xml';
const STYLE_PART = 'xl/styles.xml';

/** `<a:clrScheme>` slots that map onto a `WorkbookTheme` colour key. */
const THEME_COLOR_SLOTS: Record<string, string> = {
  dk1: 'text1',
  lt1: 'background1',
  dk2: 'text2',
  lt2: 'background2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hyperlink',
  folHlink: 'followedHyperlink',
};

/**
 * `WorkbookTheme` colour keys and the index a `<color theme="N"/>` reference uses. OOXML numbers
 * the `clrScheme` slots lt1, dk1, lt2, dk2, accent1…6, hlink, followedLink, so the text and
 * background slots come first and the accents start at 4.
 */
const THEME_COLOR_INDEXES: Record<string, number> = {
  background1: 0,
  text1: 1,
  background2: 2,
  text2: 3,
  accent1: 4,
  accent2: 5,
  accent3: 6,
  accent4: 7,
  accent5: 8,
  accent6: 9,
  hyperlink: 10,
  followedHyperlink: 11,
};

const THEME_INDEX_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(THEME_COLOR_INDEXES).map(([key, index]) => [String(index), key]),
);

/**
 * Parses a `theme:accent1` / `theme:accent1;tint=0.4` style value into the OOXML
 * `<color theme="N" tint="T"/>` reference it came from.
 */
function parseThemeColor(value: string | undefined): { index: number; tint?: number } | undefined {
  if (!value?.startsWith('theme:')) return undefined;
  const [key, ...options] = value.slice('theme:'.length).split(';');
  const index = THEME_COLOR_INDEXES[key.trim().toLowerCase()];
  if (index === undefined) return undefined;
  const tint = options
    .map((option) => option.split('='))
    .find(([name]) => name?.trim().toLowerCase() === 'tint')?.[1];
  const parsed = tint === undefined ? Number.NaN : Number(tint);
  return Number.isFinite(parsed) && parsed !== 0 ? { index, tint: parsed } : { index };
}

/** The theme typeface of a `theme:major` / `theme:minor` font family. */
function themeTypeface(value: string | undefined): string | undefined {
  const key = value?.toLowerCase();
  if (key === 'theme:major') return '+mj-lt';
  if (key === 'theme:minor') return '+mn-lt';
  return undefined;
}

/** `+mn-lt` / `+mj-ea` style typefaces are references into the theme's font scheme. */
function themeFontFamily(typeface: string): string | undefined {
  if (/^\+mj-/i.test(typeface)) return 'theme:major';
  if (/^\+mn-/i.test(typeface)) return 'theme:minor';
  return undefined;
}

function schemeColor(node: Element | undefined): string | undefined {
  const srgb = srgbColor(children(node, 'srgbClr')[0]);
  if (srgb) return srgb;
  const last = attr(children(node, 'sysClr')[0], 'lastClr');
  return /^[0-9a-f]{6}$/i.test(last) ? `#${last.toUpperCase()}` : undefined;
}

function schemeFont(block: Element | undefined): string | undefined {
  const typeface = attr(children(block, 'latin')[0], 'typeface').trim();
  return typeface || undefined;
}

/**
 * Reads `xl/theme/theme1.xml` back into a `WorkbookTheme`. Excel names the part after the theme
 * plus a " Theme" suffix ("Office Theme"), which is stripped so files written by Excel map onto
 * the built-in theme catalogue.
 */
export function parseWorkbookTheme(files: Parts): WorkbookTheme | undefined {
  const data = files[THEME_PART];
  if (!data) return undefined;
  const doc = parseXml(decoder.decode(data));
  const theme = descendants(doc, 'theme')[0];
  const scheme = descendants(doc, 'clrScheme')[0];
  if (!theme || !scheme) return undefined;
  const colors: Record<string, string> = {};
  for (const [slot, key] of Object.entries(THEME_COLOR_SLOTS)) {
    const color = schemeColor(children(scheme, slot)[0]);
    if (color) colors[key] = color;
  }
  if (!Object.keys(colors).length) return undefined;
  const fontScheme = descendants(doc, 'fontScheme')[0];
  const name = (attr(theme, 'name') || attr(scheme, 'name')).replace(/\s+theme$/i, '').trim();
  return {
    name: name || DEFAULT_WORKBOOK_THEME.name,
    colors,
    fonts: {
      major: schemeFont(children(fontScheme, 'majorFont')[0]) ?? DEFAULT_WORKBOOK_THEME.fonts.major,
      minor: schemeFont(children(fontScheme, 'minorFont')[0]) ?? DEFAULT_WORKBOOK_THEME.fonts.minor,
    },
  };
}

function booleanElement(node: Element, local: string): boolean | undefined {
  const element = children(node, local)[0];
  if (!element) return undefined;
  return !['0', 'false'].includes(attr(element, 'val').toLowerCase());
}

/**
 * Reads the colour of a `<color>` / `<fgColor>` element. With `themeRefs` a `<color theme="N"/>`
 * reference is kept as `theme:accent1` instead of being dropped, so named styles can round trip
 * it; cells keep reading the resolved `rgb` value.
 */
function colorValue(node: Element | undefined, themeRefs: boolean): string | undefined {
  if (themeRefs) {
    const key = THEME_INDEX_COLORS[attr(node, 'theme').trim()];
    if (key) {
      const tint = Number(attr(node, 'tint').trim());
      // Tint is kept on the reference so a named style keeps following the theme.
      return Number.isFinite(tint) && tint !== 0 ? `theme:${key};tint=${tint}` : `theme:${key}`;
    }
  }
  return argb(node);
}

function parseFontXml(node: Element | undefined, themeRefs = false): Partial<StyleType> {
  const result: Partial<StyleType> = {};
  if (!node) return result;
  const size = Number(attr(children(node, 'sz')[0], 'val'));
  if (Number.isFinite(size) && size > 0) result.fontSize = size;
  const family = attr(children(node, 'name')[0], 'val');
  if (family) result.fontFamily = (themeRefs && themeFontFamily(family)) || family;
  if (booleanElement(node, 'b')) result.isBold = true;
  if (booleanElement(node, 'i')) result.isItalic = true;
  if (booleanElement(node, 'strike')) result.isStrike = true;
  const underline = children(node, 'u')[0];
  if (underline) {
    result.underline = attr(underline, 'val').toLowerCase().includes('double')
      ? EUnderLine.DOUBLE
      : EUnderLine.SINGLE;
  }
  const color = colorValue(children(node, 'color')[0], themeRefs);
  if (color) result.fontColor = color;
  return result;
}

function parseFillXml(node: Element | undefined, themeRefs = false): Partial<StyleType> {
  const pattern = children(node, 'patternFill')[0];
  if (!pattern || attr(pattern, 'patternType') === 'none') return {};
  const color =
    colorValue(children(pattern, 'fgColor')[0], themeRefs) ??
    colorValue(children(pattern, 'bgColor')[0], themeRefs);
  return color ? { fillColor: color } : {};
}

function parseBorderXml(node: Element | undefined, themeRefs = false): Partial<StyleType> {
  const result: Partial<StyleType> = {};
  if (!node) return result;
  for (const [local, key] of BORDER_SIDE_KEYS) {
    const side = children(node, local)[0];
    const type = attr(side, 'style');
    if (!BORDER_TYPES.includes(type as BorderType)) continue;
    const color = colorValue(children(side, 'color')[0], themeRefs) ?? '#000000';
    result[key] = { type: type as BorderType, color };
  }
  return result;
}

const BORDER_SIDE_KEYS = [
  ['left', 'borderLeft'],
  ['right', 'borderRight'],
  ['top', 'borderTop'],
  ['bottom', 'borderBottom'],
] as const;

type StyleSheetParts = {
  fonts: Array<Partial<StyleType>>;
  fills: Array<Partial<StyleType>>;
  borders: Array<Partial<StyleType>>;
  numberFormats: Record<number, string>;
};

/** Resolves the `fontId` / `fillId` / `borderId` / `numFmtId` references of an `<xf>`. */
function parseXfStyle(xf: Element | undefined, parts: StyleSheetParts): Partial<StyleType> {
  if (!xf) return {};
  const result: Partial<StyleType> = {
    ...parts.fonts[Number(attr(xf, 'fontId'))],
    ...parts.fills[Number(attr(xf, 'fillId'))],
    ...parts.borders[Number(attr(xf, 'borderId'))],
  };
  const numFmtId = Number(attr(xf, 'numFmtId') || 0);
  const formatCode =
    parts.numberFormats[numFmtId] ??
    NUMBER_FORMAT_LIST.find((item) => item.id === numFmtId)?.formatCode;
  if (formatCode && formatCode !== DEFAULT_FORMAT_CODE) result.numberFormat = formatCode;
  const alignment = children(xf, 'alignment')[0];
  if (alignment) {
    const horizontal = HORIZONTAL.indexOf(attr(alignment, 'horizontal'));
    if (horizontal >= 0) result.horizontalAlign = horizontal as EHorizontalAlign;
    const vertical = VERTICAL.indexOf(attr(alignment, 'vertical'));
    if (vertical >= 0) result.verticalAlign = vertical as EVerticalAlign;
    if (['1', 'true'].includes(attr(alignment, 'wrapText').toLowerCase())) result.isWrapText = true;
    const indent = Number(attr(alignment, 'indent'));
    if (Number.isFinite(indent) && indent > 0) result.indent = indent;
    const rotation = Number(attr(alignment, 'textRotation'));
    if (Number.isFinite(rotation) && rotation && Math.abs(rotation) <= 90) {
      result.textRotation = rotation;
    }
  }
  if (['0', 'false'].includes(attr(children(xf, 'protection')[0], 'locked').toLowerCase())) {
    result.locked = false;
  }
  return result;
}

/**
 * Reads the named styles of `xl/styles.xml`: `<cellStyles>` holds the names and their
 * `<cellStyleXfs>` index, and each `<cellXfs>` entry that points at one of those `xfId`s
 * identifies the named style its cells were written with.
 */
export function parseNamedStyles(files: Parts): {
  namedStyles: NamedStyle[];
  styleNames: Record<number, string>;
} {
  const data = files[STYLE_PART];
  if (!data) return { namedStyles: [], styleNames: {} };
  const doc = parseXml(decoder.decode(data));
  const root = doc.documentElement;
  const parts: StyleSheetParts = {
    // Named styles keep `theme:` colour and font references so they alone stay theme-aware.
    fonts: children(children(root, 'fonts')[0], 'font').map((font) => parseFontXml(font, true)),
    fills: children(children(root, 'fills')[0], 'fill').map((fill) => parseFillXml(fill, true)),
    borders: children(children(root, 'borders')[0], 'border').map((border) =>
      parseBorderXml(border, true),
    ),
    numberFormats: Object.fromEntries(
      children(children(root, 'numFmts')[0], 'numFmt').map((item) => [
        Number(attr(item, 'numFmtId')),
        attr(item, 'formatCode'),
      ]),
    ),
  };
  const styleXfs = children(children(root, 'cellStyleXfs')[0], 'xf');
  const namesByXfId: Record<number, string> = {};
  const namedStyles: NamedStyle[] = [];
  for (const entry of children(children(root, 'cellStyles')[0], 'cellStyle')) {
    const name = attr(entry, 'name').trim();
    const builtinId = attr(entry, 'builtinId');
    // Excel's own "Normal" style carries no formatting; built-in styles are skipped as well.
    if (!name || name.length > 255 || name.toLowerCase() === 'normal') continue;
    if (!entry.hasAttribute('xfId') || (builtinId && Number(builtinId) !== 0)) continue;
    const xfId = Number(attr(entry, 'xfId'));
    // Duplicate names would be rejected by the model, and one xf can only be one named style.
    if (!Number.isInteger(xfId) || namesByXfId[xfId] !== undefined) continue;
    if (namedStyles.some((style) => style.name.toLowerCase() === name.toLowerCase())) continue;
    namesByXfId[xfId] = name;
    namedStyles.push({ name, style: parseXfStyle(styleXfs[xfId], parts) });
  }
  const styleNames: Record<number, string> = {};
  children(children(root, 'cellXfs')[0], 'xf').forEach((xf, index) => {
    if (!xf.hasAttribute('xfId')) return;
    const name = namesByXfId[Number(attr(xf, 'xfId'))];
    if (name) styleNames[index] = name;
  });
  return { namedStyles, styleNames };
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

const VBA_PROJECT_PART = 'xl/vbaProject.bin';
const VBA_SIGNATURE_PART = 'xl/vbaProjectSignature.bin';
const VBA_PROJECT_CONTENT_TYPE = 'application/vnd.ms-office.vbaProject';
const VBA_SIGNATURE_CONTENT_TYPE = 'application/vnd.ms-office.vbaProjectSignature';
const VBA_PROJECT_RELATIONSHIP =
  'http://schemas.microsoft.com/office/2006/relationships/vbaProject';
const VBA_SIGNATURE_RELATIONSHIP =
  'http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature';
const CONTENT_TYPES_PART = '[Content_Types].xml';
const WORKBOOK_RELS_PART = 'xl/_rels/workbook.xml.rels';

/**
 * Reads the macro payload of an imported package. The bytes are never parsed or run, they are
 * only carried across the import so export can write the package back unchanged.
 */
export function readVbaProject(files: Parts): VbaProjectParts | undefined {
  const project = files[VBA_PROJECT_PART];
  if (!project?.length) return undefined;
  const signature = files[VBA_SIGNATURE_PART];
  return { project, ...(signature?.length ? { signature } : {}) };
}

export type TableMetadata = {
  totalRow: boolean;
  columns: Array<{ name?: string; totalFunction?: string }>;
  filters: Record<string, FilterValue>;
};

/**
 * Reads the table parts of a package: name, totals row flag, column captions with their totals
 * function, and the auto filter each table carries. Header-row values live in the sheet itself;
 * this only exposes the table definition.
 */
export function parseTables(files: Record<string, Uint8Array>): Record<string, TableMetadata> {
  return Object.fromEntries(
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
}

/** Reads table metadata straight from the package bytes. */
export function readTableMetadata(data: Uint8Array): Record<string, TableMetadata> {
  return parseTables(unzipSync(data));
}

export function readSheetExtras(data: Uint8Array) {
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  const dxfs = parseDxfs(files);
  const tables = parseTables(files);
  // Drawings are parsed once per sheet: shapes and SmartArt share the same part.
  const parsedDrawings = new Map<string, ReturnType<typeof parseDrawing>>();
  const parsedDrawing = (sheetName: string, sheetId: string) => {
    const key = `${sheetId}\u0000${sheetName}`;
    const cached = parsedDrawings.get(key);
    if (cached) return cached;
    const path = paths[sheetName];
    const parsed = path
      ? parseDrawing(files, path, sheetId)
      : { drawings: [] as DrawingElement[], smartArt: [] as SmartArtCapture[] };
    parsedDrawings.set(key, parsed);
    return parsed;
  };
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
    namedStyles() {
      return parseNamedStyles(files);
    },
    workbookTheme() {
      return parseWorkbookTheme(files);
    },
    /** Raw VBA parts of a macro-enabled package; `undefined` for a macro-free one. */
    vbaProject() {
      return readVbaProject(files);
    },
    charts(sheetName: string, sheetId: string, nameToId: Record<string, string>) {
      const path = paths[sheetName];
      return path ? parseCharts(files, path, sheetId, nameToId) : [];
    },
    shapes(sheetName: string, sheetId: string) {
      return parsedDrawing(sheetName, sheetId).drawings;
    },
    /** SmartArt of a sheet: a placeholder drawing plus the raw source export restores it from. */
    smartArt(sheetName: string, sheetId: string) {
      return parsedDrawing(sheetName, sheetId).smartArt;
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
  sheets: Array<{
    sheetName: string;
    shapes: Array<{
      rotation?: number;
      textBox?: boolean;
      letterSpacing?: number;
      runs?: Array<{ text: string; color?: string }>;
    }>;
  }>,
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
      if (options.letterSpacing) {
        const spc = String(Math.round(options.letterSpacing * 100));
        for (const name of ['rPr', 'endParaRPr', 'defRPr']) {
          for (const run of descendants(sp, name)) {
            run.setAttribute('spc', spc);
            updated = true;
          }
        }
      }
      // Excelize writes each rich-text run as its own paragraph; a real rich-text shape keeps
      // the runs inside one paragraph. Merge them back so the runs stay on a single line.
      const paragraphs = descendants(sp, 'p');
      if (options.runs && options.runs.length > 1 && paragraphs.length === options.runs.length) {
        const target = paragraphs[0];
        for (const extra of paragraphs.slice(1)) {
          for (const run of Array.from(children(extra, 'r'))) {
            target.appendChild(run);
          }
          extra.remove();
        }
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

function hexColor(value: string): string | undefined {
  const hex = value.replace(/^#/, '').toUpperCase();
  return /^[0-9A-F]{6}$/.test(hex) ? hex : undefined;
}

/** Rewrites the `<a:theme>` part in place so Excel keeps its full format scheme and namespaces. */
export function patchThemeXml(xml: string, theme: WorkbookTheme): string {
  const name = escapeXml(theme.name);
  let updated = xml.replace(
    /(<(?:[A-Za-z0-9]+:)?(?:theme|clrScheme|fontScheme|fmtScheme)\b[^>]*?)\sname="[^"]*"/g,
    (_, head: string) => `${head} name="${name}"`,
  );
  for (const [slot, key] of Object.entries(THEME_COLOR_SLOTS)) {
    const hex = hexColor(theme.colors[key] ?? '');
    if (!hex) continue;
    const pattern = new RegExp(
      `<((?:[A-Za-z0-9]+:)?)${slot}\\b[^>]*?(?:/>|>[\\s\\S]*?</\\1${slot}>)`,
    );
    updated = updated.replace(
      pattern,
      (_, prefix: string) =>
        `<${prefix}${slot}><${prefix}srgbClr val="${hex}"/></${prefix}${slot}>`,
    );
  }
  for (const [block, typeface] of [
    ['majorFont', theme.fonts.major],
    ['minorFont', theme.fonts.minor],
  ] as const) {
    if (!typeface) continue;
    const pattern = new RegExp(
      `(<(?:[A-Za-z0-9]+:)?${block}\\b[^>]*>[\\s\\S]*?<)((?:[A-Za-z0-9]+:)?latin)\\b([^>]*?)(/?>)`,
    );
    updated = updated.replace(
      pattern,
      (_, head: string, tag: string, attrs: string, close: string) => {
        const value = escapeXml(typeface);
        const next = /\btypeface="[^"]*"/.test(attrs)
          ? attrs.replace(/\btypeface="[^"]*"/, `typeface="${value}"`)
          : `${attrs} typeface="${value}"`;
        return `${head}${tag}${next}${close}`;
      },
    );
  }
  return updated;
}

export type WorkbookNamedStyleXf = {
  name: string;
  styleIndex: number;
  /** The named style definition, so `theme:` references can be written back as theme references. */
  style?: Partial<StyleType>;
};

function appendChildElement(doc: Document, parent: Element, local: string): Element {
  const element = parent.namespaceURI
    ? doc.createElementNS(parent.namespaceURI, parent.prefix ? `${parent.prefix}:${local}` : local)
    : doc.createElement(local);
  parent.appendChild(element);
  return element;
}

/**
 * Sets the `theme` (and optional `tint`) attributes of a colour element, dropping any concrete
 * colour it carried.
 */
function setThemeColor(element: Element, index: number, tint?: number) {
  element.removeAttribute('rgb');
  element.removeAttribute('indexed');
  element.removeAttribute('auto');
  element.setAttribute('theme', String(index));
  if (tint === undefined) element.removeAttribute('tint');
  else element.setAttribute('tint', String(tint));
}

/**
 * Copies a `<font>` entry so it references the theme's colour / typeface, and returns its index.
 * The copy keeps the resolved formatting as a base; the original entry stays untouched because
 * the cell `xf`s keep pointing at it.
 */
function appendThemeFont(
  doc: Document,
  fonts: Element,
  sourceId: number,
  style: Partial<StyleType>,
): number | undefined {
  const source = children(fonts, 'font')[sourceId];
  const reference = parseThemeColor(style.fontColor);
  const typeface = themeTypeface(style.fontFamily);
  if (!source || (reference === undefined && !typeface)) return undefined;
  const clone = source.cloneNode(true) as Element;
  if (typeface) {
    const name = children(clone, 'name')[0] ?? appendChildElement(doc, clone, 'name');
    name.setAttribute('val', typeface);
  }
  if (reference) {
    setThemeColor(
      children(clone, 'color')[0] ?? appendChildElement(doc, clone, 'color'),
      reference.index,
      reference.tint,
    );
  }
  fonts.appendChild(clone);
  return children(fonts, 'font').length - 1;
}

/** Copies a `<fill>` entry so its pattern colour references the theme, and returns its index. */
function appendThemeFill(
  doc: Document,
  fills: Element,
  sourceId: number,
  style: Partial<StyleType>,
): number | undefined {
  const reference = parseThemeColor(style.fillColor);
  const source = children(fills, 'fill')[sourceId];
  const pattern = children(source, 'patternFill')[0];
  if (!reference || !pattern) return undefined;
  const clone = source.cloneNode(true) as Element;
  const clonedPattern = children(clone, 'patternFill')[0];
  const color =
    children(clonedPattern, 'fgColor')[0] ?? appendChildElement(doc, clonedPattern, 'fgColor');
  setThemeColor(color, reference.index, reference.tint);
  fills.appendChild(clone);
  return children(fills, 'fill').length - 1;
}

/** Copies a `<border>` entry so its themed sides reference the theme, and returns its index. */
function appendThemeBorder(
  doc: Document,
  borders: Element,
  sourceId: number,
  style: Partial<StyleType>,
): number | undefined {
  const sides = BORDER_SIDE_KEYS.flatMap(([local, key]) => {
    const border = style[key];
    const reference = parseThemeColor(border?.color);
    return reference && border ? [{ local, reference, type: border.type }] : [];
  });
  const source = children(borders, 'border')[sourceId];
  if (!source || sides.length === 0) return undefined;
  const clone = source.cloneNode(true) as Element;
  for (const { local, reference, type } of sides) {
    const side = children(clone, local)[0];
    if (!side) continue;
    side.setAttribute('style', type);
    setThemeColor(
      children(side, 'color')[0] ?? appendChildElement(doc, side, 'color'),
      reference.index,
      reference.tint,
    );
  }
  borders.appendChild(clone);
  return children(borders, 'border').length - 1;
}

/** Points a named style's `<xf>` at entries that carry OOXML theme references. */
function applyThemeReferences(
  doc: Document,
  xf: Element,
  style: Partial<StyleType>,
  fonts: Element | undefined,
  fills: Element | undefined,
  borders: Element | undefined,
) {
  if (fonts) {
    const fontId = appendThemeFont(doc, fonts, Number(attr(xf, 'fontId') || 0), style);
    if (fontId !== undefined) xf.setAttribute('fontId', String(fontId));
  }
  if (fills) {
    const fillId = appendThemeFill(doc, fills, Number(attr(xf, 'fillId') || 0), style);
    if (fillId !== undefined) xf.setAttribute('fillId', String(fillId));
  }
  if (borders) {
    const borderId = appendThemeBorder(doc, borders, Number(attr(xf, 'borderId') || 0), style);
    if (borderId !== undefined) xf.setAttribute('borderId', String(borderId));
  }
}

/**
 * Adds one `<cellStyleXfs>` entry and one `<cellStyles>` entry per named style, reusing the
 * `<cellXfs>` entry that already holds its resolved formatting, then points the `<cellXfs>`
 * entries of named-style cells at them through `xfId`. Excelize's own entries are preserved.
 * Named styles that were defined with `theme:` colour / font references get those references
 * back on the style entry, so they keep following the workbook theme after a round trip.
 */
export function patchStylesXml(
  xml: string,
  namedStyles: WorkbookNamedStyleXf[],
  cellStyles: Record<number, string>,
): string {
  if (!namedStyles.length) return xml;
  const doc = parseXml(xml);
  const root = doc.documentElement;
  const styleXfs = children(root, 'cellStyleXfs')[0];
  const cellXfs = children(root, 'cellXfs')[0];
  const styles = children(root, 'cellStyles')[0];
  const fonts = children(root, 'fonts')[0];
  const fills = children(root, 'fills')[0];
  const borders = children(root, 'borders')[0];
  if (!styleXfs || !cellXfs || !styles) return xml;

  const cellXfNodes = children(cellXfs, 'xf');
  const styleXfCount = children(styleXfs, 'xf').length;
  const xfIdByName = new Map<string, number>();
  for (const { name, styleIndex, style } of namedStyles) {
    const source = cellXfNodes[styleIndex];
    if (!source || xfIdByName.has(name)) continue;
    const clone = source.cloneNode(true) as Element;
    clone.removeAttribute('xfId');
    if (style) applyThemeReferences(doc, clone, style, fonts, fills, borders);
    styleXfs.appendChild(clone);
    xfIdByName.set(name, styleXfCount + xfIdByName.size);
  }
  if (fonts) fonts.setAttribute('count', String(children(fonts, 'font').length));
  if (fills) fills.setAttribute('count', String(children(fills, 'fill').length));
  if (borders) borders.setAttribute('count', String(children(borders, 'border').length));
  const template = children(styles, 'cellStyle')[0];
  for (const [name, xfId] of xfIdByName) {
    const entry = template
      ? (template.cloneNode(false) as Element)
      : doc.createElementNS(
          styles.namespaceURI,
          styles.prefix ? `${styles.prefix}:cellStyle` : 'cellStyle',
        );
    entry.setAttribute('name', name);
    entry.setAttribute('xfId', String(xfId));
    entry.setAttribute('builtinId', '0');
    styles.appendChild(entry);
  }
  // `xfId` only names the parent style; the resolved formatting stays on each cell xf, so the
  // appearance of the workbook does not change.
  for (const [index, name] of Object.entries(cellStyles)) {
    const xf = cellXfNodes[Number(index)];
    const xfId = xfIdByName.get(name);
    if (xf && xfId !== undefined) xf.setAttribute('xfId', String(xfId));
  }
  styleXfs.setAttribute('count', String(children(styleXfs, 'xf').length));
  styles.setAttribute('count', String(children(styles, 'cellStyle').length));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${new XMLSerializer().serializeToString(doc)}`;
}

/**
 * Gives every named style that is actually applied its own `<cellXfs>` entry and points the cells
 * at it. Excelize reuses the same style id for identical formatting, so without this step two
 * named styles with the same format would collapse into whichever name was written first.
 */
function assignNamedStyleCellXfs(
  files: Parts,
  namedStyles: WorkbookNamedStyleXf[],
  cellStyleRefs: Record<string, string[]>,
): boolean {
  const stylePart = files[STYLE_PART];
  const wanted = namedStyles.filter(({ name }) => cellStyleRefs[name]?.length);
  if (!stylePart || !wanted.length) return false;
  const doc = parseXml(decoder.decode(stylePart));
  const root = doc.documentElement;
  const cellXfs = children(root, 'cellXfs')[0];
  const styles = children(root, 'cellStyles')[0];
  if (!cellXfs || !styles) return false;
  const xfIdByName = new Map(
    children(styles, 'cellStyle').map((style) => [
      attr(style, 'name'),
      Number(attr(style, 'xfId')),
    ]),
  );
  const xfNodes = children(cellXfs, 'xf');
  const bySheet = new Map<string, Map<string, number>>();
  let next = xfNodes.length;
  for (const { name, styleIndex } of wanted) {
    const xfId = xfIdByName.get(name);
    const source = xfNodes[styleIndex];
    if (xfId === undefined || !source) continue;
    const clone = source.cloneNode(true) as Element;
    clone.setAttribute('xfId', String(xfId));
    cellXfs.appendChild(clone);
    for (const reference of cellStyleRefs[name]) {
      const separator = reference.lastIndexOf('!');
      const sheet = reference.slice(0, separator);
      const refs = bySheet.get(sheet) ?? new Map<string, number>();
      refs.set(reference.slice(separator + 1), next);
      bySheet.set(sheet, refs);
    }
    next++;
  }
  cellXfs.setAttribute('count', String(next));
  files[STYLE_PART] = encoder.encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${new XMLSerializer().serializeToString(doc)}`,
  );
  const paths = sheetPaths(files);
  for (const [sheet, refs] of bySheet) {
    const path = paths[sheet];
    if (!path) continue;
    let xml = decoder.decode(files[path]);
    for (const [ref, index] of refs) {
      const pattern = new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*>`);
      xml = xml.replace(pattern, (tag) =>
        /\bs="\d+"/.test(tag)
          ? tag.replace(/\bs="\d+"/, `s="${index}"`)
          : tag.replace(/\s*\/?>$/, (end) => ` s="${index}"${end}`),
      );
    }
    files[path] = encoder.encode(xml);
  }
  return true;
}

export type WorkbookStyles = {
  theme?: WorkbookTheme;
  /** Named styles and the `cellXfs` index that holds their resolved formatting. */
  namedStyles?: WorkbookNamedStyleXf[];
  /** `cellXfs` index → named style name for the cells that carried `styleName`. */
  cellStyles?: Record<number, string>;
  /** Named style name → `Sheet!A1` of the cells that carry it. */
  cellStyleRefs?: Record<string, string[]>;
};

/** Writes the workbook theme and named styles back into the package Excelize produced. */
export function injectWorkbookStyles(data: Uint8Array, styles: WorkbookStyles): Uint8Array {
  const files = unzipSync(data);
  let changed = false;
  const themePart = files[THEME_PART];
  if (styles.theme && themePart) {
    const xml = decoder.decode(themePart);
    const updated = patchThemeXml(xml, styles.theme);
    if (updated !== xml) {
      files[THEME_PART] = encoder.encode(updated);
      changed = true;
    }
  }
  const stylePart = files[STYLE_PART];
  if (stylePart && styles.namedStyles?.length) {
    const xml = decoder.decode(stylePart);
    const updated = patchStylesXml(xml, styles.namedStyles, styles.cellStyles ?? {});
    if (updated !== xml) {
      files[STYLE_PART] = encoder.encode(updated);
      changed = true;
    }
    if (
      styles.cellStyleRefs &&
      assignNamedStyleCellXfs(files, styles.namedStyles, styles.cellStyleRefs)
    ) {
      changed = true;
    }
  }
  return changed ? zipSync(files) : data;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Makes sure `[Content_Types].xml` declares the part, leaving an existing override untouched. */
function addContentTypeOverride(xml: string, partName: string, contentType: string): string {
  if (xml.includes(`PartName="${partName}"`)) return xml;
  const closing = xml.lastIndexOf('</Types>');
  if (closing < 0) throw new Error('Excelize returned a workbook without a content type list');
  const override = `<Override PartName="${partName}" ContentType="${contentType}"/>`;
  return `${xml.slice(0, closing)}${override}${xml.slice(closing)}`;
}

/** Lowest `rId` that the workbook relationships part does not use yet. */
function freeRelationshipId(xml: string): string {
  const used = new Set(
    Array.from(xml.matchAll(/\bId="([^"]+)"/g), (match: RegExpMatchArray) => match[1]),
  );
  let index = 1;
  while (used.has(`rId${index}`)) index++;
  return `rId${index}`;
}

/** Adds a workbook → part relationship, keeping existing ones untouched. */
function addWorkbookRelationship(xml: string, type: string, target: string): string {
  if (xml.includes(`Type="${type}"`)) return xml;
  const closing = xml.lastIndexOf('</Relationships>');
  if (closing < 0) throw new Error('Excelize returned a workbook without a relationships list');
  const relationship = `<Relationship Id="${freeRelationshipId(xml)}" Type="${type}" Target="${target}"/>`;
  return `${xml.slice(0, closing)}${relationship}${xml.slice(closing)}`;
}

/**
 * Writes the VBA parts of the imported package back into the package Excelize produced, together
 * with the content type overrides and workbook relationships that point at them. The bytes are
 * copied verbatim, so macros survive the round trip and are still never executed by this code.
 */
export function injectVbaProject(data: Uint8Array, vba?: VbaProjectParts): Uint8Array {
  if (!vba) return data;
  const files = unzipSync(data);
  const parts: Array<{ path: string; bytes: Uint8Array; contentType: string; type: string }> = [
    {
      path: VBA_PROJECT_PART,
      bytes: vba.project,
      contentType: VBA_PROJECT_CONTENT_TYPE,
      type: VBA_PROJECT_RELATIONSHIP,
    },
    ...(vba.signature
      ? [
          {
            path: VBA_SIGNATURE_PART,
            bytes: vba.signature,
            contentType: VBA_SIGNATURE_CONTENT_TYPE,
            type: VBA_SIGNATURE_RELATIONSHIP,
          },
        ]
      : []),
  ];
  let changed = false;
  for (const { path, bytes } of parts) {
    const existing = files[path];
    if (existing && sameBytes(existing, bytes)) continue;
    files[path] = bytes.slice();
    changed = true;
  }
  let contentTypes = decoder.decode(files[CONTENT_TYPES_PART] ?? new Uint8Array());
  let contentTypesChanged = false;
  let relationships = decoder.decode(files[WORKBOOK_RELS_PART] ?? new Uint8Array());
  let relationshipsChanged = false;
  for (const { path, contentType, type } of parts) {
    const updatedContentTypes = addContentTypeOverride(contentTypes, `/${path}`, contentType);
    if (updatedContentTypes !== contentTypes) {
      contentTypes = updatedContentTypes;
      contentTypesChanged = true;
    }
    const updatedRelationships = addWorkbookRelationship(
      relationships,
      type,
      path.slice('xl/'.length),
    );
    if (updatedRelationships !== relationships) {
      relationships = updatedRelationships;
      relationshipsChanged = true;
    }
  }
  if (contentTypesChanged) files[CONTENT_TYPES_PART] = encoder.encode(contentTypes);
  if (relationshipsChanged) files[WORKBOOK_RELS_PART] = encoder.encode(relationships);
  return changed || contentTypesChanged || relationshipsChanged ? zipSync(files) : data;
}

const EMPTY_RELATIONSHIPS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';

/** Diagram parts of a sheet's SmartArt and the placeholder shape they replace. */
export type SmartArtExportSheet = {
  sheetName: string;
  /** Shape drawings of the sheet, in the order Excelize writes them to the drawing part. */
  shapes: Array<{ uuid: string; width: number; height: number }>;
  sources: SmartArtSource[];
};

/** Lowest integer no `xl/diagrams/*N.xml` part of the package uses yet. */
function nextDiagramIndex(files: Parts): number {
  let index = 0;
  for (const path of Object.keys(files)) {
    const match = /^xl\/diagrams\/[A-Za-z]+(\d+)\.xml/.exec(path);
    if (match) index = Math.max(index, Number(match[1]));
  }
  return index + 1;
}

/** `xl/diagrams/data1.xml` style name, renumbered so a copy cannot collide with another diagram. */
function diagramPartPath(name: string, index: number): string {
  return `${DIAGRAMS_DIR}/${name.replace(/([A-Za-z]+)\d*(\.xml)/, `$1${index}$2`)}`;
}

/** Renumbers the sibling targets of a copied diagram relationships part. */
function renumberDiagramTargets(xml: string, index: number): string {
  return xml.replace(
    /(\bTarget=")([^"]*)(")/g,
    (_match, head: string, target: string, tail: string) =>
      `${head}${target.replace(/([A-Za-z]+)\d*(\.xml)/g, `$1${index}$2`)}${tail}`,
  );
}

/** Package-relative target from one part to another, e.g. `../diagrams/data1.xml`. */
function relativePartTarget(fromPath: string, toPath: string): string {
  const from = fromPath.split('/').slice(0, -1);
  const to = toPath.split('/');
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)].join('/');
}

/** Appends a relationship to a drawing part and reports the id it was given. */
function addDrawingRelationship(
  xml: string,
  type: string,
  target: string,
): { xml: string; id: string } {
  const closing = xml.lastIndexOf('</Relationships>');
  if (closing < 0) throw new Error('Excelize returned a drawing without a relationships list');
  const id = freeRelationshipId(xml);
  const relationship = `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
  return { xml: `${xml.slice(0, closing)}${relationship}${xml.slice(closing)}`, id };
}

/** Brings the `xdr:xfrm` of a restored `graphicFrame` in line with the placeholder's size. */
function resetGraphicFrameTransform(
  doc: Document,
  frame: Element,
  width: number,
  height: number,
): void {
  let transform = descendants(frame, 'xfrm')[0];
  if (!transform) {
    transform = doc.createElementNS(frame.namespaceURI ?? '', `${frame.prefix ?? 'xdr'}:xfrm`);
    frame.insertBefore(transform, frame.firstChild);
  }
  const xfrm = transform;
  const point = (local: string) => {
    const existing = children(xfrm, local)[0];
    if (existing) return existing;
    const created = doc.createElementNS(DRAWING_NAMESPACE, `a:${local}`);
    xfrm.appendChild(created);
    return created;
  };
  // Excel keeps the offsets at zero and lets the anchor place the frame.
  const offset = point('off');
  offset.setAttribute('x', '0');
  offset.setAttribute('y', '0');
  const extent = point('ext');
  extent.setAttribute('cx', String(Math.max(1, Math.round(width * 9525))));
  extent.setAttribute('cy', String(Math.max(1, Math.round(height * 9525))));
}

/**
 * Writes the SmartArt captured at import back into the package Excelize produced: the diagram parts
 * are copied under free names, declared in `[Content_Types].xml`, related to the sheet's drawing
 * part and attached to the anchor of the placeholder shape, which is replaced by the original
 * `graphicFrame`. A workbook without captured diagrams gains no diagram parts.
 */
export function injectSmartArt(data: Uint8Array, sheets: SmartArtExportSheet[]): Uint8Array {
  const targets = sheets.filter((sheet) => sheet.sources.length > 0);
  if (!targets.length) return data;
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  let contentTypes = decoder.decode(files[CONTENT_TYPES_PART] ?? new Uint8Array());
  let contentTypesChanged = false;
  let diagramIndex = nextDiagramIndex(files);
  let changed = false;
  for (const { sheetName, shapes, sources } of targets) {
    const sheetPath = paths[sheetName];
    const drawingPath = sheetPath ? drawingPartPath(files, sheetPath) : undefined;
    const drawingData = drawingPath ? files[drawingPath] : undefined;
    if (!drawingPath || !drawingData) continue;
    const relsPath = relationshipPartPath(drawingPath);
    const originalRelationships = files[relsPath]
      ? decoder.decode(files[relsPath])
      : EMPTY_RELATIONSHIPS;
    let relationships = originalRelationships;
    const doc = parseXml(decoder.decode(drawingData));
    const byUuid = new Map(sources.map((source) => [source.uuid, source]));
    let shapeIndex = 0;
    let updated = false;
    for (const anchor of anchorElements(doc)) {
      const sp = children(anchor, 'sp')[0];
      if (!sp) continue;
      const shape = shapes[shapeIndex++];
      const source = shape ? byUuid.get(shape.uuid) : undefined;
      if (!shape || !source) continue;
      const frame = parseXml(source.frame).documentElement;
      if (!frame || frame.localName !== 'graphicFrame') continue;
      const index = diagramIndex++;
      const relationshipIds: Partial<Record<SmartArtRole, string>> = {};
      for (const part of source.parts) {
        const path = diagramPartPath(part.name, index);
        const rels = part.name.endsWith('.rels');
        files[path] = rels
          ? encoder.encode(renumberDiagramTargets(decoder.decode(part.bytes), index))
          : part.bytes.slice();
        if (rels) continue;
        const contentType = part.contentType ?? SMART_ART_CONTENT_TYPES[part.kind];
        const withOverride = addContentTypeOverride(contentTypes, `/${path}`, contentType);
        if (withOverride !== contentTypes) {
          contentTypes = withOverride;
          contentTypesChanged = true;
        }
        if (part.kind === 'other' || !source.relationshipIds[part.kind]) continue;
        const relationship = addDrawingRelationship(
          relationships,
          SMART_ART_RELATIONSHIP_TYPES[part.kind],
          relativePartTarget(drawingPath, path),
        );
        relationships = relationship.xml;
        relationshipIds[part.kind] = relationship.id;
      }
      const restored = doc.importNode(frame, true) as Element;
      resetGraphicFrameTransform(doc, restored, shape.width, shape.height);
      const relIds = descendants(restored, 'relIds')[0];
      for (const role of SMART_ART_ROLES) {
        const id = relationshipIds[role];
        if (id && relIds)
          relIds.setAttributeNS(RELATIONSHIPS_NS, `r:${SMART_ART_REL_IDS[role]}`, id);
      }
      anchor.replaceChild(restored, sp);
      updated = true;
    }
    if (!updated) continue;
    changed = true;
    files[drawingPath] = encoder.encode(new XMLSerializer().serializeToString(doc));
    if (relationships !== originalRelationships) files[relsPath] = encoder.encode(relationships);
  }
  if (!changed) return data;
  if (contentTypesChanged) files[CONTENT_TYPES_PART] = encoder.encode(contentTypes);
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
