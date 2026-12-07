import { unzipSync, zipSync } from 'fflate';
import type {
  AutoFilterItem,
  ConditionalFormatRule,
  FilterCondition,
  FilterValue,
  StyleType,
  ValidationOperator,
  ChartType,
  DrawingElement,
} from '../../types';
import {
  intToColumnName,
  parseReference,
  encodeModernProtectionHash,
  decodeModernProtectionHash,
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
  radarChart: 'radar',
  scatterChart: 'scatter',
  bubbleChart: 'bubble',
  areaChart: 'line',
};

function chartType(doc: Document): ChartType | undefined {
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    const type = CHART_ELEMENTS[element.localName];
    if (type) return type;
  }
  return undefined;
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

function parseCharts(
  files: Parts,
  sheetPath: string,
  sheetId: string,
  nameToId: Record<string, string>,
): DrawingElement[] {
  const sheetRelationships = relationshipTargets(files, sheetPath);
  const sheetXml = files[sheetPath];
  if (!sheetXml) return [];
  const drawingRelationId = descendants(
    parseXml(decoder.decode(sheetXml)),
    'drawing',
  )[0]?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const drawingPath = drawingRelationId ? sheetRelationships[drawingRelationId] : undefined;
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
      chartRange: range.toIRange(),
    });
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

/** AutoFilter criteria of a sheet, keyed by the column index relative to the filter range. */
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
        }
      }
    }
  }
  return result;
}

/** Legacy password hash of a protected sheet, if the file carries one. */
/**
 * Password hash of a protected sheet: the legacy `password` attribute, or a modern
 * `algorithmName` / `hashValue` / `saltValue` / `spinCount` set encoded for the model.
 * Algorithms WebCrypto cannot verify (MD2 / MD4 / MD5 / RIPEMD / WHIRLPOOL) yield undefined.
 */
export function parseProtectionPassword(doc: Document): string | undefined {
  const node = descendants(doc, 'sheetProtection')[0];
  if (!node) return undefined;
  const algorithmName = attr(node, 'algorithmName');
  const hashValue = attr(node, 'hashValue');
  const saltValue = attr(node, 'saltValue');
  const spinCount = Number(attr(node, 'spinCount') || 0);
  if (algorithmName && hashValue) {
    return isModernAlgorithm(algorithmName) && Number.isInteger(spinCount) && spinCount >= 0
      ? encodeModernProtectionHash({
          algorithmName,
          hashValue,
          saltValue,
          spinCount,
        })
      : undefined;
  }
  return attr(node, 'password') || undefined;
}

export function readSheetExtras(data: Uint8Array) {
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  const dxfs = parseDxfs(files);
  return {
    sheet(name: string) {
      const path = paths[name];
      const xml = path ? files[path] : undefined;
      return xml ? parseXml(decoder.decode(xml)) : undefined;
    },
    charts(sheetName: string, sheetId: string, nameToId: Record<string, string>) {
      const path = paths[sheetName];
      return path ? parseCharts(files, path, sheetId, nameToId) : [];
    },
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
          const modern = decodeModernProtectionHash(hash);
          const head = modern
            ? `algorithmName="${modern.algorithmName}" hashValue="${escapeXml(modern.hashValue)}" ` +
              `saltValue="${escapeXml(modern.saltValue)}" spinCount="${modern.spinCount}"`
            : `password="${escapeXml(hash)}"`;
          return `<sheetProtection ${head}${rest}${close}>`;
        }),
    })),
  );
}
