import { describe, expect, it } from 'vitest';
import { buildPivotTable } from '../pivot';
import type { PivotInput } from '../pivot';

describe('util/pivot — buildPivotTable', () => {
  const baseInput = (overrides: Partial<PivotInput> = {}): PivotInput => ({
    rows: [
      ['Region', 'Month', 'Sales', 'Units'],
      ['East', 'Jan', 100, 2],
      ['East', 'Feb', 150, 3],
      ['West', 'Jan', 120, 4],
      ['West', 'Feb', 90, 1],
      ['East', 'Jan', 80, 2],
    ],
    headers: ['Region', 'Month', 'Sales', 'Units'],
    headerRow: true,
    rowFields: [],
    colFields: [],
    valueFields: [],
    ...overrides,
  });

  it('returns empty matrix on empty source', () => {
    const out = buildPivotTable({
      ...baseInput(),
      rows: [],
    });
    expect(out.matrix).toEqual([]);
  });

  it('single row-field + sum value → grouped rows', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        valueFields: [{ col: 2, agg: 'sum', name: 'Total Sales' }],
      }),
    );
    // header row + 2 body rows
    expect(out.matrix.length).toBe(3);
    // 1 label col + 1 data col
    expect(out.matrix[0].length).toBe(2);
    // Row header label
    expect(out.matrix[0][0]).toBe('Region');
    expect(out.matrix[0][1]).toBe('Total Sales');
    // East = 100+150+80 = 330
    expect(out.matrix[1]).toEqual(['East', 330]);
    // West = 120+90 = 210
    expect(out.matrix[2]).toEqual(['West', 210]);
  });

  it('row + column fields produce cross-tab', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        colFields: [{ col: 1 }],
        valueFields: [{ col: 2, agg: 'sum' }],
      }),
    );
    // header row + 2 body rows
    expect(out.matrix.length).toBe(3);
    // 1 label col + 2 month cols
    expect(out.matrix[0].length).toBe(3);
    // Jan, Feb in header
    const header = out.matrix[0];
    expect(header.slice(1).sort()).toEqual(['Feb', 'Jan']);
    // East row: Jan=100+80=180, Feb=150
    const eastRow = out.matrix.find((r) => r[0] === 'East')!;
    const janCol = header.indexOf('Jan');
    const febCol = header.indexOf('Feb');
    expect(eastRow[janCol]).toBe(180);
    expect(eastRow[febCol]).toBe(150);
    // West row: Jan=120, Feb=90
    const westRow = out.matrix.find((r) => r[0] === 'West')!;
    expect(westRow[janCol]).toBe(120);
    expect(westRow[febCol]).toBe(90);
  });

  it('count aggregate counts non-blank cells per group', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        valueFields: [{ col: 2, agg: 'count' }],
      }),
    );
    // East has 3 rows, West has 2 rows
    expect(out.matrix[1][1]).toBe(3);
    expect(out.matrix[2][1]).toBe(2);
  });

  it('average computes mean of numeric values', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        valueFields: [{ col: 2, agg: 'average' }],
      }),
    );
    // East avg = (100+150+80)/3 = 110
    expect(out.matrix[1][1]).toBeCloseTo(110);
    // West avg = (120+90)/2 = 105
    expect(out.matrix[2][1]).toBeCloseTo(105);
  });

  it('min / max aggregates', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        valueFields: [
          { col: 2, agg: 'min', name: 'Min' },
          { col: 2, agg: 'max', name: 'Max' },
        ],
      }),
    );
    // 1 label + 2 value cols
    expect(out.matrix[0].length).toBe(3);
    // East: min=80, max=150
    expect(out.matrix[1]).toEqual(['East', 80, 150]);
  });

  it('multiple value fields on same group', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        colFields: [{ col: 1 }],
        valueFields: [
          { col: 2, agg: 'sum', name: 'Sales' },
          { col: 3, agg: 'sum', name: 'Units' },
        ],
      }),
    );
    // 1 label + (2 months × 2 values) = 5 cols
    expect(out.matrix[0].length).toBe(5);
  });

  it('filterFields filters source rows', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        valueFields: [{ col: 2, agg: 'sum' }],
        filterFields: [{ col: 1, op: '=', value: 'Jan' }],
      }),
    );
    // Only Jan rows: East=100+80=180, West=120
    expect(out.matrix[1]).toEqual(['East', 180]);
    expect(out.matrix[2]).toEqual(['West', 120]);
  });

  it('showGrandTotals adds a bottom row with totals per col group', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }],
        colFields: [{ col: 1 }],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: true,
      }),
    );
    // header + 2 data + 1 grand total row
    expect(out.matrix.length).toBe(4);
    const last = out.matrix[out.matrix.length - 1];
    expect(last[0]).toBe('Grand Total');
  });

  it('multi-level row fields produce nested keys', () => {
    const out = buildPivotTable(
      baseInput({
        rowFields: [{ col: 0 }, { col: 1 }],
        valueFields: [{ col: 2, agg: 'sum' }],
      }),
    );
    // Each Region+Month combo → single row
    // Expect 4 body rows (East-Jan, East-Feb, West-Jan, West-Feb)
    expect(out.matrix.length - 1).toBe(4);
  });

  it('numOf gracefully handles non-numeric strings', () => {
    const mixed = [
      ['Cat', 'Val'],
      ['A', 10],
      ['A', 'xx'],
      ['A', 20],
    ];
    const out = buildPivotTable({
      rows: mixed,
      headers: ['Cat', 'Val'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
    });
    // 'xx' skipped → sum = 30
    expect(out.matrix[1][1]).toBe(30);
  });
});
