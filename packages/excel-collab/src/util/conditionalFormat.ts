import type { ConditionalFormatRule, ModelCellType, StyleType } from '../types';
import { containRange } from './range';
import { getWorksheetKey } from './util';
import { compareWithOperator } from './validation';

export type RangeStats = {
  min: number;
  max: number;
  values?: number[];
  average?: number;
  standardDeviation?: number;
  counts?: Map<string, number>;
};

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Min/max of the numeric cells inside a rule's range. */
export function computeRangeStats(
  rule: ConditionalFormatRule,
  getCell: (row: number, col: number) => ModelCellType | undefined,
  bounds: { rowCount: number; colCount: number },
): RangeStats | undefined {
  const { range } = rule;
  const endRow = Math.min(range.row + (range.rowCount || bounds.rowCount), bounds.rowCount);
  const endCol = Math.min(range.col + (range.colCount || bounds.colCount), bounds.colCount);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  let squareSum = 0;
  const values: number[] = [];
  const counts = new Map<string, number>();
  for (let row = range.row; row < endRow; row++) {
    for (let col = range.col; col < endCol; col++) {
      const value = getCell(row, col)?.value;
      if (value !== undefined && value !== null && value !== '') {
        const key = String(value).toLocaleLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const n = numeric(value);
      if (n === undefined) continue;
      if (n < min) min = n;
      if (n > max) max = n;
      values.push(n);
      sum += n;
      squareSum += n * n;
      count++;
    }
  }
  if (min > max) return undefined;
  const average = sum / count;
  return {
    min,
    max,
    values,
    average,
    standardDeviation: Math.sqrt(Math.max(0, squareSum / count - average * average)),
    counts,
  };
}

export function statsFromSheetData(
  rule: ConditionalFormatRule,
  sheetData: Record<string, ModelCellType>,
  sheetId: string,
  bounds: { rowCount: number; colCount: number },
) {
  return computeRangeStats(
    rule,
    (row, col) => sheetData[getWorksheetKey(sheetId, row, col)],
    bounds,
  );
}

function hexToRgb(color: string): [number, number, number] {
  const hex = color.replace('#', '');
  const full = hex.length === 3 ? hex.replace(/(.)/g, '$1$1') : hex.padEnd(6, '0').slice(-6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixColors(from: string, to: string, ratio: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const t = Math.max(0, Math.min(1, ratio));
  const channel = (i: number) => Math.round(a[i] + (b[i] - a[i]) * t);
  return `#${[0, 1, 2].map((i) => channel(i).toString(16).padStart(2, '0')).join('')}`;
}

/** Position of a value between the range min and max, 0..1 (0.5 when all values are equal). */
export function ratioInRange(value: number, stats: RangeStats): number {
  if (stats.max === stats.min) return 0.5;
  return (value - stats.min) / (stats.max - stats.min);
}

function cellValueMatches(
  rule: Extract<ConditionalFormatRule, { type: 'cellValue' }>,
  value: unknown,
  resolve: (text: string) => string | number | undefined,
): boolean {
  const v1 = resolve(rule.value1);
  const v2 = rule.value2 === undefined ? undefined : resolve(rule.value2);
  const entry = numeric(value);
  const n1 = numeric(v1);
  if (entry !== undefined && n1 !== undefined) {
    return compareWithOperator(rule.operator, entry, n1, numeric(v2));
  }
  // Text comparison for the equality operators only.
  const text = String(value ?? '').toLowerCase();
  const target = String(v1 ?? '').toLowerCase();
  if (rule.operator === 'equal') return text !== '' && text === target;
  if (rule.operator === 'notEqual') return text !== target;
  return false;
}

export type ConditionalDecoration = {
  style: Partial<StyleType>;
  /** 0..1 width ratio of a data bar, with its color. */
  bar?: { ratio: number; color: string };
  icon?: {
    iconSet: Extract<ConditionalFormatRule, { type: 'iconSet' }>['iconSet'];
    index: number;
    showValue: boolean;
  };
};

/**
 * Style overrides and decorations a cell gets from the rules covering it. Rules apply in
 * order; a matching rule with `stopIfTrue` ends evaluation.
 */
export function resolveConditionalFormat(
  rules: ConditionalFormatRule[],
  cell: { row: number; col: number; value: unknown },
  statsFor: (rule: ConditionalFormatRule) => RangeStats | undefined,
  resolve: (text: string) => string | number | undefined = (text) => text,
  expressionMatches: (
    rule: Extract<ConditionalFormatRule, { type: 'expression' }>,
  ) => boolean = () => false,
): ConditionalDecoration | undefined {
  let result: ConditionalDecoration | undefined;
  for (const rule of rules) {
    if (
      !containRange({ ...cell, rowCount: 1, colCount: 1, sheetId: rule.range.sheetId }, rule.range)
    ) {
      continue;
    }
    let matched = false;
    if (rule.type === 'cellValue') {
      if (cellValueMatches(rule, cell.value, resolve)) {
        result = { ...result, style: { ...result?.style, ...rule.style } };
        matched = true;
      }
    } else if (rule.type === 'colorScale' || rule.type === 'dataBar' || rule.type === 'iconSet') {
      const n = numeric(cell.value);
      const stats = n === undefined ? undefined : statsFor(rule);
      if (n !== undefined && stats) {
        const ratio = ratioInRange(n, stats);
        if (rule.type === 'colorScale') {
          const fillColor = rule.midColor
            ? ratio < 0.5
              ? mixColors(rule.minColor, rule.midColor, ratio * 2)
              : mixColors(rule.midColor, rule.maxColor, (ratio - 0.5) * 2)
            : mixColors(rule.minColor, rule.maxColor, ratio);
          result = { ...result, style: { ...result?.style, fillColor } };
        } else if (rule.type === 'dataBar') {
          result = { style: { ...result?.style }, bar: { ratio, color: rule.color } };
        } else {
          const ranks = [...(stats.values ?? [])].sort((a, b) => a - b);
          const boundaries = rule.iconSet.startsWith('3')
            ? [1 / 3, 2 / 3]
            : rule.iconSet.startsWith('4')
              ? [1 / 4, 2 / 4, 3 / 4]
              : [1 / 5, 2 / 5, 3 / 5, 4 / 5];
          let index = boundaries.findIndex(
            (boundary) => n <= ranks[Math.max(0, Math.ceil(boundary * ranks.length) - 1)],
          );
          if (index < 0) index = boundaries.length;
          if (rule.reverse) index = boundaries.length - index;
          result = {
            ...result,
            style: { ...result?.style },
            icon: { iconSet: rule.iconSet, index, showValue: rule.showValue !== false },
          };
        }
        matched = true;
      }
    } else {
      const stats = statsFor(rule);
      const value = numeric(cell.value);
      if (rule.type === 'top10' && value !== undefined && stats) {
        const values = stats.values ?? [];
        const sorted = [...values].sort((a, b) => (rule.bottom ? a - b : b - a));
        const rank = Math.max(
          1,
          Math.min(
            sorted.length,
            Math.floor(rule.percent ? (values.length * rule.rank) / 100 : rule.rank),
          ),
        );
        matched =
          sorted.length > 0 &&
          (rule.bottom ? value <= sorted[rank - 1] : value >= sorted[rank - 1]);
      } else if (rule.type === 'aboveAverage' && value !== undefined && stats) {
        const boundary =
          (stats.average ?? 0) +
          (rule.below ? -1 : 1) * (rule.stdDev ?? 0) * (stats.standardDeviation ?? 0);
        matched = rule.below
          ? rule.equal
            ? value <= boundary
            : value < boundary
          : rule.equal
            ? value >= boundary
            : value > boundary;
      } else if (rule.type === 'duplicateValues') {
        const key = String(cell.value ?? '').toLocaleLowerCase();
        if (key !== '') {
          const count = statsFor(rule)?.counts?.get(key) ?? 0;
          matched = rule.unique ? count === 1 : count > 1;
        }
      } else if (rule.type === 'expression') {
        matched = expressionMatches(rule);
      }
      if (matched) {
        result = { ...result, style: { ...result?.style, ...rule.style } };
      }
    }
    if (matched && rule.stopIfTrue) break;
  }
  return result;
}
