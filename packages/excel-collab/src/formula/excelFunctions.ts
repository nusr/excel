import * as formulajs from '@formulajs/formulajs';
import type { ErrorTypes } from '../util/constant';
import { convertDateToNumber, numberFormat } from './numberFormat';

/**
 * Excel-semantic override layer for `@formulajs/formulajs`.
 *
 * FormulaJS deviates from Excel in several places: missing legacy aliases
 * (`STDEV`, `MODE`, `RANK`, ...), broken text→number / text→date coercion
 * (`DATEVALUE("2024-01-15")` shifts by the UTC timezone offset), missing
 * wildcard support in `COUNTIF`-family criteria and exact-match lookups, text
 * values inside ranges being coerced by `SUM`, and scalar functions crashing
 * or returning `#VALUE!` when they receive range/array arguments instead of
 * spilling element by element. Every entry in `EXCEL_FUNCTIONS` either fixes
 * one of those gaps or broadcasts a scalar function across array arguments,
 * which is what modern Excel does with dynamic arrays.
 */

type Matrix = unknown[][];

function error(code: ErrorTypes): Error {
  return new Error(code);
}

function toMatrix(value: unknown): Matrix {
  if (Array.isArray(value)) {
    return value.every(Array.isArray) ? (value as Matrix) : [value as unknown[]];
  }
  return [[value]];
}

/** Excel General-format text for a number: at most 15 significant digits. */
export function generalNumberToText(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return String(value);
  return String(parseFloat(value.toPrecision(15))).replace('e', 'E');
}

/** Excel text coercion: blank → `''`, booleans → `TRUE` / `FALSE`. */
export function toExcelText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return generalNumberToText(value);
  return String(value);
}

const ISO_DATE_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;
const US_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([AaPp][Mm])?$/;
const THOUSANDS_PATTERN = /^[-+]?(\d{1,3}(,\d{3})+)(\.\d+)?$/;
const PERCENT_PATTERN = /^[-+]?[\d,]*\.?\d+%$/;
const CURRENCY_PATTERN = /^[$€£¥₩]?([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)[$€£¥₩]?$/;

/** Excel serial bounds: 1900-01-00 .. 9999-12-31. */
const MIN_SERIAL = 0;
const MAX_SERIAL = 2958465;

function serialFromParts(year: number, month: number, day: number): number {
  // numfmt's conversion is timezone-robust; FormulaJS's own `dateToSerial` is
  // skewed by pre-1900 LMT offsets of the local timezone.
  const serial = convertDateToNumber(new Date(year, month - 1, day));
  if (serial === undefined || serial < MIN_SERIAL || serial > MAX_SERIAL) throw error('#NUM!');
  return serial;
}

function timeFraction(hour: number, minute: number, second: number): number {
  return Number(((hour * 3600 + minute * 60 + second) / 86400).toFixed(10));
}

function parseTwoDigitYear(year: string): number {
  const value = Number(year);
  return year.length === 2 ? (value < 30 ? 2000 + value : 1900 + value) : value;
}

function parseTimeText(text: string): number | null {
  const match = TIME_PATTERN.exec(text.trim());
  if (!match) return null;
  const [, rawHour, rawMinute, rawSecond, meridiem] = match;
  let hour = Number(rawHour);
  const minute = Number(rawMinute);
  const second = rawSecond ? Number(rawSecond) : 0;
  if (minute > 59 || second > 59) return null;
  if (meridiem) {
    const isPm = meridiem.toUpperCase() === 'PM';
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) hour = isPm ? 12 : 0;
    else if (isPm) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return timeFraction(hour, minute, second);
}

interface DateTimeParts {
  date?: number;
  time?: number;
}

/** Parses Excel-style numeric date/time text (`2024-01-15`, `1/15/24 2:30 PM`, `12:00`). */
export function parseDateTimeText(text: string): DateTimeParts | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const whole = parseTimeText(trimmed);
  if (whole !== null) return { time: whole };

  const [datePart = '', ...rest] = trimmed.split(/\s+|[Tt]/).filter(Boolean);
  const timePart = rest.join(' ');
  const time = timePart ? (parseTimeText(timePart) ?? undefined) : undefined;
  if (timePart && time === null) return null;

  let date: number | undefined;
  const iso = ISO_DATE_PATTERN.exec(datePart);
  const us = US_DATE_PATTERN.exec(datePart);
  if (iso) {
    date = serialFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  } else if (us) {
    date = serialFromParts(parseTwoDigitYear(us[3]), Number(us[1]), Number(us[2]));
  }
  if (date === undefined && time === undefined) return null;
  return {
    ...(date !== undefined ? { date } : {}),
    ...(time !== undefined ? { time } : {}),
  };
}

/**
 * Excel implicit number coercion for text: plain numbers, thousands
 * separators, currency symbols, trailing percent and date/time literals.
 * Returns `null` when the text does not look like a number or date.
 */
export function coerceNumericText(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const plain = Number(trimmed);
  if (Number.isFinite(plain)) return plain;
  if (THOUSANDS_PATTERN.test(trimmed)) return Number(trimmed.replace(/,/g, ''));
  const currency = CURRENCY_PATTERN.exec(trimmed);
  if (currency) return Number(currency[1].replace(/,/g, ''));
  const percent = PERCENT_PATTERN.exec(trimmed);
  if (percent) return Number(trimmed.replace(/,/g, '').replace('%', '')) / 100;
  const dateTime = parseDateTimeText(trimmed);
  if (dateTime) {
    if (dateTime.date !== undefined) return dateTime.date + (dateTime.time ?? 0);
    if (dateTime.time !== undefined) return dateTime.time;
  }
  return null;
}

