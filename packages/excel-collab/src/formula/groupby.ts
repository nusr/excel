import type { ErrorTypes } from '../util/constant';
import type { ResultType } from '../types';

/**
 * `GROUPBY` / `PIVOTBY` — the grouped-aggregation dynamic-array functions. They have to run a
 * `LAMBDA` (or a named aggregate function) for every group, so the interpreter owns the calling
 * side and passes a `GroupAggregator` here; everything below is a pure matrix transform.
 *
 * Excel reports an empty result (no rows left after filtering) as `#CALC!`.
 */

type Cell = ResultType;
type Matrix = Cell[][];

/**
 * Runs the caller's function over one value column and returns a single value. `PIVOTBY` also
 * hands over the totals picked by `relative_to` as the second argument, which is what a
 * two-argument lambda (`LAMBDA(subset, totalset, SUM(subset)/SUM(totalset))`) or `PERCENTOF`
 * expects.
 */
export type GroupAggregator = (values: Matrix, totals?: Matrix) => Cell;

/** One aggregation: the reducer plus the caption it contributes to the header. */
export type GroupAggregate = { readonly run: GroupAggregator; readonly caption: string };

/**
 * `PIVOTBY`'s `relative_to`, numbered the way Excel numbers it: it selects which totals arrive as
 * the second argument of the aggregation function.
 * `0` column totals (default), `1` row totals, `2` grand totals, `3` parent column total,
 * `4` parent row total.
 */
export type RelativeTotals = 0 | 1 | 2 | 3 | 4;

export type GroupOptions = {
  /** 0 auto / 1 no headers / 2 headers exist but are hidden / 3 headers exist and are shown. */
  fieldHeaders: number;
  /**
   * Signed total depth: the magnitude is how many levels carry totals (`1` grand total, `2` grand
   * total plus subtotals for the outer field, `3` one more level, …), and a negative sign puts
   * them on top of the output instead of below it. `0` means no totals at all.
   */
  totalDepth: number;
  /** 0 source order, 1 ascending, -1 descending. */
  sortOrder: number;
  /** Same encoding as `totalDepth`, applied to the column axis (`PIVOTBY` only). */
  colTotalDepth: number;
  colSortOrder: number;
  /**
   * How the row fields relate to each other when there are several: `0` hierarchy (default) sorts
   * later fields inside the earlier ones, `1` table sorts each field column independently. Table
   * relationship has no subtotals, because they rely on the hierarchy.
   */
  fieldRelationship: number;
};

function error(code: ErrorTypes): Error {
  return new Error(code);
}

function toInteger(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Math.trunc(Number(value));
  }
  throw error('#VALUE!');
}

function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const upper = value.trim().toUpperCase();
    if (upper === 'TRUE') return true;
    if (upper === 'FALSE') return false;
  }
  throw error('#VALUE!');
}

/** Validates the `field_headers` / total / sort arguments; a missing depth defaults to 1. */
export function normalizeGroupOptions(
  fieldHeaders?: unknown,
  totalDepth?: unknown,
  sortOrder?: unknown,
  colTotalDepth?: unknown,
  colSortOrder?: unknown,
  fieldRelationship?: unknown,
): GroupOptions {
  const headers = toInteger(fieldHeaders, 0);
  if (headers < 0 || headers > 3) throw error('#VALUE!');
  // `-1` is a real setting (grand total on top), so "missing" cannot reuse it as a sentinel.
  const depth = totalDepth === undefined || totalDepth === null ? 1 : toInteger(totalDepth, 1);
  const sort = toInteger(sortOrder, 0);
  if (![-1, 0, 1].includes(sort)) throw error('#VALUE!');
  const colDepth =
    colTotalDepth === undefined || colTotalDepth === null ? 1 : toInteger(colTotalDepth, 1);
  const colSort = toInteger(colSortOrder, 0);
  if (![-1, 0, 1].includes(colSort)) throw error('#VALUE!');
  const relationship = toInteger(fieldRelationship, 0);
  if (![0, 1].includes(relationship)) throw error('#VALUE!');
  return {
    fieldHeaders: headers,
    totalDepth: depth,
    sortOrder: sort,
    colTotalDepth: colDepth,
    colSortOrder: colSort,
    fieldRelationship: relationship,
  };
}

