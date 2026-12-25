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

describe('util/pivot — sortBy', () => {
  const input = (overrides: Partial<PivotInput> = {}): PivotInput => ({
    rows: [
      ['Region', 'Sales'],
      ['East', 100],
      ['North', 200],
      ['West', 300],
      ['East', 50],
    ],
    headers: ['Region', 'Sales'],
    headerRow: true,
    rowFields: [{ col: 0 }],
    valueFields: [{ col: 1, agg: 'sum' }],
    ...overrides,
  });

  it('ascending sorts row groups by the value total', () => {
    const out = buildPivotTable({ ...input(), sortBy: { field: 0, order: 'asc' } });
    expect(out.matrix.slice(1)).toEqual([
      ['East', 150],
      ['North', 200],
      ['West', 300],
    ]);
  });

  it('descending reverses the order', () => {
    const out = buildPivotTable({ ...input(), sortBy: { field: 0, order: 'desc' } });
    expect(out.matrix.slice(1).map((row) => row[0])).toEqual(['West', 'North', 'East']);
  });

  it('sorts on the aggregate of the chosen value field', () => {
    const rows = [
      ['Region', 'Sales'],
      ['A', 10],
      ['A', 10],
      ['B', 15],
    ];
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'average' }],
      sortBy: { field: 0, order: 'desc' },
    });
    // B averages 15, A averages 10 → descending puts B first even though A sums higher.
    expect(out.matrix.slice(1)).toEqual([
      ['B', 15],
      ['A', 10],
    ]);
  });

  it('keeps groups without numbers at the end in both directions', () => {
    const rows = [
      ['Region', 'Sales'],
      ['A', 10],
      ['B', 'n/a'],
      ['C', 20],
    ];
    const asc = buildPivotTable({
      rows,
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      sortBy: { field: 0, order: 'asc' },
    });
    const desc = buildPivotTable({
      rows,
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      sortBy: { field: 0, order: 'desc' },
    });
    expect(asc.matrix.slice(1).map((row) => row[0])).toEqual(['A', 'C', 'B']);
    expect(desc.matrix.slice(1).map((row) => row[0])).toEqual(['C', 'A', 'B']);
  });

  it('ignores an out-of-range value field index', () => {
    const out = buildPivotTable({ ...input(), sortBy: { field: 5, order: 'asc' } });
    expect(out.matrix.slice(1).map((row) => row[0])).toEqual(['East', 'North', 'West']);
  });

  it('sorts only the row groups, so column labels and totals stay put', () => {
    const rows = [
      ['Region', 'Month', 'Sales'],
      ['East', 'Jan', 10],
      ['West', 'Jan', 30],
      ['East', 'Feb', 5],
    ];
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Month', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      colFields: [{ col: 1 }],
      valueFields: [{ col: 2, agg: 'sum' }],
      showGrandTotals: true,
      sortBy: { field: 0, order: 'desc' },
    });
    // 30 > 15, so West comes first; the grand total row stays last.
    expect(out.matrix[0]).toEqual(['Region', 'Jan', 'Feb']);
    expect(out.matrix[1]).toEqual(['West', 30, '']);
    expect(out.matrix[2]).toEqual(['East', 10, 5]);
    expect(out.matrix.at(-1)?.[0]).toBe('Grand Total');
  });
});

