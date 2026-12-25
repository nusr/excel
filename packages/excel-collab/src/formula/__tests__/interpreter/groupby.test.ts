import { describe, expect, it } from 'vitest';
import { parseFormula, CellDataMapImpl } from '../../eval';
import type { IRange, ResultType } from '../../../types';

const coord = (row: number, col: number): Pick<IRange, 'sheetId' | 'row' | 'col'> => ({
  row,
  col,
  sheetId: '',
});

type Grid = ResultType[][];

/** Writes a rectangular grid starting at A1 and evaluates the formula from another cell. */
function withGrid(grid: Grid): CellDataMapImpl {
  const map = new CellDataMapImpl();
  grid.forEach((row, rowIndex) => {
    row.forEach((value, colIndex) => {
      map.set({ ...coord(rowIndex, colIndex), rowCount: 1, colCount: 1 }, [[value]]);
    });
  });
  return map;
}

function evaluate(formula: string, grid: Grid = []) {
  return parseFormula(formula, coord(20, 0), withGrid(grid));
}

const HALVES: Grid = [
  ['Region', 'Half', 'Month', 'Amount'],
  ['East', 'H1', 'Jan', 10],
  ['East', 'H1', 'Feb', 30],
  ['East', 'H2', 'Mar', 5],
  ['West', 'H1', 'Jan', 20],
  ['West', 'H1', 'Feb', 40],
  ['West', 'H2', 'Mar', 7],
];

const SALES: Grid = [
  ['Region', 'Month', 'Amount'],
  ['East', 'Jan', 10],
  ['West', 'Jan', 20],
  ['East', 'Feb', 30],
  ['West', 'Feb', 40],
];

