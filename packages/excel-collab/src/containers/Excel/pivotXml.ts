import { unzipSync, zipSync } from 'fflate';
import type {
  PivotAggregate,
  PivotCalculatedField,
  PivotDateUnit,
  PivotFieldGrouping,
  PivotFilter,
  PivotLayout,
  ResultType,
} from '../../types';
import { parseReference } from '../../util';
import { sheetPaths } from './sheetXml';

/**
 * Reads and writes the pivot-table parts of an .xlsx package that excelize-wasm does not expose:
 * `xl/pivotCache/*` (cache definition + cache records) and `xl/pivotTables/*`, together with the
 * relationships and content type overrides that register them.
 */

type Parts = Record<string, Uint8Array>;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const CONTENT_TYPES_PART = '[Content_Types].xml';
const WORKBOOK_PART = 'xl/workbook.xml';
const WORKBOOK_RELS_PART = 'xl/_rels/workbook.xml.rels';
const PIVOT_CACHE_DIR = 'xl/pivotCache';
const PIVOT_TABLE_DIR = 'xl/pivotTables';

const CACHE_DEFINITION_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml';
const CACHE_RECORDS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheRecords+xml';
const PIVOT_TABLE_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml';

const CACHE_DEFINITION_RELATIONSHIP = `${NS_REL}/pivotCacheDefinition`;
const CACHE_RECORDS_RELATIONSHIP = `${NS_REL}/pivotCacheRecords`;
const PIVOT_TABLE_RELATIONSHIP = `${NS_REL}/pivotTable`;

/** Aggregation → OOXML `dataField/@subtotal`. `countNums` is COUNT, `count` is COUNTA. */
const AGGREGATE_SUBTOTAL: Record<PivotAggregate, string> = {
  sum: 'sum',
  count: 'countNums',
  counta: 'count',
  average: 'average',
  max: 'max',
  min: 'min',
};

/**
 * OOXML `dataField/@subtotal` → aggregation. `count` is COUNTA (non-empty cells) and `countNums`
 * is COUNT (numeric cells only), so they map back onto `counta` and `count`.
 */
const SUBTOTAL_AGGREGATE: Record<string, PivotAggregate> = {
  sum: 'sum',
  count: 'counta',
  countNums: 'count',
  average: 'average',
  max: 'max',
  min: 'min',
};

/** Filter operator ←→ OOXML label-filter type. `=` uses a page-field item instead. */
const FILTER_CAPTION_TYPES: Record<string, string> = {
  '<>': 'captionNotEqual',
  '>': 'captionGreaterThan',
  '>=': 'captionGreaterThanOrEqual',
  '<': 'captionLessThan',
  '<=': 'captionLessThanOrEqual',
  contains: 'captionContains',
};

const CAPTION_FILTER_OPS: Record<string, PivotFilter['op']> = Object.fromEntries(
  Object.entries(FILTER_CAPTION_TYPES).map(([op, type]) => [type, op as PivotFilter['op']]),
);

const AGGREGATE_LABEL: Record<PivotAggregate, string> = {
  sum: 'Sum',
  count: 'Count',
  counta: 'Count',
  average: 'Average',
  max: 'Max',
  min: 'Min',
};

/** One source-column filter; the same shape the model persists. */
export type PivotFilterSpec = PivotFilter;

export type PivotValueFieldSpec = {
  /** 0-based column offset inside the source range. */
  col: number;
  agg: PivotAggregate;
  /** Custom label; the `Sum of <header>` caption is used when omitted. */
  name?: string;
};

/** Everything the writer needs about one pivot table. */
export type PivotExportTable = {
  name: string;
  /** Worksheet that holds the pivot output. */
  sheetName: string;
  sourceSheetName: string;
  /** A1 reference of the source range on `sourceSheetName`, e.g. `A1:D10`. */
  sourceRef: string;
  /** A1 reference of the pivot output on `sheetName`. */
  targetRef: string;
  headerRow: boolean;
  rowFields: number[];
  colFields: number[];
  valueFields: PivotValueFieldSpec[];
  /** Page/label filters applied to the source rows before aggregation. */
  filterFields?: PivotFilterSpec[];
  showGrandTotals: boolean;
  /** Sorts row groups by a value field total or by a row field label. */
  sortBy?: { field: number; order: 'asc' | 'desc'; by?: 'value' | 'label' };
  /** Row label layout; `tabular` when omitted. */
  layout?: PivotLayout;
  /** Computed source columns; their values are already appended to `headers` / `rows`. */
  calculatedFields?: PivotCalculatedField[];
  /** Bucketing applied to a row / column field before grouping, keyed by source column. */
  groupings?: PivotFieldGroupingSpec[];
  /** Column captions of the source range (its header row when `headerRow` is set). */
  headers: string[];
  /** Source data rows, without the header row. */
  rows: ResultType[][];
};

