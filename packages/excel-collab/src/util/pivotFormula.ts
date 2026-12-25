import type { ResultType } from '../types';
import { parseNumber } from './util';

/**
 * Evaluates a pivot calculated-field formula such as `Sales*Qty` or `('Sales'-'Cost')/2`.
 *
 * The grammar is deliberately small — numbers, field names (bare or `'quoted'`), `+ - * /`,
 * unary minus and parentheses — because a calculated field is an Excel item formula over the
 * source columns, not a cell formula: it may not call functions or reference cells.
 */

/** Why a formula produced no number, so callers can explain it in the UI or skip the row. */
export type PivotFormulaResult =
  | { ok: true; value: number }
  | { ok: false; reason: 'syntax' | 'unknown-field' | 'non-numeric' | 'divide-by-zero' };

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '(' | ')' };

const OPERATORS = new Set(['+', '-', '*', '/', '(', ')']);

function tokenize(formula: string): Token[] | undefined {
  const tokens: Token[] = [];
  let index = 0;
  while (index < formula.length) {
    const char = formula[index];
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (OPERATORS.has(char)) {
      tokens.push({ kind: 'op', value: char as '+' | '-' | '*' | '/' | '(' | ')' });
      index++;
      continue;
    }
    if (char === "'") {
      const end = formula.indexOf("'", index + 1);
      if (end < 0) return undefined;
      tokens.push({ kind: 'name', value: formula.slice(index + 1, end) });
      index = end + 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^\d*\.?\d+(?:[eE][+-]?\d+)?/.exec(formula.slice(index));
      if (!match) return undefined;
      tokens.push({ kind: 'number', value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    const name = /^[A-Za-z_\\\u00c0-\uffff][\w\\\u00c0-\uffff]*/.exec(formula.slice(index));
    if (name) {
      tokens.push({ kind: 'name', value: name[0] });
      index += name[0].length;
      continue;
    }
    return undefined;
  }
  return tokens;
}

/** Replaces every field name in a formula with its column value, so the caller can validate it. */
export function pivotFormulaFields(formula: string): string[] {
  const tokens = tokenize(formula);
  if (!tokens) return [];
  return tokens.flatMap((token) => (token.kind === 'name' ? [token.value] : []));
}

/**
 * Parses and evaluates a formula against one source row. Blank cells count as 0 (Excel does the
 * same for calculated fields), while text cells make the row non-numeric and therefore skipped.
 */
export function evaluatePivotFormula(
  formula: string,
  resolve: (name: string) => ResultType | undefined,
): PivotFormulaResult {
  const tokens = tokenize(formula);
  if (!tokens || tokens.length === 0) return { ok: false, reason: 'syntax' };
  let position = 0;
  let failure: PivotFormulaResult | undefined;

  const peek = () => tokens[position];
  const valueOfName = (name: string): number | undefined => {
    const raw = resolve(name);
    // The resolver only returns `undefined` for a name the source does not have.
    if (raw === undefined || raw === null) {
      if (!failure) failure = { ok: false, reason: 'unknown-field' };
      return undefined;
    }
    if (raw === '') return 0;
    const [isNumber, value] = parseNumber(raw);
    return isNumber && Number.isFinite(value) ? value : undefined;
  };

  // Recursive descent: expression → term → unary → primary.
  const primary = (): number | undefined => {
    const token = peek();
    if (!token) return undefined;
    if (token.kind === 'number') {
      position++;
      return token.value;
    }
    if (token.kind === 'name') {
      position++;
      const value = valueOfName(token.value);
      if (value === undefined && !failure) failure = { ok: false, reason: 'non-numeric' };
      return value;
    }
    if (token.kind === 'op' && token.value === '(') {
      position++;
      const value = expression();
      const closing = peek();
      if (!closing || closing.kind !== 'op' || closing.value !== ')') return undefined;
      position++;
      return value;
    }
    return undefined;
  };

  const unary = (): number | undefined => {
    const token = peek();
    if (token && token.kind === 'op' && (token.value === '-' || token.value === '+')) {
      position++;
      const value = unary();
      if (value === undefined) return undefined;
      return token.value === '-' ? -value : value;
    }
    return primary();
  };

  const term = (): number | undefined => {
    let value = unary();
    for (;;) {
      const token = peek();
      if (!token || token.kind !== 'op' || (token.value !== '*' && token.value !== '/'))
        return value;
      position++;
      const right = unary();
      if (value === undefined || right === undefined) return undefined;
      if (token.value === '*') {
        value *= right;
      } else {
        if (right === 0) {
          failure = { ok: false, reason: 'divide-by-zero' };
          return undefined;
        }
        value /= right;
      }
    }
  };

  function expression(): number | undefined {
    let value = term();
    for (;;) {
      const token = peek();
      if (!token || token.kind !== 'op' || (token.value !== '+' && token.value !== '-'))
        return value;
      position++;
      const right = term();
      if (value === undefined || right === undefined) return undefined;
      value = token.value === '+' ? value + right : value - right;
    }
  }

  const value = expression();
  if (position !== tokens.length) return { ok: false, reason: 'syntax' };
  if (value === undefined || !Number.isFinite(value)) {
    return failure ?? { ok: false, reason: 'syntax' };
  }
  return { ok: true, value };
}
