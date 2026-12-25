import {
  ArrayExpression,
  BinaryExpression,
  CallExpression,
  CellExpression,
  CellRangeExpression,
  GroupExpression,
  IntersectionExpression,
  InvokeExpression,
  LiteralExpression,
  MissingExpression,
  PostUnaryExpression,
  ReferenceListExpression,
  SpillExpression,
  StructuredReferenceExpression,
  UnaryExpression,
  type Expression,
  type Visitor,
} from '../expression';
import { getCustomError } from '../functions';
import { Token } from '../token';
import { TokenType } from '../../types';
import { ERROR_SET, type ErrorTypes } from '../../util/constant';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

const visitor = {
  visitBinaryExpression: () => 'visitBinaryExpression',
  visitUnaryExpression: () => 'visitUnaryExpression',
  visitPostUnaryExpression: () => 'visitPostUnaryExpression',
  visitLiteralExpression: () => 'visitLiteralExpression',
  visitCellExpression: () => 'visitCellExpression',
  visitStructuredReference: () => 'visitStructuredReference',
  visitCellRangeExpression: () => 'visitCellRangeExpression',
  visitIntersectionExpression: () => 'visitIntersectionExpression',
  visitReferenceListExpression: () => 'visitReferenceListExpression',
  visitSpillExpression: () => 'visitSpillExpression',
  visitInvokeExpression: () => 'visitInvokeExpression',
  visitCallExpression: () => 'visitCallExpression',
  visitGroupExpression: () => 'visitGroupExpression',
  visitArrayExpression: () => 'visitArrayExpression',
  visitMissingExpression: () => 'visitMissingExpression',
} satisfies Visitor;

// Every expression node must have exactly one visitor entry, and vice versa.
export type _VisitorIsExhaustive = Expect<Equal<keyof typeof visitor, keyof Visitor>>;

// Adding an error type without teaching `getCustomError` about it breaks the build.
const errorHandlers: Record<ErrorTypes, true> = {
  '#DIV/0!': true,
  '#NULL!': true,
  '#NUM!': true,
  '#REF!': true,
  '#VALUE!': true,
  '#N/A': true,
  '#NAME?': true,
  '#SPILL!': true,
  '#CALC!': true,
  '#GETTING_DATA': true,
};

export type _ErrorTypesAreCovered = Expect<Equal<keyof typeof errorHandlers, ErrorTypes>>;

const numberToken = new Token(TokenType.NUMBER, '1');
const literal = new LiteralExpression(numberToken);
const operator = new Token(TokenType.PLUS, '+');

const nodes: Array<[Expression, keyof Visitor]> = [
  [new BinaryExpression(literal, operator, literal), 'visitBinaryExpression'],
  [new UnaryExpression(operator, literal), 'visitUnaryExpression'],
  [new PostUnaryExpression(operator, literal), 'visitPostUnaryExpression'],
  [literal, 'visitLiteralExpression'],
  [new CellExpression(new Token(TokenType.CELL, 'A1'), undefined), 'visitCellExpression'],
  [
    new StructuredReferenceExpression(new Token(TokenType.STRUCTURED_REFERENCE, 'T[#All]')),
    'visitStructuredReference',
  ],
  [
    new CellRangeExpression(literal, new Token(TokenType.COLON, ':'), literal),
    'visitCellRangeExpression',
  ],
  [new IntersectionExpression(literal, literal), 'visitIntersectionExpression'],
  [new ReferenceListExpression([literal, literal]), 'visitReferenceListExpression'],
  [new SpillExpression(literal), 'visitSpillExpression'],
  [new InvokeExpression(literal, [literal]), 'visitInvokeExpression'],
  [
    new CallExpression(new Token(TokenType.EXCEL_FUNCTION, 'SUM'), [literal]),
    'visitCallExpression',
  ],
  [new GroupExpression(literal), 'visitGroupExpression'],
  [new ArrayExpression([literal]), 'visitArrayExpression'],
  [new MissingExpression(), 'visitMissingExpression'],
];

describe('type-level invariants', () => {
  test('every expression node dispatches to its own visitor method', () => {
    for (const [node, expected] of nodes) {
      expect(node.accept(visitor)).toBe(expected);
    }
    expect(new Set(nodes.map(([, name]) => name)).size).toBe(nodes.length);
  });

  test('every error type resolves to a concrete error object', () => {
    expect(new Set(Object.keys(errorHandlers))).toEqual(new Set(ERROR_SET));
    for (const type of Object.keys(errorHandlers) as ErrorTypes[]) {
      const error = getCustomError(type);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe(type);
    }
  });
});
