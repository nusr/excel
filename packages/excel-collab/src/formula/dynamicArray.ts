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