/** One grouped source column: the field index plus how it is bucketed. */
export type PivotFieldGroupingSpec = { col: number; grouping: PivotFieldGrouping };

/** What the reader recovers from the pivot parts; ranges are still sheet names + A1 references. */
export type ParsedPivotTable = Omit<PivotExportTable, 'rows'>;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseXml(text: string): Document | undefined {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (!doc || doc.getElementsByTagName('parsererror').length > 0) return undefined;
  if (doc.documentElement?.localName === 'parsererror') return undefined;
  return doc;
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

function relationshipPartPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return `${path.slice(0, slash)}/_rels/${path.slice(slash + 1)}.rels`;
}

function relationships(files: Parts, path: string): Array<{ type: string; target: string }> {
  const data = files[relationshipPartPath(path)];
  if (!data) return [];
  const doc = parseXml(decoder.decode(data));
  if (!doc) return [];
  const base = path.slice(0, path.lastIndexOf('/'));
  return descendants(doc, 'Relationship').map((relationship) => ({
    type: attr(relationship, 'Type'),
    target: resolvePackagePath(base, attr(relationship, 'Target')),
  }));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function defaultDataFieldName(agg: PivotAggregate, header: string): string {
  return `${AGGREGATE_LABEL[agg]} of ${header}`;
}

function valueXml(value: ResultType): string {
  if (typeof value === 'boolean') return `<b v="${value ? 1 : 0}"/>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<n v="${value}"/>`;
  return `<s v="${escapeXml(String(value))}"/>`;
}

function recordValueXml(value: ResultType | undefined): string {
  if (value === undefined || value === null || value === '') return '<m/>';
  return valueXml(value);
}

/** One `cacheField`: the distinct values plus the numeric extent of a value column. */
function cacheFieldXml(
  name: string,
  values: Array<ResultType | undefined>,
  formula?: string,
  grouping?: PivotFieldGrouping,
): string {
  const items: string[] = [];
  const seen = new Set<string>();
  let numbers = 0;
  let strings = 0;
  let blanks = false;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value === undefined || value === null || value === '') {
      blanks = true;
      continue;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      numbers++;
      min = Math.min(min, value);
      max = Math.max(max, value);
    } else strings++;
    const key = `${typeof value}:${String(value)}`;
    // Every distinct value is written: `sharedItems` is the pivot's item domain, so truncating it
    // would drop rows from the field's items in Excel. The count is bounded by the source rows.
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(valueXml(value));
  }
  const attributes = [
    `count="${items.length}"`,
    `containsString="${strings > 0 ? 1 : 0}"`,
    ...(numbers > 0 ? ['containsNumber="1"'] : []),
    ...(numbers > 0 && strings > 0 ? ['containsMixedTypes="1"'] : []),
    ...(blanks ? ['containsBlank="1"'] : []),
    ...(numbers > 0 ? [`minValue="${min}"`, `maxValue="${max}"`] : []),
  ];
  // A calculated field is a cache field with an item formula and no database column behind it.
  const formulaAttribute = formula ? ` formula="${escapeXml(formula)}" databaseField="0"` : '';
  return (
    `<cacheField name="${escapeXml(name)}" numFmtId="0"${formulaAttribute}>` +
    `<sharedItems ${attributes.join(' ')}>${items.join('')}</sharedItems>` +
    `${fieldGroupXml(grouping)}` +
    `</cacheField>`
  );
}

/** `rangePr@groupBy` is how Excel records a date / numeric grouping on a cache field. */
const GROUPING_OF_UNIT: Record<string, string> = {
  year: 'years',
  quarter: 'quarters',
  month: 'months',
  day: 'days',
};
const UNIT_OF_GROUPING: Record<string, PivotDateUnit> = {
  years: 'year',
  quarters: 'quarter',
  months: 'month',
  days: 'day',
};

function fieldGroupXml(grouping: PivotFieldGrouping | undefined): string {
  if (!grouping) return '';
  const range =
    grouping.type === 'date'
      ? `groupBy="${GROUPING_OF_UNIT[grouping.unit]}" autoStart="1" autoEnd="1"`
      : `groupBy="range" startNum="${grouping.start ?? 0}" groupInterval="${Math.abs(grouping.size) || 1}" autoStart="1" autoEnd="1"`;
  return `<fieldGroup base="0"><rangePr ${range}/></fieldGroup>`;
}