/** Excel numeric coercion used by scalar arguments: blank → 0, text → number/date serial. */
export function toExcelNumber(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw error('#NUM!');
    return value;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string') {
    const coerced = coerceNumericText(value);
    if (coerced !== null) return coerced;
  }
  throw error('#VALUE!');
}

function toInteger(value: unknown): number {
  return Math.trunc(toExcelNumber(value));
}

/** Normalizes a date argument (serial number or date text) to an Excel serial. */
function dateSerialOf(value: unknown): number {
  const serial = toExcelNumber(value);
  if (serial < MIN_SERIAL || serial > MAX_SERIAL) throw error('#NUM!');
  return serial;
}

const serialToDate = (serial: number) => formulajs.utils.date.serialToDate(serial);

function normalizeHolidays(holidays: unknown): number[] | undefined {
  if (holidays === null || holidays === undefined) return undefined;
  const list = Array.isArray(holidays) ? holidays.flat(Infinity) : [holidays];
  return list.map((item) => dateSerialOf(item));
}

/** Escapes a character for use inside a regular expression. */
function escapeRegExp(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Compiles an Excel pattern (`*`, `?`, `~x`) into an unanchored RegExp source. */
function wildcardSource(pattern: string): string {
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === '~') {
      const next = pattern[index + 1];
      if (next === '*' || next === '?' || next === '~') {
        source += escapeRegExp(next);
        index++;
      } else {
        source += escapeRegExp(char);
      }
    } else if (char === '*') {
      source += '.*';
    } else if (char === '?') {
      source += '.';
    } else {
      source += escapeRegExp(char);
    }
  }
  return source;
}

function wildcardRegExp(pattern: string): RegExp {
  return new RegExp(`^${wildcardSource(pattern)}$`, 'i');
}

function hasWildcard(pattern: string): boolean {
  for (let index = 0; index < pattern.length; index++) {
    if ((pattern[index] === '*' || pattern[index] === '?') && pattern[index - 1] !== '~') {
      return true;
    }
  }
  return false;
}

type Rank = -1 | 0 | 1 | 2;

function rankOf(value: unknown): Rank {
  if (value === null || value === undefined) return -1;
  if (typeof value === 'number') return 0;
  if (typeof value === 'string') return 1;
  return 2;
}

/** Excel type ordering: numbers < text < logicals, text compared case-insensitively. */
function compareScalars(left: unknown, right: unknown): number {
  const leftRank = rankOf(left);
  const rightRank = rankOf(right);
  if (leftRank !== rightRank) return leftRank - rightRank;
  if (typeof left === 'string' && typeof right === 'string') {
    const a = left.toLowerCase();
    const b = right.toLowerCase();
    return a === b ? 0 : a < b ? -1 : 1;
  }
  const a = Number(left);
  const b = Number(right);
  return a === b ? 0 : a < b ? -1 : 1;
}

function looseEqualNumber(number: number, value: unknown): boolean {
  if (typeof value === 'number') return value === number;
  if (typeof value === 'string') {
    const coerced = coerceNumericText(value);
    return coerced !== null && coerced === number;
  }
  return false;
}

/** Resolves `~` escapes so escaped characters compare literally. */
function unescapePattern(pattern: string): string {
  return pattern.replace(/~([*?~])/g, '$1');
}

function textEquals(value: unknown, text: string): boolean {
  return typeof value === 'string' && value.toLowerCase() === text.toLowerCase();
}

const COMPARISON_OPERATORS = new Set(['>', '<', '>=', '<=']);

/** Builds an Excel criteria predicate (`">5"`, `"ap*"`, `"<>a"`, `5`, `TRUE`, ...). */
function makeMatcher(criteria: unknown): (value: unknown) => boolean {
  if (criteria === null || criteria === undefined) return (value) => value === null;
  if (typeof criteria === 'number') return (value) => looseEqualNumber(criteria, value);
  if (typeof criteria === 'boolean') return (value) => value === criteria;
  if (typeof criteria !== 'string') return () => false;

  const match = /^(>=|<=|<>|=|>|<)/.exec(criteria);
  const operator = match ? match[1] : '=';
  const rawOperand = match ? criteria.slice(match[1].length) : criteria;
  const operand = unescapePattern(rawOperand);
  const numeric = coerceNumericText(operand);

  if (COMPARISON_OPERATORS.has(operator)) {
    const expected = (value: unknown) => {
      const order = compareScalars(value, numeric ?? operand);
      switch (operator) {
        case '>':
          return order > 0;
        case '<':
          return order < 0;
        case '>=':
          return order >= 0;
        default:
          return order <= 0;
      }
    };
    if (numeric !== null) return (value) => typeof value === 'number' && expected(value);
    return (value) => typeof value === 'string' && expected(value);
  }

  switch (operator) {
    case '=': {
      if (operand === '') return (value) => value === null || value === '';
      if (hasWildcard(rawOperand)) {
        const pattern = wildcardRegExp(rawOperand);
        return (value) => typeof value === 'string' && pattern.test(value);
      }
      if (numeric !== null) return (value) => looseEqualNumber(numeric, value);
      return (value) => textEquals(value, operand);
    }
    case '<>': {
      if (operand === '') return (value) => !(value === null || value === '');
      if (hasWildcard(rawOperand)) {
        const pattern = wildcardRegExp(rawOperand);
        return (value) => value !== null && !(typeof value === 'string' && pattern.test(value));
      }
      if (numeric !== null) return (value) => value !== null && !looseEqualNumber(numeric, value);
      return (value) => value !== null && !textEquals(value, operand);
    }
    default:
      return () => false;
  }
}

