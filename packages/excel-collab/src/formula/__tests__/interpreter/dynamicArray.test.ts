import { parseFormula, CellDataMapImpl } from '../../eval';
import type { ResultType } from '../../../types';

const coord = { row: 0, col: 0, sheetId: '' };

function evaluate(formula: string) {
  return parseFormula(formula, coord, new CellDataMapImpl());
}

function expectArray(formula: string, expected: ResultType[][]) {
  const result = evaluate(formula);
  expect(result.array).toEqual(expected);
}

describe('dynamic array functions', () => {
  describe('SEQUENCE', () => {
    test('fills a single column by default', () => {
      expect(evaluate('SEQUENCE(3)').result).toEqual([1, 2, 3]);
      expectArray('SEQUENCE(3)', [[1], [2], [3]]);
    });

    test('supports columns, start and step', () => {
      expectArray('SEQUENCE(2,3)', [
        [1, 2, 3],
        [4, 5, 6],
      ]);
      expectArray('SEQUENCE(2,2,0,5)', [
        [0, 5],
        [10, 15],
      ]);
    });

    test('is usable inside other formulas', () => {
      expect(evaluate('SUM(SEQUENCE(4))').result).toEqual([10]);
    });

    test('rejects non-positive or non-numeric sizes', () => {
      expect(evaluate('SEQUENCE(0)').result).toEqual(['#VALUE!']);
      expect(evaluate('SEQUENCE(-1)').result).toEqual(['#VALUE!']);
      expect(evaluate('SEQUENCE("a")').result).toEqual(['#VALUE!']);
      expect(evaluate('SEQUENCE()').result).toEqual(['#VALUE!']);
    });
  });

  describe('FILTER', () => {
    test('keeps matching rows', () => {
      expect(evaluate('FILTER({1;2;3},{TRUE;FALSE;TRUE})').array).toEqual([[1], [3]]);
    });

    test('keeps matching columns when the mask is a row', () => {
      expect(evaluate('FILTER({1,2,3},{TRUE,FALSE,TRUE})').array).toEqual([[1, 3]]);
    });

    test('accepts numbers as a mask', () => {
      expect(evaluate('FILTER({1;2;3},{1;0;1})').array).toEqual([[1], [3]]);
    });

    test('falls back to if_empty when nothing matches', () => {
      expect(evaluate('FILTER({1;2},{FALSE;FALSE},"empty")').result).toEqual(['empty']);
    });

    test('reports #N/A when nothing matches and if_empty is omitted', () => {
      expect(evaluate('FILTER({1;2},{FALSE;FALSE})').result).toEqual(['#N/A']);
    });

    test('rejects a mask with an incompatible shape', () => {
      expect(evaluate('FILTER({1;2;3},{TRUE,FALSE})').result).toEqual(['#VALUE!']);
    });

    test('rejects text masks', () => {
      expect(evaluate('FILTER({1;2},{"a";"b"})').result).toEqual(['#VALUE!']);
    });
  });

  describe('RANDARRAY', () => {
    test('fills the requested shape with numbers between 0 and 1', () => {
      const { array } = evaluate('RANDARRAY(2,3)');
      expect(array).toHaveLength(2);
      expect(array?.[0]).toHaveLength(3);
      for (const row of array ?? []) {
        for (const value of row) {
          expect(typeof value).toBe('number');
          expect(value as number).toBeGreaterThanOrEqual(0);
          expect(value as number).toBeLessThanOrEqual(1);
        }
      }
    });

    test('honours min, max and whole numbers', () => {
      const { array } = evaluate('RANDARRAY(2,2,1,10,TRUE)');
      for (const row of array ?? []) {
        for (const value of row) {
          expect(Number.isInteger(value)).toBe(true);
          expect(value as number).toBeGreaterThanOrEqual(1);
          expect(value as number).toBeLessThanOrEqual(10);
        }
      }
    });

    test('rejects invalid sizes and bounds', () => {
      expect(evaluate('RANDARRAY(0)').result).toEqual(['#VALUE!']);
      expect(evaluate('RANDARRAY(1,1,5,1)').result).toEqual(['#VALUE!']);
    });
  });

  describe('SORTBY', () => {
    test('sorts rows by a column key', () => {
      expect(evaluate('SORTBY({3;1;2},{3;1;2})').array).toEqual([[1], [2], [3]]);
      expect(evaluate('SORTBY({"b";"a"},{2;1})').array).toEqual([['a'], ['b']]);
    });

    test('sorts descending when the order is -1', () => {
      expect(evaluate('SORTBY({1;2;3},{1;2;3},-1)').array).toEqual([[3], [2], [1]]);
    });

    test('sorts columns by a row key', () => {
      expect(evaluate('SORTBY({3,1,2},{3,1,2})').array).toEqual([[1, 2, 3]]);
      expect(evaluate('SORTBY({1,2;3,4},{2,1})').array).toEqual([
        [2, 1],
        [4, 3],
      ]);
    });

    test('supports a second key as a tie-breaker', () => {
      expect(evaluate('SORTBY({1;2;3},{"a";"b";"a"},1,{1;3;2},-1)').array).toEqual([[3], [1], [2]]);
    });

    test('rejects mismatched key lengths', () => {
      expect(evaluate('SORTBY({1;2;3},{1;2})').result).toEqual(['#VALUE!']);
      expect(evaluate('SORTBY({1,2},{1;2})').result).toEqual(['#VALUE!']);
    });

    test('rejects missing keys and invalid sort orders', () => {
      expect(evaluate('SORTBY({1;2})').result).toEqual(['#VALUE!']);
      expect(evaluate('SORTBY({1;2},{1;2},0)').result).toEqual(['#VALUE!']);
      expect(evaluate('SORTBY({1;2},{1;2},1,{1;2;3})').result).toEqual(['#VALUE!']);
    });
  });

  describe('XLOOKUP', () => {
    test('matches exactly in a column lookup', () => {
      expect(evaluate('XLOOKUP("b",{"a";"b";"c"},{1;2;3})').result).toEqual([2]);
    });

    test('matches exactly in a row lookup', () => {
      expect(evaluate('XLOOKUP("b",{"a","b","c"},{1,2,3})').result).toEqual([2]);
    });

    test('returns the whole matching row and spills it', () => {
      expect(evaluate('XLOOKUP("b",{"a";"b";"c"},{1,2;3,4;5,6})').array).toEqual([[3, 4]]);
    });

    test('compares text case-insensitively', () => {
      expect(evaluate('XLOOKUP("B",{"a";"b"},{1;2})').result).toEqual([2]);
    });

    test('uses if_not_found, otherwise reports #N/A', () => {
      expect(evaluate('XLOOKUP("z",{"a";"b"},{1;2},"none")').result).toEqual(['none']);
      expect(evaluate('XLOOKUP("z",{"a";"b"},{1;2})').result).toEqual(['#N/A']);
    });

    test('falls back to the next smaller or larger value', () => {
      expect(evaluate('XLOOKUP(4,{1;3;5;7},{10;30;50;70},,-1)').result).toEqual([30]);
      expect(evaluate('XLOOKUP(4,{1;3;5;7},{10;30;50;70},,1)').result).toEqual([50]);
    });

    test('supports wildcards', () => {
      expect(evaluate('XLOOKUP("b*",{"apple";"banana";"cherry"},{1;2;3},,2)').result).toEqual([2]);
    });

    test('supports searching from the last value', () => {
      expect(evaluate('XLOOKUP("a",{"a";"b";"a"},{1;2;3},,0,-1)').result).toEqual([3]);
      expect(evaluate('XLOOKUP("a",{"a";"b";"a"},{1;2;3},,0,1)').result).toEqual([1]);
    });

    test('rejects mismatched lookup and return shapes', () => {
      expect(evaluate('XLOOKUP("b",{"a";"b";"c"},{1,2})').result).toEqual(['#VALUE!']);
      expect(evaluate('XLOOKUP("b",{"a","b";"c","d"},{1,2})').result).toEqual(['#VALUE!']);
    });

    test('rejects unknown match and search modes', () => {
      expect(evaluate('XLOOKUP("b",{"a";"b"},{1;2},,3)').result).toEqual(['#VALUE!']);
      expect(evaluate('XLOOKUP("b",{"a";"b"},{1;2},,0,3)').result).toEqual(['#VALUE!']);
    });
  });
});
