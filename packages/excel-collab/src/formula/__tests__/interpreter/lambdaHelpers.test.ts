import { CellDataMapImpl, parseFormula } from '../../eval';
import type { ResultType } from '../../../types';

const coord = { row: 0, col: 0, sheetId: '' };

function evaluate(formula: string, cellDataMap = new CellDataMapImpl()) {
  return parseFormula(formula, coord, cellDataMap);
}

function expectArray(
  formula: string,
  expected: ResultType[][],
  cellDataMap = new CellDataMapImpl(),
) {
  expect(evaluate(formula, cellDataMap).array).toEqual(expected);
}

function expectValue(formula: string, expected: ResultType[], cellDataMap = new CellDataMapImpl()) {
  expect(evaluate(formula, cellDataMap).result).toEqual(expected);
}

/** A 2×2 block: A1:B2 holds 1, 2 / 3, 4. */
function grid(): CellDataMapImpl {
  const cellDataMap = new CellDataMapImpl();
  cellDataMap.set({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId: '' }, [
    [1, 2],
    [3, 4],
  ]);
  return cellDataMap;
}

describe('LAMBDA helper functions', () => {
  describe('MAP', () => {
    test('maps one array element by element', () => {
      expectArray('MAP({1,2,3},LAMBDA(x,x*2))', [[2, 4, 6]]);
      expectArray('MAP({1;2;3},LAMBDA(x,x+1))', [[2], [3], [4]]);
    });

    test('zips several arrays of the same shape', () => {
      expectArray('MAP({1;2;3},{10;20;30},LAMBDA(a,b,a+b))', [[11], [22], [33]]);
      expectArray('MAP({1,2},{10,20},LAMBDA(a,b,a*b))', [[10, 40]]);
    });

    test('works on ranges', () => {
      expectArray(
        'MAP(A1:B2,LAMBDA(v,v+1))',
        [
          [2, 3],
          [4, 5],
        ],
        grid(),
      );
    });

    test('keeps the shape of the input', () => {
      expectArray('MAP({1,2;3,4},LAMBDA(v,v*10))', [
        [10, 20],
        [30, 40],
      ]);
    });

    test('rejects mismatched shapes', () => {
      expectValue('MAP({1,2},{1;2},LAMBDA(a,b,a+b))', ['#VALUE!']);
      expectValue('MAP({1,2;3,4},{1,2;3},LAMBDA(a,b,a+b))', ['#VALUE!']);
    });

    test('rejects a lambda that returns an array', () => {
      // Excel reports #CALC! when a lambda returns an array where a single value is required.
      expectValue('MAP({1,2},LAMBDA(x,SEQUENCE(2)))', ['#CALC!']);
    });

    test('propagates lambda errors', () => {
      expectValue('MAP({1,2},LAMBDA(x,1/0))', ['#DIV/0!']);
      expectValue('MAP({1,"a"},LAMBDA(x,x*2))', ['#VALUE!']);
    });

    test('rejects a missing lambda', () => {
      expectValue('MAP({1,2},3)', ['#VALUE!']);
      expectValue('MAP(LAMBDA(x,x))', ['#VALUE!']);
    });
  });

  describe('REDUCE', () => {
    test('folds the flattened array with an initial value', () => {
      expectValue('REDUCE(0,{1,2,3},LAMBDA(a,b,a+b))', [6]);
      expectValue('REDUCE(1,{1,2,3},LAMBDA(a,b,a*b))', [6]);
    });

    test('defaults the initial value to 0 when omitted', () => {
      expectValue('REDUCE(,{1;2;3},LAMBDA(a,b,a+b))', [6]);
      expectValue('REDUCE({1,2,3},LAMBDA(a,b,a+b))', [6]);
    });

    test('scans row by row', () => {
      expectValue('REDUCE(0,{1,2;3,4},LAMBDA(a,b,a+b))', [10]);
      expectValue('REDUCE(0,{1;2;3},LAMBDA(a,b,a*10+b))', [123]);
    });

    test('propagates lambda errors', () => {
      expectValue('REDUCE(0,{1,0},LAMBDA(a,b,a/b))', ['#DIV/0!']);
    });

    test('rejects a missing lambda', () => {
      expectValue('REDUCE(0,{1,2},1)', ['#VALUE!']);
    });
  });

  describe('SCAN', () => {
    test('returns every intermediate accumulator', () => {
      expectArray('SCAN(0,{1,2,3},LAMBDA(a,b,a+b))', [[1, 3, 6]]);
      expectArray('SCAN(1,{1,2,3},LAMBDA(a,b,a*b))', [[1, 2, 6]]);
    });

    test('keeps the shape of the input', () => {
      expectArray('SCAN(0,{1;2;3},LAMBDA(a,b,a+b))', [[1], [3], [6]]);
      expectArray('SCAN(0,{1,2;3,4},LAMBDA(a,b,a+b))', [
        [1, 3],
        [6, 10],
      ]);
    });

    test('propagates lambda errors', () => {
      expectValue('SCAN(0,{1,0},LAMBDA(a,b,a/b))', ['#DIV/0!']);
    });
  });

  describe('MAKEARRAY', () => {
    test('builds a grid with 1-based row and column numbers', () => {
      expectArray('MAKEARRAY(2,3,LAMBDA(r,c,r*10+c))', [
        [11, 12, 13],
        [21, 22, 23],
      ]);
      expectArray('MAKEARRAY(1,1,LAMBDA(r,c,r+c))', [[2]]);
    });

    test('supports LET inside the lambda', () => {
      expectArray('MAKEARRAY(2,2,LAMBDA(r,c,LET(v,r*c,v+1)))', [
        [2, 3],
        [3, 5],
      ]);
    });

    test('rejects sizes that are not positive integers', () => {
      expectValue('MAKEARRAY(0,3,LAMBDA(r,c,r))', ['#VALUE!']);
      expectValue('MAKEARRAY(2,-1,LAMBDA(r,c,r))', ['#VALUE!']);
      expectValue('MAKEARRAY(1.5,2,LAMBDA(r,c,r))', ['#VALUE!']);
      expectValue('MAKEARRAY("x",2,LAMBDA(r,c,r))', ['#VALUE!']);
    });

    test('rejects a missing lambda', () => {
      expectValue('MAKEARRAY(2,2,5)', ['#VALUE!']);
    });
  });

  describe('BYROW', () => {
    test('calls the lambda once per row and returns a column vector', () => {
      expectArray('BYROW({1,2;3,4},LAMBDA(r,SUM(r)))', [[3], [7]]);
      expectArray('BYROW({1,2;3,4},LAMBDA(r,SUM(r)*2))', [[6], [14]]);
    });

    test('passes single rows as an array too', () => {
      expectArray('BYROW({1,2,3},LAMBDA(r,SUM(r)))', [[6]]);
    });

    test('works on ranges', () => {
      expectArray('BYROW(A1:B2,LAMBDA(r,SUM(r)))', [[3], [7]], grid());
    });

    test('rejects a lambda that returns an array', () => {
      expectValue('BYROW({1,2},LAMBDA(r,r))', ['#CALC!']);
    });

    test('propagates lambda errors', () => {
      expectValue('BYROW({1;0},LAMBDA(r,1/r))', ['#DIV/0!']);
    });
  });

  describe('BYCOL', () => {
    test('calls the lambda once per column and returns a row vector', () => {
      expectArray('BYCOL({1,2;3,4},LAMBDA(c,SUM(c)))', [[4, 6]]);
      expectArray('BYCOL({1,2;3,4},LAMBDA(c,SUM(c)*2))', [[8, 12]]);
    });

    test('passes single columns as an array too', () => {
      expectArray('BYCOL({1;2;3},LAMBDA(c,SUM(c)))', [[6]]);
      expectArray('BYCOL({1,2,3},LAMBDA(c,SUM(c)*10))', [[10, 20, 30]]);
    });

    test('rejects a lambda that returns an array', () => {
      expectValue('BYCOL({1,2;3,4},LAMBDA(c,c))', ['#CALC!']);
    });

    test('propagates lambda errors', () => {
      expectValue('BYCOL({1,0},LAMBDA(c,1/c))', ['#DIV/0!']);
    });
  });

  describe('ISOMITTED', () => {
    test('detects a parameter the caller did not supply', () => {
      expectValue('LET(f,LAMBDA(a,b,ISOMITTED(b)),f(1))', [true]);
      expectValue('LET(f,LAMBDA(a,b,ISOMITTED(b)),f(1,2))', [false]);
      expectValue('LET(f,LAMBDA(a,ISOMITTED(a)),f())', [true]);
    });

    test('detects an explicit empty argument', () => {
      expectValue('LET(f,LAMBDA(a,b,ISOMITTED(b)),f(1,))', [true]);
    });

    test('drives a default value inside the lambda body', () => {
      expectValue('LET(f,LAMBDA(a,b,IF(ISOMITTED(b),"none",b)),f(7))', ['none']);
      expectValue('LET(f,LAMBDA(a,b,IF(ISOMITTED(b),"none",b)),f(7,3))', [3]);
    });

    test('is false for a plain argument', () => {
      expectValue('ISOMITTED(1)', [false]);
      expectValue('LET(x,1,ISOMITTED(x))', [false]);
    });

    test('rejects a missing argument', () => {
      expectValue('ISOMITTED(1,2)', ['#VALUE!']);
    });
  });

  describe('combinations', () => {
    test('uses LET constants inside a mapped lambda', () => {
      expectArray('LET(k,3,MAP({1,2},LAMBDA(x,x*k)))', [[3, 6]]);
    });

    test('passes a LET-bound lambda to REDUCE', () => {
      expectValue('LET(add,LAMBDA(a,b,a+b),REDUCE(0,{1,2,3},add))', [6]);
    });

    test('nests a lambda inside a mapped lambda', () => {
      expectArray('MAP({1,2},LAMBDA(x,LAMBDA(y,x*y)(10)))', [[10, 20]]);
    });

    test('is usable inside another formula', () => {
      expectValue('REDUCE(0,{1,2},LAMBDA(a,b,a+b))+1', [4]);
      expectValue('SUM(MAP({1,2,3},LAMBDA(x,x*2)))', [12]);
    });

    test('nests a MAP inside a MAP', () => {
      expectArray('MAP({1,2},LAMBDA(x,SUM(MAP({10,20},LAMBDA(y,y*x)))))', [[30, 60]]);
    });

    test('combines ISOMITTED with MAP', () => {
      expectArray('MAP({1,2},LAMBDA(x,LET(f,LAMBDA(a,b,IF(ISOMITTED(b),a*10,a+b)),f(x))))', [
        [10, 20],
      ]);
    });

    test('still rejects too many lambda arguments', () => {
      expectValue('LAMBDA(x,x)(1,2)', ['#VALUE!']);
    });
  });
});