/**
 * Wraps a scalar function so that array arguments broadcast element by element
 * (Excel dynamic arrays). A 1×1 array is unwrapped to its scalar; mismatched
 * shapes return `#VALUE!`.
 */
function broadcast(fn: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    const resolved = args.map((arg) => {
      if (!Array.isArray(arg)) return { scalar: arg };
      const matrix = toMatrix(arg);
      if (matrix.length === 1 && matrix[0].length === 1) return { scalar: matrix[0][0] };
      return { matrix };
    });
    const shape = resolved.find((item) => item.matrix)?.matrix;
    if (!shape) return fn(...resolved.map((item) => item.scalar));
    const rows = shape.length;
    const cols = shape[0]?.length ?? 0;
    for (const item of resolved) {
      if (item.matrix && (item.matrix.length !== rows || (item.matrix[0]?.length ?? 0) !== cols)) {
        throw error('#VALUE!');
      }
    }
    return Array.from({ length: rows }, (_, row) =>
      Array.from({ length: cols }, (_, col) =>
        fn(...resolved.map((item) => (item.matrix ? item.matrix[row][col] : item.scalar))),
      ),
    );
  };
}

/**
 * Collects the numeric values of arguments the Excel way: ranges contribute
 * numbers only (text, booleans and blanks are ignored), direct scalars are
 * coerced (booleans → 1/0, text via `coerceNumericText`).
 */
function collectNumbers(args: unknown[]): number[] {
  const numbers: number[] = [];
  const visit = (value: unknown, inRange: boolean): void => {
    if (Array.isArray(value)) {
      value.flat(Infinity).forEach((item) => visit(item, true));
      return;
    }
    if (value === null || value === undefined) return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw error('#NUM!');
      numbers.push(value);
      return;
    }
    if (typeof value === 'boolean') {
      if (!inRange) numbers.push(value ? 1 : 0);
      return;
    }
    if (typeof value === 'string') {
      if (inRange) return;
      const coerced = coerceNumericText(value);
      if (coerced === null) throw error('#VALUE!');
      numbers.push(coerced);
      return;
    }
    throw error('#VALUE!');
  };
  args.forEach((arg) => visit(arg, false));
  return numbers;
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Excel MEDIAN: ranges ignore text/booleans/blanks, direct scalars are coerced. */
function MEDIAN(...args: unknown[]): number {
  const numbers = collectNumbers(args).sort((a, b) => a - b);
  if (!numbers.length) throw error('#NUM!');
  return median(numbers);
}

function SUM(...args: unknown[]): number {
  return collectNumbers(args).reduce((sum, value) => sum + value, 0);
}

/**
 * Excel `PERCENTOF(data_subset, data_all)`: the share a subset makes up of the whole data set.
 * `GROUPBY` / `PIVOTBY` use it as their two-argument aggregate, where `PIVOTBY`'s `relative_to`
 * decides which totals arrive as `data_all`.
 */
function PERCENTOF(subset: unknown, all: unknown): number {
  const part = collectNumbers([subset]).reduce((sum, value) => sum + value, 0);
  const whole = collectNumbers([all]).reduce((sum, value) => sum + value, 0);
  if (!whole) throw error('#DIV/0!');
  return part / whole;
}

function AVERAGE(...args: unknown[]): number {
  const numbers = collectNumbers(args);
  if (!numbers.length) throw error('#DIV/0!');
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

function MIN(...args: unknown[]): number {
  const numbers = collectNumbers(args);
  return numbers.length ? Math.min(...numbers) : 0;
}

function MAX(...args: unknown[]): number {
  const numbers = collectNumbers(args);
  return numbers.length ? Math.max(...numbers) : 0;
}

function PRODUCT(...args: unknown[]): number {
  const numbers = collectNumbers(args);
  return numbers.length ? numbers.reduce((product, value) => product * value, 1) : 0;
}

/** Excel COUNT: ranges count numbers, direct text counts only when numeric. */
function COUNT(...args: unknown[]): number {
  let count = 0;
  const visit = (value: unknown, inRange: boolean): void => {
    if (Array.isArray(value)) {
      value.flat(Infinity).forEach((item) => visit(item, true));
      return;
    }
    if (typeof value === 'number') count++;
    else if (typeof value === 'boolean') count += inRange ? 0 : 1;
    else if (typeof value === 'string' && !inRange && coerceNumericText(value) !== null) count++;
  };
  args.forEach((arg) => visit(arg, false));
  return count;
}

/** Excel COUNTA: anything non-blank counts, including empty strings. */
function COUNTA(...args: unknown[]): number {
  let count = 0;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.flat(Infinity).forEach((item) => visit(item));
      return;
    }
    if (value !== null && value !== undefined) count++;
  };
  args.forEach(visit);
  return count;
}