describe('GROUPBY', () => {
  it('aggregates with a named function and appends the grand total', () => {
    const { array } = evaluate('GROUPBY(A2:A5,C2:C5,SUM)', SALES);
    expect(array).toEqual([
      ['East', 40],
      ['West', 60],
      ['Total', 100],
    ]);
  });

  it('detects a header row and shows its captions', () => {
    const { array } = evaluate('GROUPBY(A1:A5,C1:C5,SUM)', SALES);
    expect(array).toEqual([
      ['Region', 'Amount'],
      ['East', 40],
      ['West', 60],
      ['Total', 100],
    ]);
  });

  it('supports a LAMBDA aggregate and explicit field headers', () => {
    const { array } = evaluate('GROUPBY(B1:B5,C1:C5,LAMBDA(v,MAX(v)),3)', SALES);
    expect(array).toEqual([
      ['Month', 'Amount'],
      ['Jan', 20],
      ['Feb', 40],
      ['Total', 40],
    ]);
  });

  it('sorts groups and honours the filter array', () => {
    const filter: Grid = [
      ['Region', 'Amount', 'Keep'],
      ['East', 10, true],
      ['West', 20, false],
      ['East', 30, true],
      ['West', 40, true],
    ];
    const { array } = evaluate('GROUPBY(A2:A5,B2:B5,SUM,1,1,-1,C2:C5)', filter);
    expect(array).toEqual([
      ['West', 40],
      ['East', 40],
      ['Total', 80],
    ]);
  });

  it('adds subtotals for the outer field with total_depth 2', () => {
    const grid: Grid = [
      ['Region', 'Month', 'Amount'],
      ['East', 'Jan', 10],
      ['East', 'Feb', 30],
      ['West', 'Jan', 20],
    ];
    const { array } = evaluate('GROUPBY(A2:B4,C2:C4,SUM,1,2)', grid);
    expect(array).toEqual([
      ['East', 'Jan', 10],
      ['East', 'Feb', 30],
      ['East Total', '', 40],
      ['West', 'Jan', 20],
      ['West Total', '', 20],
      ['Total', '', 60],
    ]);
  });

  it('puts the grand total and the subtotals on top with a negative total_depth', () => {
    const grid: Grid = [
      ['Region', 'Month', 'Amount'],
      ['East', 'Jan', 10],
      ['East', 'Feb', 30],
      ['West', 'Jan', 20],
    ];
    expect(evaluate('GROUPBY(A2:B4,C2:C4,SUM,1,-1)', grid).array).toEqual([
      ['Total', '', 60],
      ['East', 'Jan', 10],
      ['East', 'Feb', 30],
      ['West', 'Jan', 20],
    ]);
    expect(evaluate('GROUPBY(A2:B4,C2:C4,SUM,1,-2)', grid).array).toEqual([
      ['Total', '', 60],
      ['East Total', '', 40],
      ['East', 'Jan', 10],
      ['East', 'Feb', 30],
      ['West Total', '', 20],
      ['West', 'Jan', 20],
    ]);
  });

  it('subtotals every level when total_depth goes past 2', () => {
    const grid: Grid = [
      ['Region', 'Month', 'Day', 'Amount'],
      ['East', 'Jan', 'Mon', 10],
      ['East', 'Jan', 'Tue', 20],
      ['East', 'Feb', 'Mon', 30],
      ['West', 'Feb', 'Mon', 40],
    ];
    expect(evaluate('GROUPBY(A2:C5,D2:D5,SUM,1,3)', grid).array).toEqual([
      ['East', 'Jan', 'Mon', 10],
      ['East', 'Jan', 'Tue', 20],
      ['East', 'Jan Total', '', 30],
      ['East', 'Feb', 'Mon', 30],
      ['East', 'Feb Total', '', 30],
      ['East Total', '', '', 60],
      ['West', 'Feb', 'Mon', 40],
      ['West', 'Feb Total', '', 40],
      ['West Total', '', '', 40],
      ['Total', '', '', 100],
    ]);
    // Clamped to the number of key columns: depth 3 on two fields stops at the subtotal level.
    const clamped = evaluate('GROUPBY(A2:B5,C2:C5,SUM,1,3)', SALES).array ?? [];
    expect(clamped.filter((row) => String(row[0]).endsWith('Total'))).toEqual([
      ['East Total', '', 40],
      ['West Total', '', 60],
      ['Total', '', 100],
    ]);
  });

  it('omits every total with total_depth 0', () => {
    expect(evaluate('GROUPBY(A2:A5,C2:C5,SUM,0,0)', SALES).array).toEqual([
      ['East', 40],
      ['West', 60],
    ]);
  });

  it('returns #CALC! when the filter removes every row', () => {
    expect(evaluate('GROUPBY(A2:A5,C2:C5,SUM,0,1,0,FALSE)', SALES).result).toEqual(['#CALC!']);
    expect(evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,SUM,0,1,0,1,0,FALSE)', SALES).result).toEqual([
      '#CALC!',
    ]);
  });

  it('rejects mismatched shapes and unknown aggregates', () => {
    expect(evaluate('GROUPBY(A2:A4,C2:C5,SUM)', SALES).result).toEqual(['#VALUE!']);
    expect(evaluate('GROUPBY(A2:A5,C2:C5,"NOPE")', SALES).result).toEqual(['#NAME?']);
  });
});

