import type { PivotCalculatedField, PivotLayout, ResultType } from '../types';
import { bucketOf, type PivotGrouping } from './pivotGrouping';
import { evaluatePivotFormula } from './pivotFormula';

export type PivotAggregate = 'sum' | 'count' | 'average' | 'max' | 'min' | 'counta';

export type PivotField = {
  /** 0-based column index in the source data range. */
  col: number;
  /** Buckets the cells before grouping (dates by unit, numbers by interval). */
  grouping?: PivotGrouping;
};

export type PivotValueField = PivotField & {
  agg: PivotAggregate;
  /** Prefix for the column header, e.g. `SUM of Sales`. Auto-generated if omitted. */
  name?: string;
};

export type PivotFilter = PivotField & {
  /** String predicate: '=' / '<>' / '>' / '>=' / '<' / '<=' / 'contains'. */
  op?: string;
  value?: ResultType;
};

export type PivotInput = {
  /** First row is headers (string). Subsequent rows are source data. */
  rows: ResultType[][];
  headers: string[];
  headerRow: boolean;
  rowFields?: PivotField[];
  colFields?: PivotField[];
  valueFields: PivotValueField[];
  filterFields?: PivotFilter[];
  showGrandTotals?: boolean;
  /** Sort row groups by a value field's total, or by a row field's label. */
  sortBy?: { field: number; order: 'asc' | 'desc'; by?: 'value' | 'label' };
  /** Row label layout; `tabular` when omitted. */
  layout?: PivotLayout;
  /** Computed source columns appended after the real ones and addressed by their index. */
  calculatedFields?: PivotCalculatedField[];
  /** Compact layout: show a subtotal row per ancestor group (default true when compact). */
  subtotals?: boolean;
};

export type PivotOutput = {
  /** Full 2-D matrix ready to be written into the target sheet. ResultType[][] */
  matrix: ResultType[][];
  /** Number of header rows consumed at the top (1 or N for multi-column fields). */
  headerRowCount: number;
  /** Number of row-label columns on the left. */
  headerColCount: number;
  /** Compact layout: indent level per label cell (matrix coordinates), `0` for the outer level. */
  indents?: Array<{ row: number; col: number; indent: number }>;
};

type GroupKey = string; // joined-by-\u0001 encoding of a tuple of cell values.

function aggregate(values: number[], agg: PivotAggregate): number {
  if (values.length === 0) {
    if (agg === 'count' || agg === 'counta') return 0;
    return Number.NaN;
  }
  switch (agg) {
    case 'sum':
      return values.reduce((a, b) => a + b, 0);
    case 'count':
    case 'counta':
      return values.length;
    case 'average':
      return values.reduce((a, b) => a + b, 0) / values.length;
    case 'max':
      return Math.max(...values);
    case 'min':
      return Math.min(...values);
  }
}