function modeEntries(args: unknown[]): [number, number][] {
  const counts = new Map<number, number>();
  collectNumbers(args).forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts.entries()];
}

function MODESNGL(...args: unknown[]): number {
  const entries = modeEntries(args);
  const max = entries.reduce((acc, [, count]) => Math.max(acc, count), 0);
  if (max < 2) throw error('#N/A');
  return entries.find(([, count]) => count === max)![0];
}

function MODEMULT(...args: unknown[]): Matrix {
  const entries = modeEntries(args);
  const max = entries.reduce((acc, [, count]) => Math.max(acc, count), 0);
  if (max < 2) throw error('#N/A');
  return entries.filter(([, count]) => count === max).map(([value]) => [value]);
}

function ordered(numbers: number[], k: number, descending: boolean): number {
  if (k < 1 || k > numbers.length) throw error('#NUM!');
  return [...numbers].sort((a, b) => (descending ? b - a : a - b))[k - 1];
}

function LARGE(...args: unknown[]): number {
  if (args.length < 2) throw error('#VALUE!');
  return ordered(collectNumbers(args.slice(0, -1)), toInteger(args[args.length - 1]), true);
}

function SMALL(...args: unknown[]): number {
  if (args.length < 2) throw error('#VALUE!');
  return ordered(collectNumbers(args.slice(0, -1)), toInteger(args[args.length - 1]), false);
}

/** Excel SUMPRODUCT: non-numeric array entries count as zero. */
function SUMPRODUCT(...args: unknown[]): number {
  if (!args.length) throw error('#VALUE!');
  const matrices = args.map(toMatrix);
  const [first] = matrices;
  const rows = first.length;
  const cols = first[0]?.length ?? 0;
  for (const matrix of matrices.slice(1)) {
    const scalar = matrix.length === 1 && matrix[0].length === 1;
    if (!scalar && (matrix.length !== rows || (matrix[0]?.length ?? 0) !== cols)) {
      throw error('#VALUE!');
    }
  }
  const numeric = (value: unknown): number => (typeof value === 'number' ? value : 0);
  let sum = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      sum += matrices.reduce((product, matrix) => {
        const cell =
          matrix.length === 1 && matrix[0].length === 1 ? matrix[0][0] : matrix[row]?.[col];
        return product * numeric(cell);
      }, 1);
    }
  }
  return sum;
}

interface ConditionalRanges {
  rows: number;
  cols: number;
  ranges: Matrix[];
  matchers: ((value: unknown) => boolean)[];
}

/** Splits `(range, criteria, range, criteria, ...)` pairs and validates shapes. */
function buildConditionalRanges(args: unknown[]): ConditionalRanges {
  if (args.length < 2 || args.length % 2 !== 0) throw error('#VALUE!');
  const ranges: Matrix[] = [];
  const matchers: ((value: unknown) => boolean)[] = [];
  for (let index = 0; index < args.length; index += 2) {
    ranges.push(toMatrix(args[index]));
    matchers.push(makeMatcher(args[index + 1]));
  }
  const rows = ranges[0].length;
  const cols = ranges[0][0]?.length ?? 0;
  ranges.forEach((matrix) => {
    if (matrix.length !== rows || (matrix[0]?.length ?? 0) !== cols) throw error('#VALUE!');
  });
  return { rows, cols, ranges, matchers };
}

function* qualifyingPositions({ rows, cols, ranges, matchers }: ConditionalRanges) {
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (matchers.every((matcher, index) => matcher(ranges[index][row][col]))) {
        yield { row, col };
      }
    }
  }
}

const valueAt = (matrix: Matrix, position: { row: number; col: number }) =>
  matrix[position.row]?.[position.col];

function COUNTIF(range?: unknown, criteria?: unknown): number {
  if (range === undefined) throw error('#VALUE!');
  const matrix = toMatrix(range);
  const matcher = makeMatcher(criteria);
  let count = 0;
  matrix.forEach((row) => row.forEach((value) => matcher(value) && count++));
  return count;
}

function COUNTIFS(...args: unknown[]): number {
  let count = 0;
  for (const _ of qualifyingPositions(buildConditionalRanges(args))) count++;
  return count;
}

function SUMIF(range?: unknown, criteria?: unknown, sumRange?: unknown): number {
  if (range === undefined) throw error('#VALUE!');
  const matrix = toMatrix(range);
  const matcher = makeMatcher(criteria);
  const target = sumRange === undefined ? matrix : toMatrix(sumRange);
  let sum = 0;
  matrix.forEach((row, rowIndex) =>
    row.forEach((value, colIndex) => {
      if (!matcher(value)) return;
      const targetValue = valueAt(target, { row: rowIndex, col: colIndex });
      if (typeof targetValue === 'number') sum += targetValue;
    }),
  );
  return sum;
}

function AVERAGEIF(range?: unknown, criteria?: unknown, averageRange?: unknown): number {
  if (range === undefined) throw error('#VALUE!');
  const matrix = toMatrix(range);
  const matcher = makeMatcher(criteria);
  const target = averageRange === undefined ? matrix : toMatrix(averageRange);
  let sum = 0;
  let count = 0;
  matrix.forEach((row, rowIndex) =>
    row.forEach((value, colIndex) => {
      if (!matcher(value)) return;
      const targetValue = valueAt(target, { row: rowIndex, col: colIndex });
      if (typeof targetValue === 'number') {
        sum += targetValue;
        count++;
      }
    }),
  );
  if (!count) throw error('#DIV/0!');
  return sum / count;
}