describe('util/pivot — layout', () => {
  const rows = [
    ['Region', 'Product', 'Sales'],
    ['East', 'Apple', 10],
    ['East', 'Pear', 20],
    ['West', 'Apple', 30],
  ];
  const input = (layout: 'tabular' | 'outline' | 'compact'): PivotInput => ({
    rows,
    headers: ['Region', 'Product', 'Sales'],
    headerRow: true,
    rowFields: [{ col: 0 }, { col: 1 }],
    valueFields: [{ col: 2, agg: 'sum' }],
    layout,
  });

  it('tabular repeats every label (the default)', () => {
    const out = buildPivotTable({
      ...input('tabular'),
      layout: undefined,
    });
    expect(out.headerColCount).toBe(2);
    expect(out.matrix.slice(1)).toEqual([
      ['East', 'Apple', 10],
      ['East', 'Pear', 20],
      ['West', 'Apple', 30],
    ]);
  });

  it('outline prints a label only on the first row of its group', () => {
    const out = buildPivotTable(input('outline'));
    expect(out.headerColCount).toBe(2);
    expect(out.matrix[0]).toEqual(['Region', 'Product', 'Sales']);
    expect(out.matrix.slice(1)).toEqual([
      ['East', 'Apple', 10],
      ['', 'Pear', 20],
      ['West', 'Apple', 30],
    ]);
  });

  it('compact uses one indented label column', () => {
    const out = buildPivotTable(input('compact'));
    expect(out.headerColCount).toBe(1);
    expect(out.headerRowCount).toBe(1);
    expect(out.matrix[0]).toEqual(['Region', 'Sales']);
    // The deepest label sits in one column without leading spaces; the indentation is carried
    // as a cell `indent` level instead. Each ancestor group gets a subtotal row.
    expect(out.matrix.slice(1)).toEqual([
      ['Apple', 10],
      ['Pear', 20],
      ['East Total', 30],
      ['Apple', 30],
      ['West Total', 30],
    ]);
    expect(out.indents).toEqual([
      { row: 1, col: 0, indent: 1 },
      { row: 2, col: 0, indent: 1 },
      { row: 3, col: 0, indent: 0 },
      { row: 4, col: 0, indent: 1 },
      { row: 5, col: 0, indent: 0 },
    ]);
  });

  it('compact keeps a single row field flush left', () => {
    const out = buildPivotTable({
      rows: [
        ['Region', 'Sales'],
        ['East', 10],
        ['West', 30],
      ],
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      layout: 'compact',
    });
    expect(out.matrix[0]).toEqual(['Region', 'Sales']);
    expect(out.matrix.slice(1)).toEqual([
      ['East', 10],
      ['West', 30],
    ]);
  });

  it('compact keeps the grand total row in the label column', () => {
    const out = buildPivotTable({ ...input('compact'), showGrandTotals: true });
    expect(out.matrix.at(-1)).toEqual(['Grand Total', 60]);
  });

  it('sorts whole groups, so outline labels stay on the group head row', () => {
    const out = buildPivotTable({
      rows: [
        ['Region', 'Product', 'Sales'],
        ['East', 'Apple', 10],
        ['East', 'Pear', 20],
        ['West', 'Apple', 300],
      ],
      headers: ['Region', 'Product', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }, { col: 1 }],
      valueFields: [{ col: 2, agg: 'sum' }],
      layout: 'outline',
      sortBy: { field: 0, order: 'desc' },
    });
    expect(out.matrix.slice(1).map((row) => [row[0], row[1]])).toEqual([
      ['West', 'Apple'],
      ['East', 'Apple'],
      ['', 'Pear'],
    ]);
  });
});

