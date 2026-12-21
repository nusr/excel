import * as fc from 'fast-check';
import { Parser } from '../../parser';
import { Scanner } from '../../scanner';

function canonical(source: string): string {
  return new Parser(new Scanner(source).scan())
    .parse()
    .map((expression) => expression.toString())
    .join('');
}

const columnArb = fc.constantFrom('A', 'B', 'C', 'D', 'E', 'F');
const rowArb = fc.integer({ min: 1, max: 20 });
const cellArb = fc
  .tuple(columnArb, rowArb)
  .chain(([column, row]) =>
    fc.constantFrom(`${column}${row}`, `Sheet1!${column}${row}`, `'My Sheet'!${column}${row}`),
  );

const numberArb = fc.oneof(
  fc.integer({ min: -99999, max: 99999 }).map(String),
  fc.integer({ min: 1, max: 999 }).map((value) => `0.${value}`),
);

const stringArb = fc.stringMatching(/^[A-Za-z0-9 _.-]{0,6}$/).map((value) => `"${value}"`);

const formulaArb = fc.letrec<{ expression: string }>((tie) => ({
  expression: fc.oneof(
    { maxDepth: 4, depthSize: 'small' },
    numberArb,
    stringArb,
    fc.constantFrom('TRUE', 'FALSE'),
    cellArb,
    fc.tuple(cellArb, cellArb).map(([left, right]) => `${left}:${right}`),
    fc.tuple(cellArb, cellArb).map(([left, right]) => `(${left},${right})`),
    fc
      .tuple(
        fc.constantFrom('SUM', 'ABS', 'MAX', 'MIN', 'ROUND', 'IF', 'CONCAT'),
        fc.array(tie('expression'), { maxLength: 3 }),
      )
      .map(([name, args]) => `${name}(${args.join(',')})`),
    fc.constantFrom('SUM(1,)', '"he said ""hi"""', 'A1#'),
    fc
      .tuple(fc.constantFrom('-', '+'), tie('expression'))
      .map(([operator, value]) => `${operator}${value}`),
    tie('expression').map((value) => `${value}%`),
    fc
      .tuple(
        tie('expression'),
        fc.constantFrom('+', '-', '*', '/', '&', '>=', '<>'),
        tie('expression'),
      )
      .map(([left, operator, right]) => `${left}${operator}${right}`),
    tie('expression').map((value) => `(${value})`),
    fc.tuple(tie('expression'), tie('expression')).map(([left, right]) => `{${left},${right}}`),
  ),
})).expression;

describe('formula parse/print round-trip properties', () => {
  test('printing a parsed formula is a fixed point', () => {
    fc.assert(
      fc.property(formulaArb, (source) => {
        const printed = canonical(source);
        expect(canonical(printed)).toBe(printed);
      }),
      { numRuns: 300 },
    );
  });

  test('every generated formula parses without throwing', () => {
    fc.assert(
      fc.property(formulaArb, (source) => {
        expect(() => canonical(source)).not.toThrow();
      }),
      { numRuns: 300 },
    );
  });
});
