import { describe, expect, it } from 'vitest';
import { parseFormula, CellDataMapImpl } from '../../eval';
import type { IRange, ResultType } from '../../../types';
import { expectFormula } from './util';

type CellGrid = [row: number, col: number, value: ResultType | null][];

const coord = (row: number, col: number): Pick<IRange, 'sheetId' | 'row' | 'col'> => ({
  row,
  col,
  sheetId: '',
});

function withCells(cells: CellGrid): CellDataMapImpl {
  const map = new CellDataMapImpl();
  for (const [row, col, value] of cells) {
    // `null` stores a blank cell, mirroring an unset worksheet entry.
    map.set({ ...coord(row, col), rowCount: 1, colCount: 1 }, [
      [value],
    ] as unknown as ResultType[][]);
  }
  return map;
}

function evaluate(formula: string, cells: CellGrid = []): ResultType[] {
  return parseFormula(formula, coord(0, 0), withCells(cells)).result;
}

/** Asserts the spill matrix produced by an array result. */
function expectSpill(formula: string, expected: unknown[][]): void {
  const { result, array } = parseFormula(formula, coord(0, 0), new CellDataMapImpl());
  expect(array).toEqual(expected as ResultType[][]);
  expect(result).toEqual((expected as ResultType[][]).flat());
}

