import { describe, expect, it } from 'vitest';
import type { ResultType } from '../../types';
import { evaluatePivotFormula, pivotFormulaFields } from '../pivotFormula';

function row(values: Record<string, ResultType>) {
  return (name: string) => values[name] ?? values[name.toLowerCase()];
}

describe('util/pivotFormula — evaluatePivotFormula', () => {
  it('multiplies bare field names', () => {
    const result = evaluatePivotFormula('Sales*Qty', row({ Sales: 10, Qty: 3 }));
    expect(result).toEqual({ ok: true, value: 30 });
  });

  it('accepts quoted field names with spaces', () => {
    const result = evaluatePivotFormula("'Unit Price'*Qty", row({ 'Unit Price': 2.5, Qty: 4 }));
    expect(result).toEqual({ ok: true, value: 10 });
  });

  it('honours operator precedence and parentheses', () => {
    const values = row({ A: 2, B: 3, C: 4 });
    expect(evaluatePivotFormula('A+B*C', values)).toEqual({ ok: true, value: 14 });
    expect(evaluatePivotFormula('(A+B)*C', values)).toEqual({ ok: true, value: 20 });
    expect(evaluatePivotFormula('A-B-C', values)).toEqual({ ok: true, value: -5 });
  });

  it('supports unary minus and decimals', () => {
    const values = row({ A: 2 });
    expect(evaluatePivotFormula('-A*1.5', values)).toEqual({ ok: true, value: -3 });
    expect(evaluatePivotFormula('+2.5 + 0.5', values)).toEqual({ ok: true, value: 3 });
  });

  it('treats blank cells as zero', () => {
    const result = evaluatePivotFormula('A+B', row({ A: 5, B: '' }));
    expect(result).toEqual({ ok: true, value: 5 });
  });

  it('reports text cells as non-numeric', () => {
    expect(evaluatePivotFormula('A*2', row({ A: 'n/a' }))).toEqual({
      ok: false,
      reason: 'non-numeric',
    });
  });

  it('reports an unknown field', () => {
    expect(evaluatePivotFormula('Missing*2', row({ A: 1 }))).toEqual({
      ok: false,
      reason: 'unknown-field',
    });
  });

  it('reports division by zero', () => {
    expect(evaluatePivotFormula('A/0', row({ A: 1 }))).toEqual({
      ok: false,
      reason: 'divide-by-zero',
    });
  });

  it('rejects malformed formulas', () => {
    expect(evaluatePivotFormula('A+', row({ A: 1 }))).toEqual({ ok: false, reason: 'syntax' });
    expect(evaluatePivotFormula('A B', row({ A: 1 }))).toEqual({ ok: false, reason: 'syntax' });
    expect(evaluatePivotFormula('(A', row({ A: 1 }))).toEqual({ ok: false, reason: 'syntax' });
    expect(evaluatePivotFormula('', row({ A: 1 }))).toEqual({ ok: false, reason: 'syntax' });
  });

  it('lists the referenced fields', () => {
    expect(pivotFormulaFields("'Unit Price'*Qty + 2")).toEqual(['Unit Price', 'Qty']);
    // Best effort: a malformed tail still lists the names it could read.
    expect(pivotFormulaFields('broken +')).toEqual(['broken']);
  });
});
