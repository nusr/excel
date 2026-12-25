import type { TokenType } from '../types';

export class Token {
  type: TokenType;
  value: string;
  /** External workbook prefix (`[Book.xlsx]`) scanned in front of this token, if any. */
  workbook?: string;
  constructor(type: TokenType, value: string, workbook?: string) {
    this.type = type;
    this.value = value;
    this.workbook = workbook;
  }
  toString(): string {
    return this.value;
  }
}
