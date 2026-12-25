import type { ErrorTypes } from '../util/constant';
import type { ResultType } from '../types';

/**
 * Dynamic-array functions that `@formulajs/formulajs` does not provide. Returning a nested
 * array makes the interpreter spill the result (`interpreter.ts#interpretResult`), so these
 * follow the same conventions as range results; per-cell errors are thrown instead of being
 * embedded because `functionValue` re-throws error objects found inside arrays.
 */

type Matrix = ResultType[][];

const MAX_CELLS = 1_048_576;

function error(code: ErrorTypes): Error {
  return new Error(code);
}

function toMatrix(value: unknown): Matrix {
  if (Array.isArray(value)) {
    return value.every(Array.isArray) ? (value as Matrix) : [value as ResultType[]];
  }
  return [[value as ResultType]];
}

function toNumber(value: unknown): number {
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw error('#NUM!');
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw error('#VALUE!');
}

function toInteger(value: unknown): number {
  return Math.trunc(toNumber(value));
}

/** `SEQUENCE(rows, [columns], [start], [step])` */
export function SEQUENCE(
  rows?: unknown,
  columns: unknown = 1,
  start: unknown = 1,
  step: unknown = 1,
): Matrix {
  if (rows === undefined) throw error('#VALUE!');
  const rowCount = toInteger(rows);
  const colCount = toInteger(columns);
  if (rowCount < 1 || colCount < 1) throw error('#VALUE!');
  if (rowCount * colCount > MAX_CELLS) throw error('#NUM!');
  const first = toNumber(start);
  const delta = toNumber(step);
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from({ length: colCount }, (_, col) => first + (row * colCount + col) * delta),
  );
}

function isKept(value: unknown): boolean {
  if (value instanceof Error) throw value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value === null || value === undefined) return false;
  throw error('#VALUE!');
}