describe('util/pivot — label sort', () => {
  const rows = [
    ['Region', 'Product', 'Sales'],
    ['West', 'Apple', 10],
    ['East', 'Apple', 20],
    ['West', 'Pear', 30],
    ['East', 'Pear', 40],
  ];
  const input = (overrides: Partial<PivotInput> = {}): PivotInput => ({
    rows,
    headers: ['Region', 'Product', 'Sales'],
    headerRow: true,
    rowFields: [{ col: 0 }, { col: 1 }],
    valueFields: [{ col: 2, agg: 'sum' }],
    ...overrides,
  });

  it('ascending orders the outermost groups by label', () => {
    const out = buildPivotTable(input({ sortBy: { field: 0, order: 'asc', by: 'label' } }));
    expect(out.matrix.slice(1).map((row) => [row[0], row[1]])).toEqual([
      ['East', 'Apple'],
      ['East', 'Pear'],
      ['West', 'Apple'],
      ['West', 'Pear'],
    ]);
  });

  it('descending reverses it and keeps rows inside a group in place', () => {
    const out = buildPivotTable(input({ sortBy: { field: 0, order: 'desc', by: 'label' } }));
    expect(out.matrix.slice(1).map((row) => [row[0], row[1]])).toEqual([
      ['West', 'Apple'],
      ['West', 'Pear'],
      ['East', 'Apple'],
      ['East', 'Pear'],
    ]);
  });

  it('a label sort ignores the value totals', () => {
    // West totals 40, East 60; ascending by label still puts East first.
    const out = buildPivotTable(input({ sortBy: { field: 0, order: 'asc', by: 'label' } }));
    expect(out.matrix[1][0]).toBe('East');
  });

  it('sorts every level when the field is not the first one', () => {
    const out = buildPivotTable(
      input({
        rowFields: [{ col: 1 }, { col: 0 }],
        sortBy: { field: 1, order: 'asc', by: 'label' },
      }),
    );
    // Levels are Product then Region, so the groups are Products in label order.
    expect(out.matrix.slice(1).map((row) => [row[0], row[1]])).toEqual([
      ['Apple', 'East'],
      ['Apple', 'West'],
      ['Pear', 'East'],
      ['Pear', 'West'],
    ]);
  });

  it('keeps blank labels last in both directions', () => {
    const mixed = [
      ['Region', 'Sales'],
      ['B', 1],
      ['', 2],
      ['A', 3],
    ];
    const asc = buildPivotTable({
      rows: mixed,
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      sortBy: { field: 0, order: 'asc', by: 'label' },
    });
    const desc = buildPivotTable({
      rows: mixed,
      headers: ['Region', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      sortBy: { field: 0, order: 'desc', by: 'label' },
    });
    expect(asc.matrix.slice(1).map((row) => row[0])).toEqual(['A', 'B', '']);
    expect(desc.matrix.slice(1).map((row) => row[0])).toEqual(['B', 'A', '']);
  });
});

describe('util/pivot — calculated fields', () => {
  const rows = [
    ['Region', 'Sales', 'Qty'],
    ['East', 10, 2],
    ['East', 20, 3],
    ['West', 5, 4],
  ];

  it('aggregates a calculated field as a value field', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Sales', 'Qty'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 3, agg: 'sum' }],
      calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
    });
    // The virtual column sits right after the three real ones (index 3).
    expect(out.matrix[0]).toEqual(['Region', 'Amount']);
    expect(out.matrix.slice(1)).toEqual([
      ['East', 80],
      ['West', 20],
    ]);
  });

  it('mixes real and calculated value fields', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Sales', 'Qty'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [
        { col: 1, agg: 'sum' },
        { col: 3, agg: 'average' },
      ],
      calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
    });
    // East: Sales 30, Amount average (20+60)/2 = 40
    expect(out.matrix[1]).toEqual(['East', 30, 40]);
  });

  it('uses the calculated field as a row field', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Sales', 'Qty'],
      headerRow: true,
      rowFields: [{ col: 3 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
    });
    // East rows give 20 and 60, West gives 20, so the labels are 20 and 60.
    expect(out.matrix.slice(1).map((row) => row[0])).toEqual(['20', '60']);
  });

  it('skips rows whose formula cannot be evaluated', () => {
    const out = buildPivotTable({
      rows: [
        ['Region', 'Sales', 'Qty'],
        ['East', 10, 2],
        ['East', 'n/a', 3],
      ],
      headers: ['Region', 'Sales', 'Qty'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 3, agg: 'sum' }],
      calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
    });
    // Only the numeric row contributes.
    expect(out.matrix[1]).toEqual(['East', 20]);
  });

  it('accepts quoted names and later calculated fields', () => {
    const out = buildPivotTable({
      rows: [
        ['Unit Price', 'Qty'],
        [2, 3],
        [4, 5],
      ],
      headers: ['Unit Price', 'Qty'],
      headerRow: true,
      rowFields: [],
      valueFields: [{ col: 3, agg: 'sum' }],
      calculatedFields: [
        { name: 'Total', formula: "'Unit Price'*Qty" },
        { name: 'Double', formula: 'Total*2' },
      ],
    });
    expect(out.matrix[0]).toEqual(['Double']);
    expect(out.matrix[1]).toEqual([52]);
  });

  it('keeps the header labels of the real columns when a calculated field is added', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Sales', 'Qty'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 1, agg: 'sum' }],
      calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
    });
    expect(out.matrix[0][0]).toBe('Region');
  });
});