/** Reads the grouping Excel puts on a cache field; `range` means numeric intervals. */
function parseFieldGroup(field: Element): PivotFieldGrouping | undefined {
  const range = descendants(field, 'rangePr')[0];
  const groupBy = attr(range, 'groupBy');
  if (!groupBy) return undefined;
  if (groupBy === 'range') {
    const size = Math.abs(Number(attr(range, 'groupInterval'))) || 100;
    const start = Number(attr(range, 'startNum'));
    return { type: 'number', size, ...(Number.isFinite(start) ? { start } : {}) };
  }
  const unit = UNIT_OF_GROUPING[groupBy];
  return unit ? { type: 'date', unit } : undefined;
}

function cacheDefinitionXml(table: PivotExportTable): string {
  const columns = table.headers.map((_, col) => table.rows.map((row) => row?.[col]));
  const formulas = new Map(
    (table.calculatedFields ?? []).map((field) => [field.name.toLowerCase(), field.formula]),
  );
  const groupings = new Map((table.groupings ?? []).map((item) => [item.col, item.grouping]));
  const cacheFields = table.headers
    .map((name, col) =>
      cacheFieldXml(name, columns[col], formulas.get(name.toLowerCase()), groupings.get(col)),
    )
    .join('');
  return (
    `${XML_DECL}<pivotCacheDefinition xmlns="${NS_MAIN}" xmlns:r="${NS_REL}" r:id="rId1"` +
    ` refreshedBy="excel-collab" refreshOnLoad="1" createdVersion="6" refreshedVersion="6"` +
    ` minRefreshableVersion="3" recordCount="${table.rows.length}" upgradeOnRefresh="1">` +
    `<cacheSource type="worksheet">` +
    `<worksheetSource ref="${escapeXml(table.sourceRef)}" sheet="${escapeXml(table.sourceSheetName)}"/>` +
    `</cacheSource>` +
    `<cacheFields count="${table.headers.length}">${cacheFields}</cacheFields>` +
    `</pivotCacheDefinition>`
  );
}

function cacheRecordsXml(rows: ResultType[][], columnCount: number): string {
  const records = rows
    .map(
      (row) =>
        `<r>${Array.from({ length: columnCount }, (_, col) => recordValueXml(row?.[col])).join('')}</r>`,
    )
    .join('');
  return (
    `${XML_DECL}<pivotCacheRecords xmlns="${NS_MAIN}" xmlns:r="${NS_REL}" count="${rows.length}">` +
    `${records}</pivotCacheRecords>`
  );
}

function dataFieldXml(field: PivotValueFieldSpec, headers: string[]): string {
  const name = field.name ?? defaultDataFieldName(field.agg, headers[field.col] ?? '');
  return (
    `<dataField name="${escapeXml(name)}" fld="${field.col}" baseField="0" baseItem="0"` +
    ` subtotal="${AGGREGATE_SUBTOTAL[field.agg]}"/>`
  );
}

/** `<rowFields>` / `<colFields>` reference the 0-based pivot field (source column) index. */
function axisFieldsXml(local: 'rowFields' | 'colFields', columns: number[]): string {
  const fields = columns.map((col) => `<field x="${col}"/>`).join('');
  return `<${local} count="${columns.length}">${fields}</${local}>`;
}

