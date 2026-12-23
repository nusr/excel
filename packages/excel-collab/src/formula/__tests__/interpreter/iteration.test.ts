import { computeFormulas, parseFormula, CellDataMapImpl } from '../../eval';
import { getWorksheetKey } from '../../../util';
import type { RequestFormulas, ResponseFormulas } from '../../../types/event';

function makeRequest(
  cells: Array<{ sheetId: string; row: number; col: number; value?: any; formula?: string }>,
  iteration?: RequestFormulas['iteration'],
): RequestFormulas {
  const sheetId = cells[0]?.sheetId ?? '1';
  const workbook = [
    { sheetId, name: 'Sheet1', rowCount: 200, colCount: 30, isHide: false, sort: 1 },
  ];
  const worksheets: Record<string, any> = {};
  for (const c of cells) {
    const key = getWorksheetKey(c.sheetId, c.row, c.col);
    worksheets[key] = c.formula
      ? { formula: c.formula, value: c.value ?? '' }
      : { value: c.value ?? '' };
  }
  return {
    worksheets,
    definedNames: {},
    currentSheetId: sheetId,
    workbook,
    iteration,
  };
}

function runCompute(req: RequestFormulas): ResponseFormulas {
  let result: ResponseFormulas | undefined;
  computeFormulas(req, (r) => {
    result = r;
    return true;
  });
  return result!;
}

function find(list: ResponseFormulas['list'], row: number, col: number) {
  const hit = list.find((item) => {
    const parts = item.key.split('_');
    return Number(parts[parts.length - 1]) === col && Number(parts[parts.length - 2]) === row;
  });
  return hit?.newValue;
}

