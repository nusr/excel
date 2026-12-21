import type { IRange } from '../types';
import { ERROR_SET, XLSX_MAX_COL_COUNT, XLSX_MAX_ROW_COUNT } from '../util/constant';
import { intToColumnName } from '../util/convert';
import { mergeRange, parseR1C1, parseReference } from '../util/reference';

export interface FormulaReferenceEndpoint {
  start: number;
  end: number;
  kind: 'a1' | 'r1c1';
  absoluteRow: boolean;
  absoluteCol: boolean;
  rowEnd: boolean;
  colEnd: boolean;
}

export interface FormulaSheetQualifier {
  start: number;
  end: number;
  sheetId: string;
  name: string;
}

export interface BoundFormulaReference<A> {
  range: IRange;
  anchor: A;
  start: number;
  end: number;
  /** The source ends with the spill operator (`A1#`), which is dropped on deletion. */
  spill?: boolean;
  endpoints: FormulaReferenceEndpoint[];
  qualifiers: FormulaSheetQualifier[];
}

export interface BoundFormula<A> {
  source: string;
  references: BoundFormulaReference<A>[];
  qualifiers?: FormulaSheetQualifier[];
}

export interface BindFormulaOptions<A> {
  sheetId: string;
  row: number;
  col: number;
  resolveSheet: (name: string) => string | undefined;
  isDefinedName?: (name: string, sheetId: string) => boolean;
  bindRange: (range: IRange) => A | undefined;
}

export interface RenderFormulaOptions<A> {
  row: number;
  col: number;
  resolveRange: (anchor: A) => IRange | undefined;
  getSheetName?: (sheetId: string) => string | undefined;
}

interface Qualifier {
  name: string;
  start: number;
  end: number;
  after: number;
}

interface Atom {
  start: number;
  end: number;
  range: IRange;
  sheetId: string | undefined;
  named: boolean;
  spill: boolean;
  qualifier?: FormulaSheetQualifier;
  endpoint: FormulaReferenceEndpoint;
}

const identifierCharacter = /[\p{L}\p{N}_.$\\?[\]]/u;
const identifier = /^[\p{L}\p{N}_.$\\?]+/u;
const r1c1 = /^(R)(\[-?\d+\]|\d+)?(C)(\[-?\d+\]|\d+)?/i;
const a1 = /^(?:\$?[A-Za-z]{1,3}\$?[1-9]\d*|\$?[A-Za-z]{1,3}|\$?[1-9]\d*)/;

function qualifierAt(source: string, start: number): Qualifier | undefined {
  if (source[start] === "'") {
    let name = '';
    for (let end = start + 1; end < source.length; end++) {
      if (source[end] !== "'") {
        name += source[end];
      } else if (source[end + 1] === "'") {
        name += "'";
        end++;
      } else {
        return source[end + 1] === '!' ? { name, start, end: end + 1, after: end + 2 } : undefined;
      }
    }
    return undefined;
  }
  const match = identifier.exec(source.slice(start));
  if (!match || source[start + match[0].length] !== '!') return undefined;
  const end = start + match[0].length;
  return { name: match[0], start, end, after: end + 1 };
}

function quotedEnd(source: string, start: number, quote: string) {
  let end = start + 1;
  while (end < source.length) {
    if (source[end++] === quote) {
      if (source[end] === quote) end++;
      else return end;
    }
  }
  return source.length;
}

