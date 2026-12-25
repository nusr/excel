import { Token } from './token';
import {
  Expression,
  GroupExpression,
  PostUnaryExpression,
  BinaryExpression,
  UnaryExpression,
  CallExpression,
  LiteralExpression,
  CellRangeExpression,
  CellExpression,
  StructuredReferenceExpression,
  ArrayExpression,
  MissingExpression,
  SpillExpression,
  InvokeExpression,
  IntersectionExpression,
  ReferenceListExpression,
} from './expression';
import { getCustomError } from './functions';
import { TokenType } from '../types';
import type { SheetReference } from './scanner';

export class Parser {
  private readonly tokens: Token[];
  private readonly sheetRefs: SheetReference[];
  private sheetRefIdx = 0;
  private current = 0;
  constructor(tokens: Token[], sheetRefs: SheetReference[] = []) {
    this.tokens = tokens;
    this.sheetRefs = sheetRefs;
  }
  parse(): Expression[] {
    const expression = this.expression();
    this.expect(TokenType.EOF);
    return [expression];
  }
  private expression(): Expression {
    return this.comparison();
  }
  private comparison(): Expression {
    let expr = this.concatenate();
    while (
      this.match(
        TokenType.EQUAL,
        TokenType.NOT_EQUAL,
        TokenType.GREATER,
        TokenType.GREATER_EQUAL,
        TokenType.LESS,
        TokenType.LESS_EQUAL,
      )
    ) {
      const operator = this.previous();
      const right = this.concatenate();
      expr = new BinaryExpression(expr, operator, right);
    }
    return expr;
  }
  private concatenate(): Expression {
    let expr = this.term();
    while (this.match(TokenType.CONCATENATE)) {
      const operator = this.previous();
      const right = this.term();
      expr = new BinaryExpression(expr, operator, right);
    }
    return expr;
  }
  private term(): Expression {
    let expr = this.factor();
    while (this.match(TokenType.PLUS, TokenType.MINUS)) {
      const operator = this.previous();
      const right = this.factor();
      expr = new BinaryExpression(expr, operator, right);
    }
    return expr;
  }
  private factor(): Expression {
    let expr = this.expo();
    while (this.match(TokenType.SLASH, TokenType.STAR)) {
      const operator = this.previous();
      const right = this.expo();
      expr = new BinaryExpression(expr, operator, right);
    }
    return expr;
  }
  private expo(): Expression {
    let expr = this.unary();
    while (this.match(TokenType.EXPONENT)) {
      const operator = this.previous();
      const right = this.unary();
      expr = new BinaryExpression(expr, operator, right);
    }
    return expr;
  }

