import * as fc from 'fast-check';
import * as formulajs from '@formulajs/formulajs';
import { parseFormula } from '../../eval';

interface ArithmeticSample {
  source: string;
  expected: number;
}

const arithmeticArb = fc.letrec<{ value: ArithmeticSample }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 3, depthSize: 'small' },
    fc.integer({ min: -20, max: 20 }).map((value) => ({ source: String(value), expected: value })),
    fc.tuple(tie('value'), tie('value')).map(([left, right]) => ({
      source: `(${left.source}+${right.source})`,
      expected: left.expected + right.expected,
    })),
    fc.tuple(tie('value'), tie('value')).map(([left, right]) => ({
      source: `(${left.source}-${right.source})`,
      expected: left.expected - right.expected,
    })),
    fc.tuple(tie('value'), tie('value')).map(([left, right]) => ({
      source: `(${left.source}*${right.source})`,
      expected: left.expected * right.expected,
    })),
    tie('value').map((item) => ({
      source: `-(${item.source})`,
      expected: -item.expected,
    })),
  ),
})).value;

describe('formula evaluation properties', () => {
  test('integer arithmetic matches the JavaScript reference result', () => {
    fc.assert(
      fc.property(arithmeticArb, ({ source, expected }) => {
        expect(parseFormula(`=${source}`).result).toEqual([expected]);
      }),
      { numRuns: 300 },
    );
  });

  test('function calls match the reference implementation', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1, maxLength: 4 }),
        (values) => {
          const list = values.join(',');
          expect(parseFormula(`=SUM(${list})`).result).toEqual([formulajs.SUM(...values)]);
          expect(parseFormula(`=MAX(${list})`).result).toEqual([formulajs.MAX(...values)]);
          expect(parseFormula(`=MIN(${list})`).result).toEqual([formulajs.MIN(...values)]);
          expect(parseFormula(`=AVERAGE(${list})`).result).toEqual([formulajs.AVERAGE(...values)]);
          expect(parseFormula(`=ABS(${values[0]})`).result).toEqual([formulajs.ABS(values[0])]);
          expect(parseFormula(`=ROUND(${values[0]},2)`).result).toEqual([
            formulajs.ROUND(values[0], 2),
          ]);
        },
      ),
      { numRuns: 200 },
    );
  });

  test('evaluation is deterministic and does not mutate the caller state', () => {
    fc.assert(
      fc.property(arithmeticArb, ({ source }) => {
        const first = parseFormula(`=${source}`);
        const second = parseFormula(`=${source}`);
        expect(second).toEqual(first);
        expect(first.expressionStr).toBe(source);
      }),
      { numRuns: 200 },
    );
  });

  test('division by zero reports #DIV/0! instead of throwing', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (value) => {
        expect(parseFormula(`=${value}/0`).result).toEqual(['#DIV/0!']);
      }),
    );
  });
});
