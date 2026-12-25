import type { Token } from './token';
import { TokenType } from '../types';

export interface Visitor {
  visitBinaryExpression: (expr: BinaryExpression) => any;
  visitUnaryExpression: (expr: UnaryExpression) => any;
  visitPostUnaryExpression: (expr: PostUnaryExpression) => any;
  visitLiteralExpression: (expr: LiteralExpression) => any;
  visitCellExpression: (expr: CellExpression) => any;
  visitStructuredReference: (expr: StructuredReferenceExpression) => any;
  visitCellRangeExpression: (expr: CellRangeExpression) => any;
  visitIntersectionExpression: (expr: IntersectionExpression) => any;
  visitReferenceListExpression: (expr: ReferenceListExpression) => any;
  visitSpillExpression: (expr: SpillExpression) => any;
  visitInvokeExpression: (expr: InvokeExpression) => any;
  visitCallExpression: (expr: CallExpression) => any;
  visitGroupExpression: (expr: GroupExpression) => any;
  visitArrayExpression: (expr: ArrayExpression) => any;
  visitMissingExpression: (expr: MissingExpression) => any;
}

export interface Expression {
  accept: (visitor: Visitor) => any;
  toString: () => string;
}

export class BinaryExpression implements Expression {
  readonly left: Expression;
  readonly right: Expression;
  readonly operator: Token;
  constructor(left: Expression, operator: Token, right: Expression) {
    this.left = left;
    this.operator = operator;
    this.right = right;
  }
  accept(visitor: Visitor) {
    return visitor.visitBinaryExpression(this);
  }
  toString(): string {
    return `${this.left.toString()}${this.operator.toString()}${this.right.toString()}`;
  }
}

export class UnaryExpression implements Expression {
  readonly right: Expression;
  readonly operator: Token;
  constructor(operator: Token, right: Expression) {
    this.operator = operator;
    this.right = right;
  }
  accept(visitor: Visitor) {
    return visitor.visitUnaryExpression(this);
  }
  toString(): string {
    return this.operator.toString() + this.right.toString();
  }
}

export class PostUnaryExpression implements Expression {
  readonly left: Expression;
  readonly operator: Token;
  constructor(operator: Token, left: Expression) {
    this.operator = operator;
    this.left = left;
  }
  accept(visitor: Visitor) {
    return visitor.visitPostUnaryExpression(this);
  }
  toString(): string {
    return this.left.toString() + this.operator.toString();
  }
}

export class LiteralExpression implements Expression {
  readonly value: Token;
  constructor(value: Token) {
    this.value = value;
  }
  accept(visitor: Visitor) {
    return visitor.visitLiteralExpression(this);
  }
  toString(): string {
    if (this.value.type === TokenType.STRING) return `"${this.value.value.replace(/"/g, '""')}"`;
    return this.value.toString();
  }
}

export class MissingExpression implements Expression {
  accept(visitor: Visitor) {
    return visitor.visitMissingExpression(this);
  }
  toString() {
    return '';
  }
}

export class CellExpression implements Expression {
  readonly value: Token;
  readonly sheetName: Token | undefined;
  /** External workbook prefix (e.g. `"[Book.xlsx]"`) or undefined for same-book refs. */
  readonly workbook: string | undefined;
  constructor(value: Token, sheetName: Token | undefined, workbook?: string) {
    this.value = value;
    this.sheetName = sheetName;
    this.workbook = workbook;
  }
  accept(visitor: Visitor) {
    return visitor.visitCellExpression(this);
  }
  toString(): string {
    const t = this.value.toString().toUpperCase();
    const prefix = this.workbook ?? '';
    if (this.sheetName) {
      let name = this.sheetName.toString();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        name = `'${name.replace(/'/g, "''")}'`;
      }
      return `${prefix}${name}!${t}`;
    } else {
      return `${prefix}${t}`;
    }
  }
}

export class StructuredReferenceExpression implements Expression {
  readonly value: Token;
  /** External workbook prefix (e.g. `"[Book.xlsx]"`) or undefined for same-book tables. */
  readonly workbook: string | undefined;
  constructor(value: Token, workbook?: string) {
    this.value = value;
    this.workbook = workbook;
  }
  accept(visitor: Visitor) {
    return visitor.visitStructuredReference(this);
  }
  toString(): string {
    return `${this.workbook ?? ''}${this.value.toString()}`;
  }
}

export class CallExpression implements Expression {
  readonly name: Token;
  readonly params: Expression[];
  constructor(name: Token, params: Expression[]) {
    this.name = name;
    this.params = params;
  }
  accept(visitor: Visitor) {
    return visitor.visitCallExpression(this);
  }
  toString(): string {
    return `${this.name.toString()}(${this.params.map((item) => item.toString()).join(',')})`;
  }
}

export class CellRangeExpression implements Expression {
  readonly right: Expression;
  readonly operator: Token;
  readonly left: Expression;
  constructor(left: Expression, operator: Token, right: Expression) {
    this.left = left;
    this.operator = operator;
    this.right = right;
  }
  accept(visitor: Visitor) {
    return visitor.visitCellRangeExpression(this);
  }
  toString(): string {
    return this.left.toString() + this.operator.toString() + this.right.toString();
  }
}

/** Intersection of two references, written as `A1:B5 B1:C5`. */
export class IntersectionExpression implements Expression {
  readonly left: Expression;
  readonly right: Expression;
  constructor(left: Expression, right: Expression) {
    this.left = left;
    this.right = right;
  }
  accept(visitor: Visitor) {
    return visitor.visitIntersectionExpression(this);
  }
  toString(): string {
    return `${this.left.toString()} ${this.right.toString()}`;
  }
}

/** Union of references inside parentheses, written as `(A1:B2,C3:D4)`. */
export class ReferenceListExpression implements Expression {
  readonly items: Expression[];
  constructor(items: Expression[]) {
    this.items = items;
  }
  accept(visitor: Visitor) {
    return visitor.visitReferenceListExpression(this);
  }
  toString(): string {
    return `(${this.items.map((item) => item.toString()).join(',')})`;
  }
}

export class SpillExpression implements Expression {
  readonly value: Expression;
  constructor(value: Expression) {
    this.value = value;
  }
  accept(visitor: Visitor) {
    return visitor.visitSpillExpression(this);
  }
  toString(): string {
    return `${this.value.toString()}#`;
  }
}

export class InvokeExpression implements Expression {
  readonly callee: Expression;
  readonly params: Expression[];
  constructor(callee: Expression, params: Expression[]) {
    this.callee = callee;
    this.params = params;
  }
  accept(visitor: Visitor) {
    return visitor.visitInvokeExpression(this);
  }
  toString(): string {
    return `${this.callee.toString()}(${this.params.map((item) => item.toString()).join(',')})`;
  }
}

export class GroupExpression implements Expression {
  readonly value: Expression;
  constructor(value: Expression) {
    this.value = value;
  }
  accept(visitor: Visitor) {
    return visitor.visitGroupExpression(this);
  }
  toString(): string {
    return `(${this.value.toString()})`;
  }
}

export class ArrayExpression implements Expression {
  readonly value: Expression[];
  constructor(
    value: Expression[],
    readonly rowWidth = value.length,
  ) {
    this.value = value;
  }
  accept(visitor: Visitor) {
    return visitor.visitArrayExpression(this);
  }
  toString(): string {
    const temp = this.value
      .map(
        (v, index) =>
          `${index === 0 ? '' : index % this.rowWidth === 0 ? ';' : ','}${v.toString()}`,
      )
      .join('');
    return `{${temp}}`;
  }
}