function atomAt<A>(
  source: string,
  start: number,
  inheritedSheet: string | undefined,
  options: BindFormulaOptions<A>,
): Atom | undefined {
  const qualifier = qualifierAt(source, start);
  const atomStart = qualifier?.after ?? start;
  const text = source.slice(atomStart);
  const relative = r1c1.exec(text);
  const match = relative ?? a1.exec(text);
  if (!match) return undefined;
  const raw = match[0];
  const end = atomStart + raw.length;
  if (identifierCharacter.test(source[end] ?? '') || /^\s*\(/.test(source.slice(end))) {
    return undefined;
  }
  const range = relative ? parseR1C1(raw, options) : parseReference(raw);
  if (!range) return undefined;
  const sheetId = qualifier ? options.resolveSheet(qualifier.name) : inheritedSheet;
  const cell = /^(\$?)[A-Za-z]+(\$?)\d+$/.exec(raw);
  const endpoint: FormulaReferenceEndpoint = {
    start: atomStart,
    end,
    kind: relative ? 'r1c1' : 'a1',
    absoluteRow: relative
      ? Boolean(relative[2] && !relative[2].startsWith('['))
      : cell
        ? Boolean(cell[2])
        : range.colCount === 0 && raw.startsWith('$'),
    absoluteCol: relative
      ? Boolean(relative[4] && !relative[4].startsWith('['))
      : cell
        ? Boolean(cell[1])
        : range.rowCount === 0 && raw.startsWith('$'),
    rowEnd: false,
    colEnd: false,
  };
  return {
    start,
    end,
    range: { ...range.toIRange(), sheetId: sheetId ?? '' },
    sheetId,
    named: Boolean(options.isDefinedName?.(raw, sheetId ?? options.sheetId)),
    spill: source[end] === '#',
    qualifier:
      qualifier && sheetId !== undefined
        ? { start: qualifier.start, end: qualifier.end, name: qualifier.name, sheetId }
        : undefined,
    endpoint,
  };
}

/**
 * `LET` alternates name / value arguments and `LAMBDA` starts with its parameters; both use
 * plain identifiers, not references, so the names and their uses must stay textual when a
 * formula is copied or a row is inserted. Returns the merged spans of those identifiers.
 */
function letNameSpans(formula: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const pattern = /(?:_xlfn\.)?(LET|LAMBDA)\s*\(/gi;
  const identifier = /^[A-Za-z_][A-Za-z0-9_.?]*/;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(formula))) {
    const open = match.index + match[0].length - 1;
    const names = new Set<string>();
    const args: Array<{ start: number; end: number }> = [];
    let end = formula.length;
    let depth = 1;
    let start = open + 1;
    for (let cursor = open + 1; cursor < formula.length; cursor++) {
      const char = formula[cursor];
      if (char === '"' || char === "'") {
        cursor = quotedEnd(formula, cursor, char) - 1;
        continue;
      }
      if (char === '(' || char === '{' || char === '[') {
        depth++;
      } else if (char === ')' || char === '}' || char === ']') {
        depth--;
        if (depth === 0) {
          args.push({ start, end: cursor });
          end = cursor;
          break;
        }
      } else if (char === ',' && depth === 1) {
        args.push({ start, end: cursor });
        start = cursor + 1;
      }
    }
    const step = match[1].toUpperCase() === 'LET' ? 2 : 1;
    for (let index = 0; index < args.length - 1; index += step) {
      const name = formula.slice(args[index].start, args[index].end).trim();
      if (identifier.test(name) && identifier.exec(name)![0].length === name.length) {
        names.add(name.toLowerCase());
      }
    }
    if (!names.size) continue;
    let brackets = 0;
    for (let cursor = open; cursor < end; cursor++) {
      const char = formula[cursor];
      if (char === '"' || char === "'") {
        cursor = quotedEnd(formula, cursor, char) - 1;
        continue;
      }
      if (char === '[') brackets++;
      else if (char === ']') brackets = Math.max(0, brackets - 1);
      if (brackets) continue;
      const found = identifier.exec(formula.slice(cursor));
      if (!found) continue;
      const previous = formula[cursor - 1] ?? '';
      const next = formula[cursor + found[0].length] ?? '';
      const standalone = !identifierCharacter.test(previous) && next !== '(' && next !== '!';
      if (standalone && names.has(found[0].toLowerCase())) {
        spans.push({ start: cursor, end: cursor + found[0].length });
      }
      cursor += found[0].length - 1;
    }
    pattern.lastIndex = Math.max(pattern.lastIndex, open + 1);
  }
  const merged: Array<{ start: number; end: number }> = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/**
 * Capture literal references only. Named ranges remain textual and resolve through
 * their own metadata; strings (including INDIRECT arguments) are never interpreted.
 */
export function bindFormulaReferences<A>(
  formula: string,
  options: BindFormulaOptions<A>,
): BoundFormula<A> {
  const references: BoundFormulaReference<A>[] = [];
  const qualifiers = new Map<number, FormulaSheetQualifier>();
  const letNames = letNameSpans(formula);
  let letNameIndex = 0;
  let cursor = 0;
  while (cursor < formula.length) {
    while (letNameIndex < letNames.length && cursor >= letNames[letNameIndex].end) letNameIndex++;
    const letName = letNames[letNameIndex];
    if (letName && cursor >= letName.start) {
      cursor = letName.end;
      continue;
    }
    const char = formula[cursor];
    if (char === '"') {
      cursor = quotedEnd(formula, cursor, char);
      continue;
    }
    if (char === '#') {
      const error = [...ERROR_SET].find((code) =>
        formula.slice(cursor).toUpperCase().startsWith(code),
      );
      cursor += error?.length ?? 1;
      continue;
    }
    if (char === '[') {
      let depth = 1;
      while (++cursor < formula.length && depth) {
        if (formula[cursor] === '[') depth++;
        else if (formula[cursor] === ']') depth--;
      }
      continue;
    }
    if (identifierCharacter.test(formula[cursor - 1] ?? '') || formula[cursor - 1] === '!') {
      cursor++;
      continue;
    }
    const qualifier = qualifierAt(formula, cursor);
    if (qualifier) {
      const sheetId = options.resolveSheet(qualifier.name);
      if (sheetId !== undefined)
        qualifiers.set(qualifier.start, {
          start: qualifier.start,
          end: qualifier.end,
          name: qualifier.name,
          sheetId,
        });
    } else if (char === "'") {
      cursor = quotedEnd(formula, cursor, char);
      continue;
    }
    const first = atomAt(formula, cursor, options.sheetId, options);
    if (!first) {
      cursor =
        qualifier?.after ?? cursor + (identifier.exec(formula.slice(cursor))?.[0].length ?? 1);
      continue;
    }
    const colon = /^\s*:\s*/.exec(formula.slice(first.end));
    const second = colon
      ? atomAt(formula, first.end + colon[0].length, first.sheetId, options)
      : undefined;
    const merged =
      second && !first.named && !second.named && first.sheetId === second.sheetId
        ? mergeRange(first.range, second.range)
        : undefined;
    const atoms = merged && second ? [first, second] : [first];
    const range = merged?.toIRange() ?? first.range;
    const end = atoms[atoms.length - 1].end;
    const localQualifiers = atoms.flatMap((atom) => (atom.qualifier ? [atom.qualifier] : []));
    for (const item of localQualifiers) qualifiers.set(item.start, item);
    const bareNumber =
      !colon && !qualifier && /^\d+$/.test(formula.slice(first.endpoint.start, first.end));
    if (!first.named && first.sheetId !== undefined && !bareNumber) {
      const anchor = options.bindRange(range);
      if (anchor !== undefined) {
        references.push({
          range,
          anchor,
          start: first.start,
          end,
          ...(first.spill && atoms.length === 1 ? { spill: true } : {}),
          endpoints: atoms.map((atom) => ({
            ...atom.endpoint,
            rowEnd: atoms.length > 1 && range.rowCount > 0 && atom.range.row > range.row,
            colEnd: atoms.length > 1 && range.colCount > 0 && atom.range.col > range.col,
          })),
          qualifiers: localQualifiers,
        });
      }
    }
    cursor = end;
  }
  return { source: formula, references, qualifiers: [...qualifiers.values()] };
}

function validRange(range: IRange): boolean {
  return (
    [range.row, range.col, range.rowCount, range.colCount].every(Number.isSafeInteger) &&
    range.row >= 0 &&
    range.col >= 0 &&
    range.rowCount >= 0 &&
    range.colCount >= 0 &&
    (range.rowCount > 0 || range.colCount > 0) &&
    range.row + Math.max(1, range.rowCount) <= XLSX_MAX_ROW_COUNT &&
    range.col + Math.max(1, range.colCount) <= XLSX_MAX_COL_COUNT
  );
}

function renderEndpoint<A>(
  raw: string,
  endpoint: FormulaReferenceEndpoint,
  range: IRange,
  options: RenderFormulaOptions<A>,
) {
  const row = range.row + (endpoint.rowEnd ? range.rowCount - 1 : 0);
  const col = range.col + (endpoint.colEnd ? range.colCount - 1 : 0);
  const original =
    endpoint.kind === 'r1c1'
      ? parseR1C1(raw, { ...options, sheetId: range.sheetId })
      : parseReference(raw);
  if (
    original &&
    original.row === row &&
    original.col === col &&
    (original.rowCount === 0) === (range.rowCount === 0) &&
    (original.colCount === 0) === (range.colCount === 0)
  )
    return raw;
  if (endpoint.kind === 'r1c1') {
    const syntax = r1c1.exec(raw);
    const axis = (prefix: string, coordinate: number, origin: number, absolute: boolean) =>
      absolute
        ? `${prefix}${coordinate + 1}`
        : coordinate === origin
          ? prefix
          : `${prefix}[${coordinate - origin}]`;
    return (
      axis(syntax?.[1] ?? 'R', row, options.row, endpoint.absoluteRow) +
      axis(syntax?.[3] ?? 'C', col, options.col, endpoint.absoluteCol)
    );
  }
  const column = `${endpoint.absoluteCol ? '$' : ''}${intToColumnName(col)}`;
  const label = `${endpoint.absoluteRow ? '$' : ''}${row + 1}`;
  return range.rowCount === 0 ? column : range.colCount === 0 ? label : column + label;
}

export function renderFormulaReferences<A>(
  binding: BoundFormula<A>,
  options: RenderFormulaOptions<A>,
): string {
  const edits: Array<{ start: number; end: number; value: string }> = [];
  const deleted: Array<{ start: number; end: number }> = [];
  for (const reference of binding.references) {
    const range = options.resolveRange(reference.anchor);
    if (!range || !validRange(range)) {
      deleted.push(reference);
      edits.push({
        start: reference.start,
        end: reference.spill ? reference.end + 1 : reference.end,
        value: '#REF!',
      });
      continue;
    }
    for (const endpoint of reference.endpoints) {
      const raw = binding.source.slice(endpoint.start, endpoint.end);
      const value = renderEndpoint(raw, endpoint, range, options);
      if (value !== raw) edits.push({ start: endpoint.start, end: endpoint.end, value });
    }
  }
  const qualifiers =
    binding.qualifiers ?? binding.references.flatMap((reference) => reference.qualifiers);
  for (const qualifier of qualifiers) {
    if (deleted.some((range) => qualifier.start >= range.start && qualifier.end <= range.end))
      continue;
    const name = options.getSheetName?.(qualifier.sheetId);
    if (name === undefined || name === qualifier.name) continue;
    const value = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
    edits.push({ start: qualifier.start, end: qualifier.end, value });
  }
  let result = binding.source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.value + result.slice(edit.end);
  }
  return result;
}