/** Distinct values of one source column in the order `cacheFieldXml` writes them. */
function sharedItems(table: PivotExportTable, col: number): ResultType[] {
  const seen = new Set<string>();
  const values: ResultType[] = [];
  for (const row of table.rows) {
    const value = row?.[col];
    if (value === undefined || value === null || value === '') continue;
    const key = `${typeof value}:${String(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }
  return values;
}

/** Page-field item index of an `=` filter, or undefined when the value is not in the cache. */
function pageFieldItem(table: PivotExportTable, filter: PivotFilterSpec): number | undefined {
  const index = sharedItems(table, filter.col).findIndex(
    (item) => `${typeof item}:${String(item)}` === `${typeof filter.value}:${String(filter.value)}`,
  );
  return index < 0 ? undefined : index;
}

/** Filter field marking; `axisPage` + `hidden="1"` is how Excel stores a page field. */
function pivotFieldXml(table: PivotExportTable, col: number): string {
  // A value sort lives on the outermost row field and points at the data field (-2) index; a
  // label sort lives on the sorted row level and points at its own field.
  const sortBy = table.sortBy;
  const labelSort = sortBy?.by === 'label';
  const sortTarget = sortBy
    ? labelSort
      ? table.rowFields[sortBy.field]
      : table.rowFields[0]
    : undefined;
  const sorted = sortTarget !== undefined && sortTarget === col;
  const filters = (table.filterFields ?? []).filter((field) => field.col === col);
  const attributes = [
    ...(table.rowFields.includes(col) ? ['axis="axisRow"'] : []),
    ...(sorted ? [`sortType="${sortBy!.order === 'desc' ? 'descending' : 'ascending'}"`] : []),
    ...(table.colFields.includes(col) ? ['axis="axisCol"'] : []),
    ...(filters.length ? ['axis="axisPage"', 'hidden="1"'] : []),
    ...(table.valueFields.some((field) => field.col === col) ? ['dataField="1"'] : []),
    'showAll="0"',
  ];
  const captionFilters = filters.filter(
    (field) => field.op !== undefined && field.op !== '=' && FILTER_CAPTION_TYPES[field.op],
  );
  const children = [
    captionFilters.length
      ? `<pivotFilters>${captionFilters
          .map(
            (field) =>
              `<filter fld="${col}" type="${FILTER_CAPTION_TYPES[field.op!]}"` +
              ` stringValue1="${escapeXml(String(field.value ?? ''))}"/>`,
          )
          .join('')}</pivotFilters>`
      : '',
    sorted
      ? labelSort
        ? `<autoSortScope><pivotArea dataOnly="0" outline="0" fieldPosition="${sortBy!.field}">` +
          `<references count="1"><reference field="${col}" count="1">` +
          `<x v="0"/></reference></references></pivotArea></autoSortScope>`
        : `<autoSortScope><pivotArea dataOnly="1" outline="0" fieldPosition="0">` +
          `<references count="1"><reference field="4294967294" count="1">` +
          `<x v="${sortBy!.field}"/></reference></references></pivotArea></autoSortScope>`
      : '',
  ].join('');
  return children
    ? `<pivotField ${attributes.join(' ')}>${children}</pivotField>`
    : `<pivotField ${attributes.join(' ')}/>`;
}

function pivotTableXml(table: PivotExportTable, cacheId: number): string {
  const fieldCount = table.headers.length;
  const pivotFields = Array.from({ length: fieldCount }, (_, col) =>
    pivotFieldXml(table, col),
  ).join('');
  const grand = table.showGrandTotals;
  const rowItems = grand
    ? '<rowItems count="1"><i t="grand"/></rowItems>'
    : '<rowItems count="0"/>';
  const colItems = grand
    ? '<colItems count="1"><i t="grand"/></colItems>'
    : '<colItems count="0"/>';
  const pageFields = (table.filterFields ?? []).flatMap((field) => {
    if (field.op !== undefined && field.op !== '=') return [];
    const item = pageFieldItem(table, field);
    return [
      item === undefined
        ? `<pageField fld="${field.col}" hier="-1"/>`
        : `<pageField fld="${field.col}" hier="-1" item="${item}"/>`,
    ];
  });
  const hasCaptionFilters = (table.filterFields ?? []).some(
    (field) => field.op !== undefined && field.op !== '=' && FILTER_CAPTION_TYPES[field.op],
  );
  const dataFields =
    `<dataFields count="${table.valueFields.length}">` +
    `${table.valueFields.map((field) => dataFieldXml(field, table.headers)).join('')}</dataFields>`;
  // Excel's `compact` / `outline` flags drive how it renders the row labels.
  const layout = table.layout ?? 'tabular';
  const layoutAttributes =
    layout === 'compact'
      ? ' compact="1" compactData="1" outline="0" outlineData="0"'
      : layout === 'outline'
        ? ' compact="0" compactData="0" outline="1" outlineData="1"'
        : ' compact="0" compactData="0" outline="0" outlineData="0"';
  const location =
    `<location ref="${escapeXml(table.targetRef)}" firstHeaderRow="1" firstDataRow="1"` +
    ` firstDataCol="${table.rowFields.length}" rowPageCount="0" colPageCount="0"/>`;
  return (
    `${XML_DECL}<pivotTableDefinition xmlns="${NS_MAIN}" name="${escapeXml(table.name)}"` +
    ` cacheId="${cacheId}" dataCaption="Values" applyNumberFormats="0" applyBorderFormats="0"` +
    ` applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0"` +
    ` applyWidthHeightFormats="1" updatedVersion="6" minRefreshableVersion="3" createdVersion="6"` +
    ` useAutoFormatting="0" itemPrintTitles="1" indent="0"${layoutAttributes}` +
    ` multipleFieldFilters="${(table.filterFields ?? []).length > 1 || hasCaptionFilters ? 1 : 0}">` +
    `${location}<pivotFields count="${fieldCount}">${pivotFields}</pivotFields>` +
    `${axisFieldsXml('rowFields', table.rowFields)}${rowItems}` +
    `${axisFieldsXml('colFields', table.colFields)}${colItems}` +
    `${pageFields.length ? `<pageFields count="${pageFields.length}">${pageFields.join('')}</pageFields>` : ''}` +
    `${dataFields}` +
    `</pivotTableDefinition>`
  );
}

