import type { ModelCellType, SeriesOptions } from '../types';
import { isDateFormat } from '../formula/numberFormat';

export type FillItem = { cell: ModelCellType; sourceIndex: number };

function trailingNumber(value: string): [string, string] | null {
  let start = value.length;
  while (start > 0) {
    const code = value.charCodeAt(start - 1);
    if (code < 48 || code > 57) break;
    start--;
  }
  if (start === value.length) return null;
  const prefix = value.slice(0, start);
  if (/[\r\n\u2028\u2029]/.test(prefix)) return null;
  return [prefix, value.slice(start)];
}

/** Built-in sequences the fill handle recognises (case-insensitive, cyclic). */
export const FILL_LISTS: string[][] = [
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'],
  [
    '一月',
    '二月',
    '三月',
    '四月',
    '五月',
    '六月',
    '七月',
    '八月',
    '九月',
    '十月',
    '十一月',
    '十二月',
  ],
  ['Q1', 'Q2', 'Q3', 'Q4'],
  ['第一季度', '第二季度', '第三季度', '第四季度'],
];

/** Registers an extra sequence, e.g. department names, for the fill handle. */
export function registerFillList(list: string[]): void {
  if (list.length > 1) FILL_LISTS.push([...list]);
}

function numericStep(values: number[]): number {
  if (values.length < 2) return 0;
  return (values[values.length - 1] - values[0]) / (values.length - 1);
}

const DAY_MS = 86400000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

function serialToDate(serial: number): Date {
  return new Date(EXCEL_EPOCH + Math.round(serial) * DAY_MS);
}
function dateToSerial(date: Date): number {
  return Math.round((date.getTime() - EXCEL_EPOCH) / DAY_MS);
}

/** Adds whole months, clamping the day to the end of the target month like Excel. */
function addMonths(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

/**
 * Date series: consecutive dates sharing a day-of-month step by months (or years when the
 * month also matches); otherwise they step by days. A single date steps one day.
 */
function dateSeries(
  source: ModelCellType[],
  count: number,
  backward: boolean,
): FillItem[] | undefined {
  const serials = source.map((cell) => cell.value as number);
  const dates = serials.map(serialToDate);
  const n = dates.length;
  const result: FillItem[] = [];
  const push = (k: number, serial: number) => {
    const sourceIndex = k % n;
    result.push({ cell: { ...source[sourceIndex], value: serial }, sourceIndex });
  };
  if (n === 1) {
    for (let k = 0; k < count; k++) push(k, serials[0] + (backward ? -(k + 1) : k + 1));
    return result;
  }
  const sameDay = dates.every((d) => d.getUTCDate() === dates[0].getUTCDate());
  const monthDiff = (a: Date, b: Date) =>
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  const monthSteps = dates.slice(1).map((d, i) => monthDiff(dates[i], d));
  const daySteps = serials.slice(1).map((s, i) => s - serials[i]);
  const uniform = (steps: number[]) => steps.every((step) => step === steps[0]);
  if (sameDay && monthSteps[0] !== 0 && uniform(monthSteps)) {
    for (let k = 0; k < count; k++) {
      push(k, dateToSerial(addMonths(dates[n - 1], monthSteps[0] * (k + 1))));
    }
    return result;
  }
  if (uniform(daySteps)) {
    for (let k = 0; k < count; k++) push(k, serials[n - 1] + daySteps[0] * (k + 1));
    return result;
  }
  return undefined;
}

function listSeries(
  source: ModelCellType[],
  count: number,
  backward: boolean,
): FillItem[] | undefined {
  const texts = source.map((cell) => String(cell.value));
  for (const list of FILL_LISTS) {
    const lower = list.map((item) => item.toLowerCase());
    const indices = texts.map((text) => lower.indexOf(text.toLowerCase()));
    if (indices.some((index) => index < 0)) continue;
    const n = indices.length;
    const step =
      n >= 2 ? (((indices[1] - indices[0]) % list.length) + list.length) % list.length || 1 : 1;
    // Keep the casing style of the first source item (upper / lower / as listed).
    const sample = texts[0];
    const cased = (item: string) =>
      sample === sample.toUpperCase() && sample !== sample.toLowerCase()
        ? item.toUpperCase()
        : sample === sample.toLowerCase()
          ? item.toLowerCase()
          : item;
    const result: FillItem[] = [];
    for (let k = 0; k < count; k++) {
      const sourceIndex = k % n;
      const offset = (backward ? -step : step) * (k + 1);
      const index = (((indices[n - 1] + offset) % list.length) + list.length) % list.length;
      result.push({ cell: { ...source[sourceIndex], value: cased(list[index]) }, sourceIndex });
    }
    return result;
  }
  return undefined;
}

/** Next weekday after skipping `step` working days (negative steps go back). */
function addWeekdays(date: Date, step: number): Date {
  const result = new Date(date.getTime());
  let remaining = Math.abs(step);
  const direction = step < 0 ? -1 : 1;
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + direction);
    const day = result.getUTCDay();
    if (day !== 0 && day !== 6) remaining--;
  }
  return result;
}