describe('util/pivot — field grouping', () => {
  // 2024-01-15, 2024-04-02, 2024-12-31, 2025-01-01 as Excel serials.
  const ser = { jan: 45306, apr: 45384, dec: 45657, nextJan: 45658 };
  const rows = [
    ['Region', 'Date', 'Sales'],
    ['East', ser.apr, 10],
    ['West', ser.jan, 20],
    ['East', ser.jan, 30],
    ['West', ser.nextJan, 40],
  ];

  it('buckets a date row field by month in chronological order', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Date', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 1, grouping: { type: 'date', unit: 'month' } }],
      valueFields: [{ col: 2, agg: 'sum' }],
    });
    expect(out.matrix.slice(1)).toEqual([
      ['2024-01', 50],
      ['2024-04', 10],
      ['2025-01', 40],
    ]);
  });

  it('buckets a date row field by quarter', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Date', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 1, grouping: { type: 'date', unit: 'quarter' } }],
      valueFields: [{ col: 2, agg: 'sum' }],
    });
    expect(out.matrix.slice(1)).toEqual([
      ['2024-Q1', 50],
      ['2024-Q2', 10],
      ['2025-Q1', 40],
    ]);
  });

  it('buckets a number row field into intervals', () => {
    const out = buildPivotTable({
      rows: [['Amount'], [5], [120], [250], [80]],
      headers: ['Amount'],
      headerRow: true,
      rowFields: [{ col: 0, grouping: { type: 'number', size: 100 } }],
      valueFields: [{ col: 0, agg: 'count' }],
    });
    expect(out.matrix.slice(1)).toEqual([
      ['0-99', 2],
      ['100-199', 1],
      ['200-299', 1],
    ]);
  });

  it('groups a column field by year', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Region', 'Date', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      colFields: [{ col: 1, grouping: { type: 'date', unit: 'year' } }],
      valueFields: [{ col: 2, agg: 'sum' }],
    });
    expect(out.matrix[0]).toEqual(['Region', '2024', '2025']);
    // East only sells in 2024; West sells 20 in 2024 and 40 in 2025.
    expect(out.matrix[1]).toEqual(['East', 40, '']);
    expect(out.matrix[2]).toEqual(['West', 20, 40]);
  });

  it('places cells that cannot be bucketed in their own group at the end', () => {
    const out = buildPivotTable({
      rows: [
        ['Date', 'Sales'],
        [ser.jan, 5],
        ['', 7],
      ],
      headers: ['Date', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0, grouping: { type: 'date', unit: 'month' } }],
      valueFields: [{ col: 1, agg: 'sum' }],
    });
    expect(out.matrix.slice(1)).toEqual([
      ['2024-01', 5],
      ['', 7],
    ]);
  });
});

describe('util/pivot — compact subtotals', () => {
  const rows = [
    ['Country', 'Region', 'Product', 'Sales'],
    ['US', 'East', 'Apple', 10],
    ['US', 'East', 'Pear', 20],
    ['US', 'West', 'Apple', 30],
    ['CN', 'North', 'Pear', 40],
  ];

  it('nests a subtotal row under every ancestor level', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Country', 'Region', 'Product', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }, { col: 1 }, { col: 2 }],
      valueFields: [{ col: 3, agg: 'sum' }],
      layout: 'compact',
    });
    // Subtotals stabilise the label order so each group is contiguous (`CN` sorts before `US`).
    expect(out.matrix.slice(1)).toEqual([
      ['Pear', 40],
      ['North Total', 40],
      ['CN Total', 40],
      ['Apple', 10],
      ['Pear', 20],
      ['East Total', 30],
      ['Apple', 30],
      ['West Total', 30],
      ['US Total', 60],
    ]);
    expect(out.indents).toEqual([
      { row: 1, col: 0, indent: 2 },
      { row: 2, col: 0, indent: 1 },
      { row: 3, col: 0, indent: 0 },
      { row: 4, col: 0, indent: 2 },
      { row: 5, col: 0, indent: 2 },
      { row: 6, col: 0, indent: 1 },
      { row: 7, col: 0, indent: 2 },
      { row: 8, col: 0, indent: 1 },
      { row: 9, col: 0, indent: 0 },
    ]);
  });

  it('can turn subtotals off', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Country', 'Region', 'Product', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }, { col: 1 }, { col: 2 }],
      valueFields: [{ col: 3, agg: 'sum' }],
      layout: 'compact',
      subtotals: false,
    });
    expect(out.matrix.slice(1)).toEqual([
      ['Apple', 10],
      ['Pear', 20],
      ['Apple', 30],
      ['Pear', 40],
    ]);
  });

  it('leaves single-level compact layouts without subtotals', () => {
    const out = buildPivotTable({
      rows,
      headers: ['Country', 'Region', 'Product', 'Sales'],
      headerRow: true,
      rowFields: [{ col: 0 }],
      valueFields: [{ col: 3, agg: 'sum' }],
      layout: 'compact',
    });
    expect(out.matrix.slice(1)).toEqual([
      ['US', 60],
      ['CN', 40],
    ]);
  });
});
