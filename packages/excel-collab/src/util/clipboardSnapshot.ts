import type {
  CellMeta,
  ClipboardSnapshot,
  ConditionalFormatRule,
  DataValidationItem,
  IRange,
  ModelCellType,
  PasteMode,
  PasteOptions,
  PlacedSnapshot,
} from '../types';
import { z } from 'zod';
import { CELL_META_KEYS } from './constant';

// Pasted from another page, so every field is bounded and type-checked before use.
const MAX_TEXT = 32767;
const MAX_ITEMS = 10000;
const integerSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const textSchema = z.string().max(MAX_TEXT);
const colorSchema = z.string().regex(/^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$/i);
const validationOperatorSchema = z.enum([
  'between',
  'notBetween',
  'equal',
  'notEqual',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
]);
const validationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('list'), source: textSchema }),
  z.object({ type: z.literal('custom'), formula: textSchema }),
  z.object({
    type: z.enum(['whole', 'decimal', 'date', 'textLength']),
    operator: validationOperatorSchema,
    value1: textSchema,
    value2: textSchema.optional(),
  }),
]);
const snapshotSchema = z.object({
  rowCount: integerSchema.min(1),
  colCount: integerSchema.min(1),
  meta: z.unknown().optional(),
  rules: z.unknown().optional(),
});
const commentSchema = z.object({
  id: textSchema,
  author: textSchema,
  text: textSchema,
  time: z.number(),
  resolved: z.unknown().optional(),
  mentions: z.unknown().optional(),
});
const rangeSchema = z.object({
  row: integerSchema,
  col: integerSchema,
  rowCount: integerSchema.min(1),
  colCount: integerSchema.min(1),
});
/** Content modes whose pasted cells carry the source's whole metadata, like a same-editor paste. */
const FULL_META_MODES = new Set<PasteMode>([
  'all',
  'allExceptBorders',
  'allMergingConditionalFormats',
]);

/**
 * Captures what the clipboard HTML cannot carry — cell metadata and conditional formats —
 * as offsets from the copied range's top-left cell, so another editor can restore them.
 */
export function buildClipboardSnapshot(
  range: Omit<IRange, 'sheetId'>,
  getCell: (row: number, col: number) => ModelCellType | undefined,
  rules: ConditionalFormatRule[],
): ClipboardSnapshot | undefined {
  const meta: ClipboardSnapshot['meta'] = [];
  for (let r = 0; r < range.rowCount; r++) {
    for (let c = 0; c < range.colCount; c++) {
      const cell = getCell(range.row + r, range.col + c);
      if (!cell) continue;
      const item: CellMeta = {};
      for (const key of CELL_META_KEYS) {
        if (cell[key] !== undefined) (item as Record<string, unknown>)[key] = cell[key];
      }
      if (Object.keys(item).length) meta.push({ row: r, col: c, ...item });
    }
  }
  const copiedRules: ClipboardSnapshot['rules'] = [];
  for (const rule of rules) {
    const r0 = Math.max(rule.range.row, range.row);
    const c0 = Math.max(rule.range.col, range.col);
    const r1 = Math.min(rule.range.row + rule.range.rowCount, range.row + range.rowCount);
    const c1 = Math.min(rule.range.col + rule.range.colCount, range.col + range.colCount);
    if (r1 <= r0 || c1 <= c0) continue;
    const { id: _id, range: _range, ...rest } = rule;
    copiedRules.push({
      ...rest,
      range: { row: r0 - range.row, col: c0 - range.col, rowCount: r1 - r0, colCount: c1 - c0 },
    } as ClipboardSnapshot['rules'][number]);
  }
  if (meta.length === 0 && copiedRules.length === 0) return undefined;
  return { rowCount: range.rowCount, colCount: range.colCount, meta, rules: copiedRules };
}

function isInt(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return integerSchema.safeParse(value).success && typeof value === 'number' && value <= max;
}
function isText(value: unknown): value is string {
  return textSchema.safeParse(value).success;
}
function isColor(value: unknown): value is string {
  return colorSchema.safeParse(value).success;
}

function parseComment(value: unknown): CellMeta['comment'] {
  if (isText(value)) return value;
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return undefined;
  const result = z.array(commentSchema).max(MAX_ITEMS).safeParse(value);
  if (!result.success) return undefined;
  const items = result.data.map((item) => {
    const mentions = Array.isArray(item.mentions) ? item.mentions.filter(isText) : undefined;
    return {
      id: item.id,
      author: item.author,
      text: item.text,
      time: item.time,
      ...(item.resolved === true ? { resolved: true } : {}),
      ...(mentions?.length ? { mentions } : {}),
    };
  });
  return items.length ? items : undefined;
}