/**
 * Table field relationship (`field_relationship` 1): every key column is ordered on its own, so a
 * later field no longer inherits the order of the earlier ones. Identity is compared with the same
 * rules as the hierarchy sort, and ties keep their source order.
 */
function sortLevelsIndependently(buckets: Bucket[], keyCols: number, sortOrder: number): Bucket[] {
  const ranks = Array.from({ length: keyCols }, (_, level) => {
    const distinct: Cell[] = [];
    for (const bucket of buckets) {
      const value = bucket.keys[level];
      if (!distinct.some((item) => compareValues(item, value) === 0)) distinct.push(value);
    }
    if (sortOrder !== 0) distinct.sort((left, right) => sortOrder * compareValues(left, right));
    return new Map(distinct.map((value, index) => [rowKey([value], [0]), index]));
  });
  const rankOf = (bucket: Bucket) =>
    ranks.map((rank, level) => rank.get(rowKey([bucket.keys[level]], [0])) ?? 0);
  const ranked = buckets.map((bucket) => ({ bucket, ranks: rankOf(bucket) }));
  ranked.sort((left, right) => {
    for (let level = 0; level < keyCols; level++) {
      const delta = (left.ranks[level] ?? 0) - (right.ranks[level] ?? 0);
      if (delta !== 0) return delta;
    }
    return 0;
  });
  return ranked.map((item) => item.bucket);
}

function asMatrix(value: unknown): Matrix {
  if (value === undefined || value === null) throw error('#VALUE!');
  if (Array.isArray(value)) {
    if (value.length === 0) throw error('#VALUE!');
    if (value.every((item) => Array.isArray(item))) return value as Matrix;
    return [value as Cell[]];
  }
  throw error('#VALUE!');
}

/** Drops the trailing all-empty columns a range can carry over from its sheet extent. */
function trimWidth(matrix: Matrix): Matrix {
  let width = 0;
  for (const row of matrix) {
    for (let col = row.length - 1; col >= 0; col--) {
      const value = row[col];
      if (value !== undefined && value !== null && value !== '') {
        width = Math.max(width, col + 1);
        break;
      }
    }
  }
  return width === 0 ? [] : matrix.map((row) => row.slice(0, width));
}

function rowKey(row: Cell[], cols: number[]): string {
  return cols
    .map((col) => {
      const value = row[col] as unknown;
      if (value instanceof Error) throw value;
      return `${typeof value}:${String(value ?? '')}`;
    })
    .join('\u0001');
}

