import type { ResultType } from '../types';

export type PivotAggregate = 'sum' | 'count' | 'average' | 'max' | 'min' | 'counta';

export type PivotField = {
  /** 0-based column index in the source data range. */
  col: number;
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
};

export type PivotOutput = {
  /** Full 2-D matrix ready to be written into the target sheet. ResultType[][] */
  matrix: ResultType[][];
  /** Number of header rows consumed at the top (1 or N for multi-column fields). */
  headerRowCount: number;
  /** Number of row-label columns on the left. */
  headerColCount: number;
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

function keyOf(row: ResultType[], cols: number[]): GroupKey {
  return cols.map((c) => String(row[c] ?? '')).join('\u0001');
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
  } = input;

  if (sourceRows.length === 0) {
    return { matrix: [], headerRowCount: 1, headerColCount: rowFields.length };
  }
  const dataRows = headerRow ? sourceRows.slice(1) : sourceRows;
  // Filter out blank rows (all cells undefined/'').
  const cleaned = dataRows.filter((r) => r.some((c) => c !== undefined && c !== null && c !== ''));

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

  const rowColIdx = rowFields.map((f) => f.col);
  const colColIdx = colFields.map((f) => f.col);

  for (const row of cleaned) {
    if (!matchFilter(row, filterFields)) continue;
    const rKey = rowColIdx.length > 0 ? keyOf(row, rowColIdx) : '\u0001';
    const cKey = colColIdx.length > 0 ? keyOf(row, colColIdx) : '\u0001';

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

  const headerCols = rowFields.length;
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
            : (valueFields[vi].name ?? headers[valueFields[vi].col] ?? '');
        matrix[colHeaderRow][mainCol] = colLabel;
      } else {
        // Additional value fields share the same column group label; put value-field name here.
        matrix[colHeaderRow][mainCol + vi] =
          valueFields[vi].name ?? headers[valueFields[vi].col] ?? '';
      }
      // If multiple value fields, also fill the dedicated value-field header row above.
      if (valueFields.length > 1) {
        const valueRow = colHeaderRow - 1;
        if (valueRow >= 0) {
          matrix[valueRow][mainCol + vi] =
            valueFields[vi].name ?? headers[valueFields[vi].col] ?? '';
        }
      }
    }
  }

  // Row-label header cells (first column(s) of the last header row) = field names from headers.
  for (let i = 0; i < rowFields.length; i++) {
    matrix[colHeaderRow][i] = headers[rowFields[i].col] ?? '';
  }

  // ---- Body rows ----
  for (const rKey of rowKeyOrder) {
    const rowLabels = rKey.split('\u0001');
    const row: ResultType[] = Array.from({ length: totalCols }, () => '');
    for (let i = 0; i < rowFields.length; i++) row[i] = rowLabels[i] ?? '';

    for (const cKey of colKeyOrder) {
      const colStart = headerCols + colKeyOrder.indexOf(cKey) * Math.max(1, valueFields.length);
      for (let vi = 0; vi < valueFields.length; vi++) {
        const bucket = buckets[vi].get(rKey)?.get(cKey);
        row[colStart + vi] =
          bucket && bucket.length > 0 ? aggregate(bucket, valueFields[vi].agg) : '';
      }
    }

    matrix.push(row);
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

  return { matrix, headerRowCount, headerColCount: rowFields.length };
}