/** `FILTER(array, include, [if_empty])` — rows when `include` matches the height, else columns. */
export function FILTER(array?: unknown, include?: unknown, ifEmpty?: unknown): Matrix {
  if (array === undefined || include === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const mask = toMatrix(include);
  const sourceRows = source.length;
  const sourceCols = source[0]?.length ?? 0;
  const maskRows = mask.length;
  const maskCols = mask[0]?.length ?? 0;

  // Excel only accepts a single-column mask (filter rows) or a single-row mask (filter columns).
  let result: Matrix;
  if (maskCols === 1 && maskRows === sourceRows) {
    result = source.filter((_, row) => isKept(mask[row][0]));
  } else if (maskRows === 1 && maskCols === sourceCols) {
    const keep = mask[0].map(isKept);
    result = source.map((row) => row.filter((_, col) => keep[col]));
  } else {
    throw error('#VALUE!');
  }

  if (result.length === 0 || result[0].length === 0) {
    if (ifEmpty === undefined) throw error('#N/A');
    return toMatrix(ifEmpty);
  }
  return result;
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

/** `RANDARRAY([rows], [columns], [min], [max], [whole_number])` */
export function RANDARRAY(
  rows?: unknown,
  columns?: unknown,
  min?: unknown,
  max?: unknown,
  whole?: unknown,
): Matrix {
  const rowCount = rows === undefined ? 1 : toInteger(rows);
  const colCount = columns === undefined ? 1 : toInteger(columns);
  if (rowCount < 1 || colCount < 1) throw error('#VALUE!');
  if (rowCount * colCount > MAX_CELLS) throw error('#NUM!');
  const lower = min === undefined ? 0 : toNumber(min);
  const upper = max === undefined ? 1 : toNumber(max);
  if (lower > upper) throw error('#VALUE!');
  const integers = whole === undefined ? false : toBoolean(whole);
  const from = Math.ceil(lower);
  const to = Math.floor(upper);
  if (integers && from > to) throw error('#VALUE!');
  const next = () => {
    if (!integers) return lower + Math.random() * (upper - lower);
    return from + Math.floor(Math.random() * (to - from + 1));
  };
  return Array.from({ length: rowCount }, () => Array.from({ length: colCount }, next));
}

type Comparable = { rank: 0 | 1 | 2; value: number | string; text: string };

function comparableOf(value: unknown): Comparable {
  if (value instanceof Error) throw value;
  if (value === null || value === undefined) return { rank: 0, value: 0, text: '0' };
  if (typeof value === 'number') return { rank: 0, value, text: String(value) };
  if (typeof value === 'string') return { rank: 1, value, text: value.toLowerCase() };
  if (typeof value === 'boolean') return { rank: 2, value: Number(value), text: String(value) };
  throw error('#VALUE!');
}

/** Excel sorts numbers before text and text before logicals. */
function compareComparable(left: Comparable, right: Comparable): number {
  if (left.rank !== right.rank) return left.rank - right.rank;
  if (left.rank === 0) return (left.value as number) - (right.value as number);
  if (left.rank === 2) return (left.value as number) - (right.value as number);
  return left.text < right.text ? -1 : left.text > right.text ? 1 : 0;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcardPattern(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === '~' && index + 1 < pattern.length) {
      source += escapeRegExp(pattern[++index]);
    } else if (char === '*') {
      source += '.*';
    } else if (char === '?') {
      source += '.';
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

/**
 * `XLOOKUP(lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode])`
 * Supports exact (0), exact-or-smaller (-1), exact-or-larger (1) and wildcard (2) matching;
 * binary search modes are evaluated as linear searches, which return the same row for sorted data.
 */
export function XLOOKUP(
  lookupValue?: unknown,
  lookupArray?: unknown,
  returnArray?: unknown,
  ifNotFound?: unknown,
  matchMode?: unknown,
  searchMode?: unknown,
): Matrix {
  if (lookupValue === undefined || lookupArray === undefined || returnArray === undefined) {
    throw error('#VALUE!');
  }
  const needle = comparableOf(lookupValue);
  const lookup = toMatrix(lookupArray);
  const lookupRows = lookup.length;
  const lookupCols = lookup[0]?.length ?? 0;
  const vertical = lookupCols === 1;
  if (!vertical && lookupRows !== 1) throw error('#VALUE!');
  const length = vertical ? lookupRows : lookupCols;
  const vector = vertical ? lookup.map((row) => row[0]) : lookup[0];

  const returns = toMatrix(returnArray);
  const returnRows = returns.length;
  const returnCols = returns[0]?.length ?? 0;
  if (vertical ? returnRows !== length : returnCols !== length) throw error('#VALUE!');

  const mode = matchMode === undefined ? 0 : toInteger(matchMode);
  const search = searchMode === undefined ? 1 : toInteger(searchMode);
  if (![0, -1, 1, 2].includes(mode)) throw error('#VALUE!');
  if (![1, -1, 2, -2].includes(search)) throw error('#VALUE!');

  const candidates = Array.from({ length }, (_, index) =>
    search < 0 ? length - 1 - index : index,
  ).map((index) => ({ index, value: comparableOf(vector[index]) }));

  const pattern =
    mode === 2 && needle.rank === 1 ? wildcardPattern(String(needle.value)) : undefined;
  let matched = -1;
  if (mode === 0 || mode === 2) {
    for (const candidate of candidates) {
      const hit = pattern
        ? candidate.value.rank === 1 && pattern.test(String(candidate.value.value))
        : compareComparable(candidate.value, needle) === 0;
      if (hit) {
        matched = candidate.index;
        break;
      }
    }
  } else {
    let best: { index: number; value: Comparable } | undefined;
    for (const candidate of candidates) {
      const compared = compareComparable(candidate.value, needle);
      if (compared === 0) {
        matched = candidate.index;
        break;
      }
      const acceptable = mode < 0 ? compared < 0 : compared > 0;
      if (!acceptable) continue;
      if (
        !best ||
        (mode < 0
          ? compareComparable(candidate.value, best.value) > 0
          : compareComparable(candidate.value, best.value) < 0)
      ) {
        best = candidate;
      }
    }
    if (matched < 0 && best) matched = best.index;
  }

  if (matched < 0) {
    if (ifNotFound === undefined) throw error('#N/A');
    return toMatrix(ifNotFound);
  }
  return vertical ? [returns[matched]] : returns.map((row) => [row[matched]]);
}

type SortKey = { values: ResultType[]; descending: boolean };

/**
 * `SORTBY(array, by_array1, [sort_order1], [by_array2, sort_order2], …)`
 * A single-column key sorts rows, a single-row key sorts columns; `sort_order` is 1 (`-1` for
 * descending). Sorting is stable, so equal keys keep their original order.
 */
export function SORTBY(array?: unknown, ...args: unknown[]): Matrix {
  if (array === undefined || args.length === 0) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = source.length;
  const colCount = source[0]?.length ?? 0;
  const keys: SortKey[] = [];
  let vertical: boolean | undefined;
  for (let index = 0; index < args.length; index += 2) {
    const byArray = args[index];
    if (byArray === undefined) throw error('#VALUE!');
    const by = toMatrix(byArray);
    const byRows = by.length;
    const byCols = by[0]?.length ?? 0;
    const order = args[index + 1] === undefined ? 1 : toInteger(args[index + 1]);
    if (order !== 1 && order !== -1) throw error('#VALUE!');
    const byRowsKey = byCols === 1 && byRows === rowCount;
    const byColsKey = byRows === 1 && byCols === colCount;
    if (!byRowsKey && !byColsKey) throw error('#VALUE!');
    if (vertical !== undefined && vertical !== byRowsKey) throw error('#VALUE!');
    vertical = byRowsKey;
    keys.push({
      values: byRowsKey ? by.map((row) => row[0]) : by[0],
      descending: order === -1,
    });
  }

  const length = vertical ? rowCount : colCount;
  const order = Array.from({ length }, (_, index) => index).sort((left, right) => {
    for (const key of keys) {
      const compared = compareComparable(
        comparableOf(key.values[left]),
        comparableOf(key.values[right]),
      );
      if (compared !== 0) return key.descending ? -compared : compared;
    }
    return left - right;
  });
  return vertical
    ? order.map((index) => source[index])
    : source.map((row) => order.map((index) => row[index]));
}

/** Cells inserted by `HSTACK` / `VSTACK` when shapes differ. Errors inside arrays are re-thrown
 * by the interpreter, so the Excel `#N/A` padding is represented as its text form. */
const PAD: ResultType = '#N/A';

/** Stable key used by `UNIQUE`; text compares case-insensitively, like Excel equality. */
function uniqueKey(values: unknown[]): string {
  return values
    .map((value) => {
      if (value instanceof Error) throw value;
      if (value === null || value === undefined) return 'z:';
      if (typeof value === 'number') return `n:${value}`;
      if (typeof value === 'boolean') return `b:${value}`;
      return `s:${String(value).toLowerCase()}`;
    })
    .join('\u0001');
}

/** `UNIQUE(array, [by_col], [exactly_once])` */
export function UNIQUE(array?: unknown, byCol?: unknown, exactlyOnce?: unknown): Matrix {
  if (array === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = source.length;
  const colCount = source[0]?.length ?? 0;
  const byColumn = byCol === undefined ? false : toBoolean(byCol);
  const once = exactlyOnce === undefined ? false : toBoolean(exactlyOnce);
  const length = byColumn ? colCount : rowCount;
  const keyAt = (index: number) =>
    uniqueKey(byColumn ? source.map((row) => row[index]) : source[index]);

  const counts = new Map<string, number>();
  for (let index = 0; index < length; index++) {
    const key = keyAt(index);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const seen = new Set<string>();
  const picked: number[] = [];
  for (let index = 0; index < length; index++) {
    const key = keyAt(index);
    if (once) {
      if (counts.get(key) === 1) picked.push(index);
    } else if (!seen.has(key)) {
      seen.add(key);
      picked.push(index);
    }
  }

  return byColumn
    ? source.map((row) => picked.map((index) => row[index]))
    : picked.map((index) => source[index]);
}

/** `SORT(array, [sort_index], [sort_order], [by_col])` */
export function SORT(
  array?: unknown,
  sortIndex?: unknown,
  sortOrder?: unknown,
  byCol?: unknown,
): Matrix {
  if (array === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = source.length;
  const colCount = source[0]?.length ?? 0;
  const byColumn = byCol === undefined ? false : toBoolean(byCol);
  const index = sortIndex === undefined ? 1 : toInteger(sortIndex);
  const order = sortOrder === undefined ? 1 : toInteger(sortOrder);
  if (order !== 1 && order !== -1) throw error('#VALUE!');
  // When sorting rows, `sort_index` is a column number; when sorting columns, a row number.
  if (index < 1 || index > (byColumn ? rowCount : colCount)) throw error('#VALUE!');

  const length = byColumn ? colCount : rowCount;
  const keyAt = byColumn
    ? (position: number) => source[index - 1][position]
    : (position: number) => source[position][index - 1];
  const sorted = Array.from({ length }, (_, position) => position).sort((left, right) => {
    const compared = compareComparable(comparableOf(keyAt(left)), comparableOf(keyAt(right)));
    if (compared !== 0) return order === -1 ? -compared : compared;
    return left - right;
  });

  return byColumn
    ? source.map((row) => sorted.map((position) => row[position]))
    : sorted.map((position) => source[position]);
}

/** Positive counts keep from the start, negative from the end, and over-length counts clamp. */
function windowOf(count: number, total: number): { start: number; size: number } {
  const size = Math.min(Math.abs(count), total);
  return { start: count < 0 ? total - size : 0, size };
}

/** `TAKE(array, rows, [columns])` */
export function TAKE(array?: unknown, rows?: unknown, columns?: unknown): Matrix {
  if (array === undefined || rows === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = source.length;
  const colCount = source[0]?.length ?? 0;
  const rowWant = toInteger(rows);
  const colWant = columns === undefined ? colCount : toInteger(columns);
  if (rowWant === 0 || colWant === 0) throw error('#VALUE!');
  const rowWindow = windowOf(rowWant, rowCount);
  const colWindow = windowOf(colWant, colCount);
  return source
    .slice(rowWindow.start, rowWindow.start + rowWindow.size)
    .map((row) => row.slice(colWindow.start, colWindow.start + colWindow.size));
}

/** `DROP(array, rows, [columns])` — dropping every row or column is Excel's `#CALC!`. */
export function DROP(array?: unknown, rows?: unknown, columns?: unknown): Matrix {
  if (array === undefined || rows === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = source.length;
  const colCount = source[0]?.length ?? 0;
  const rowDrop = toInteger(rows);
  const colDrop = columns === undefined ? 0 : toInteger(columns);
  const rowStart = rowDrop >= 0 ? Math.min(rowDrop, rowCount) : 0;
  const rowEnd = rowDrop >= 0 ? rowCount : Math.max(rowCount + rowDrop, 0);
  const colStart = colDrop >= 0 ? Math.min(colDrop, colCount) : 0;
  const colEnd = colDrop >= 0 ? colCount : Math.max(colCount + colDrop, 0);
  if (rowEnd <= rowStart || colEnd <= colStart) throw error('#CALC!');
  return source.slice(rowStart, rowEnd).map((row) => row.slice(colStart, colEnd));
}

/** `HSTACK(array1, …)` — shorter arrays are padded with `#N/A`. */
export function HSTACK(...arrays: unknown[]): Matrix {
  if (arrays.length === 0) throw error('#VALUE!');
  const matrices = arrays.map((item) => {
    if (item === undefined) throw error('#VALUE!');
    return toMatrix(item);
  });
  const height = Math.max(...matrices.map((matrix) => matrix.length));
  return Array.from({ length: height }, (_, row) =>
    matrices.flatMap((matrix) => {
      const source = matrix[row];
      if (!source) return Array.from({ length: matrix[0].length }, () => PAD);
      return source;
    }),
  );
}

/** `VSTACK(array1, …)` — narrower rows are padded with `#N/A`. */
export function VSTACK(...arrays: unknown[]): Matrix {
  if (arrays.length === 0) throw error('#VALUE!');
  const matrices = arrays.map((item) => {
    if (item === undefined) throw error('#VALUE!');
    return toMatrix(item);
  });
  const width = Math.max(...matrices.map((matrix) => matrix[0].length));
  return matrices.flatMap((matrix) =>
    matrix.map((row) =>
      row.length === width
        ? row
        : [...row, ...Array.from({ length: width - row.length }, () => PAD)],
    ),
  );
}

function toDelimiters(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) => (item === undefined || item === null ? '' : String(item)))
    .filter((item) => item !== '');
}

/** Longer delimiters win, so `["ab", "a"]` splits on `ab` first. */
function splitBy(text: string, delimiters: string[], ignoreCase: boolean): string[] {
  const source = [...delimiters]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp)
    .join('|');
  return text.split(new RegExp(source, ignoreCase ? 'i' : ''));
}

/**
 * `TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])`
 * `match_mode` 0 is case-sensitive (default) and 1 is case-insensitive; `pad_with` defaults
 * to `#N/A` because errors cannot be stored inside array results.
 */
export function TEXTSPLIT(
  text?: unknown,
  colDelimiter?: unknown,
  rowDelimiter?: unknown,
  ignoreEmpty?: unknown,
  matchMode?: unknown,
  padWith?: unknown,
): Matrix {
  if (text === undefined) throw error('#VALUE!');
  const columns = toDelimiters(colDelimiter);
  const rows = toDelimiters(rowDelimiter);
  if (columns.length === 0 && rows.length === 0) throw error('#VALUE!');
  const mode = matchMode === undefined ? 0 : toInteger(matchMode);
  if (mode !== 0 && mode !== 1) throw error('#VALUE!');
  const ignoreCase = mode === 1;
  const skipEmpty = ignoreEmpty === undefined ? false : toBoolean(ignoreEmpty);
  const pad: ResultType =
    typeof padWith === 'string' || typeof padWith === 'number' || typeof padWith === 'boolean'
      ? padWith
      : PAD;

  const source = typeof text === 'string' ? text : String(text);
  const rawRows = rows.length === 0 ? [source] : splitBy(source, rows, ignoreCase);
  const grid = rawRows
    .filter((row) => !skipEmpty || row !== '')
    .map((row) => {
      const fields = columns.length === 0 ? [row] : splitBy(row, columns, ignoreCase);
      return skipEmpty ? fields.filter((field) => field !== '') : fields;
    })
    .filter((row) => row.length > 0);
  if (grid.length === 0) return [['']];
  const width = Math.max(...grid.map((row) => row.length));
  return grid.map((row) =>
    row.length === width ? row : [...row, ...Array.from({ length: width - row.length }, () => pad)],
  );
}

/** Padding value for `EXPAND` / `WRAPROWS` / `WRAPCOLS`; non-scalar arguments fall back to `#N/A`. */
function padValue(value: unknown): ResultType {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : PAD;
}

/** `ignore` for `TOCOL` / `TOROW`: 1 blanks, 2 errors, 3 both. */
function flattenMatrix(source: Matrix, byColumn: boolean, ignore: number): ResultType[] {
  const rowCount = source.length;
  const colCount = Math.max(...source.map((row) => row.length));
  const values: ResultType[] = [];
  const push = (value: unknown) => {
    const isError = value instanceof Error;
    if (isError && (ignore === 2 || ignore === 3)) return;
    if (!isError && (value === null || value === undefined || value === '')) {
      if (ignore === 1 || ignore === 3) return;
    }
    values.push(value as ResultType);
  };
  if (byColumn) {
    for (let col = 0; col < colCount; col++) {
      for (let row = 0; row < rowCount; row++) push(source[row][col]);
    }
  } else {
    for (let row = 0; row < rowCount; row++) {
      for (let col = 0; col < colCount; col++) push(source[row][col]);
    }
  }
  return values;
}

/** `TOCOL(array, [ignore], [scan_by_column])`; an empty result is `#CALC!`. */
export function TOCOL(array?: unknown, ignore?: unknown, scanByColumn?: unknown): Matrix {
  if (array === undefined) throw error('#VALUE!');
  const mode = ignore === undefined ? 0 : toInteger(ignore);
  if (![0, 1, 2, 3].includes(mode)) throw error('#VALUE!');
  const byColumn = scanByColumn === undefined ? false : toBoolean(scanByColumn);
  const values = flattenMatrix(toMatrix(array), byColumn, mode);
  if (values.length === 0) throw error('#CALC!');
  return values.map((value) => [value]);
}

/** `TOROW(array, [ignore], [scan_by_column])` */
export function TOROW(array?: unknown, ignore?: unknown, scanByColumn?: unknown): Matrix {
  if (array === undefined) throw error('#VALUE!');
  const mode = ignore === undefined ? 0 : toInteger(ignore);
  if (![0, 1, 2, 3].includes(mode)) throw error('#VALUE!');
  const byColumn = scanByColumn === undefined ? false : toBoolean(scanByColumn);
  const values = flattenMatrix(toMatrix(array), byColumn, mode);
  if (values.length === 0) throw error('#CALC!');
  return [values];
}

/** Resolves a 1-based index that may be negative (counted from the end). */
function positionOf(value: unknown, total: number): number {
  const index = toInteger(value);
  const resolved = index < 0 ? total + index : index - 1;
  if (index === 0 || resolved < 0 || resolved >= total) throw error('#VALUE!');
  return resolved;
}

/** `CHOOSEROWS(array, row_num1, …)` */
export function CHOOSEROWS(array?: unknown, ...rows: unknown[]): Matrix {
  if (array === undefined || rows.length === 0) throw error('#VALUE!');
  const source = toMatrix(array);
  return rows.map((item) => source[positionOf(item, source.length)]);
}

/** `CHOOSECOLS(array, col_num1, …)` */
export function CHOOSECOLS(array?: unknown, ...columns: unknown[]): Matrix {
  if (array === undefined || columns.length === 0) throw error('#VALUE!');
  const source = toMatrix(array);
  const width = source[0].length;
  const indices = columns.map((item) => positionOf(item, width));
  return source.map((row) => indices.map((index) => row[index]));
}

/** `EXPAND(array, rows, [columns], [pad_with])` */
export function EXPAND(
  array?: unknown,
  rows?: unknown,
  columns?: unknown,
  padWith?: unknown,
): Matrix {
  if (array === undefined || rows === undefined) throw error('#VALUE!');
  const source = toMatrix(array);
  const rowCount = toInteger(rows);
  const colCount = columns === undefined ? source[0].length : toInteger(columns);
  if (rowCount < source.length || colCount < source[0].length) throw error('#VALUE!');
  const pad = padValue(padWith);
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from({ length: colCount }, (_, col) =>
      row < source.length && col < source[row].length ? source[row][col] : pad,
    ),
  );
}

/** A `WRAPROWS` / `WRAPCOLS` source must be a single row or a single column. */
function vectorValues(value: unknown): ResultType[] {
  const source = toMatrix(value);
  if (source.length > 1 && source[0].length > 1) throw error('#VALUE!');
  return source.flat();
}

/** `WRAPROWS(vector, wrap_count, [pad_with])` */
export function WRAPROWS(vector?: unknown, wrapCount?: unknown, padWith?: unknown): Matrix {
  if (vector === undefined || wrapCount === undefined) throw error('#VALUE!');
  const values = vectorValues(vector);
  const size = toInteger(wrapCount);
  if (size < 1) throw error('#VALUE!');
  const pad = padValue(padWith);
  const result: Matrix = [];
  for (let start = 0; start < values.length; start += size) {
    const row = values.slice(start, start + size);
    while (row.length < size) row.push(pad);
    result.push(row);
  }
  return result;
}

/** `WRAPCOLS(vector, wrap_count, [pad_with])` */
export function WRAPCOLS(vector?: unknown, wrapCount?: unknown, padWith?: unknown): Matrix {
  if (vector === undefined || wrapCount === undefined) throw error('#VALUE!');
  const values = vectorValues(vector);
  const size = toInteger(wrapCount);
  if (size < 1) throw error('#VALUE!');
  const pad = padValue(padWith);
  const columns: Matrix = [];
  for (let start = 0; start < values.length; start += size) {
    const column = values.slice(start, start + size);
    while (column.length < size) column.push(pad);
    columns.push(column);
  }
  return Array.from({ length: size }, (_, row) => columns.map((column) => column[row]));
}

type Occurrence = { index: number; length: number };

/** Finds every occurrence of the earliest delimiter, advancing past each match. */
function occurrencesOf(source: string, delimiters: string[], ignoreCase: boolean): Occurrence[] {
  const haystack = ignoreCase ? source.toLowerCase() : source;
  const needles = delimiters.map((item) => (ignoreCase ? item.toLowerCase() : item));
  const found: Occurrence[] = [];
  let position = 0;
  while (position <= haystack.length) {
    let best: Occurrence | undefined;
    for (const needle of needles) {
      const index = haystack.indexOf(needle, position);
      if (index < 0) continue;
      if (!best || index < best.index || (index === best.index && needle.length > best.length)) {
        best = { index, length: needle.length };
      }
    }
    if (!best) break;
    found.push(best);
    position = best.index + best.length;
  }
  return found;
}

/** Shared implementation of `TEXTBEFORE` / `TEXTAFTER`. */
function textAround(
  text: unknown,
  delimiter: unknown,
  instance: unknown,
  matchMode: unknown,
  matchEnd: unknown,
  ifNotFound: unknown,
  part: 'before' | 'after',
): ResultType {
  if (text === undefined || delimiter === undefined) throw error('#VALUE!');
  const delimiters = toDelimiters(delimiter);
  if (delimiters.length === 0) throw error('#VALUE!');
  const mode = matchMode === undefined ? 0 : toInteger(matchMode);
  if (mode !== 0 && mode !== 1) throw error('#VALUE!');
  const occurrenceIndex = instance === undefined ? 1 : toInteger(instance);
  if (occurrenceIndex === 0) throw error('#VALUE!');
  const atEnd = matchEnd === undefined ? false : toBoolean(matchEnd);
  const source = typeof text === 'string' ? text : String(text);
  const occurrences = occurrencesOf(source, delimiters, mode === 1);
  const target =
    occurrenceIndex > 0
      ? occurrences[occurrenceIndex - 1]
      : occurrences[occurrences.length + occurrenceIndex];
  if (!target) {
    if (atEnd) return part === 'before' ? source : '';
    if (ifNotFound === undefined) throw error('#N/A');
    return ifNotFound as ResultType;
  }
  return part === 'before'
    ? source.slice(0, target.index)
    : source.slice(target.index + target.length);
}

/**
 * `TEXTBEFORE(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])`
 * Negative `instance_num` counts from the end; `match_mode` 1 is case-insensitive.
 */
export function TEXTBEFORE(
  text?: unknown,
  delimiter?: unknown,
  instance?: unknown,
  matchMode?: unknown,
  matchEnd?: unknown,
  ifNotFound?: unknown,
): ResultType {
  return textAround(text, delimiter, instance, matchMode, matchEnd, ifNotFound, 'before');
}

/** `TEXTAFTER(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])` */
export function TEXTAFTER(
  text?: unknown,
  delimiter?: unknown,
  instance?: unknown,
  matchMode?: unknown,
  matchEnd?: unknown,
  ifNotFound?: unknown,
): ResultType {
  return textAround(text, delimiter, instance, matchMode, matchEnd, ifNotFound, 'after');
}