function compareValues(left: Cell, right: Cell): number {
  const leftEmpty = left === undefined || left === null || left === '';
  const rightEmpty = right === undefined || right === null || right === '';
  if (leftEmpty || rightEmpty) {
    if (leftEmpty && rightEmpty) return 0;
    return leftEmpty ? 1 : -1;
  }
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);
  return String(left).localeCompare(String(right), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function compareKeys(left: Cell[], right: Cell[], cols: number[]): number {
  for (const col of cols) {
    const delta = compareValues(left[col], right[col]);
    if (delta !== 0) return delta;
  }
  return 0;
}

type Bucket = { keys: Cell[]; rows: number[] };

/** Groups the row indexes by the values of `keyCols`, keeping the source order of first sight. */
function collectBuckets(
  rows: Matrix,
  keyCols: number[],
  sortOrder: number,
  mask: boolean[] | undefined,
): Bucket[] {
  const buckets = new Map<string, Bucket>();
  rows.forEach((row, index) => {
    if (mask && !mask[index]) return;
    const key = rowKey(row, keyCols);
    const bucket = buckets.get(key);
    if (bucket) bucket.rows.push(index);
    else buckets.set(key, { keys: row.slice(), rows: [index] });
  });
  const list = [...buckets.values()];
  if (sortOrder !== 0) {
    list.sort((left, right) => sortOrder * compareKeys(left.keys, right.keys, keyCols));
  }
  return list;
}

/** Aggregates one column of the given rows, handing the values over as a column vector. */
function aggregateRows(
  rows: Matrix,
  indexes: number[],
  column: number,
  aggregate: GroupAggregator,
  totals?: number[],
): Cell {
  const columnOf = (list: number[]) => list.map((index) => [rows[index]?.[column] ?? '']);
  return totals ? aggregate(columnOf(indexes), columnOf(totals)) : aggregate(columnOf(indexes));
}

function filterMask(value: unknown, length: number): boolean[] | undefined {
  if (value === undefined || value === null) return undefined;
  // A bare boolean (or a single-cell reference) applies to every row.
  const values = Array.isArray(value) ? asMatrix(value).flat() : [value as Cell];
  if (values.length === 1) {
    const flag = toBoolean(values[0]);
    return Array.from({ length }, () => flag);
  }
  if (values.length !== length) throw error('#VALUE!');
  return values.map((item) => toBoolean(item));
}

function labelPad(keyCols: number, used: number): Cell[] {
  return Array.from({ length: Math.max(0, keyCols - used) }, () => '');
}

/**
 * Excel's `field_headers` 0 ("auto") guesses whether the first row is a header row. A row of
 * non-empty captions above numeric value cells is the common case, so that is what is detected:
 * text-only keys and a numeric-free caption row that has numbers below it.
 */
function detectHeaders(keys: Matrix, values: Matrix): boolean {
  if (keys.length < 2 || values.length < 2) return false;
  const allText = (row: Cell[]) =>
    row.every((value) => typeof value === 'string' && value.trim() !== '');
  const row = values[0] ?? [];
  if (!allText(keys[0] ?? []) || !allText(row)) return false;
  if (row.some((value) => typeof value === 'number')) return false;
  return values.slice(1).some((line) => line.some((value) => typeof value === 'number'));
}

function sequence(length: number): number[] {
  return Array.from({ length }, (_, index) => index);
}

/** One output entry of an axis: a leaf group, a subtotal of an outer group, or the grand total. */
type AxisPlan = {
  /** Key cells, padded to the axis width; subtotals carry a `<label> Total` cell. */
  keys: Cell[];
  /** Data rows aggregated for this entry. */
  rows: number[];
  /** The enclosing group, handed to `relative_to` 3 / 4 as the parent totalset. */
  parentRows: number[];
  kind: 'value' | 'subtotal' | 'total';
};

/**
 * Reorders buckets so that every group of a shared prefix is adjacent, keeping the first-appearance
 * order of the groups themselves. Subtotals need that: a flat source list may interleave the rows
 * of one outer group, which would otherwise emit its subtotal several times.
 */
function groupBuckets(buckets: Bucket[], keyCols: number): Bucket[] {
  const flatten = (list: Bucket[], level: number): Bucket[] => {
    if (level >= keyCols) return list;
    const groups = new Map<string, Bucket[]>();
    for (const bucket of list) {
      const key = rowKey(bucket.keys, sequence(level));
      const group = groups.get(key);
      if (group) group.push(bucket);
      else groups.set(key, [bucket]);
    }
    return [...groups.values()].flatMap((group) => flatten(group, level + 1));
  };
  return flatten(buckets, 1);
}

/**
 * Turns the buckets of one axis into the ordered output entries. The magnitude of `totalDepth`
 * counts levels that carry totals — `1` is the grand total alone, `2` adds subtotals for the outer
 * key, `3` one level deeper, and so on (clamped to the number of key columns) — while a negative
 * value emits them above the values instead of below them, subtotals above their own group.
 */
function planAxis(
  sourceBuckets: Bucket[],
  keyCols: number,
  totalDepth: number,
  allIndexes: number[],
): AxisPlan[] {
  let buckets = sourceBuckets;
  const depth = Math.min(Math.abs(totalDepth), keyCols);
  const subtotalDepths = totalDepth === 0 ? 0 : depth - 1;
  const top = totalDepth < 0;
  if (subtotalDepths > 0) buckets = groupBuckets(buckets, keyCols);

  // One map per subtotal level, filled in bucket order so `parentRows` can reuse the array of the
  // shallower level (it keeps growing, which is exactly what the parent needs).
  const byDepth: Map<string, AxisPlan>[] = [];
  for (let level = 1; level <= subtotalDepths; level++) {
    const plans = new Map<string, AxisPlan>();
    byDepth.push(plans);
    for (const bucket of buckets) {
      const key = rowKey(bucket.keys, sequence(level));
      const plan = plans.get(key);
      if (plan) {
        plan.rows.push(...bucket.rows);
        continue;
      }
      const parent =
        level > 1 ? byDepth[level - 2]?.get(rowKey(bucket.keys, sequence(level - 1))) : undefined;
      plans.set(key, {
        keys: [
          ...bucket.keys.slice(0, level - 1),
          `${String(bucket.keys[level - 1] ?? '')} Total`,
          ...labelPad(keyCols, Math.min(level, keyCols)),
        ],
        rows: [...bucket.rows],
        parentRows: parent ? parent.rows : allIndexes,
        kind: 'subtotal',
      });
    }
  }

  // Siblings of a leaf group share its first `keyCols - 1` keys; a single key column means the
  // whole axis is the parent.
  const valueParents = new Map<string, number[]>();
  if (keyCols > 1) {
    for (const bucket of buckets) {
      const key = rowKey(bucket.keys, sequence(keyCols - 1));
      const rows = valueParents.get(key);
      if (rows) rows.push(...bucket.rows);
      else valueParents.set(key, [...bucket.rows]);
    }
  }

  const plans: AxisPlan[] = [];
  const grandTotal: AxisPlan = {
    keys: ['Total', ...labelPad(keyCols, 1)],
    rows: allIndexes,
    parentRows: allIndexes,
    kind: 'total',
  };
  if (top && totalDepth !== 0) plans.push(grandTotal);

  buckets.forEach((bucket, index) => {
    if (top && totalDepth !== 0) {
      for (let level = 1; level <= subtotalDepths; level++) {
        const key = rowKey(bucket.keys, sequence(level));
        const starts = index === 0 || rowKey(buckets[index - 1].keys, sequence(level)) !== key;
        const plan = starts ? byDepth[level - 1]?.get(key) : undefined;
        if (plan) plans.push(plan);
      }
    }
    plans.push({
      keys: bucket.keys.slice(0, keyCols),
      rows: bucket.rows,
      parentRows:
        keyCols > 1
          ? (valueParents.get(rowKey(bucket.keys, sequence(keyCols - 1))) ?? allIndexes)
          : allIndexes,
      kind: 'value',
    });
    if (!top && totalDepth !== 0) {
      for (let level = subtotalDepths; level >= 1; level--) {
        const key = rowKey(bucket.keys, sequence(level));
        const ends =
          index === buckets.length - 1 || rowKey(buckets[index + 1].keys, sequence(level)) !== key;
        const plan = ends ? byDepth[level - 1]?.get(key) : undefined;
        if (plan) plans.push(plan);
      }
    }
  });

  if (!top && totalDepth !== 0) plans.push(grandTotal);
  return plans;
}

/**
 * `GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order],
 * [filter_array])`. Group keys follow the source order unless `sort_order` says otherwise.
 */
export function GROUPBY(
  rowFields: unknown,
  values: unknown,
  aggregates: readonly GroupAggregate[],
  options: GroupOptions,
  filterArray?: unknown,
  rowWise = false,
): Matrix {
  const keys = trimWidth(asMatrix(rowFields));
  const source = trimWidth(asMatrix(values));
  if (keys.length === 0 || source.length === 0) throw error('#VALUE!');
  if (keys.length !== source.length) throw error('#VALUE!');
  const keyCols = keys[0].length;
  const valueCols = source[0]?.length ?? 0;
  if (keyCols < 1 || valueCols < 1) throw error('#VALUE!');

  // `field_headers` 2 / 3 say the first source row is a header row, so aggregation starts below
  // it; 0 asks Excel to guess.
  const detected = options.fieldHeaders === 0 && detectHeaders(keys, source);
  const hasHeaders = options.fieldHeaders >= 2 || detected;
  const showHeaders = options.fieldHeaders === 3 || detected;
  const keyRows = hasHeaders ? keys.slice(1) : keys;
  const dataRows = hasHeaders ? source.slice(1) : source;
  if (keyRows.length !== dataRows.length) throw error('#VALUE!');
  if (keyRows.length === 0) throw error('#CALC!');

  const keyIndexes = sequence(keyCols);
  // Row-wise vectors stack the aggregates vertically, so they resolve to a single value column;
  // the value columns × aggregates pairing cannot be read back unambiguously for `VSTACK`.
  if (rowWise && valueCols > 1) throw error('#VALUE!');
  const valueIndexes = sequence(valueCols);
  const mask = filterMask(filterArray, keyRows.length);
  const table = options.fieldRelationship === 1;
  const buckets = collectBuckets(keyRows, keyIndexes, table ? 0 : options.sortOrder, mask);
  if (buckets.length === 0) throw error('#CALC!');
  const allIndexes = keyRows.map((_, index) => index).filter((index) => !mask || mask[index]);
  const ordered = table ? sortLevelsIndependently(buckets, keyCols, options.sortOrder) : buckets;
  // Table relationship keeps only the grand total: subtotals describe a hierarchy that is gone.
  const depth =
    table && options.totalDepth !== 0 ? Math.sign(options.totalDepth) : options.totalDepth;

  const plans = planAxis(ordered, keyCols, depth, allIndexes);
  // `VSTACK` keeps a leading column that names each aggregate, so a multi-aggregate result can be
  // re-identified; a single aggregate has no such column (its name only appears in the header).
  const captionColumn = rowWise && aggregates.length > 1;
  const body: Matrix = rowWise
    ? plans.flatMap((plan) =>
        aggregates.map(({ run, caption }) => [
          ...plan.keys,
          ...(captionColumn ? [caption] : []),
          aggregateRows(dataRows, plan.rows, 0, run),
        ]),
      )
    : plans.map((plan) => [
        ...plan.keys,
        ...valueIndexes.flatMap((col) =>
          aggregates.map(({ run }) => aggregateRows(dataRows, plan.rows, col, run)),
        ),
      ]);

  if (!showHeaders) return body;
  const keyCaptions: Cell[] = hasHeaders
    ? (keys[0] ?? []).slice(0, keyCols)
    : Array.from({ length: keyCols }, (_, index) =>
        index === 0 ? 'Row Labels' : `Row Field ${index + 1}`,
      );
  const valueCaptions: Cell[] = hasHeaders
    ? (source[0] ?? []).slice(0, valueCols)
    : valueCols === 1
      ? ['Values']
      : Array.from({ length: valueCols }, (_, index) => `Value ${index + 1}`);
  // Row-wise multi-aggregation adds a column for the aggregate names, so the headers gain a blank
  // cell there; the value caption is one column regardless of the source's value columns.
  const captionHeader = rowWise && aggregates.length > 1;
  const headerValueCaptions = rowWise ? valueCaptions.slice(0, 1) : valueCaptions;
  // One aggregation keeps the single caption line; several get a value line plus a line naming
  // them, which is how Excel stacks the aggregations of a `HSTACK(...)` vector. The row-wise
  // `VSTACK` layout keeps one value column instead and names each aggregate in its own column.
  const [single] = aggregates;
  if (aggregates.length === 1 && single) {
    return [[...keyCaptions, ...headerValueCaptions], ...body];
  }
  const valueLine: Cell[] = rowWise
    ? [...keyCaptions, ...(captionHeader ? [''] : []), ...headerValueCaptions]
    : [...keyCaptions, ...headerValueCaptions.flatMap((caption) => aggregates.map(() => caption))];
  const aggregateLine: Cell[] = rowWise
    ? [...Array.from({ length: keyCols }, () => ''), ...(captionHeader ? [''] : []), '']
    : [
        ...Array.from({ length: keyCols }, () => ''),
        ...valueIndexes.flatMap(() => aggregates.map(({ caption }) => caption)),
      ];
  return [valueLine, aggregateLine, ...body];
}

/**
 * `PIVOTBY(row_fields, col_fields, values, function, [field_headers], [row_total_depth],
 * [row_sort_order], [col_total_depth], [col_sort_order], [filter_array], [relative_to])`.
 * Both total depths take the signed encoding of `GROUPBY`'s `total_depth`, so subtotals and the
 * grand total can sit below / right of the values or above / left of them.
 * `relative` picks the totals handed to the aggregation function as its second argument, so a
 * two-argument function such as `PERCENTOF` can compute a share; `0` (column totals) is the
 * default. Total-row and total-column cells resolve to the set that encloses them, which makes
 * them read 100 % whenever they are their own totalset.
 */
export function PIVOTBY(
  rowFields: unknown,
  colFields: unknown,
  values: unknown,
  aggregates: readonly GroupAggregate[],
  options: GroupOptions,
  filterArray?: unknown,
  relative: RelativeTotals = 0,
): Matrix {
  const keys = trimWidth(asMatrix(rowFields));
  const columns = trimWidth(asMatrix(colFields));
  const source = trimWidth(asMatrix(values));
  if (keys.length === 0 || columns.length === 0 || source.length === 0) throw error('#VALUE!');
  if (keys.length !== source.length || columns.length !== source.length) throw error('#VALUE!');
  const rowKeyCols = keys[0].length;
  const colKeyCols = columns[0]?.length ?? 0;
  const valueCols = source[0]?.length ?? 0;
  if (rowKeyCols < 1 || colKeyCols < 1 || valueCols < 1) throw error('#VALUE!');

  const detected = options.fieldHeaders === 0 && detectHeaders(keys, source);
  const hasHeaders = options.fieldHeaders >= 2 || detected;
  const showHeaders = options.fieldHeaders === 3 || detected;
  const dataKeys = hasHeaders ? keys.slice(1) : keys;
  const dataCols = hasHeaders ? columns.slice(1) : columns;
  const dataValues = hasHeaders ? source.slice(1) : source;
  if (dataKeys.length !== dataValues.length || dataCols.length !== dataValues.length) {
    throw error('#VALUE!');
  }
  const mask = filterMask(filterArray, dataKeys.length);

  if (dataKeys.length === 0) throw error('#CALC!');
  const rowBuckets = collectBuckets(dataKeys, sequence(rowKeyCols), options.sortOrder, mask);
  const colBuckets = collectBuckets(dataCols, sequence(colKeyCols), options.colSortOrder, mask);
  if (rowBuckets.length === 0 || colBuckets.length === 0) throw error('#CALC!');
  const valueIndexes = sequence(valueCols);
  const allIndexes = dataKeys.map((_, index) => index).filter((index) => !mask || mask[index]);

  const rowPlans = planAxis(rowBuckets, rowKeyCols, options.totalDepth, allIndexes);
  const colPlans = planAxis(colBuckets, colKeyCols, options.colTotalDepth, allIndexes);
  const colMembers = colPlans.map((plan) => new Set(plan.rows));

  /** The totalset for one output cell, as `relative_to` selects it. */
  const totalsFor = (rowPlan: AxisPlan, colPlan: AxisPlan): number[] => {
    switch (relative) {
      case 0:
        return colPlan.rows;
      case 1:
        return rowPlan.rows;
      case 2:
        return allIndexes;
      case 3:
        return colPlan.parentRows;
      default:
        return rowPlan.parentRows;
    }
  };

  const body: Matrix = rowPlans.map((rowPlan) => {
    const row = [...rowPlan.keys];
    colPlans.forEach((colPlan, colIndex) => {
      const members = rowPlan.rows.filter((index) => colMembers[colIndex]?.has(index));
      const totals = totalsFor(rowPlan, colPlan);
      for (const valueCol of valueIndexes) {
        for (const { run } of aggregates) {
          row.push(aggregateRows(dataValues, members, valueCol, run, totals));
        }
      }
    });
    return row;
  });

  const rowCaptions: Cell[] = hasHeaders
    ? (keys[0] ?? []).slice(0, rowKeyCols)
    : Array.from({ length: rowKeyCols }, (_, index) =>
        index === 0 ? 'Row Labels' : `Row Field ${index + 1}`,
      );
  const header: Matrix = [];
  const width = valueCols * aggregates.length;
  for (let level = 0; level < colKeyCols; level++) {
    const line: Cell[] = [...rowCaptions];
    for (const plan of colPlans) {
      for (let index = 0; index < width; index++) line.push(plan.keys[level] ?? '');
    }
    header.push(line);
  }
  if (valueCols > 1 || aggregates.length > 1 || showHeaders) {
    const line: Cell[] = Array.from({ length: rowKeyCols }, () => '');
    for (let col = 0; col < colPlans.length; col++) {
      for (const valueCol of sequence(valueCols)) {
        const caption = hasHeaders
          ? (source[0]?.[valueCol] ?? '')
          : valueCols === 1
            ? 'Values'
            : `Value ${valueCol + 1}`;
        for (let index = 0; index < aggregates.length; index++) line.push(caption);
      }
    }
    header.push(line);
    if (aggregates.length > 1) {
      const names: Cell[] = Array.from({ length: rowKeyCols }, () => '');
      for (let col = 0; col < colPlans.length; col++) {
        for (let index = 0; index < valueCols; index++) {
          for (const { caption } of aggregates) names.push(caption);
        }
      }
      header.push(names);
    }
  }
  return [...header, ...body];
}