function parseValidation(value: unknown): DataValidationItem | undefined {
  const result = validationSchema.safeParse(value);
  if (!result.success) return undefined;
  if ('value2' in result.data && result.data.value2 === undefined) {
    const { value2: _value2, ...validation } = result.data;
    return validation;
  }
  return result.data;
}

function parseRule(value: unknown, rows: number, cols: number) {
  if (!value || typeof value !== 'object') return undefined;
  const rule = value as Record<string, unknown>;
  const parsedRange = rangeSchema.safeParse(rule.range);
  if (!parsedRange.success) return undefined;
  const range = parsedRange.data;
  if (range.row >= rows || range.col >= cols) return undefined;
  const box = {
    row: range.row,
    col: range.col,
    rowCount: Math.min(range.rowCount, rows - range.row),
    colCount: Math.min(range.colCount, cols - range.col),
  };
  const stopIfTrue = rule.stopIfTrue === true ? { stopIfTrue: true } : {};
  const cleanStyle = (value: unknown) => {
    if (!value || typeof value !== 'object') return undefined;
    const style: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (typeof item === 'boolean' || typeof item === 'number' || isText(item)) style[key] = item;
    }
    return style;
  };
  if (rule.type === 'dataBar' && isColor(rule.color)) {
    return { type: 'dataBar' as const, color: rule.color, range: box, ...stopIfTrue };
  }
  if (
    rule.type === 'colorScale' &&
    isColor(rule.minColor) &&
    isColor(rule.maxColor) &&
    (rule.midColor === undefined || isColor(rule.midColor))
  ) {
    return {
      type: 'colorScale' as const,
      minColor: rule.minColor,
      maxColor: rule.maxColor,
      ...(rule.midColor === undefined ? {} : { midColor: rule.midColor as string }),
      range: box,
      ...stopIfTrue,
    };
  }
  if (
    rule.type === 'cellValue' &&
    validationOperatorSchema.safeParse(rule.operator).success &&
    isText(rule.value1) &&
    (rule.value2 === undefined || isText(rule.value2)) &&
    cleanStyle(rule.style)
  ) {
    return {
      type: 'cellValue' as const,
      operator: rule.operator as Extract<ConditionalFormatRule, { operator: unknown }>['operator'],
      value1: rule.value1,
      ...(rule.value2 === undefined ? {} : { value2: rule.value2 as string }),
      style: cleanStyle(rule.style)!,
      range: box,
      ...stopIfTrue,
    };
  }
  if (
    (rule.type === 'top10' || rule.type === 'aboveAverage' || rule.type === 'duplicateValues') &&
    cleanStyle(rule.style)
  ) {
    if (
      rule.type === 'top10' &&
      typeof rule.rank === 'number' &&
      Number.isInteger(rule.rank) &&
      rule.rank >= 1 &&
      rule.rank <= 1000 &&
      (rule.percent === undefined || typeof rule.percent === 'boolean') &&
      (rule.bottom === undefined || typeof rule.bottom === 'boolean')
    ) {
      return {
        type: 'top10',
        rank: rule.rank,
        ...(rule.percent ? { percent: true } : {}),
        ...(rule.bottom ? { bottom: true } : {}),
        style: cleanStyle(rule.style)!,
        range: box,
        ...stopIfTrue,
      };
    }
    if (
      rule.type === 'aboveAverage' &&
      (rule.stdDev === undefined ||
        (typeof rule.stdDev === 'number' &&
          Number.isInteger(rule.stdDev) &&
          rule.stdDev >= 1 &&
          rule.stdDev <= 3))
    ) {
      return {
        type: 'aboveAverage',
        ...(rule.below ? { below: true } : {}),
        ...(rule.equal ? { equal: true } : {}),
        ...(rule.stdDev ? { stdDev: rule.stdDev } : {}),
        style: cleanStyle(rule.style)!,
        range: box,
        ...stopIfTrue,
      };
    }
    if (rule.type === 'duplicateValues') {
      return {
        type: 'duplicateValues',
        ...(rule.unique ? { unique: true } : {}),
        style: cleanStyle(rule.style)!,
        range: box,
        ...stopIfTrue,
      };
    }
  }
  if (rule.type === 'expression' && isText(rule.formula) && rule.formula.length <= MAX_TEXT) {
    const style = cleanStyle(rule.style);
    if (!style || !rule.formula.trim()) return undefined;
    return { type: 'expression', formula: rule.formula, style, range: box, ...stopIfTrue };
  }
  if (
    rule.type === 'iconSet' &&
    typeof rule.iconSet === 'string' &&
    ['3Arrows', '3TrafficLights1', '3Symbols', '4Arrows', '5Arrows'].includes(rule.iconSet)
  ) {
    return {
      type: 'iconSet',
      iconSet: rule.iconSet,
      ...(rule.reverse ? { reverse: true } : {}),
      ...(rule.showValue === false ? { showValue: false } : {}),
      range: box,
      ...stopIfTrue,
    };
  }
  return undefined;
}