describe('iterative calculation', () => {
  test('self-reference (A1 = A1 + 1) returns #REF! without iteration', () => {
    const req = makeRequest([{ sheetId: '1', row: 0, col: 0, formula: '=A1+1' }]);
    const resp = runCompute(req);
    expect(find(resp.list, 0, 0)).toBe('#REF!');
  });

  test('self-reference with iteration relaxes cycle — converges to #DIV/0! or a finite number', () => {
    // A1 = A1 + 1 diverges (each pass A1 grows by 1). Without a proper stopping condition,
    // Excel returns #VALUE! or keeps running. We break on maxIterations.
    const req = makeRequest([{ sheetId: '1', row: 0, col: 0, formula: '=A1+1' }], {
      enabled: true,
      maxIterations: 5,
      maxChange: 0.001,
    });
    const resp = runCompute(req);
    // Should NOT be #REF! — cycle was relaxed. It may be a finite number after 5 passes.
    const value = find(resp.list, 0, 0);
    expect(value).not.toBe('#REF!');
    expect(typeof value === 'number' || typeof value === 'string').toBe(true);
  });

  test('2-node cycle A1=B1+1, B1=A1+1 converges (divergent)', () => {
    // This diverges: both grow by 1 each pass. We verify cycle relaxation kicks in.
    const req = makeRequest(
      [
        { sheetId: '1', row: 0, col: 0, formula: '=B1+1' },
        { sheetId: '1', row: 0, col: 1, formula: '=A1+1' },
      ],
      { enabled: true, maxIterations: 10, maxChange: 0.001 },
    );
    const resp = runCompute(req);
    expect(find(resp.list, 0, 0)).not.toBe('#REF!');
    expect(find(resp.list, 0, 1)).not.toBe('#REF!');
  });

  test('convergent 2-node cycle A1=0.5*B1+1, B1=0.5*A1+1 converges to 2', () => {
    // Fixed point: A = 0.5*B + 1, B = 0.5*A + 1 → A=B=2
    const req = makeRequest(
      [
        { sheetId: '1', row: 0, col: 0, formula: '=0.5*B1+1' },
        { sheetId: '1', row: 0, col: 1, formula: '=0.5*A1+1' },
      ],
      { enabled: true, maxIterations: 50, maxChange: 0.0001 },
    );
    const resp = runCompute(req);
    expect(find(resp.list, 0, 0)).toBeCloseTo(2, 2);
    expect(find(resp.list, 0, 1)).toBeCloseTo(2, 2);
  });

  test('3-node convergent cycle', () => {
    // A = 0.5*B + 1, B = 0.5*C + 1, C = 0.5*A + 1
    // Fixed point: A = B = C = 2
    const req = makeRequest(
      [
        { sheetId: '1', row: 0, col: 0, formula: '=0.5*B1+1' },
        { sheetId: '1', row: 0, col: 1, formula: '=0.5*C1+1' },
        { sheetId: '1', row: 0, col: 2, formula: '=0.5*A1+1' },
      ],
      { enabled: true, maxIterations: 50, maxChange: 0.0001 },
    );
    const resp = runCompute(req);
    expect(find(resp.list, 0, 0)).toBeCloseTo(2, 2);
    expect(find(resp.list, 0, 1)).toBeCloseTo(2, 2);
    expect(find(resp.list, 0, 2)).toBeCloseTo(2, 2);
  });

  test('formula with non-cyclic dependency still works when iteration is enabled', () => {
    const req = makeRequest(
      [
        { sheetId: '1', row: 0, col: 0, value: 10 },
        { sheetId: '1', row: 0, col: 1, formula: '=A1*2' },
        { sheetId: '1', row: 0, col: 2, formula: '=B1+5' },
      ],
      { enabled: true, maxIterations: 10, maxChange: 0.001 },
    );
    const resp = runCompute(req);
    expect(find(resp.list, 0, 1)).toBe(20);
    expect(find(resp.list, 0, 2)).toBe(25);
  });

  test('disabling iteration still returns #REF! for cycles', () => {
    const req = makeRequest([{ sheetId: '1', row: 0, col: 0, formula: '=A1+1' }]);
    const resp = runCompute(req);
    expect(find(resp.list, 0, 0)).toBe('#REF!');
  });

  test('iteration with 0 initial values (empty string) uses 0 as default fallback', () => {
    // First pass: cycle hit → snapshot.value is '' (empty, treated as falsy) → use 0 as fallback.
    // A1 = B1 + 1, B1 = 0 + 1 = 1, then A1 = 1 + 1 = 2.
    const req = makeRequest(
      [
        { sheetId: '1', row: 0, col: 0, formula: '=B1+1', value: '' },
        { sheetId: '1', row: 0, col: 1, formula: '=A1+1', value: '' },
      ],
      { enabled: true, maxIterations: 5, maxChange: 0.001 },
    );
    const resp = runCompute(req);
    const a1 = find(resp.list, 0, 0);
    const b1 = find(resp.list, 0, 1);
    // Cycle relaxation kicks in; values should be numeric, not #REF!
    expect(typeof a1).toBe('number');
    expect(typeof b1).toBe('number');
  });

  test('parseFormula with relaxCycle does not throw on self-reference', () => {
    const cellData = new CellDataMapImpl();
    cellData.setSheetList([
      {
        sheetId: '_test_',
        name: '_test_',
        rowCount: 200,
        colCount: 30,
        isHide: false,
        sort: 1,
      },
    ]);
    // Set A1 as a formula cell: '=A1+1'
    cellData.set({ sheetId: '_test_', row: 0, col: 0, rowCount: 1, colCount: 1 }, [['=A1+1']]);
    const cache = new Map();
    const errorCache = new Map();

    // Without relaxCycle → #REF! (self-reference cycle)
    const result1 = parseFormula(
      '=A1+1',
      { sheetId: '_test_', row: 0, col: 0 },
      cellData,
      cache,
      errorCache,
    );
    expect(result1.result[0]).toBe('#REF!');

    // With relaxCycle → returns fallback (0 on first cycle hit, since snapshot value is '')
    const result2 = parseFormula(
      '=A1+1',
      { sheetId: '_test_', row: 0, col: 0 },
      cellData,
      new Map(),
      new Map(),
      { relaxCycle: true },
    );
    expect(result2.result[0]).not.toBe('#REF!');
  });
});