function relsDocument(entries: Array<{ type: string; target: string }>): string {
  const relationships = entries
    .map(
      (entry, index) =>
        `<Relationship Id="rId${index + 1}" Type="${entry.type}" Target="${escapeXml(entry.target)}"/>`,
    )
    .join('');
  return `${XML_DECL}<Relationships xmlns="${NS_PACKAGE_REL}">${relationships}</Relationships>`;
}

function relationshipId(xml: string): string {
  const used = new Set(
    Array.from(xml.matchAll(/\bId="([^"]+)"/g), (match: RegExpMatchArray) => match[1]),
  );
  let index = 1;
  while (used.has(`rId${index}`)) index++;
  return `rId${index}`;
}

/**
 * Appends a relationship that no existing entry already points at, and returns the `rId` that
 * identifies it (the existing one when the target is already registered).
 */
function addRelationship(xml: string, type: string, target: string): { xml: string; id: string } {
  const existing = Array.from(xml.matchAll(/<Relationship\b[^>]*\/?>/g)).find((match) =>
    match[0].includes(`Target="${target}"`),
  );
  if (existing) return { xml, id: /\bId="([^"]+)"/.exec(existing[0])?.[1] ?? '' };
  const closing = xml.lastIndexOf('</Relationships>');
  if (closing < 0) throw new Error('Excelize returned a workbook without a relationships list');
  const id = relationshipId(xml);
  const relationship = `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
  return { xml: `${xml.slice(0, closing)}${relationship}${xml.slice(closing)}`, id };
}

/**
 * Registers a `<pivotCache>` entry in the workbook. The element is created when the workbook has
 * none, and an existing entry with the same `cacheId` is left alone.
 */
function addPivotCacheEntry(xml: string, cacheId: number, id: string): string {
  const entry = `<pivotCache cacheId="${cacheId}" r:id="${id}"/>`;
  const container = /<pivotCaches\b[^>]*>([\s\S]*?)<\/pivotCaches>/.exec(xml);
  if (container) {
    if (container[1].includes(`cacheId="${cacheId}"`)) return xml;
    const inner = container.index + container[0].indexOf('>') + 1;
    return `${xml.slice(0, inner)}${entry}${xml.slice(inner)}`;
  }
  const selfClosing = /<pivotCaches\b[^>]*\/>/.exec(xml);
  if (selfClosing) {
    return `${xml.slice(0, selfClosing.index)}<pivotCaches>${entry}</pivotCaches>${xml.slice(selfClosing.index + selfClosing[0].length)}`;
  }
  // `pivotCaches` follows `calcPr` in the workbook schema; fall back to the elements that come
  // before it when a part omits the ones in between.
  for (const tag of ['</calcPr>', '</definedNames>', '</sheets>']) {
    const closing = xml.lastIndexOf(tag);
    if (closing < 0) continue;
    const end = closing + tag.length;
    return `${xml.slice(0, end)}<pivotCaches>${entry}</pivotCaches>${xml.slice(end)}`;
  }
  return xml;
}

function addContentTypeOverride(xml: string, partName: string, contentType: string): string {
  if (xml.includes(`PartName="${partName}"`)) return xml;
  const closing = xml.lastIndexOf('</Types>');
  if (closing < 0) throw new Error('Excelize returned a workbook without a content type list');
  return `${xml.slice(0, closing)}<Override PartName="${partName}" ContentType="${contentType}"/>${xml.slice(closing)}`;
}

/** Package-relative target from one part directory to another part. */
function relativeTarget(fromDir: string, toPath: string): string {
  const from = fromDir.split('/').filter(Boolean);
  const to = toPath.split('/').filter(Boolean);
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => '..'), ...to.slice(common)].join('/');
}

/**
 * Writes the pivot cache and pivot table parts for every table and registers them in the
 * worksheet, workbook and content type lists. A sheet that cannot be located is skipped.
 */
export function injectPivotTables(data: Uint8Array, tables: PivotExportTable[]): Uint8Array {
  if (tables.length === 0) return data;
  const files = unzipSync(data);
  const paths = sheetPaths(files);
  let contentTypes = decoder.decode(files[CONTENT_TYPES_PART] ?? new Uint8Array());
  let workbookRels = decoder.decode(files[WORKBOOK_RELS_PART] ?? new Uint8Array());
  let workbook = decoder.decode(files[WORKBOOK_PART] ?? new Uint8Array());
  let changed = false;

  const write = (path: string, xml: string) => {
    const bytes = encoder.encode(xml);
    const existing = files[path];
    if (existing && sameBytes(existing, bytes)) return;
    files[path] = bytes;
    changed = true;
  };
  const setContentTypes = (updated: string) => {
    if (updated === contentTypes) return;
    contentTypes = updated;
    changed = true;
  };
  const setWorkbookRels = (updated: string) => {
    if (updated === workbookRels) return;
    workbookRels = updated;
    changed = true;
  };
  const setWorkbook = (updated: string) => {
    if (updated === workbook) return;
    workbook = updated;
    changed = true;
  };
  const addSheetRelationship = (sheetPath: string, pivotTablePath: string) => {
    const path = relationshipPartPath(sheetPath);
    const target = relativeTarget(
      sheetPath.slice(0, sheetPath.lastIndexOf('/') + 1),
      pivotTablePath,
    );
    const existing = files[path];
    const xml = existing ? decoder.decode(existing) : relsDocument([]);
    write(path, addRelationship(xml, PIVOT_TABLE_RELATIONSHIP, target).xml);
  };

  tables.forEach((table, index) => {
    const id = index + 1;
    const cacheDefinitionPath = `${PIVOT_CACHE_DIR}/pivotCacheDefinition${id}.xml`;
    const cacheRecordsPath = `${PIVOT_CACHE_DIR}/pivotCacheRecords${id}.xml`;
    const pivotTablePath = `${PIVOT_TABLE_DIR}/pivotTable${id}.xml`;

    write(cacheDefinitionPath, cacheDefinitionXml(table));
    write(cacheRecordsPath, cacheRecordsXml(table.rows, table.headers.length));
    write(
      `${PIVOT_CACHE_DIR}/_rels/pivotCacheDefinition${id}.xml.rels`,
      relsDocument([{ type: CACHE_RECORDS_RELATIONSHIP, target: `pivotCacheRecords${id}.xml` }]),
    );
    write(pivotTablePath, pivotTableXml(table, id));
    write(
      `${PIVOT_TABLE_DIR}/_rels/pivotTable${id}.xml.rels`,
      relsDocument([
        {
          type: CACHE_DEFINITION_RELATIONSHIP,
          target: `../pivotCache/pivotCacheDefinition${id}.xml`,
        },
      ]),
    );

    setContentTypes(
      addContentTypeOverride(
        contentTypes,
        `/${cacheDefinitionPath}`,
        CACHE_DEFINITION_CONTENT_TYPE,
      ),
    );
    setContentTypes(
      addContentTypeOverride(contentTypes, `/${cacheRecordsPath}`, CACHE_RECORDS_CONTENT_TYPE),
    );
    setContentTypes(
      addContentTypeOverride(contentTypes, `/${pivotTablePath}`, PIVOT_TABLE_CONTENT_TYPE),
    );
    const cacheRelationship = addRelationship(
      workbookRels,
      CACHE_DEFINITION_RELATIONSHIP,
      `pivotCache/pivotCacheDefinition${id}.xml`,
    );
    setWorkbookRels(cacheRelationship.xml);
    setWorkbook(addPivotCacheEntry(workbook, id, cacheRelationship.id));

    const sheetPath = paths[table.sheetName];
    if (sheetPath) addSheetRelationship(sheetPath, pivotTablePath);
  });

  files[CONTENT_TYPES_PART] = encoder.encode(contentTypes);
  files[WORKBOOK_RELS_PART] = encoder.encode(workbookRels);
  files[WORKBOOK_PART] = encoder.encode(workbook);
  return changed ? zipSync(files) : data;
}

function partIndex(path: string): number {
  return Number(/(\d+)\.xml$/.exec(path)?.[1] ?? 0);
}

/** Sheet that owns a pivot table: the one whose relationship part points at the pivot part. */
function ownerSheet(
  files: Parts,
  pivotTablePath: string,
  sheetByPath: Record<string, string>,
): string | undefined {
  for (const path of Object.keys(files)) {
    if (!/^xl\/worksheets\/_rels\/[^/]+\.rels$/.test(path)) continue;
    const sheetPath = path.replace('/_rels/', '/').replace(/\.rels$/, '');
    const name = sheetByPath[sheetPath];
    if (!name) continue;
    if (
      relationships(files, sheetPath).some(
        (relationship) =>
          relationship.type === PIVOT_TABLE_RELATIONSHIP && relationship.target === pivotTablePath,
      )
    ) {
      return name;
    }
  }
  return undefined;
}

/** `rowFields` / `colFields`, falling back to the `axis` flags of the pivot fields. */
function axisColumns(
  definition: Element,
  local: 'rowFields' | 'colFields',
  axis: string,
): number[] {
  const explicit = children(children(definition, local)[0], 'field')
    .map((field) => Number(attr(field, 'x')))
    .filter((col) => Number.isInteger(col) && col >= 0);
  if (explicit.length) return explicit;
  return children(children(definition, 'pivotFields')[0], 'pivotField').flatMap((field, col) =>
    attr(field, 'axis') === axis ? [col] : [],
  );
}

function parseValueFields(definition: Element, headers: string[]): PivotValueFieldSpec[] {
  return children(children(definition, 'dataFields')[0], 'dataField').flatMap((field) => {
    const col = Number(attr(field, 'fld'));
    if (!Number.isInteger(col) || col < 0) return [];
    if (headers.length > 0 && col >= headers.length) return [];
    const agg = SUBTOTAL_AGGREGATE[attr(field, 'subtotal') || 'sum'] ?? 'sum';
    const label = attr(field, 'name');
    const name =
      label && label !== defaultDataFieldName(agg, headers[col] ?? '') ? label : undefined;
    return [{ col, agg, ...(name ? { name } : {}) }];
  });
}

/** Item values of a cache field, in the order `<sharedItems>` lists them. */
function cacheItems(cache: Element, col: number): ResultType[] {
  const field = children(children(cache, 'cacheFields')[0], 'cacheField')[col];
  const shared = children(field, 'sharedItems')[0];
  if (!shared) return [];
  return Array.from(shared.children).map((item) => {
    if (item.localName === 'n') return Number(attr(item, 'v'));
    if (item.localName === 'b') return attr(item, 'v') === '1';
    if (item.localName === 'm') return '';
    return attr(item, 'v');
  });
}

/** Page fields (`=` filters) and caption filters of a pivot table. */
function parseFilterFields(definition: Element, cache: Element): PivotFilterSpec[] {
  const fields: PivotFilterSpec[] = [];
  for (const page of children(children(definition, 'pageFields')[0], 'pageField')) {
    const col = Number(attr(page, 'fld'));
    if (!Number.isInteger(col) || col < 0) continue;
    const item = Number(attr(page, 'item'));
    if (!Number.isInteger(item) || !page.hasAttribute('item')) continue;
    const value = cacheItems(cache, col)[item];
    if (value === undefined) continue;
    fields.push({ col, op: '=', value });
  }
  const pivotFields = children(children(definition, 'pivotFields')[0], 'pivotField');
  pivotFields.forEach((field, col) => {
    for (const filter of children(children(field, 'pivotFilters')[0], 'filter')) {
      const op = CAPTION_FILTER_OPS[attr(filter, 'type')];
      if (!op) continue;
      const text = attr(filter, 'stringValue1');
      // Caption filters store text; numeric thresholds are restored as numbers so the filter
      // keeps comparing numerically, the way `util/pivot.ts` does.
      const value = op !== 'contains' && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
      fields.push({ col, op, value });
    }
  });
  return fields;
}

function parsePivotTable(
  files: Parts,
  path: string,
  sheetByPath: Record<string, string>,
): ParsedPivotTable | undefined {
  const data = files[path];
  if (!data) return undefined;
  const doc = parseXml(decoder.decode(data));
  if (!doc || doc.documentElement.localName !== 'pivotTableDefinition') return undefined;
  const definition = doc.documentElement;
  const sheetName = ownerSheet(files, path, sheetByPath);
  if (!sheetName) return undefined;
  const targetRef = attr(children(definition, 'location')[0], 'ref');
  if (!targetRef) return undefined;

  const cachePath = relationships(files, path).find(
    (relationship) => relationship.type === CACHE_DEFINITION_RELATIONSHIP,
  )?.target;
  const cacheData = cachePath ? files[cachePath] : undefined;
  if (!cachePath || !cacheData) return undefined;
  const cacheDoc = parseXml(decoder.decode(cacheData));
  if (!cacheDoc) return undefined;
  const cache = cacheDoc.documentElement;
  const source = descendants(cache, 'worksheetSource')[0];
  const sourceRef = attr(source, 'ref');
  const sourceSheetName = attr(source, 'sheet');
  if (!sourceRef || !sourceSheetName) return undefined;
  const sourceRange = parseReference(sourceRef);
  if (!sourceRange) return undefined;

  const cacheFieldElements = children(children(cache, 'cacheFields')[0], 'cacheField');
  const headers = cacheFieldElements.map((field) => attr(field, 'name'));
  const calculatedFields = cacheFieldElements.flatMap((field) => {
    const formula = field.getAttribute('formula');
    return formula ? [{ name: attr(field, 'name'), formula }] : [];
  });
  const groupings = cacheFieldElements.flatMap((field, col) => {
    const grouping = parseFieldGroup(field);
    return grouping ? [{ col, grouping }] : [];
  });
  const recordCount = Number(attr(cache, 'recordCount')) || 0;
  // `recordCount` counts cache records only, so the range holds a header row when it has one
  // more row than the records.
  const headerRow = !(sourceRange.rowCount > 0 && recordCount === sourceRange.rowCount);

  return {
    name: attr(definition, 'name') || `PivotTable${partIndex(path)}`,
    sheetName,
    sourceSheetName,
    sourceRef,
    targetRef,
    headerRow,
    rowFields: axisColumns(definition, 'rowFields', 'axisRow'),
    colFields: axisColumns(definition, 'colFields', 'axisCol'),
    valueFields: parseValueFields(definition, headers),
    ...filterFieldsOf(parseFilterFields(definition, cache)),
    ...sortByOf(parseSortBy(definition)),
    ...layoutOf(parseLayout(definition)),
    ...(calculatedFields.length ? { calculatedFields } : {}),
    ...(groupings.length ? { groupings } : {}),
    showGrandTotals: ['rowItems', 'colItems'].some((local) =>
      children(children(definition, local)[0], 'i').some((item) => attr(item, 't') === 'grand'),
    ),
    headers,
  };
}

/**
 * Reads the sort Excel keeps on a row field: `dataOnly="0"` in the auto-sort scope marks a label
 * sort on the row level in `fieldPosition`, `dataOnly="1"` a value sort on a data field.
 */
function parseSortBy(
  definition: Element,
): { field: number; order: 'asc' | 'desc'; by?: 'value' | 'label' } | undefined {
  const fields = children(children(definition, 'pivotFields')[0], 'pivotField');
  for (const field of fields) {
    if (attr(field, 'axis') !== 'axisRow') continue;
    const sortType = attr(field, 'sortType');
    if (sortType !== 'ascending' && sortType !== 'descending') continue;
    const order = sortType === 'descending' ? 'desc' : 'asc';
    const area = descendants(field, 'pivotArea')[0];
    if (area && attr(area, 'dataOnly') === '0') {
      const position = Number(attr(area, 'fieldPosition'));
      if (Number.isInteger(position) && position >= 0)
        return { field: position, order, by: 'label' };
      continue;
    }
    const index = Number(attr(descendants(field, 'x')[0], 'v'));
    if (!Number.isInteger(index) || index < 0) continue;
    return { field: index, order };
  }
  return undefined;
}

/** `compact="1"` wins over `outline="1"`, which is how Excel orders them too. */
function parseLayout(definition: Element): PivotLayout | undefined {
  if (attr(definition, 'compact') === '1') return 'compact';
  if (attr(definition, 'outline') === '1') return 'outline';
  return attr(definition, 'compact') === '0' || attr(definition, 'outline') === '0'
    ? 'tabular'
    : undefined;
}

function layoutOf(layout: PivotLayout | undefined): { layout?: PivotLayout } {
  return layout ? { layout } : {};
}

function sortByOf(sortBy: { field: number; order: 'asc' | 'desc' } | undefined): {
  sortBy?: { field: number; order: 'asc' | 'desc' };
} {
  return sortBy ? { sortBy } : {};
}

function filterFieldsOf(fields: PivotFilterSpec[]): { filterFields?: PivotFilterSpec[] } {
  return fields.length ? { filterFields: fields } : {};
}

function parsePivotTables(files: Parts): ParsedPivotTable[] {
  const sheetByPath = Object.fromEntries(
    Object.entries(sheetPaths(files)).map(([name, path]) => [path, name]),
  );
  const paths = Object.keys(files)
    .filter((path) => /^xl\/pivotTables\/pivotTable\d+\.xml$/.test(path))
    .sort((a, b) => partIndex(a) - partIndex(b));
  const result: ParsedPivotTable[] = [];
  for (const path of paths) {
    try {
      const parsed = parsePivotTable(files, path, sheetByPath);
      if (parsed) result.push(parsed);
    } catch {
      // A malformed pivot part is skipped so the rest of the workbook still imports.
    }
  }
  return result;
}

/** Zips carry part names uncompressed in their central directory, so this scan is cheap. */
function hasPivotParts(data: Uint8Array): boolean {
  const needle = encoder.encode('xl/pivotTables/');
  outer: for (let index = 0; index <= data.length - needle.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (data[index + offset] !== needle[offset]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Reads the pivot tables of an imported package. A workbook without pivot parts, or a package
 * that cannot be unzipped, yields an empty list instead of an error.
 */
export function readPivotTables(data: Uint8Array): ParsedPivotTable[] {
  if (!hasPivotParts(data)) return [];
  try {
    return parsePivotTables(unzipSync(data));
  } catch {
    return [];
  }
}
