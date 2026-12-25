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

  describe('UNIQUE', () => {
    test('keeps the first occurrence of each row', () => {
      expect(evaluate('UNIQUE({1;2;1;3;2})').array).toEqual([[1], [2], [3]]);
    });

    test('deduplicates whole rows, not single cells', () => {
      expect(evaluate('UNIQUE({1,2;1,2;3,4})').array).toEqual([
        [1, 2],
        [3, 4],
      ]);
    });

    test('deduplicates columns when by_col is TRUE', () => {
      expect(evaluate('UNIQUE({1,1,2},TRUE)').array).toEqual([[1, 2]]);
    });

    test('compares text case-insensitively', () => {
      expect(evaluate('UNIQUE({"a";"A";"b"})').array).toEqual([['a'], ['b']]);
    });

    test('returns only values appearing once when exactly_once is TRUE', () => {
      expect(evaluate('UNIQUE({1;2;1;3},FALSE,TRUE)').array).toEqual([[2], [3]]);
    });
  });

  describe('SORT', () => {
    test('sorts rows by the first column', () => {
      expect(evaluate('SORT({3;1;2})').array).toEqual([[1], [2], [3]]);
    });

    test('honours sort_index and descending order', () => {
      expect(evaluate('SORT({1,9;2,5;3,7},2,-1)').array).toEqual([
        [1, 9],
        [3, 7],
        [2, 5],
      ]);
    });

    test('sorts columns when by_col is TRUE', () => {
      expect(evaluate('SORT({3,1,2},1,1,TRUE)').array).toEqual([[1, 2, 3]]);
    });

    test('rejects an out-of-range sort_index', () => {
      expect(evaluate('SORT({1,2;3,4},3)').result).toEqual(['#VALUE!']);
    });
  });

  describe('TAKE / DROP', () => {
    test('TAKE keeps the first rows and columns', () => {
      expect(evaluate('TAKE({1,2;3,4;5,6},2,1)').array).toEqual([[1], [3]]);
    });

    test('TAKE with a negative count keeps from the end', () => {
      expect(evaluate('TAKE({1;2;3;4},-2)').array).toEqual([[3], [4]]);
    });

    test('DROP removes leading rows and columns', () => {
      expect(evaluate('DROP({1,2;3,4;5,6},1,1)').array).toEqual([[4], [6]]);
    });

    test('DROP with a negative count removes from the end', () => {
      expect(evaluate('DROP({1;2;3;4},-1)').array).toEqual([[1], [2], [3]]);
    });

    test('rejects empty or invalid results', () => {
      // Dropping every row is Excel's #CALC!; TAKE of nothing is still #VALUE!.
      expect(evaluate('DROP({1;2},2)').result).toEqual(['#CALC!']);
      expect(evaluate('TAKE({1;2},0)').result).toEqual(['#VALUE!']);
    });
  });

  describe('HSTACK / VSTACK', () => {
    test('HSTACK joins side by side and pads shorter arrays', () => {
      expect(evaluate('HSTACK({1,2},{3})').array).toEqual([[1, 2, 3]]);
      expect(evaluate('HSTACK({1;2},{3})').array).toEqual([
        [1, 3],
        [2, '#N/A'],
      ]);
    });

    test('VSTACK joins top to bottom and pads narrower rows', () => {
      expect(evaluate('VSTACK({1,2},{3})').array).toEqual([
        [1, 2],
        [3, '#N/A'],
      ]);
    });
  });

  describe('TEXTSPLIT', () => {
    test('splits by a column delimiter', () => {
      expect(evaluate('TEXTSPLIT("a,b,c",",")').array).toEqual([['a', 'b', 'c']]);
    });

    test('splits by row and column delimiters', () => {
      expect(evaluate('TEXTSPLIT("a,b;c,d",",",";")').array).toEqual([
        ['a', 'b'],
        ['c', 'd'],
      ]);
    });

    test('keeps empty fields unless ignore_empty is TRUE', () => {
      expect(evaluate('TEXTSPLIT("a,,b",",")').array).toEqual([['a', '', 'b']]);
      expect(evaluate('TEXTSPLIT("a,,b",",",,TRUE)').array).toEqual([['a', 'b']]);
    });

    test('pads ragged rows with the pad argument', () => {
      expect(evaluate('TEXTSPLIT("a,b;c",",",";",FALSE,0,"-")').array).toEqual([
        ['a', 'b'],
        ['c', '-'],
      ]);
    });

    test('requires at least one delimiter', () => {
      expect(evaluate('TEXTSPLIT("a,b")').result).toEqual(['#VALUE!']);
    });
  });

  describe('TOCOL / TOROW', () => {
    test('flattens by row, then by column when scan_by_column is TRUE', () => {
      expect(evaluate('TOCOL({1,2;3,4})').array).toEqual([[1], [2], [3], [4]]);
      expect(evaluate('TOCOL({1,2;3,4},,TRUE)').array).toEqual([[1], [3], [2], [4]]);
      expect(evaluate('TOROW({1;2;3})').array).toEqual([[1, 2, 3]]);
    });

    test('ignore=1 drops blanks and ignore=2 drops errors', () => {
      expect(evaluate('TOCOL({1,"";2,""},1)').array).toEqual([[1], [2]]);
    });

    test('rejects an unknown ignore mode', () => {
      expect(evaluate('TOCOL({1,2},4)').result).toEqual(['#VALUE!']);
    });
  });

  describe('CHOOSEROWS / CHOOSECOLS', () => {
    test('picks rows and columns in the given order', () => {
      expect(evaluate('CHOOSEROWS({1;2;3},3,1)').array).toEqual([[3], [1]]);
      expect(evaluate('CHOOSECOLS({1,2,3},3,1)').array).toEqual([[3, 1]]);
    });

    test('counts negative indices from the end', () => {
      expect(evaluate('CHOOSEROWS({1;2;3},-1)').array).toEqual([[3]]);
      expect(evaluate('CHOOSECOLS({1,2,3},-1)').array).toEqual([[3]]);
    });

    test('rejects zero and out-of-range indices', () => {
      expect(evaluate('CHOOSEROWS({1;2},0)').result).toEqual(['#VALUE!']);
      expect(evaluate('CHOOSECOLS({1,2},3)').result).toEqual(['#VALUE!']);
    });
  });

  describe('EXPAND', () => {
    test('grows with the pad value', () => {
      expect(evaluate('EXPAND({1,2},2,3,"x")').array).toEqual([
        [1, 2, 'x'],
        ['x', 'x', 'x'],
      ]);
    });

    test('keeps the current width when columns is omitted', () => {
      expect(evaluate('EXPAND({1;2},3)').array).toEqual([[1], [2], ['#N/A']]);
    });

    test('refuses to shrink', () => {
      expect(evaluate('EXPAND({1,2},1,1)').result).toEqual(['#VALUE!']);
    });
  });

  describe('WRAPROWS / WRAPCOLS', () => {
    test('wraps a vector into rows and pads the last row', () => {
      expect(evaluate('WRAPROWS({1;2;3;4;5},2,"-")').array).toEqual([
        [1, 2],
        [3, 4],
        [5, '-'],
      ]);
    });

    test('wraps a vector into columns and pads the last column', () => {
      expect(evaluate('WRAPCOLS({1;2;3;4;5},2,"-")').array).toEqual([
        [1, 3, 5],
        [2, 4, '-'],
      ]);
    });

    test('rejects two-dimensional input', () => {
      expect(evaluate('WRAPROWS({1,2;3,4},2)').result).toEqual(['#VALUE!']);
    });
  });

  describe('TEXTBEFORE / TEXTAFTER', () => {
    test('splits at the first occurrence by default', () => {
      expect(evaluate('TEXTBEFORE("a-b-c","-")').result).toEqual(['a']);
      expect(evaluate('TEXTAFTER("a-b-c","-")').result).toEqual(['b-c']);
    });

    test('honours positive and negative instance numbers', () => {
      expect(evaluate('TEXTBEFORE("a-b-c","-",2)').result).toEqual(['a-b']);
      expect(evaluate('TEXTAFTER("a-b-c","-",-1)').result).toEqual(['c']);
    });

    test('reports #N/A or the supplied fallback when the delimiter is missing', () => {
      expect(evaluate('TEXTBEFORE("abc","-")').result).toEqual(['#N/A']);
      expect(evaluate('TEXTAFTER("abc","-",1,0,FALSE,"none")').result).toEqual(['none']);
    });

    test('treats the end of the text as a match when match_end is TRUE', () => {
      expect(evaluate('TEXTAFTER("abc","-",1,0,TRUE)').result).toEqual(['']);
      expect(evaluate('TEXTBEFORE("abc","-",1,0,TRUE)').result).toEqual(['abc']);
    });

    test('rejects instance 0 and an empty delimiter', () => {
      expect(evaluate('TEXTBEFORE("a-b","-",0)').result).toEqual(['#VALUE!']);
      expect(evaluate('TEXTBEFORE("a-b","")').result).toEqual(['#VALUE!']);
    });
  });
});