/** Validates an untrusted snapshot, dropping entries that are malformed or out of range. */
export function parseClipboardSnapshot(value: unknown): ClipboardSnapshot | undefined {
  const result = snapshotSchema.safeParse(value);
  if (!result.success) return undefined;
  const data = result.data;
  const rows = data.rowCount;
  const cols = data.colCount;
  const meta: ClipboardSnapshot['meta'] = [];
  for (const entry of Array.isArray(data.meta) ? data.meta.slice(0, MAX_ITEMS) : []) {
    if (!entry || !isInt(entry.row, rows - 1) || !isInt(entry.col, cols - 1)) continue;
    const item: ClipboardSnapshot['meta'][number] = { row: entry.row, col: entry.col };
    if (isText(entry.hyperlink)) item.hyperlink = entry.hyperlink;
    const comment = parseComment(entry.comment);
    if (comment !== undefined) item.comment = comment;
    const validation = parseValidation(entry.validation);
    if (validation) item.validation = validation;
    if (Object.keys(item).length > 2) meta.push(item);
  }
  const rules: ClipboardSnapshot['rules'] = [];
  for (const entry of Array.isArray(data.rules) ? data.rules.slice(0, MAX_ITEMS) : []) {
    const rule = parseRule(entry, rows, cols);
    if (rule) rules.push(rule as ClipboardSnapshot['rules'][number]);
  }
  if (meta.length === 0 && rules.length === 0) return undefined;
  return { rowCount: rows, colCount: cols, meta, rules };
}

/**
 * Maps a snapshot onto the paste destination for a content mode: which metadata fields and
 * which conditional formats travel, transposing offsets when asked. Returns undefined when the
 * mode carries neither.
 */
export function placeClipboardSnapshot(
  snapshot: ClipboardSnapshot,
  origin: { sheetId: string; row: number; col: number },
  bounds: { rowCount: number; colCount: number },
  content: PasteMode,
  options: PasteOptions,
  createId: () => string,
): PlacedSnapshot | undefined {
  const transpose = Boolean(options.transpose);
  const fullMeta = FULL_META_MODES.has(content);
  const metaKeys: ReadonlyArray<keyof CellMeta> = fullMeta
    ? CELL_META_KEYS
    : content === 'comments'
      ? ['comment']
      : content === 'validation'
        ? ['validation']
        : [];
  const replaceRules = content === 'all' || content === 'formats';
  const withRules = replaceRules || content === 'allMergingConditionalFormats';
  if (metaKeys.length === 0 && !withRules) return undefined;
  const area: IRange = {
    ...origin,
    rowCount: Math.min(
      transpose ? snapshot.colCount : snapshot.rowCount,
      bounds.rowCount - origin.row,
    ),
    colCount: Math.min(
      transpose ? snapshot.rowCount : snapshot.colCount,
      bounds.colCount - origin.col,
    ),
  };
  if (area.rowCount <= 0 || area.colCount <= 0) return undefined;
  const place = (row: number, col: number) => ({
    row: origin.row + (transpose ? col : row),
    col: origin.col + (transpose ? row : col),
  });
  const inside = (cell: { row: number; col: number }) =>
    cell.row < area.row + area.rowCount && cell.col < area.col + area.colCount;
  const meta: PlacedSnapshot['meta'] = [];
  for (const entry of snapshot.meta) {
    const cell = place(entry.row, entry.col);
    if (!inside(cell)) continue;
    const picked: CellMeta = {};
    for (const key of metaKeys) {
      if (entry[key] !== undefined) (picked as Record<string, unknown>)[key] = entry[key];
    }
    if (Object.keys(picked).length) meta.push({ ...cell, meta: picked });
  }
  const rules: ConditionalFormatRule[] = [];
  if (withRules) {
    for (const rule of snapshot.rules) {
      const start = place(rule.range.row, rule.range.col);
      const range = {
        sheetId: origin.sheetId,
        ...start,
        rowCount: transpose ? rule.range.colCount : rule.range.rowCount,
        colCount: transpose ? rule.range.rowCount : rule.range.colCount,
      };
      range.rowCount = Math.min(range.rowCount, area.row + area.rowCount - range.row);
      range.colCount = Math.min(range.colCount, area.col + area.colCount - range.col);
      if (range.rowCount <= 0 || range.colCount <= 0) continue;
      rules.push({ ...rule, id: createId(), range } as ConditionalFormatRule);
    }
  }
  return {
    area,
    meta,
    // Skip blanks never clears what is already there.
    replaceAllMeta: fullMeta && !options.skipBlanks,
    rules,
    replaceRules,
  };
}