  private unary(): Expression {
    if (this.match(TokenType.PLUS, TokenType.MINUS)) {
      const operator = this.previous();
      const right = this.unary();
      return new UnaryExpression(operator, right);
    }
    return this.postUnary();
  }
  private postUnary(): Expression {
    let expr = this.intersection();
    while (this.match(TokenType.PERCENT)) {
      const operator = this.previous();
      expr = new PostUnaryExpression(operator, expr);
    }
    return expr;
  }
  /** Excel's intersection operator: two references separated by a blank (`A1:B5 B1:C5`). */
  private intersection(): Expression {
    let expr = this.invocation();
    while (this.match(TokenType.EMPTY_CHAR)) {
      const right = this.invocation();
      expr = new IntersectionExpression(expr, right);
    }
    return expr;
  }
  /** Calls the result of an expression, e.g. `LAMBDA(x,x*2)(3)`. */
  private invocation(): Expression {
    let expr = this.cellRange();
    while (this.match(TokenType.LEFT_BRACKET)) {
      const params: Expression[] = [];
      if (!this.check(TokenType.RIGHT_BRACKET)) {
        do {
          params.push(
            this.check(TokenType.COMMA) || this.check(TokenType.RIGHT_BRACKET)
              ? new MissingExpression()
              : this.expression(),
          );
        } while (this.match(TokenType.COMMA));
      }
      this.expect(TokenType.RIGHT_BRACKET);
      expr = new InvokeExpression(expr, params);
    }
    return expr;
  }
  private cellRange(): Expression {
    let expr = this.sheetRange();
    while (this.match(TokenType.COLON)) {
      const operator = this.previous();
      const right = this.sheetRange();
      const realRight = this.convertToCellExpression(right);
      const realLeft = this.convertToCellExpression(expr);
      expr = new CellRangeExpression(realLeft, operator, realRight);
    }
    return expr;
  }
  private convertToCellExpression(expr: Expression): Expression {
    if (
      expr instanceof CellExpression ||
      expr instanceof CallExpression ||
      expr instanceof GroupExpression
    ) {
      return expr;
    }
    if (expr instanceof LiteralExpression && expr.value.type === TokenType.NUMBER) {
      return new CellExpression(expr.value, undefined);
    }
    throw getCustomError('#NAME?');
  }
  private sheetRange(): Expression {
    if (this.match(TokenType.SHEET_NAME)) {
      const name = this.previous();
      // Look up the matching workbook prefix (external `[Book.xlsx]`) in scanner's sheetRefs.
      let workbook: string | undefined;
      if (this.sheetRefIdx < this.sheetRefs.length) {
        const ref = this.sheetRefs[this.sheetRefIdx++];
        if (ref?.name === name.value) workbook = ref.workbook;
      }
      let expr = this.call();
      if (
        expr instanceof LiteralExpression &&
        expr.value.type === TokenType.NUMBER &&
        this.check(TokenType.COLON)
      ) {
        expr = this.convertToCellExpression(expr);
      }
      if (expr instanceof CellExpression) {
        const cell = new CellExpression(expr.value, name, workbook);
        return this.match(TokenType.SPILL) ? new SpillExpression(cell) : cell;
      }
      throw getCustomError('#REF!');
    }
    const expr = this.call();
    return this.match(TokenType.SPILL) ? new SpillExpression(expr) : expr;
  }
  private call(): Expression {
    while (
      this.match(TokenType.EXCEL_FUNCTION, TokenType.REF_FUNCTION, TokenType.REF_FUNCTION_COND)
    ) {
      const name = this.previous();
      const params: Expression[] = [];
      if (!this.check(TokenType.RIGHT_BRACKET)) {
        do {
          params.push(
            this.check(TokenType.COMMA) || this.check(TokenType.RIGHT_BRACKET)
              ? new MissingExpression()
              : this.expression(),
          );
        } while (this.match(TokenType.COMMA));
      }
      this.expect(TokenType.RIGHT_BRACKET);
      return new CallExpression(name, params);
    }
    return this.primary();
  }
  private primary(): Expression {
    if (this.match(TokenType.lEFT_BRACE)) {
      const list: Expression[] = [];
      const widths: number[] = [];
      do {
        const start = list.length;
        do {
          list.push(this.expression());
        } while (this.match(TokenType.COMMA));
        widths.push(list.length - start);
      } while (this.match(TokenType.SEMICOLON));
      this.expect(TokenType.RIGHT_BRACE);
      if (widths.some((width) => width !== widths[0])) throw getCustomError('#VALUE!');
      return new ArrayExpression(list, widths[0]);
    }
    if (this.match(TokenType.LEFT_BRACKET)) {
      const list = [this.expression()];
      while (this.match(TokenType.COMMA)) list.push(this.expression());
      this.expect(TokenType.RIGHT_BRACKET);
      return list.length === 1 ? new GroupExpression(list[0]) : new ReferenceListExpression(list);
    }
    if (
      this.match(
        TokenType.NUMBER,
        TokenType.STRING,
        TokenType.BOOL,
        TokenType.ERROR,
        TokenType.ERROR_REF,
      )
    ) {
      return new LiteralExpression(this.previous());
    }
    if (
      this.match(
        TokenType.CELL,
        TokenType.COLUMN,
        TokenType.ROW,
        TokenType.DEFINED_NAME,
        TokenType.R1C1,
      )
    ) {
      const token = this.previous();
      return new CellExpression(token, undefined, token.workbook);
    }
    if (this.match(TokenType.STRUCTURED_REFERENCE)) {
      const token = this.previous();
      return new StructuredReferenceExpression(token, token.workbook);
    }
    throw getCustomError('#VALUE!');
  }
  private match(...types: TokenType[]): boolean {
    const { type } = this.peek();
    if (types.includes(type)) {
      this.next();
      return true;
    }
    return false;
  }
  private previous(): Token {
    return this.tokens[this.current - 1];
  }
  private check(type: TokenType): boolean {
    return this.peek().type === type;
  }
  private expect(type: TokenType): Token {
    if (this.check(type)) {
      this.next();
      return this.previous();
    } else {
      throw getCustomError('#VALUE!');
    }
  }
  private next() {
    this.current++;
  }
  private peek(): Token {
    if (this.current < this.tokens.length) {
      return this.tokens[this.current];
    }
    return new Token(TokenType.EOF, '');
  }
}