describe('PIVOTBY', () => {
  it('cross-tabulates row and column fields with totals', () => {
    const { array } = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,SUM)', SALES);
    expect(array).toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10, 30, 40],
      ['West', 20, 40, 60],
      ['Total', 30, 70, 100],
    ]);
  });

  it('shows value captions for multiple value fields', () => {
    const grid: Grid = [
      ['Region', 'Month', 'Amount', 'Units'],
      ['East', 'Jan', 10, 1],
      ['West', 'Jan', 20, 2],
    ];
    const { array } = evaluate('PIVOTBY(A1:A3,B1:B3,C1:D3,SUM,3)', grid);
    expect(array).toEqual([
      ['Region', 'Jan', 'Jan', 'Total', 'Total'],
      ['', 'Amount', 'Units', 'Amount', 'Units'],
      ['East', 10, 1, 10, 1],
      ['West', 20, 2, 20, 2],
      ['Total', 30, 3, 30, 3],
    ]);
  });

  it('supports sorting the column axis', () => {
    const ascending = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,SUM,0,1,0,1,1)', SALES);
    expect(ascending.array?.[0]).toEqual(['Row Labels', 'Feb', 'Jan', 'Total']);
    const descending = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,SUM,0,1,0,1,-1)', SALES);
    expect(descending.array?.[0]).toEqual(['Row Labels', 'Jan', 'Feb', 'Total']);
  });

  it('defaults relative_to to column totals when PERCENTOF needs a second argument', () => {
    const { array } = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0)', SALES);
    expect(array).toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10 / 30, 30 / 70, 40 / 100],
      ['West', 20 / 30, 40 / 70, 60 / 100],
      ['Total', 1, 1, 1],
    ]);
  });

  it('hands row totals to the aggregate with relative_to 1', () => {
    const { array } = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0,,1)', SALES);
    expect(array).toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10 / 40, 30 / 40, 1],
      ['West', 20 / 60, 40 / 60, 1],
      ['Total', 30 / 100, 70 / 100, 1],
    ]);
  });

  it('hands grand totals to the aggregate with relative_to 2', () => {
    const { array } = evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0,,2)', SALES);
    expect(array).toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10 / 100, 30 / 100, 40 / 100],
      ['West', 20 / 100, 40 / 100, 60 / 100],
      ['Total', 30 / 100, 70 / 100, 1],
    ]);
  });

  it('uses the parent row group as the totalset with relative_to 4', () => {
    const grid: Grid = [
      ['Region', 'Product', 'Month', 'Amount'],
      ['East', 'A', 'Jan', 10],
      ['East', 'B', 'Jan', 20],
      ['West', 'A', 'Jan', 30],
    ];
    const { array } = evaluate('PIVOTBY(A2:B4,C2:C4,D2:D4,PERCENTOF,0,0,0,0,0,,4)', grid);
    // `East` holds 30 of the 60 in total, so its two products report their share of it.
    expect(array?.[1]).toEqual(['East', 'A', 10 / 30]);
    expect(array?.[2]).toEqual(['East', 'B', 20 / 30]);
    expect(array?.[3]).toEqual(['West', 'A', 1]);
  });

  it('uses the parent column group as the totalset with relative_to 3', () => {
    const grid: Grid = [
      ['Region', 'Category', 'Month', 'Amount'],
      ['East', 'A', 'Jan', 10],
      ['East', 'A', 'Feb', 20],
      ['East', 'B', 'Jan', 30],
    ];
    const { array } = evaluate('PIVOTBY(A2:A4,B2:C4,D2:D4,PERCENTOF,0,0,0,0,0,,3)', grid);
    // Column buckets are `A`/`Jan`, `A`/`Feb` and `B`/`Jan`; the parent of the first two is `A`.
    expect(array?.[2]).toEqual(['East', 10 / 30, 20 / 30, 1]);
  });

  it('runs a two-argument lambda against the selected totals', () => {
    const { array } = evaluate(
      'PIVOTBY(A2:A5,B2:B5,C2:C5,LAMBDA(v,t,SUM(v)/SUM(t)),0,1,0,1,0,,2)',
      SALES,
    );
    expect(array?.[1]).toEqual(['East', 10 / 100, 30 / 100, 40 / 100]);
  });

  it('rejects a relative_to outside 0-4 and non-numeric values', () => {
    expect(evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0,,5)', SALES).result).toEqual([
      '#VALUE!',
    ]);
    expect(
      evaluate('PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0,,"PERCENTOF")', SALES).result,
    ).toEqual(['#VALUE!']);
  });
});