/** Shared body of SUMIFS / AVERAGEIFS / MAXIFS / MINIFS. */
function conditionalTarget(
  range: unknown,
  pairs: unknown[],
): { positions: Iterable<{ row: number; col: number }>; target: Matrix } {
  if (range === undefined) throw error('#VALUE!');
  const conditional = buildConditionalRanges(pairs);
  const target = toMatrix(range);
  if (target.length !== conditional.rows || (target[0]?.length ?? 0) !== conditional.cols) {
    throw error('#VALUE!');
  }
  return { positions: qualifyingPositions(conditional), target };
}

function SUMIFS(sumRange?: unknown, ...pairs: unknown[]): number {
  const { positions, target } = conditionalTarget(sumRange, pairs);
  let sum = 0;
  for (const position of positions) {
    const value = valueAt(target, position);
    if (typeof value === 'number') sum += value;
  }
  return sum;
}

function AVERAGEIFS(averageRange?: unknown, ...pairs: unknown[]): number {
  const { positions, target } = conditionalTarget(averageRange, pairs);
  let sum = 0;
  let count = 0;
  for (const position of positions) {
    const value = valueAt(target, position);
    if (typeof value === 'number') {
      sum += value;
      count++;
    }
  }
  if (!count) throw error('#DIV/0!');
  return sum / count;
}

function extremumIfs(
  range: unknown,
  pairs: unknown[],
  pick: (...values: number[]) => number,
): number {
  const { positions, target } = conditionalTarget(range, pairs);
  const values: number[] = [];
  for (const position of positions) {
    const value = valueAt(target, position);
    if (typeof value === 'number') values.push(value);
  }
  return values.length ? pick(...values) : 0;
}

function MAXIFS(maxRange?: unknown, ...pairs: unknown[]): number {
  return extremumIfs(maxRange, pairs, Math.max);
}

function MINIFS(minRange?: unknown, ...pairs: unknown[]): number {
  return extremumIfs(minRange, pairs, Math.min);
}

function matchExactLookup(lookup: unknown, key: unknown, pattern: RegExp | null): boolean {
  if (pattern) return typeof key === 'string' && pattern.test(key);
  if (typeof lookup === 'number') return typeof key === 'number' && key === lookup;
  if (typeof lookup === 'string') return textEquals(key, lookup);
  if (typeof lookup === 'boolean') return key === lookup;
  return key === lookup;
}

/** Position of the matching key in the lookup vector; `exact=false` finds the last key ≤ lookup. */
function lookupPosition(matrix: Matrix, lookup: unknown, exact: boolean, byRow: boolean): number {
  const keys = byRow ? matrix.map((row) => row[0]) : (matrix[0] ?? []);
  const lookupValue = lookup === null ? 0 : lookup;
  if (!exact) {
    const rank = rankOf(lookupValue);
    let best = -1;
    keys.forEach((key, index) => {
      if (key === null || rankOf(key) !== rank) return;
      if (compareScalars(key, lookupValue) <= 0) best = index;
    });
    if (best === -1) throw error('#N/A');
    return best;
  }
  const pattern =
    typeof lookupValue === 'string' && hasWildcard(lookupValue)
      ? wildcardRegExp(lookupValue)
      : null;
  const index = keys.findIndex((key) => matchExactLookup(lookupValue, key, pattern));
  if (index === -1) throw error('#N/A');
  return index;
}

function VLOOKUP(lookup?: unknown, table?: unknown, colIndex?: unknown, approx?: unknown) {
  if (lookup === undefined || table === undefined || colIndex === undefined) {
    throw error('#VALUE!');
  }
  const matrix = toMatrix(table);
  const index = Math.trunc(toExcelNumber(colIndex));
  if (index < 1) throw error('#VALUE!');
  if (index > (matrix[0]?.length ?? 0)) throw error('#REF!');
  const exact = approx !== undefined && approx !== null && toExcelNumber(approx) === 0;
  const row = lookupPosition(matrix, lookup, exact, true);
  const value = matrix[row]?.[index - 1];
  return value === undefined ? null : value;
}

function HLOOKUP(lookup?: unknown, table?: unknown, rowIndex?: unknown, approx?: unknown) {
  if (lookup === undefined || table === undefined || rowIndex === undefined) {
    throw error('#VALUE!');
  }
  const matrix = toMatrix(table);
  const index = Math.trunc(toExcelNumber(rowIndex));
  if (index < 1) throw error('#VALUE!');
  if (index > matrix.length) throw error('#REF!');
  const exact = approx !== undefined && approx !== null && toExcelNumber(approx) === 0;
  const col = lookupPosition(matrix, lookup, exact, false);
  const value = matrix[index - 1]?.[col];
  return value === undefined ? null : value;
}