/**
 * Moves the relative references of a formula by the given offset, as when copying it to
 * another cell. Absolute parts (`$A$1`) and whole-row/column anchors keep their axis.
 */
export function shiftFormulaReferences(
  formula: string,
  offset: { row: number; col: number },
  options: Pick<BindFormulaOptions<IRange>, 'sheetId' | 'row' | 'col' | 'resolveSheet'>,
): string {
  if (!offset.row && !offset.col) return formula;
  const binding = bindFormulaReferences(formula, {
    ...options,
    bindRange: (range) => ({ ...range }),
  });
  const shifted = new Map<IRange, IRange>();
  for (const reference of binding.references) {
    const { range, endpoints } = reference;
    const first = endpoints[0];
    const last = endpoints[endpoints.length - 1];
    let row = range.row;
    let endRow = range.row + Math.max(1, range.rowCount) - 1;
    let col = range.col;
    let endCol = range.col + Math.max(1, range.colCount) - 1;
    if (range.rowCount > 0) {
      if (!first.absoluteRow) row += offset.row;
      if (!last.absoluteRow) endRow += offset.row;
    }
    if (range.colCount > 0) {
      if (!first.absoluteCol) col += offset.col;
      if (!last.absoluteCol) endCol += offset.col;
    }
    shifted.set(reference.anchor, {
      sheetId: range.sheetId,
      row,
      col,
      rowCount: range.rowCount > 0 ? endRow - row + 1 : 0,
      colCount: range.colCount > 0 ? endCol - col + 1 : 0,
    });
  }
  return renderFormulaReferences(binding, {
    row: options.row + offset.row,
    col: options.col + offset.col,
    resolveRange: (anchor) => shifted.get(anchor) ?? anchor,
  });
}