function numOf(value: ResultType): number | null {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value !== '' && !value.startsWith('#')) {
    const n = Number(value);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

function matchFilter(row: ResultType[], filters: PivotFilter[] | undefined): boolean {
  if (!filters || filters.length === 0) return true;
  return filters.every((f) => {
    const cell = row[f.col];
    if (cell === undefined || cell === null) return false;
    const v = f.value;
    if (v === undefined) return true;
    if (f.op === undefined || f.op === '=') return cell === v;
    if (f.op === '<>') return cell !== v;
    const cellNum = numOf(cell);
    const vNum = numOf(v);
    if (cellNum === null || vNum === null) {
      const cs = String(cell);
      const vs = String(v);
      switch (f.op) {
        case 'contains':
          return cs.includes(vs);
        case '>':
          return cs > vs;
        case '<':
          return cs < vs;
        case '>=':
          return cs >= vs;
        case '<=':
          return cs <= vs;
      }
      return false;
    }
    switch (f.op) {
      case '>':
        return cellNum > vNum;
      case '<':
        return cellNum < vNum;
      case '>=':
        return cellNum >= vNum;
      case '<=':
        return cellNum <= vNum;
    }
    return false;
  });
}

export function buildPivotTable(input: PivotInput): PivotOutput {
  const {
    rows: sourceRows,
    headers,
    headerRow,
    rowFields = [],
    colFields = [],
    valueFields,
    filterFields,
    showGrandTotals = false,
    sortBy,
    layout = 'tabular',
    calculatedFields = [],
    subtotals,
  } = input;

  if (sourceRows.length === 0) {
    return { matrix: [], headerRowCount: 1, headerColCount: rowFields.length };
  }
  const dataRows = headerRow ? sourceRows.slice(1) : sourceRows;
  // Calculated fields extend every row: their index is the column position after the real ones.
  const calcNames = calculatedFields.map((field) => field.name);
  const allHeaders = [...headers, ...calcNames];
  const columnOf = (name: string): number | undefined => {
    const lower = name.toLowerCase();
    const index = allHeaders.findIndex((header) => header.toLowerCase() === lower);
    return index < 0 ? undefined : index;
  };
  const extended =
    calculatedFields.length === 0
      ? dataRows
      : dataRows.map((row) => {
          const values: ResultType[] = [...row];
          // Fields are appended in order, so a formula may use the ones declared before it.
          for (const field of calculatedFields) {
            const result = evaluatePivotFormula(field.formula, (name) => {
              const col = columnOf(name);
              return col === undefined ? undefined : values[col];
            });
            values.push(result.ok ? result.value : '');
          }
          return values;
        });
  // Filter out blank rows (all cells undefined/'').
  const cleaned = extended.filter((r) => r.some((c) => c !== undefined && c !== null && c !== ''));

  // ---- Collect unique row keys and column keys (preserve appearance order). ----
  const rowKeyOrder: GroupKey[] = [];
  const rowKeySet = new Set<GroupKey>();
  const colKeyOrder: GroupKey[] = [];
  const colKeySet = new Set<GroupKey>();

  // Map: (rowKey, colKey, valueIdx) → number accumulation list.
  // We parallel-aggregate each value field so one data pass suffices.
  type Bucket = Map<GroupKey, Map<GroupKey, number[]>>;
  const buckets: Bucket[] = valueFields.map(() => new Map());
  // Grand totals per row-key (indexed by value field idx).
  const rowTotals: Map<GroupKey, number[]>[] = valueFields.map(() => new Map());
  // Grand totals per col-key.
  const colTotals: Map<GroupKey, number[]>[] = valueFields.map(() => new Map());
  // Grand grand totals.
  const grandTotals: number[][] = valueFields.map(() => []);

  // Grouped fields also record an ordering weight, so their buckets can be laid out in
  // chronological / numeric order instead of first-seen order.
  const rowKeyWeights = new Map<GroupKey, number[]>();
  const colKeyWeights = new Map<GroupKey, number[]>();
  const fieldsKey = (row: ResultType[], fields: PivotField[], weights: Map<GroupKey, number[]>) => {
    if (fields.length === 0) return '\u0001';
    const labels: string[] = [];
    const levels: number[] = [];
    for (const field of fields) {
      const bucket = field.grouping ? bucketOf(row[field.col], field.grouping) : undefined;
      labels.push(bucket ? bucket.label : String(row[field.col] ?? ''));
      levels.push(bucket ? bucket.order : Number.POSITIVE_INFINITY);
    }
    const key = labels.join('\u0001');
    if (!weights.has(key)) weights.set(key, levels);
    return key;
  };

  for (const row of cleaned) {
    if (!matchFilter(row, filterFields)) continue;
    const rKey = fieldsKey(row, rowFields, rowKeyWeights);
    const cKey = fieldsKey(row, colFields, colKeyWeights);

    if (!rowKeySet.has(rKey)) {
      rowKeySet.add(rKey);
      rowKeyOrder.push(rKey);
    }
    if (!colKeySet.has(cKey)) {
      colKeySet.add(cKey);
      colKeyOrder.push(cKey);
    }

    valueFields.forEach((vf, vi) => {
      const n = numOf(row[vf.col]);
      // count / counta counts non-blank cells regardless of numeric.
      const isCount = vf.agg === 'count' || vf.agg === 'counta';
      const canAdd = isCount
        ? row[vf.col] !== undefined && row[vf.col] !== null && row[vf.col] !== ''
        : n !== null;
      if (!canAdd) return;

      const bucket = buckets[vi];
      let colMap = bucket.get(rKey);
      if (!colMap) {
        colMap = new Map();
        bucket.set(rKey, colMap);
      }
      let arr = colMap.get(cKey);
      if (!arr) {
        arr = [];
        colMap.set(cKey, arr);
      }
      arr.push(isCount ? 1 : n!);

      // Grand totals.
      const forRow = rowTotals[vi].get(rKey) ?? [];
      forRow.push(isCount ? 1 : n!);
      rowTotals[vi].set(rKey, forRow);
      const forCol = colTotals[vi].get(cKey) ?? [];
      forCol.push(isCount ? 1 : n!);
      colTotals[vi].set(cKey, forCol);
      grandTotals[vi].push(isCount ? 1 : n!);
    });
  }

  // ---- Header rows (top) ----
  // Top section: [labels-spacer..][col-headers (possibly multi-row if colFields > 1 or valueFields > 1)]
  // We produce (colFields.length + (valueFields.length > 1 ? 1 : 0)) header rows.
  // Simpler & more common layout: row 0 is column headers (one cell per colKey),
  // row 1.. are value field headers when > 1 value field, merging cells across cols.
  const valueHeaderRowCount = valueFields.length > 1 ? 1 : 0;
  const headerRowCount = valueHeaderRowCount + (colFields.length > 0 ? 1 : 0) || 1;

  // `compact` squeezes every row level into a single indented label column.
  const compact = layout === 'compact' && rowFields.length > 0;
  const headerCols = compact ? 1 : rowFields.length;
  const dataCols = colKeyOrder.length * Math.max(1, valueFields.length);
  const totalCols = headerCols + dataCols;

  const matrix: ResultType[][] = [];

  // Row 0: value field names (if multiple) + column group headers
  for (let hr = 0; hr < headerRowCount; hr++) {
    const row: ResultType[] = Array.from({ length: totalCols }, () => '');
    matrix.push(row);
  }

  // Fill header rows.
  const colHeaderRow = headerRowCount - 1;
  for (let i = 0; i < colKeyOrder.length; i++) {
    const cells = colKeyOrder[i].split('\u0001');
    const mainCol = headerCols + i * Math.max(1, valueFields.length);
    for (let vi = 0; vi < valueFields.length; vi++) {
      if (vi === 0) {
        // Column group label, or value-field name when there is no column grouping.
        const colLabel =
          colFields.length > 0
            ? (cells[cells.length - 1] ?? '')
            : (valueFields[vi].name ?? allHeaders[valueFields[vi].col] ?? '');
        matrix[colHeaderRow][mainCol] = colLabel;
      } else {
        // Additional value fields share the same column group label; put value-field name here.
        matrix[colHeaderRow][mainCol + vi] =
          valueFields[vi].name ?? allHeaders[valueFields[vi].col] ?? '';
      }
      // If multiple value fields, also fill the dedicated value-field header row above.
      if (valueFields.length > 1) {
        const valueRow = colHeaderRow - 1;
        if (valueRow >= 0) {
          matrix[valueRow][mainCol + vi] =
            valueFields[vi].name ?? allHeaders[valueFields[vi].col] ?? '';
        }
      }
    }
  }

  // Row-label header cells (first column(s) of the last header row) = field names from headers.
  if (compact) {
    matrix[colHeaderRow][0] = allHeaders[rowFields[0].col] ?? '';
  } else {
    for (let i = 0; i < rowFields.length; i++) {
      matrix[colHeaderRow][i] = allHeaders[rowFields[i].col] ?? '';
    }
  }

  // ---- Row order: appearance order, one value field's row total, or a label. ----
  const orderedRowKeys = [...rowKeyOrder];
  /** Sorts keys by the weight of every grouped level, keeping other levels in appearance order. */
  const sortByGrouping = (
    keys: GroupKey[],
    fields: PivotField[],
    weights: Map<GroupKey, number[]>,
  ) => {
    const levels = fields.flatMap((field, index) => (field.grouping ? [index] : []));
    if (levels.length === 0) return;
    keys.sort((a, b) => {
      const left = weights.get(a) ?? [];
      const right = weights.get(b) ?? [];
      for (const level of levels) {
        const x = left[level] ?? Number.POSITIVE_INFINITY;
        const y = right[level] ?? Number.POSITIVE_INFINITY;
        if (x !== y) return x < y ? -1 : 1;
      }
      return 0;
    });
  };
  sortByGrouping(orderedRowKeys, rowFields, rowKeyWeights);
  sortByGrouping(colKeyOrder, colFields, colKeyWeights);
  const labelSort = sortBy?.by === 'label' ? sortBy : undefined;
  const sortField = sortBy && !labelSort ? valueFields[sortBy.field] : undefined;
  if (labelSort) {
    const level = labelSort.field;
    const direction = labelSort.order === 'desc' ? -1 : 1;
    const labelsOf = (key: GroupKey) => key.split('\u0001');
    // Rows are sorted within their parent group only, so outer levels keep the appearance order
    // and the rows inside the sorted group keep theirs (the sort is stable).
    const parentOf = (key: GroupKey) =>
      level > 0 ? labelsOf(key).slice(0, level).join('\u0001') : '';
    orderedRowKeys.sort((a, b) => {
      if (parentOf(a) !== parentOf(b)) return 0;
      const left = labelsOf(a)[level] ?? '';
      const right = labelsOf(b)[level] ?? '';
      if (left === right) return 0;
      // Blank labels sort last in both directions, matching the value sort.
      if (left === '') return 1;
      if (right === '') return -1;
      return (left < right ? -1 : 1) * direction;
    });
  }
  if (sortBy && sortField) {
    // Excel sorts the outermost row field by that item's subtotal, keeping the inner rows in
    // their original order, so we rank prefixes and only reorder whole groups.
    const groupOf = (key: GroupKey) =>
      rowFields.length > 1 ? key.split('\u0001').slice(0, -1).join('\u0001') : key;
    const valuesOfGroup = new Map<GroupKey, number[]>();
    const groups: GroupKey[] = [];
    for (const key of orderedRowKeys) {
      const group = groupOf(key);
      if (!valuesOfGroup.has(group)) {
        valuesOfGroup.set(group, []);
        groups.push(group);
      }
      valuesOfGroup.get(group)!.push(...(rowTotals[sortBy.field].get(key) ?? []));
    }
    const totalOf = (group: GroupKey) => {
      const values = valuesOfGroup.get(group);
      return values && values.length > 0 ? aggregate(values, sortField.agg) : undefined;
    };
    const direction = sortBy.order === 'desc' ? -1 : 1;
    const ranked = groups.map((group) => ({ group, total: totalOf(group) }));
    ranked.sort((a, b) => {
      // Blank groups stay at the end in both directions, like Excel.
      if (a.total === undefined && b.total === undefined) return 0;
      if (a.total === undefined) return 1;
      if (b.total === undefined) return -1;
      return (a.total - b.total) * direction;
    });
    const rank = new Map(ranked.map((entry, index) => [entry.group, index]));
    // Stable by group rank, so the rows inside a group keep their appearance order.
    orderedRowKeys.sort((a, b) => rank.get(groupOf(a))! - rank.get(groupOf(b))!);
  }

  // ---- Body rows ----
  // Compact layout can interleave a subtotal row at the bottom of every ancestor group (the
  // deepest row field has no subtotal of its own), matching Excel's default subtotal placement.
  type BodyEntry =
    | { kind: 'data'; key: GroupKey }
    | { kind: 'subtotal'; prefix: GroupKey; level: number; label: string };
  const showSubtotals = compact && rowFields.length > 1 && (subtotals ?? true);
  if (showSubtotals) {
    // Subtotals group by ancestor prefix, which needs the rows of one group to be contiguous.
    // Excel defaults row fields to ascending order, so we stabilise the label order here; the
    // sort is stable, so rows with the same path keep their appearance order.
    orderedRowKeys.sort((a, b) => {
      const left = a.split('\u0001');
      const right = b.split('\u0001');
      for (let i = 0; i < Math.min(left.length, right.length); i++) {
        if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
      }
      return left.length - right.length;
    });
  }
  const bodyEntries: BodyEntry[] = [];
  if (showSubtotals) {
    const buildLevel = (keys: GroupKey[], level: number): BodyEntry[] => {
      if (level >= rowFields.length - 1) return keys.map((key) => ({ kind: 'data' as const, key }));
      const groups: Array<{ label: string; children: GroupKey[] }> = [];
      for (const key of keys) {
        const label = key.split('\u0001')[level] ?? '';
        const last = groups[groups.length - 1];
        if (last && last.label === label) last.children.push(key);
        else groups.push({ label, children: [key] });
      }
      const result: BodyEntry[] = [];
      for (const group of groups) {
        result.push(...buildLevel(group.children, level + 1));
        result.push({
          kind: 'subtotal',
          prefix: group.children[0]
            .split('\u0001')
            .slice(0, level + 1)
            .join('\u0001'),
          level,
          label: group.label,
        });
      }
      return result;
    };
    bodyEntries.push(...buildLevel(orderedRowKeys, 0));
  } else {
    bodyEntries.push(...orderedRowKeys.map((key) => ({ kind: 'data' as const, key })));
  }

  const indents: Array<{ row: number; col: number; indent: number }> = [];
  const prefixValues = (prefix: GroupKey, vi: number, cKey: GroupKey): number[] => {
    const values: number[] = [];
    for (const rKey of orderedRowKeys) {
      if (!rKey.startsWith(`${prefix}\u0001`)) continue;
      const bucket = buckets[vi].get(rKey)?.get(cKey);
      if (bucket) values.push(...bucket);
    }
    return values;
  };
  let previousLabels: string[] | undefined;
  for (const entry of bodyEntries) {
    const row: ResultType[] = Array.from({ length: totalCols }, () => '');
    if (entry.kind === 'subtotal') {
      // The subtotal label carries the group's own label plus a total suffix.
      row[0] = `${entry.label} Total`;
      for (const cKey of colKeyOrder) {
        const colStart = headerCols + colKeyOrder.indexOf(cKey) * Math.max(1, valueFields.length);
        for (let vi = 0; vi < valueFields.length; vi++) {
          const values = prefixValues(entry.prefix, vi, cKey);
          row[colStart + vi] = values.length > 0 ? aggregate(values, valueFields[vi].agg) : '';
        }
      }
      matrix.push(row);
      indents.push({ row: matrix.length - 1, col: 0, indent: entry.level });
      continue;
    }

    const rKey = entry.key;
    const rowLabels = rKey.split('\u0001');
    if (compact) {
      // Excel indents nested levels with the cell `indent` format, not with spaces.
      row[0] = rowLabels[rowLabels.length - 1] ?? '';
    } else if (layout === 'outline') {
      for (let i = 0; i < rowFields.length; i++) {
        // A label repeats only when its own group path changes.
        const changed =
          !previousLabels ||
          previousLabels.slice(0, i + 1).join('\u0001') !==
            rowLabels.slice(0, i + 1).join('\u0001');
        row[i] = changed ? (rowLabels[i] ?? '') : '';
      }
    } else {
      for (let i = 0; i < rowFields.length; i++) row[i] = rowLabels[i] ?? '';
    }
    previousLabels = rowLabels;

    for (const cKey of colKeyOrder) {
      const colStart = headerCols + colKeyOrder.indexOf(cKey) * Math.max(1, valueFields.length);
      for (let vi = 0; vi < valueFields.length; vi++) {
        const bucket = buckets[vi].get(rKey)?.get(cKey);
        row[colStart + vi] =
          bucket && bucket.length > 0 ? aggregate(bucket, valueFields[vi].agg) : '';
      }
    }

    matrix.push(row);
    if (compact) indents.push({ row: matrix.length - 1, col: 0, indent: rowFields.length - 1 });
  }

  // ---- Grand totals row at bottom (if enabled) ----
  if (showGrandTotals && rowKeyOrder.length > 0) {
    const row: ResultType[] = Array.from({ length: totalCols }, () => '');
    row[0] = 'Grand Total';
    for (let ci = 0; ci < colKeyOrder.length; ci++) {
      const colStart = headerCols + ci * Math.max(1, valueFields.length);
      for (let vi = 0; vi < valueFields.length; vi++) {
        const vals = colTotals[vi].get(colKeyOrder[ci]);
        row[colStart + vi] = vals && vals.length > 0 ? aggregate(vals, valueFields[vi].agg) : '';
      }
    }
    matrix.push(row);
  }

  return {
    matrix,
    headerRowCount,
    headerColCount: headerCols,
    ...(indents.length ? { indents } : {}),
  };
}