function typedEqual(left: unknown, right: unknown): boolean {
  if (typeof left === 'number' && typeof right === 'number') return left === right;
  if (typeof left === 'string' && typeof right === 'string') {
    return left.toLowerCase() === right.toLowerCase();
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') return left === right;
  return false;
}

function SWITCH(...args: unknown[]): unknown {
  if (args.length < 3) throw error('#VALUE!');
  const target = args[0];
  let index = 1;
  while (index + 1 < args.length) {
    if (typedEqual(target, args[index])) return args[index + 1];
    index += 2;
  }
  if (index < args.length) return args[index];
  throw error('#N/A');
}

/* ------------------------------------------------------------------ */
/* Text functions (Excel text coercion: blank → '', numbers → General) */
/* ------------------------------------------------------------------ */

function LEN(text?: unknown): number {
  return toExcelText(text).length;
}

function LEFT(text?: unknown, count?: unknown): string {
  const value = toExcelText(text);
  const length = count === undefined || count === null ? 1 : toInteger(count);
  if (length < 0) throw error('#VALUE!');
  return value.slice(0, length);
}

function RIGHT(text?: unknown, count?: unknown): string {
  const value = toExcelText(text);
  const length = count === undefined || count === null ? 1 : toInteger(count);
  if (length < 0) throw error('#VALUE!');
  return length === 0 ? '' : value.slice(-length);
}

function MID(text?: unknown, start?: unknown, count?: unknown): string {
  const value = toExcelText(text);
  const from = toInteger(start);
  const length = toInteger(count);
  if (from < 1 || length < 0) throw error('#VALUE!');
  return value.slice(from - 1, from - 1 + length);
}

function FIND(text?: unknown, within?: unknown, start?: unknown): number {
  const needle = toExcelText(text);
  const haystack = toExcelText(within);
  const from = start === undefined || start === null ? 1 : toInteger(start);
  if (from < 1 || from > haystack.length + 1) throw error('#VALUE!');
  const index = haystack.indexOf(needle, from - 1);
  if (index === -1) throw error('#VALUE!');
  return index + 1;
}

function SEARCH(text?: unknown, within?: unknown, start?: unknown): number {
  const needle = toExcelText(text);
  const haystack = toExcelText(within);
  const from = start === undefined || start === null ? 1 : toInteger(start);
  if (from < 1 || from > haystack.length + 1) throw error('#VALUE!');
  const rest = haystack.slice(from - 1);
  const index = hasWildcard(needle)
    ? rest.toUpperCase().search(new RegExp(wildcardSource(needle.toUpperCase()), 'i'))
    : rest.toUpperCase().indexOf(needle.toUpperCase());
  if (index === -1) throw error('#VALUE!');
  return from + index;
}

function SUBSTITUTE(
  text?: unknown,
  oldText?: unknown,
  newText?: unknown,
  instance?: unknown,
): string {
  const value = toExcelText(text);
  const from = toExcelText(oldText);
  const to = toExcelText(newText);
  if (!from) return value;
  if (instance === undefined || instance === null) return value.split(from).join(to);
  const occurrence = toInteger(instance);
  if (occurrence < 1) throw error('#VALUE!');
  let position = -1;
  for (let count = 0; count < occurrence; count++) {
    position = value.indexOf(from, position + 1);
    if (position === -1) return value;
  }
  return value.slice(0, position) + to + value.slice(position + from.length);
}

function REPLACE(text?: unknown, start?: unknown, count?: unknown, newText?: unknown): string {
  const value = toExcelText(text);
  const from = toInteger(start);
  const length = toInteger(count);
  if (from < 1 || length < 0) throw error('#VALUE!');
  return value.slice(0, from - 1) + toExcelText(newText) + value.slice(from - 1 + length);
}

function REPT(text?: unknown, count?: unknown): string {
  const value = toExcelText(text);
  const times = toInteger(count);
  if (times < 0 || value.length * times > 32767) throw error('#VALUE!');
  return value.repeat(times);
}

function TRIM(text?: unknown): string {
  return toExcelText(text)
    .split(' ')
    .filter((part) => part !== '')
    .join(' ');
}

function CONCATENATE(...args: unknown[]): string {
  return args.map(toExcelText).join('');
}

function EXACT(left?: unknown, right?: unknown): boolean {
  return toExcelText(left) === toExcelText(right);
}

function CLEAN(text?: unknown): string {
  return toExcelText(text)
    .split('')
    .filter((char) => char.charCodeAt(0) >= 32)
    .join('');
}

function CHAR(value?: unknown): string {
  const code = toInteger(value);
  if (code < 1 || code > 255) throw error('#VALUE!');
  return String.fromCharCode(code);
}

function T(value?: unknown): string {
  return typeof value === 'string' ? value : '';
}

function TYPE(value?: unknown): number {
  if (Array.isArray(value)) return 64;
  if (typeof value === 'number') return 1;
  if (typeof value === 'string') return 2;
  if (typeof value === 'boolean') return 4;
  return 1;
}

function TEXT(value?: unknown, format?: unknown): string {
  const pattern = format === undefined || format === null ? undefined : toExcelText(format);
  if (value === null || value === undefined) {
    value = pattern?.includes('@') ? '' : 0;
  }
  try {
    return numberFormat(value as string | number | boolean, pattern);
  } catch {
    return toExcelText(value);
  }
}

function VALUE(value?: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') throw error('#VALUE!');
  const trimmed = value.trim();
  if (!trimmed) throw error('#VALUE!');
  const numeric = coerceNumericText(trimmed);
  if (numeric !== null) return numeric;
  throw error('#VALUE!');
}

/* ------------------------------------------------------------------ */
/* Date functions: serial numbers in, serial numbers out               */
/* ------------------------------------------------------------------ */

function YEAR(value?: unknown): number {
  return serialToDate(dateSerialOf(value)).getFullYear();
}

function MONTH(value?: unknown): number {
  return serialToDate(dateSerialOf(value)).getMonth() + 1;
}

function DAY(value?: unknown): number {
  return serialToDate(dateSerialOf(value)).getDate();
}

function WEEKDAY(value?: unknown, type?: unknown): number {
  const serial = Math.trunc(dateSerialOf(value));
  const kind = type === undefined || type === null ? 1 : toInteger(type);
  const sundayBased = (((serial - 1) % 7) + 7) % 7;
  const offsets: Record<number, number> = {
    1: 0,
    2: 6,
    3: 6,
    11: 6,
    12: 5,
    13: 4,
    14: 3,
    15: 2,
    16: 1,
    17: 0,
  };
  const offset = offsets[kind];
  if (offset === undefined) throw error('#NUM!');
  const weekday = (sundayBased + offset) % 7;
  return kind === 3 ? weekday : weekday + 1;
}

function WEEKNUM(value?: unknown, type?: unknown): number {
  return formulajs.WEEKNUM(
    dateSerialOf(value),
    type === null ? undefined : (type as number | undefined),
  ) as number;
}

function ISOWEEKNUM(value?: unknown): number {
  return formulajs.ISOWEEKNUM(dateSerialOf(value)) as number;
}

function DAYS(end?: unknown, start?: unknown): number {
  return Math.trunc(dateSerialOf(end) - dateSerialOf(start));
}

function DAYS360(start?: unknown, end?: unknown, method?: unknown): number {
  return formulajs.DAYS360(
    dateSerialOf(start),
    dateSerialOf(end),
    method as boolean | undefined,
  ) as number;
}

function DATEDIF(start?: unknown, end?: unknown, unit?: unknown): number {
  if (typeof unit !== 'string') throw error('#VALUE!');
  return formulajs.DATEDIF(dateSerialOf(start), dateSerialOf(end), unit.toUpperCase()) as number;
}

function YEARFRAC(start?: unknown, end?: unknown, basis?: unknown): number {
  return formulajs.YEARFRAC(
    dateSerialOf(start),
    dateSerialOf(end),
    basis as number | undefined,
  ) as number;
}

function EDATE(start?: unknown, months?: unknown): unknown {
  return formulajs.EDATE(
    dateSerialOf(start),
    months === undefined || months === null ? 0 : toInteger(months),
  );
}

function EOMONTH(start?: unknown, months?: unknown): unknown {
  return formulajs.EOMONTH(
    dateSerialOf(start),
    months === undefined || months === null ? 0 : toInteger(months),
  );
}

function NETWORKDAYS(start?: unknown, end?: unknown, holidays?: unknown): number {
  return formulajs.NETWORKDAYS(
    dateSerialOf(start),
    dateSerialOf(end),
    normalizeHolidays(holidays),
  ) as number;
}

function WORKDAY(start?: unknown, days?: unknown, holidays?: unknown): unknown {
  return formulajs.WORKDAY(
    dateSerialOf(start),
    days === undefined || days === null ? 0 : toInteger(days),
    normalizeHolidays(holidays),
  );
}

function timeFractionOf(value: unknown): number {
  if (typeof value === 'number') return value - Math.floor(value);
  if (typeof value === 'string') {
    const time = parseTimeText(value);
    if (time !== null) return time;
  }
  if (value === null || value === undefined) return 0;
  throw error('#VALUE!');
}

function HOUR(value?: unknown): number {
  return Math.floor(Math.round(timeFractionOf(value) * 86400) / 3600);
}

function MINUTE(value?: unknown): number {
  return Math.floor(Math.round(timeFractionOf(value) * 86400) / 60) % 60;
}

function SECOND(value?: unknown): number {
  return Math.round(timeFractionOf(value) * 86400) % 60;
}

function DATEVALUE(value?: unknown): number {
  if (typeof value !== 'string') throw error('#VALUE!');
  const parsed = parseDateTimeText(value);
  if (!parsed) throw error('#VALUE!');
  return (parsed.date ?? 0) + (parsed.time ?? 0);
}

function TIMEVALUE(value?: unknown): number {
  if (typeof value !== 'string') throw error('#VALUE!');
  const time = parseTimeText(value);
  if (time === null) throw error('#VALUE!');
  return time;
}

/* ------------------------------------------------------------------ */
/* Rounding: legacy FLOOR / CEILING sign rules                         */
/* ------------------------------------------------------------------ */

function FLOOR(value?: unknown, significance?: unknown): number {
  const number = toExcelNumber(value);
  const step = toExcelNumber(significance);
  if (step === 0) throw error('#DIV/0!');
  if (number > 0 && step < 0) throw error('#NUM!');
  if (number < 0 && step > 0) throw error('#NUM!');
  const magnitude = Math.floor(Math.abs(number) / Math.abs(step)) * Math.abs(step);
  return step < 0 ? -magnitude : magnitude;
}

function CEILING(value?: unknown, significance?: unknown): number {
  const number = toExcelNumber(value);
  const step = toExcelNumber(significance);
  if (step === 0) return 0;
  if (number > 0 && step < 0) throw error('#NUM!');
  if (number > 0 || (number < 0 && step > 0)) return Math.ceil(number / step) * step;
  // Both arguments negative: rounds away from zero.
  return -Math.ceil(Math.abs(number) / Math.abs(step)) * Math.abs(step);
}

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

/**
 * Scalar formulajs functions broadcast over array arguments. `DATE` / `TIME`
 * return Date objects that the interpreter converts to serial numbers.
 */
const BROADCAST_FORMULAJS = [
  'ABS',
  'ACOS',
  'ACOSH',
  'ACOT',
  'ACOTH',
  'ARABIC',
  'ASIN',
  'ASINH',
  'ATAN',
  'ATAN2',
  'ATANH',
  'BASE',
  'CODE',
  'COMBIN',
  'COMBINA',
  'COS',
  'COSH',
  'COT',
  'COTH',
  'CSC',
  'CSCH',
  'DATE',
  'DECIMAL',
  'DEGREES',
  'DELTA',
  'DISC',
  'DB',
  'DDB',
  'DEC2BIN',
  'DEC2HEX',
  'DEC2OCT',
  'DOLLAR',
  'EFFECT',
  'EVEN',
  'EXP',
  'FACT',
  'FACTDOUBLE',
  'FIXED',
  'FISHER',
  'FISHERINV',
  'GESTEP',
  'INT',
  'IPMT',
  'PPMT',
  'FV',
  'ISEVEN',
  'ISODD',
  'ISPMT',
  'LN',
  'LOG',
  'LOG10',
  'LOWER',
  'MOD',
  'MROUND',
  'N',
  'NOMINAL',
  'NPER',
  'NUMBERVALUE',
  'ODD',
  'PDURATION',
  'PERMUT',
  'PERMUTATIONA',
  'PI',
  'PMT',
  'POWER',
  'PROPER',
  'PV',
  'QUOTIENT',
  'RADIANS',
  'RATE',
  'RRI',
  'ROMAN',
  'ROUND',
  'ROUNDDOWN',
  'ROUNDUP',
  'SEC',
  'SECH',
  'SIGN',
  'SIN',
  'SINH',
  'SLN',
  'SQRT',
  'SQRTPI',
  'SYD',
  'TAN',
  'TANH',
  'TIME',
  'TRUNC',
  'UNICHAR',
  'UNICODE',
  'UPPER',
  'CUMIPMT',
  'CUMPRINC',
  'PRICEDISC',
  'TBILLEQ',
  'TBILLPRICE',
  'TBILLYIELD',
] as const;

/** Excel legacy aliases for names FormulaJS only exposes as `.S` / `.INC` namespaces. */
const ALIASES = {
  STDEV: formulajs.STDEVS,
  VAR: formulajs.VARS,
  MODE: MODESNGL,
  RANK: formulajs.RANKEQ,
  PERCENTILE: formulajs.PERCENTILEINC,
  QUARTILE: formulajs.QUARTILEINC,
  PERCENTRANK: formulajs.PERCENTRANKINC,
  COVARIANCE: formulajs.COVARIANCEP,
} as const;

/** Own implementations of scalar functions; broadcast over array arguments. */
const BROADCAST_OVERRIDES = {
  LEN,
  LEFT,
  RIGHT,
  MID,
  FIND,
  SEARCH,
  SUBSTITUTE,
  REPLACE,
  REPT,
  TRIM,
  CONCATENATE,
  EXACT,
  CLEAN,
  CHAR,
  T,
  TEXT,
  VALUE,
  YEAR,
  MONTH,
  DAY,
  WEEKDAY,
  WEEKNUM,
  ISOWEEKNUM,
  DAYS,
  DAYS360,
  DATEDIF,
  YEARFRAC,
  EDATE,
  EOMONTH,
  HOUR,
  MINUTE,
  SECOND,
  DATEVALUE,
  TIMEVALUE,
  FLOOR,
  CEILING,
};

/** Own implementations of range-aware functions; never broadcast. */
const PLAIN_OVERRIDES = {
  PERCENTOF,
  SUM,
  AVERAGE,
  MIN,
  MAX,
  PRODUCT,
  COUNT,
  COUNTA,
  MEDIAN,
  MODESNGL,
  MODEMULT,
  LARGE,
  SMALL,
  SUMPRODUCT,
  COUNTIF,
  COUNTIFS,
  SUMIF,
  SUMIFS,
  AVERAGEIF,
  AVERAGEIFS,
  MAXIFS,
  MINIFS,
  VLOOKUP,
  HLOOKUP,
  SWITCH,
  TYPE,
  NETWORKDAYS,
  WORKDAY,
};

export const EXCEL_FUNCTIONS: Record<string, (...args: never[]) => unknown> = {};

const register = (name: string, fn: unknown) => {
  if (typeof fn === 'function') {
    EXCEL_FUNCTIONS[name] = fn as (...args: never[]) => unknown;
  }
};

for (const name of BROADCAST_FORMULAJS) {
  const fn = (formulajs as unknown as Record<string, unknown>)[name];
  if (typeof fn === 'function') register(name, broadcast(fn as (...args: unknown[]) => unknown));
}

for (const [name, fn] of Object.entries(BROADCAST_OVERRIDES)) {
  register(name, broadcast(fn as (...args: unknown[]) => unknown));
}

for (const [name, fn] of Object.entries(PLAIN_OVERRIDES)) {
  register(name, fn);
}

for (const [name, fn] of Object.entries(ALIASES)) {
  register(name, fn);
}