describe('PIVOTBY totals on either side', () => {
  it('subtotals the column axis with col_total_depth 2', () => {
    const { array } = evaluate('PIVOTBY(A1:A7,B1:C7,D1:D7,SUM,3,1,0,2,0)', HALVES);
    expect(array).toEqual([
      ['Region', 'H1', 'H1', 'H1 Total', 'H2', 'H2 Total', 'Total'],
      ['Region', 'Jan', 'Feb', '', 'Mar', '', ''],
      ['', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount'],
      ['East', 10, 30, 40, 5, 5, 45],
      ['West', 20, 40, 60, 7, 7, 67],
      ['Total', 30, 70, 100, 12, 12, 112],
    ]);
  });

  it('puts the total column and the column subtotals first with negative depths', () => {
    const { array } = evaluate('PIVOTBY(A1:A7,B1:C7,D1:D7,SUM,3,-2,0,-2,0)', HALVES);
    expect(array).toEqual([
      ['Region', 'Total', 'H1 Total', 'H1', 'H1', 'H2 Total', 'H2'],
      ['Region', '', '', 'Jan', 'Feb', '', 'Mar'],
      ['', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount'],
      ['Total', 112, 100, 30, 70, 12, 12],
      ['East', 45, 40, 10, 30, 5, 5],
      ['West', 67, 60, 20, 40, 7, 7],
    ]);
  });

  it('keeps the grand total column last and unlabelled on the second level', () => {
    const { array } = evaluate('PIVOTBY(A1:A7,B1:C7,D1:D7,SUM,3,2,0,1,0)', HALVES);
    expect(array?.[0]).toEqual(['Region', 'H1', 'H1', 'H2', 'Total']);
    expect(array?.[1]).toEqual(['Region', 'Jan', 'Feb', 'Mar', '']);
  });
});

describe('multiple aggregations', () => {
  it('lays a HSTACK vector out column-wise with one line naming each aggregate', () => {
    const { array } = evaluate('GROUPBY(A1:A5,C1:C5,HSTACK(SUM,COUNT),3)', SALES);
    expect(array).toEqual([
      ['Region', 'Amount', 'Amount'],
      ['', 'SUM', 'COUNT'],
      ['East', 40, 2],
      ['West', 60, 2],
      ['Total', 100, 4],
    ]);
  });

  it('captions a lambda member of the vector as Values', () => {
    const { array } = evaluate('GROUPBY(A1:A5,C1:C5,HSTACK(SUM,LAMBDA(v,AVERAGE(v))),3)', SALES);
    expect(array?.[1]).toEqual(['', 'SUM', 'Values']);
    expect(array?.[4]).toEqual(['Total', 100, 25]);
  });

  it('crosses every value field with every aggregate', () => {
    const grid: Grid = [
      ['Region', 'Amount', 'Units'],
      ['East', 10, 1],
      ['West', 20, 2],
      ['East', 30, 3],
      ['West', 40, 4],
    ];
    const { array } = evaluate('GROUPBY(A1:A5,B1:C5,HSTACK(SUM,COUNT),3)', grid);
    expect(array).toEqual([
      ['Region', 'Amount', 'Amount', 'Units', 'Units'],
      ['', 'SUM', 'COUNT', 'SUM', 'COUNT'],
      ['East', 40, 2, 4, 2],
      ['West', 60, 2, 6, 2],
      ['Total', 100, 4, 10, 4],
    ]);
  });

  it('mixes aggregates that ignore and use the relative_to totalset', () => {
    const { array } = evaluate(
      'PIVOTBY(A1:A5,B1:B5,C1:C5,HSTACK(SUM,PERCENTOF),3,1,0,1,0,,2)',
      SALES,
    );
    expect(array).toEqual([
      ['Region', 'Jan', 'Jan', 'Feb', 'Feb', 'Total', 'Total'],
      ['', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount', 'Amount'],
      ['', 'SUM', 'PERCENTOF', 'SUM', 'PERCENTOF', 'SUM', 'PERCENTOF'],
      ['East', 10, 0.1, 30, 0.3, 40, 0.4],
      ['West', 20, 0.2, 40, 0.4, 60, 0.6],
      ['Total', 30, 0.3, 70, 0.7, 100, 1],
    ]);
  });

  it('stacks a VSTACK vector along rows with a caption column', () => {
    const { array } = evaluate('GROUPBY(A1:A5,C1:C5,VSTACK(SUM,AVERAGE),3)', SALES);
    expect(array).toEqual([
      ['Region', '', 'Amount'],
      ['', '', ''],
      ['East', 'SUM', 40],
      ['East', 'AVERAGE', 20],
      ['West', 'SUM', 60],
      ['West', 'AVERAGE', 30],
      ['Total', 'SUM', 100],
      ['Total', 'AVERAGE', 25],
    ]);
  });

  it('row-wise vectors only support a single value column', () => {
    const grid: Grid = [
      ['Region', 'Amount', 'Count'],
      ['East', 10, 1],
      ['West', 20, 2],
    ];
    expect(evaluate('GROUPBY(A2:A3,B2:C3,VSTACK(SUM,COUNT),3)', grid).result).toEqual(['#VALUE!']);
  });

  it('rejects an empty vector', () => {
    expect(evaluate('GROUPBY(A2:A5,C2:C5,HSTACK())', SALES).result).toEqual(['#VALUE!']);
    expect(evaluate('GROUPBY(A2:A5,C2:C5,VSTACK())', SALES).result).toEqual(['#VALUE!']);
  });
});

describe('PERCENTOF', () => {
  it('divides the summed subset by the summed whole', () => {
    expect(evaluate('PERCENTOF({1,2},{3,2})').result).toEqual([0.6]);
  });

  it('reports #DIV/0! for an empty whole', () => {
    expect(evaluate('PERCENTOF({1},{0})').result).toEqual(['#DIV/0!']);
  });
});

describe('GROUPBY field relationship', () => {
  const INTERLEAVED: Grid = [
    ['Region', 'Half', 'Amount'],
    ['West', 'H2', 1],
    ['East', 'H1', 2],
    ['West', 'H1', 4],
    ['East', 'H2', 8],
  ];

  it('hierarchy keeps the source order of the key tuples', () => {
    const { array } = evaluate('GROUPBY(A2:B5,C2:C5,SUM,,0)', INTERLEAVED);
    expect(array).toEqual([
      ['West', 'H2', 1],
      ['East', 'H1', 2],
      ['West', 'H1', 4],
      ['East', 'H2', 8],
    ]);
  });

  it('table sorts each field column on its own, so rows regroup by level', () => {
    const { array } = evaluate('GROUPBY(A2:B5,C2:C5,SUM,,0,,,1)', INTERLEAVED);
    expect(array).toEqual([
      ['West', 'H2', 1],
      ['West', 'H1', 4],
      ['East', 'H2', 8],
      ['East', 'H1', 2],
    ]);
  });

  it('table drops subtotals but keeps the grand total', () => {
    const { array } = evaluate('GROUPBY(A2:B5,C2:C5,SUM,,2,,,1)', INTERLEAVED);
    expect(array).toEqual([
      ['West', 'H2', 1],
      ['West', 'H1', 4],
      ['East', 'H2', 8],
      ['East', 'H1', 2],
      ['Total', '', 15],
    ]);
  });

  it('sorts both levels with the same direction when sorting is requested', () => {
    const { array } = evaluate('GROUPBY(A2:B5,C2:C5,SUM,,0,1,,1)', INTERLEAVED);
    expect(array).toEqual([
      ['East', 'H1', 2],
      ['East', 'H2', 8],
      ['West', 'H1', 4],
      ['West', 'H2', 1],
    ]);
  });

  it('rejects a relationship other than 0 or 1', () => {
    expect(evaluate('GROUPBY(A2:B5,C2:C5,SUM,,,,,2)', INTERLEAVED).result).toEqual(['#VALUE!']);
  });
});