describe('Excel function semantics', () => {
  describe('legacy aliases', () => {
    it('STDEV / VAR / MODE / RANK / PERCENTILE / QUARTILE / PERCENTRANK', () => {
      expectFormula('=STDEV(1,2,3)', [1]);
      expectFormula('=STDEV({1,2,3})', [1]);
      expectFormula('=VAR(1,2,3)', [1]);
      expectFormula('=MODE({1,2,2,3})', [2]);
      expectFormula('=RANK(2,{1,2,3})', [2]);
      expectFormula('=PERCENTILE({1,2,3,4},0.5)', [2.5]);
      expectFormula('=QUARTILE({1,2,3,4},1)', [1.75]);
      expectFormula('=PERCENTRANK({1,2,3,4},2)', [0.333]);
    });

    it('modern dotted names keep working', () => {
      expectFormula('=STDEV.S({1,2,3})', [1]);
      expectFormula('=RANK.EQ(2,{1,2,3})', [2]);
    });
  });

  describe('aggregators: range vs direct-argument rules', () => {
    it.each([
      ['=SUM("x",2)', ['#VALUE!']],
      ['=SUM("2",2)', [4]],
      ['=SUM("1,234",1)', [1235]],
      ['=SUM("12%",1)', [1.12]],
      ['=SUM("2024-01-15",1)', [45307]],
      ['=SUM({1,"2",true},1)', [2]],
      ['=SUM(,1)', [1]],
      ['=SUM(TRUE)', [1]],
      ['=AVERAGE({1,"x",3})', [2]],
      ['=AVERAGE(Z99)', ['#DIV/0!']],
      ['=MIN("x",2)', ['#VALUE!']],
      ['=MIN({1,2})', [1]],
      ['=MIN(Z99)', [0]],
      ['=MAX({"x",5})', [5]],
      ['=MEDIAN({1,"x",3})', [2]],
      ['=MEDIAN(Z99)', ['#NUM!']],
      ['=PRODUCT({1,2,"x"})', [2]],
      ['=PRODUCT("3",2)', [6]],
      ['=COUNT("2",1,true)', [3]],
      ['=COUNT({1,"2",true})', [1]],
      ['=COUNT(Z99)', [0]],
      ['=COUNTA("",1)', [2]],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });

    it('COUNTA counts empty strings in ranges but not blanks', () => {
      expect(
        evaluate('=COUNTA(A1:C1)', [
          [0, 0, ''],
          [0, 1, null],
          [0, 2, 1],
        ]),
      ).toEqual([2]);
    });

    it('COUNTBLANK counts blanks and empty strings', () => {
      expect(
        evaluate('=COUNTBLANK(A1:C1)', [
          [0, 0, ''],
          [0, 1, null],
          [0, 2, 1],
        ]),
      ).toEqual([2]);
    });
  });

  describe('modes', () => {
    it.each([
      ['=MODESNGL({1,2,2,3})', [2]],
      ['=MODESNGL({1,2,3})', ['#N/A']],
      ['=MODEMULT({1,1,2,2,3})', [1, 2]],
      ['=MODEMULT({1,2,3})', ['#N/A']],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('LARGE / SMALL', () => {
    it.each([
      ['=LARGE({1,5,2},2)', [2]],
      ['=LARGE({1,"x",5,2},2)', [2]],
      ['=LARGE({1,2},3)', ['#NUM!']],
      ['=SMALL({3,"x",1},2)', [3]],
      ['=SMALL({3,"x",1},5)', ['#NUM!']],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('criteria functions: wildcards and case-insensitivity', () => {
    it.each([
      ['=COUNTIF({"apple";"banana"},"ap*")', [1]],
      ['=COUNTIF({"APPLE"},"apple")', [1]],
      ['=COUNTIF({1;"5";"x"},5)', [1]],
      ['=COUNTIF({1;"5"},"5")', [1]],
      ['=COUNTIF({1;2},">=2")', [1]],
      ['=COUNTIF({"a";"b"},">a")', [1]],
      ['=COUNTIF({1;"5"},"<>1")', [1]],
      ['=COUNTIF({"a*b";"axb"},"a~*b")', [1]],
      ['=SUMIF({1;2;3},">1",{10;"a";30})', [30]],
      ['=SUMIF({1;2;3},">1")', [5]],
      ['=SUMIF({"a";"b"},"a")', [0]],
      ['=SUMIF({1;2},">0",{1;2})', [3]],
      ['=AVERAGEIF({"apple";"banana"},"ap*",{1;2})', [1]],
      ['=AVERAGEIF({"banana"},"zzz",{1})', ['#DIV/0!']],
      ['=COUNTIFS({"apple";"apricot"},"ap*",{1;2},">1")', [1]],
      ['=SUMIFS({1;5},{"apple";"apricot"},"ap*")', [6]],
      ['=AVERAGEIFS({1;5},{"apple";"apricot"},"ap*")', [3]],
      ['=MAXIFS({1;5},{"apple";"apricot"},"ap*")', [5]],
      ['=MAXIFS({1;5},{"apple";"banana"},"zzz")', [0]],
      ['=MINIFS({1;5},{"apple";"apricot"},"ap*")', [1]],
      ['=MINIFS({1;5},{"apple";"banana"},"zzz")', [0]],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });

    it('COUNTIF matches blank cells with an empty criterion', () => {
      expect(
        evaluate('=COUNTIF(A1:B1,"")', [
          [0, 0, null],
          [0, 1, ''],
        ]),
      ).toEqual([2]);
    });

    it('COUNTIF matches booleans only against booleans', () => {
      expect(
        evaluate('=COUNTIF(A1:B1,TRUE)', [
          [0, 0, true],
          [0, 1, 1],
        ]),
      ).toEqual([1]);
    });

    it('mismatched criteria ranges report #VALUE!', () => {
      expectFormula('=SUMIFS({1;2},{1,2},">0")', ['#VALUE!']);
    });
  });

  describe('lookup functions', () => {
    it.each([
      ['=VLOOKUP(3,{1,4;3,4},2,FALSE)', [4]],
      ['=VLOOKUP("ap*",{"apple",1;"banana",2},2,FALSE)', [1]],
      ['=VLOOKUP("APPLE",{"apple",1},2,FALSE)', [1]],
      ['=VLOOKUP(5,{1,"a";10,"b"},2,TRUE)', ['a']],
      ['=VLOOKUP(15,{1,"a";10,"b"},2,TRUE)', ['b']],
      ['=VLOOKUP(0.5,{1,"a";10,"b"},2,TRUE)', ['#N/A']],
      ['=VLOOKUP(2,{"1",9},2,FALSE)', ['#N/A']],
      ['=VLOOKUP(1,{1,"a"},3,FALSE)', ['#REF!']],
      ['=VLOOKUP(1,{1,"a"},0,FALSE)', ['#VALUE!']],
      ['=HLOOKUP("AP*",{"apple","x"},1,FALSE)', ['apple']],
      ['=HLOOKUP("AP*",{"apple","x"},2,FALSE)', ['#REF!']],
      ['=MATCH("AP*",{"apple";"x"},0)', [1]],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });

    it('exact lookup into a blank cell yields 0', () => {
      expect(evaluate('=VLOOKUP(1,A1:B1,2,FALSE)', [[0, 0, 1]])).toEqual([0]);
    });
  });

  describe('SWITCH compares text case-insensitively', () => {
    it.each([
      ['=SWITCH("a","A",1,"no")', [1]],
      ['=SWITCH(2,1,"a",2,"b")', ['b']],
      ['=SWITCH(9,1,"a")', ['#N/A']],
      ['=SWITCH(9,1,"a","d")', ['d']],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('text functions coerce numbers and blanks like Excel', () => {
    it.each([
      ['=LEN(123)', [3]],
      ['=LEN(true)', [4]],
      ['=LEN(Z99)', [0]],
      ['=LEFT(123.45,4)', ['123.']],
      ['=LEFT("abc")', ['a']],
      ['=LEFT("abc",-1)', ['#VALUE!']],
      ['=RIGHT("abc")', ['c']],
      ['=MID("abcdef",2,3)', ['bcd']],
      ['=MID("abc",0,1)', ['#VALUE!']],
      ['=FIND("B","aBxd")', [2]],
      ['=FIND("b","aBxd")', ['#VALUE!']],
      ['=SEARCH("b?d","aBxd")', [2]],
      ['=SEARCH("B","abc")', [2]],
      ['=SEARCH("a*b","xxabcb")', [3]],
      ['=SUBSTITUTE(123,2,"X")', ['1X3']],
      ['=SUBSTITUTE("a-a-a","a","b",2)', ['a-b-a']],
      ['=SUBSTITUTE("abc","","x")', ['abc']],
      ['=SUBSTITUTE("abc","a","x",5)', ['abc']],
      ['=REPLACE(123456,2,3,"X")', ['1X56']],
      ['=REPLACE("abcdef",2,0,"X")', ['aXbcdef']],
      ['=REPT("ab",2)', ['abab']],
      ['=REPT("a",-1)', ['#VALUE!']],
      ['=TRIM("  a  b  ")', ['a b']],
      ['=UPPER(true)', ['TRUE']],
      ['=PROPER("hello world")', ['Hello World']],
      ['=EXACT(1,"1")', [true]],
      ['=EXACT("a","A")', [false]],
      ['=CHAR(65)', ['A']],
      ['=CHAR(0)', ['#VALUE!']],
      ['=CHAR(256)', ['#VALUE!']],
      ['=CONCATENATE(1,"-",true)', ['1-TRUE']],
      ['=CONCATENATE(Z99,"!")', ['!']],
      ['=TEXT(45292,"yyyy-mm-dd")', ['2024-01-01']],
      ['=TEXT(12,"0000")', ['0012']],
      ['=TEXT(0.75,"hh:mm")', ['18:00']],
      ['=TEXT(0.5,"0%")', ['50%']],
      ['=TEXT("abc","0.00")', ['abc']],
      ['=TEXT("abc","@")', ['abc']],
      ['=TEXT(1234.5,"#,##0.00")', ['1,234.50']],
      ['=TEXT(true,"0")', ['TRUE']],
      ['=VALUE("1,234.5")', [1234.5]],
      ['=VALUE("12%")', [0.12]],
      ['=VALUE("$1.5")', [1.5]],
      ['=VALUE("x")', ['#VALUE!']],
      ['=VALUE("")', ['#VALUE!']],
      ['=VALUE(Z99)', [0]],
      ['=VALUE("2024-01-15")', [45306]],
      ['="a"&(1/3)', ['a0.333333333333333']],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('date serial numbers', () => {
    it.each([
      ['=DATE(2024,1,15)', [45306]],
      ['=DATE(2024,1,15)-DATE(2024,1,1)', [14]],
      ['=DATEVALUE("2024-01-15")', [45306]],
      ['=DATEVALUE("2024/1/15")', [45306]],
      ['=DATEVALUE("1/15/2024")', [45306]],
      ['=DATEVALUE("1/15/24")', [45306]],
      ['=DATEVALUE("2024-01-15 12:00")', [45306.5]],
      ['=DATEVALUE("12:00")', [0.5]],
      ['=DATEVALUE("x")', ['#VALUE!']],
      ['=DATEVALUE(45306)', ['#VALUE!']],
      ['=TIMEVALUE("12:00 PM")', [0.5]],
      ['=TIMEVALUE("x")', ['#VALUE!']],
      ['=TIMEVALUE(0.5)', ['#VALUE!']],
      ['=YEAR("2024-01-15")', [2024]],
      ['=MONTH("2024-01-15")', [1]],
      ['=DAY("2024-01-15")', [15]],
      ['=YEAR(DATE(2024,1,15))', [2024]],
      ['=WEEKDAY(45292)', [2]],
      ['=WEEKDAY(45292,2)', [1]],
      ['=WEEKDAY(45292,3)', [0]],
      ['=WEEKDAY(45292,11)', [1]],
      ['=WEEKDAY(45292,17)', [2]],
      ['=WEEKNUM("2024-01-15")', [3]],
      ['=ISOWEEKNUM("2024-01-15")', [3]],
      ['=DAYS("2024-01-15","2024-01-01")', [14]],
      ['=DAYS360("2024-01-01","2024-03-01")', [60]],
      ['=DATEDIF("2023-01-31","2024-03-01","ym")', [1]],
      ['=YEARFRAC("2024-01-01","2024-07-01")', [0.5]],
      ['=EDATE("2024-01-31",1)', [45351]],
      ['=EOMONTH("2024-01-15",0)', [45322]],
      ['=NETWORKDAYS("2024-01-01","2024-01-31")', [23]],
      ['=WORKDAY("2024-01-01",5)', [45299]],
      ['=HOUR(0.75)', [18]],
      ['=MINUTE(0.75)', [0]],
      ['=SECOND(0.75)', [0]],
      ['=HOUR("2:30:45 PM")', [14]],
      ['=MINUTE("2:30:45 PM")', [30]],
      ['=SECOND("2:30:45 PM")', [45]],
      ['=HOUR("12:00 AM")', [0]],
      ['=HOUR("12:00 PM")', [12]],
      ['=HOUR(Z99)', [0]],
      ['="2024-01-15"+1', [45307]],
      ['="12:30"+0', [0.5208333333]],
      ['="1,234"+0', [1234]],
      ['="12%"+0', [0.12]],
      ['="abc"+1', ['#VALUE!']],
    ] as const)('%s', (formula, expected) => {
      const [value] = expected;
      if (typeof value === 'number' && !Number.isInteger(value)) {
        const { result } = parseFormula(formula, coord(0, 0), new CellDataMapImpl());
        expect(result[0]).toBeCloseTo(value, 8);
      } else {
        expectFormula(formula, [...expected]);
      }
    });
  });

  describe('legacy FLOOR / CEILING sign rules', () => {
    it.each([
      ['=FLOOR(4.5,2)', [4]],
      ['=FLOOR(-4.5,-2)', [-4]],
      ['=FLOOR(-4.5,2)', ['#NUM!']],
      ['=FLOOR(4.5,-2)', ['#NUM!']],
      ['=FLOOR(4.5,0)', ['#DIV/0!']],
      ['=CEILING(4.5,2)', [6]],
      ['=CEILING(-4.5,2)', [-4]],
      ['=CEILING(-4.5,-2)', [-6]],
      ['=CEILING(4.5,-2)', ['#NUM!']],
      ['=CEILING(4.5,0)', [0]],
      ['=FLOOR.MATH(-4.5,2)', [-6]],
      ['=CEILING.MATH(4.5)', [5]],
      ['=MROUND(10,3)', [9]],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('SUMPRODUCT treats non-numeric entries as zero', () => {
    it.each([
      ['=SUMPRODUCT({1,2},{3,"a"})', [3]],
      ['=SUMPRODUCT({1,"a",3})', [4]],
      ['=SUMPRODUCT({1,2},{3,4})', [11]],
      ['=SUMPRODUCT({1,2},{1;2})', ['#VALUE!']],
    ] as const)('%s', (formula, expected) => {
      expectFormula(formula, [...expected]);
    });
  });

  describe('scalar functions broadcast over arrays (dynamic arrays)', () => {
    it.each([
      ['=LEN({1,22,333})', [[1, 2, 3]]],
      ['=ROUND({1.55,2.44},1)', [[1.6, 2.4]]],
      ['=ABS({-1,2})', [[1, 2]]],
      ['=LEFT({"abc";"de"},1)', [['a'], ['d']]],
      ['=CONCATENATE({1,2},"!")', [['1!', '2!']]],
    ] as const)('%s', (formula, expected) => {
      expectSpill(formula, JSON.parse(JSON.stringify(expected)));
    });

    it('single-cell references unwrap to scalars', () => {
      expect(evaluate('=LEN(A1)', [[0, 0, 123.45]])).toEqual([6]);
      expect(evaluate('=ROUND(A1,1)', [[0, 0, 123.45]])).toEqual([123.5]);
      expect(evaluate('=ABS(A1)', [[0, 0, 123.45]])).toEqual([123.45]);
      expect(evaluate('=ABS(Z99)')).toEqual([0]);
    });

    it('broadcast results feed back into aggregators', () => {
      expectFormula('=SUM(LEN({1,22}))', [3]);
    });
  });

  describe('blank cells and booleans in scalar contexts', () => {
    it('blank references coerce to zero or empty text', () => {
      expect(evaluate('=Z99')).toEqual([0]);
      expect(evaluate('=Z99&"!"')).toEqual(['!']);
      expect(evaluate('=IF(Z99,1,2)')).toEqual([2]);
      expect(evaluate('=A1+Z99', [[0, 0, 5]])).toEqual([5]);
    });
  });
});