/**
 * Best-fit values at positions `0..total-1` for `known` values at positions `0..n-1`:
 * least-squares line for `linear`, least-squares line through `ln(y)` for `growth` (all known
 * values must then share a sign and be non-zero). Undefined when fewer than two values exist.
 */
export function buildTrendValues(
  known: number[],
  total: number,
  type: 'linear' | 'growth',
): number[] | undefined {
  const n = known.length;
  if (n < 2 || total <= 0) return undefined;
  const sign = Math.sign(known[0]);
  if (type === 'growth' && (sign === 0 || known.some((y) => Math.sign(y) !== sign))) {
    return undefined;
  }
  const ys = type === 'growth' ? known.map((y) => Math.log(Math.abs(y))) : known;
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((sum, y) => sum + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let x = 0; x < n; x++) {
    sxy += (x - meanX) * (ys[x] - meanY);
    sxx += (x - meanX) ** 2;
  }
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  return Array.from({ length: total }, (_, x) => {
    const fit = intercept + slope * x;
    return Number((type === 'growth' ? sign * Math.exp(fit) : fit).toPrecision(15));
  });
}

/**
 * Values of an explicit series starting at `start`: at most `count` of them, cut short once
 * they pass `stop` in the direction of travel. Growth multiplies, linear adds, date steps by
 * the chosen unit on an Excel serial.
 */
export function buildSeriesValues(start: number, count: number, options: SeriesOptions): number[] {
  const { type, step, stop } = options;
  const result: number[] = [];
  if (count <= 0 || !Number.isFinite(step) || (type !== 'date' && step === 0)) return result;
  const unit = options.dateUnit ?? 'day';
  const passed = (value: number) => {
    if (stop === undefined || !Number.isFinite(stop)) return false;
    const rising = type === 'growth' ? (step > 1 ? start >= 0 : start < 0) : step > 0;
    return rising ? value > stop : value < stop;
  };
  let value = start;
  for (let k = 0; k < count; k++) {
    if (type === 'linear') {
      value = Number((start + step * (k + 1)).toPrecision(15));
    } else if (type === 'growth') {
      value = Number((value * step).toPrecision(15));
    } else {
      const date = serialToDate(start);
      const next =
        unit === 'day'
          ? new Date(date.getTime() + step * (k + 1) * DAY_MS)
          : unit === 'weekday'
            ? addWeekdays(date, step * (k + 1))
            : unit === 'month'
              ? addMonths(date, step * (k + 1))
              : addMonths(date, step * 12 * (k + 1));
      value = dateToSerial(next);
    }
    if (passed(value)) break;
    result.push(value);
  }
  return result;
}

/**
 * Produces `count` cells continuing `source` along one row or column. Numbers follow their
 * linear trend, dates step by day / month / year, known lists (weekdays, months, quarters,
 * registered custom lists) cycle, text ending in digits counts up (down when filling
 * `backward`), everything else (and single numbers) repeats. Formulas are returned verbatim;
 * callers shift their references by the index distance.
 */
export function buildFillSeries(
  source: ModelCellType[],
  count: number,
  backward = false,
): FillItem[] {
  const result: FillItem[] = [];
  if (source.length === 0 || count <= 0) return result;
  const n = source.length;
  const repeat = () => {
    for (let k = 0; k < count; k++) {
      const sourceIndex = k % n;
      result.push({ cell: { ...source[sourceIndex] }, sourceIndex });
    }
    return result;
  };
  if (source.some((cell) => cell.formula)) return repeat();

  const values = source.map((cell) => cell.value);
  if (values.every((value) => typeof value === 'number')) {
    if (source.every((cell) => isDateFormat(cell.numberFormat))) {
      const dates = dateSeries(source, count, backward);
      if (dates) return dates;
    }
    if (n >= 2) {
      const numbers = values as number[];
      const step = numericStep(numbers);
      const last = numbers[n - 1];
      for (let k = 0; k < count; k++) {
        const sourceIndex = k % n;
        const value = Number((last + step * (k + 1)).toPrecision(15));
        result.push({ cell: { ...source[sourceIndex], value }, sourceIndex });
      }
      return result;
    }
    return repeat();
  }

  if (values.every((value) => typeof value === 'string' && value !== '')) {
    const list = listSeries(source, count, backward);
    if (list) return list;
  }

  const parts = values.map((value) => (typeof value === 'string' ? trailingNumber(value) : null));
  if (parts.every((part) => part !== null) && new Set(parts.map((part) => part[0])).size === 1) {
    const prefix = parts[0][0];
    const digits = parts.map((part) => part[1]);
    const numbers = digits.map(Number);
    const step = n >= 2 ? numericStep(numbers) : backward ? -1 : 1;
    const width = digits[n - 1].startsWith('0') ? digits[n - 1].length : 0;
    if (Number.isInteger(step)) {
      for (let k = 0; k < count; k++) {
        const sourceIndex = k % n;
        const next = numbers[n - 1] + step * (k + 1);
        const text = next < 0 ? String(next) : String(next).padStart(width, '0');
        result.push({ cell: { ...source[sourceIndex], value: `${prefix}${text}` }, sourceIndex });
      }
      return result;
    }
  }
  return repeat();
}
