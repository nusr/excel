import type { ResultType } from '../types';

/** Date buckets, matching the `groupBy` values OOXML uses for date grouping. */
export type PivotDateUnit = 'year' | 'quarter' | 'month' | 'day';

/**
 * How a row / column field is bucketed before grouping:
 * dates by year / quarter / month / day, numbers into fixed-width intervals.
 */
export type PivotGrouping =
  | { type: 'date'; unit: PivotDateUnit }
  | { type: 'number'; size: number; start?: number };

const DAY_MS = 86400000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
/** Excel's serial dates only make sense inside this window (1899-12-31 .. 9999-12-31). */
const MAX_SERIAL = 2958465;

function serialOf(value: ResultType): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 && value <= MAX_SERIAL ? value : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    // Accept ISO-ish text as well: the model stores dates as serials, but text cells happen.
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return Math.round((parsed - EXCEL_EPOCH) / DAY_MS);
    const n = Number(value);
    if (Number.isFinite(n) && n > 0 && n <= MAX_SERIAL) return n;
  }
  return undefined;
}

function pad(value: number, width = 2) {
  return String(value).padStart(width, '0');
}

/** Bucket start plus its label for a date serial. */
function dateBucket(serial: number, unit: PivotDateUnit): { label: string; order: number } {
  const date = new Date(EXCEL_EPOCH + Math.round(serial) * DAY_MS);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  switch (unit) {
    case 'year':
      return { label: String(year), order: Date.UTC(year, 0, 1) };
    case 'quarter': {
      const quarter = Math.floor(month / 3);
      return {
        label: `${year}-Q${quarter + 1}`,
        order: Date.UTC(year, quarter * 3, 1),
      };
    }
    case 'month':
      return { label: `${year}-${pad(month + 1)}`, order: Date.UTC(year, month, 1) };
    case 'day':
      return { label: `${year}-${pad(month + 1)}-${pad(day)}`, order: Date.UTC(year, month, day) };
  }
}

/** Bucket start plus its label for a number. */
function numberBucket(
  value: number,
  size: number,
  start: number,
): { label: string; order: number } {
  const from = start + Math.floor((value - start) / size) * size;
  const to = from + size;
  // Excel labels an interval by its inclusive bounds when they are whole numbers.
  const label =
    Number.isInteger(from) && Number.isInteger(to - 1) ? `${from}-${to - 1}` : `${from}-${to}`;
  return { label, order: from };
}

/**
 * Label and ordering weight of one cell inside a grouped field. Cells that cannot be bucketed
 * (blank, text, negative interval) keep their own label and sort after every real bucket.
 */
export function bucketOf(
  value: ResultType,
  grouping: PivotGrouping,
): { label: string; order: number } {
  if (grouping.type === 'date') {
    const serial = serialOf(value);
    if (serial === undefined)
      return { label: String(value ?? ''), order: Number.POSITIVE_INFINITY };
    return dateBucket(serial, grouping.unit);
  }
  const n = typeof value === 'number' ? value : Number(value);
  const size = Math.abs(grouping.size) || 1;
  if (!Number.isFinite(n)) return { label: String(value ?? ''), order: Number.POSITIVE_INFINITY };
  return numberBucket(n, size, grouping.start ?? 0);
}
