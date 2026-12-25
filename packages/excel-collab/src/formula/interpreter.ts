import { SheetRange, mergeRange, parseReference, parseR1C1 } from '../util';
import { TokenType } from '../types';

import type { CellDataMap, ResultType, IRange } from '../types';
import type { Visitor, Expression, PostUnaryExpression } from './expression';
import {
  BinaryExpression,
  UnaryExpression,
  CellExpression,
  StructuredReferenceExpression,
  CallExpression,
  LiteralExpression,
  GroupExpression,
  ArrayExpression,
  CellRangeExpression,
  MissingExpression,
  SpillExpression,
  InvokeExpression,
  IntersectionExpression,
  ReferenceListExpression,
} from './expression';
import { anyError } from '../util';
import { getCustomError } from './functions';
import { BYCOL, BYROW, MAKEARRAY, MAP, REDUCE, SCAN } from './lambdaHelpers';
import type { LambdaInvoker } from './lambdaHelpers';
import { GROUPBY, PIVOTBY, normalizeGroupOptions } from './groupby';
import type { GroupAggregate, GroupAggregator, RelativeTotals } from './groupby';
import { coerceNumericText, generalNumberToText } from './excelFunctions';
import { Scanner } from './scanner';
import { Parser } from './parser';
import { convertDateToNumber } from './numberFormat';
import { parseStructuredReference } from './structuredReference';
import { resolveExternalName, resolveExternalTable } from './externalWorkbook';

type Scalar = ResultType | null;
type Value = Scalar | SheetRange | Value[] | LambdaFunction;

/** Closure produced by `LAMBDA`: parameter names, body expression and captured scope. */
class LambdaFunction {
  constructor(
    readonly params: string[],
    readonly body: Expression,
    readonly closure: Map<string, Value>,
    /** Parameters that were already omitted when the closure was created; see `ISOMITTED`. */
    readonly omitted: ReadonlySet<string>,
  ) {}
}

/** Marker for an argument slot the caller left empty, so `ISOMITTED` can report it. */
const OMITTED_ARGUMENT = Symbol('omitted-argument');

export class Interpreter implements Visitor {
  private readonly expressions: Expression[];
  private readonly cellDataMap: CellDataMap;
  /** Names bound by `LET` / `LAMBDA`; shadow defined names only inside the current call. */
  private scope = new Map<string, Value>();
  /** Parameters of the current lambda that the caller omitted, reported by `ISOMITTED`. */
  private omitted = new Set<string>();
  private currentCoord: Pick<IRange, 'sheetId' | 'row' | 'col'>;
  constructor(
    expressions: Expression[],
    currentCoord: Pick<IRange, 'sheetId' | 'row' | 'col'>,
    cellDataMap: CellDataMap,
  ) {
    this.expressions = expressions;
    this.cellDataMap = cellDataMap;
    this.currentCoord = currentCoord;
  }
  interpret(): ResultType[] {
    return this.interpretResult().result;
  }
  interpretResult(): { result: ResultType[]; array?: ResultType[][] } {
    const values = this.expressions.map((item) => this.evaluate(item));
    const result = values.flatMap((item) => this.flatten(item));
    const value = values.length === 1 ? values[0] : undefined;
    const array =
      value instanceof SheetRange || Array.isArray(value)
        ? this.matrix(value).map((row) => row.map((item) => item ?? 0))
        : undefined;
    return { result, ...(array ? { array } : {}) };
  }

  visitBinaryExpression(data: BinaryExpression): Value {
    const left = this.evaluate(data.left);
    const right = this.evaluate(data.right);
    return this.mapBinary(left, right, (leftValue, rightValue) => {
      switch (data.operator.type) {
        case TokenType.MINUS:
          return this.parseNumber(leftValue) - this.parseNumber(rightValue);
        case TokenType.PLUS:
          return this.parseNumber(leftValue) + this.parseNumber(rightValue);
        case TokenType.SLASH: {
          const divisor = this.parseNumber(rightValue);
          if (divisor === 0) throw getCustomError('#DIV/0!');
          return this.parseNumber(leftValue) / divisor;
        }
        case TokenType.STAR:
          return this.parseNumber(leftValue) * this.parseNumber(rightValue);
        case TokenType.EXPONENT:
          return Math.pow(this.parseNumber(leftValue), this.parseNumber(rightValue));
        case TokenType.EQUAL:
          return this.compare(leftValue, rightValue) === 0;
        case TokenType.NOT_EQUAL:
          return this.compare(leftValue, rightValue) !== 0;
        case TokenType.GREATER:
          return this.compare(leftValue, rightValue) > 0;
        case TokenType.GREATER_EQUAL:
          return this.compare(leftValue, rightValue) >= 0;
        case TokenType.LESS:
          return this.compare(leftValue, rightValue) < 0;
        case TokenType.LESS_EQUAL:
          return this.compare(leftValue, rightValue) <= 0;
        case TokenType.CONCATENATE:
          return this.text(leftValue) + this.text(rightValue);
        default:
          throw getCustomError('#GETTING_DATA');
      }
    });
  }
  visitCallExpression(expr: CallExpression): Value {
    const name = expr.name.value;
    const bound = this.scope.get(name.toLowerCase());
    if (bound instanceof LambdaFunction) return this.invoke(bound, expr.params);
    const argument = (index: number) => this.evaluate(expr.params[index]);
    const scalar = (index: number) => this.getOneValue(argument(index));
    if (name === 'IF') {
      this.checkArity(expr, 2, 3);
      return this.boolean(scalar(0)) ? argument(1) : expr.params.length === 3 ? argument(2) : false;
    }
    if (name === 'CHOOSE') {
      this.checkArity(expr, 2, 255);
      const index = Math.trunc(this.parseNumber(scalar(0)));
      if (index < 1 || index >= expr.params.length) throw getCustomError('#VALUE!');
      return argument(index);
    }
    if (name === 'IFERROR' || name === 'IFNA') {
      this.checkArity(expr, 2, 2);
      try {
        const value = argument(0);
        if (value instanceof SheetRange) this.matrix(value);
        else this.flatten(value);
        return value;
      } catch (error) {
        const code = anyError(error);
        if (!code || (name === 'IFNA' && code !== '#N/A')) throw error;
        return argument(1);
      }
    }
    if (name === 'INDEX') return this.index(expr);
    if (name === 'OFFSET') return this.offset(expr);
    if (name === 'INDIRECT') return this.indirect(expr);
    if (name === 'LET') return this.letExpression(expr);
    if (name === 'LAMBDA') return this.lambdaExpression(expr);
    if (name === 'ISOMITTED') {
      this.checkArity(expr, 1, 1);
      return this.isOmitted(expr.params[0]);
    }
    if (['MAP', 'REDUCE', 'SCAN', 'MAKEARRAY', 'BYROW', 'BYCOL'].includes(name)) {
      return this.lambdaHelper(expr);
    }
    if (name === 'GROUPBY' || name === 'PIVOTBY') return this.groupbyHelper(expr);
    if (
      [
        'ISERROR',
        'ISERR',
        'ISNA',
        'ISBLANK',
        'ISLOGICAL',
        'ISNONTEXT',
        'ISNUMBER',
        'ISTEXT',
      ].includes(name)
    ) {
      this.checkArity(expr, 1, 1);
      let value: Scalar | Error;
      try {
        value = scalar(0);
      } catch (error) {
        const code = anyError(error);
        if (!code) throw error;
        value = getCustomError(code);
      }
      return this.functionValue(this.cellDataMap.getFunction(name)(value));
    }
    const callee = this.cellDataMap.getFunction(expr.name.value);
    if (callee && typeof callee === 'function') {
      const params = expr.params.map((item) => {
        if (item instanceof MissingExpression) return undefined;
        const value = this.evaluate(item);
        return value instanceof SheetRange ? this.matrix(value) : value;
      });
      return this.functionValue(callee(...params));
    }
    throw getCustomError('#NAME?');
  }
  visitCellExpression(data: CellExpression): Value {
    if (!data.sheetName) {
      const scoped = this.scope.get(data.value.value.toLowerCase());
      if (scoped !== undefined) return scoped;
    }
    if (data.workbook && !data.sheetName) {
      // `[Book.xlsx]Name` — a defined name of the external workbook, resolved through its snapshot.
      const snapshot = this.cellDataMap.getExternalWorkbook?.(data.workbook);
      if (!snapshot) throw getCustomError('#REF!');
      const value = resolveExternalName(snapshot, data.value.value);
      if (value === undefined) throw getCustomError('#NAME?');
      return value;
    }
    let sheetId = '';
    if (data.sheetName) {
      if (data.workbook) {
        // External workbook reference — delegate to resolver on CellDataMap.
        const external = this.cellDataMap.getExternalCell?.(
          data.workbook,
          data.sheetName.value,
          data.value.value,
        );
        if (external === undefined) throw getCustomError('#REF!');
        // Normalise IRange → SheetRange for downstream consumers.
        if (
          external &&
          typeof external === 'object' &&
          'sheetId' in external &&
          'rowCount' in external
        ) {
          return SheetRange.makeRange(external);
        }
        return external as any;
      }
      const sheetInfo = this.cellDataMap.getSheetInfo('', data.sheetName.value);
      if (!sheetInfo?.sheetId) {
        throw getCustomError('#REF!');
      }
      sheetId = sheetInfo.sheetId;
    }
    let range: SheetRange | undefined;
    if (
      [TokenType.DEFINED_NAME, TokenType.CELL, TokenType.COLUMN, TokenType.R1C1].includes(
        data.value.type,
      )
    ) {
      const defined = this.cellDataMap.getDefinedName(data.value.value);
      if (defined) range = SheetRange.makeRange(defined);
    }
    if (!range) {
      if (data.value.type === TokenType.R1C1) {
        range = parseR1C1(data.value.value, this.currentCoord);
      } else {
        range = parseReference(data.value.value);
      }
    }
    if (!range) {
      throw getCustomError(data.value.type === TokenType.DEFINED_NAME ? '#NAME?' : '#REF!');
    }
    if (sheetId) {
      range.sheetId = sheetId;
    }
    if (!range.sheetId)
      range.sheetId = this.currentCoord.sheetId || this.cellDataMap.getSheetInfo()?.sheetId || '';
    return range;
  }
  visitStructuredReference(expr: StructuredReferenceExpression): Value {
    const reference = parseStructuredReference(expr.value.value);
    if (!reference) throw getCustomError('#REF!');
    if (expr.workbook) {
      // `[Book.xlsx]Table1[Column]` — the table metadata rides along in the workbook snapshot.
      const snapshot = this.cellDataMap.getExternalWorkbook?.(expr.workbook);
      const value = resolveExternalTable(snapshot, reference, this.currentCoord.row);
      if (!value) throw getCustomError('#REF!');
      return value;
    }
    const sheetId = this.currentCoord.sheetId || this.cellDataMap.getSheetInfo()?.sheetId || '';
    const tables = this.cellDataMap.getTables();
    const table = reference.tableName
      ? tables.find((item) => item.name.toLowerCase() === reference.tableName.toLowerCase())
      : tables.find((item) => {
          const itemSheetId = item.range.sheetId || sheetId;
          const firstDataRow = item.range.row + Number(item.headerRow);
          const dataEndRow = item.range.row + item.range.rowCount - Number(item.totalRow);
          return (
            itemSheetId === sheetId &&
            this.currentCoord.row >= firstDataRow &&
            this.currentCoord.row < dataEndRow
          );
        });
    if (!table) throw getCustomError('#REF!');

    const columnIndex = reference.columnName
      ? table.columns.findIndex(
          (column) => column.name.toLowerCase() === reference.columnName?.toLowerCase(),
        )
      : undefined;
    if (columnIndex === -1) throw getCustomError('#REF!');
    const col = table.range.col + (columnIndex ?? 0);
    const colCount = columnIndex === undefined ? table.range.colCount : 1;
    let row = table.range.row + Number(table.headerRow);
    let rowCount = table.range.rowCount - Number(table.headerRow) - Number(table.totalRow);

    switch (reference.section) {
      case 'all':
        row = table.range.row;
        rowCount = table.range.rowCount;
        break;
      case 'headers':
        if (!table.headerRow) throw getCustomError('#REF!');
        row = table.range.row;
        rowCount = 1;
        break;
      case 'totals':
        if (!table.totalRow) throw getCustomError('#REF!');
        row = table.range.row + table.range.rowCount - 1;
        rowCount = 1;
        break;
      case 'thisRow': {
        const firstDataRow = table.range.row + Number(table.headerRow);
        const dataEndRow = table.range.row + table.range.rowCount - Number(table.totalRow);
        if (
          (table.range.sheetId || sheetId) !== sheetId ||
          this.currentCoord.row < firstDataRow ||
          this.currentCoord.row >= dataEndRow
        ) {
          throw getCustomError('#VALUE!');
        }
        row = this.currentCoord.row;
        rowCount = 1;
        break;
      }
    }

    if (rowCount === 0) return [];
    return new SheetRange(row, col, rowCount, colCount, table.range.sheetId || sheetId);
  }
  visitLiteralExpression(expr: LiteralExpression) {
    const { type, value } = expr.value;
    switch (type) {
      case TokenType.STRING:
        return value;
      case TokenType.NUMBER: {
        const number = Number(value);
        if (Number.isNaN(number)) throw getCustomError('#VALUE!');
        if (!Number.isFinite(number)) throw getCustomError('#NUM!');
        return number;
      }
      case TokenType.BOOL:
        return value === 'TRUE';
      case TokenType.ERROR:
      case TokenType.ERROR_REF: {
        const error = anyError(value);
        if (error) throw getCustomError(error);
        throw getCustomError('#VALUE!');
      }
      default:
        throw getCustomError('#VALUE!');
    }
  }
  visitUnaryExpression(data: UnaryExpression): Value {
    return this.mapUnary(this.evaluate(data.right), (value) => {
      const result = this.parseNumber(value);
      switch (data.operator.type) {
        case TokenType.MINUS:
          return -result;
        case TokenType.PLUS:
          return result;
        default:
          throw getCustomError('#VALUE!');
      }
    });
  }

  visitCellRangeExpression(expr: CellRangeExpression): any {
    switch (expr.operator.type) {
      case TokenType.COLON: {
        // `[Book.xlsx]Sheet1!A1:B2` is resolved by the host's read-only snapshot as a whole.
        const external = this.externalRange(expr);
        if (external !== undefined) return external;
        const a = this.evaluate(expr.left);
        let b: Value;
        if (
          expr.right instanceof CellExpression &&
          !expr.right.sheetName &&
          !this.cellDataMap.getDefinedName(expr.right.value.value) &&
          a instanceof SheetRange
        ) {
          b = this.visitCellExpression(expr.right);
          if (!(b instanceof SheetRange)) throw getCustomError('#REF!');
          b.sheetId = a.sheetId;
        } else {
          b = this.evaluate(expr.right);
        }
        if (!(a instanceof SheetRange) || !(b instanceof SheetRange)) throw getCustomError('#REF!');
        const result = mergeRange(a, b);
        if (!result) {
          throw getCustomError('#REF!');
        }
        return result;
      }
      default:
        throw getCustomError('#NAME?');
    }
  }
  /**
   * Resolves a range whose left side carries an external workbook prefix through
   * `CellDataMap.getExternalCell`, which receives the combined `A1:B2` reference. Returns
   * `undefined` when the range is not external so the local path can handle it.
   */
  private externalRange(expr: CellRangeExpression): Value | undefined {
    const left = expr.left;
    const right = expr.right;
    if (!(left instanceof CellExpression) || !left.workbook) return undefined;
    if (!(right instanceof CellExpression)) return undefined;
    if (right.workbook && right.workbook !== left.workbook) return undefined;
    const sheetName = left.sheetName?.value ?? '';
    if (right.sheetName && right.sheetName.value.toLowerCase() !== sheetName.toLowerCase()) {
      return undefined;
    }
    const external = this.cellDataMap.getExternalCell?.(
      left.workbook,
      sheetName,
      `${left.value.value}:${right.value.value}`,
    );
    if (external === undefined) throw getCustomError('#REF!');
    return this.functionValue(external);
  }

  visitGroupExpression(expr: GroupExpression): any {
    return this.evaluate(expr.value);
  }
  visitIntersectionExpression(expr: IntersectionExpression): Value {
    const left = this.evaluate(expr.left);
    const right = this.evaluate(expr.right);
    if (!(left instanceof SheetRange) || !(right instanceof SheetRange)) {
      throw getCustomError('#VALUE!');
    }
    if (left.sheetId !== right.sheetId) throw getCustomError('#NULL!');
    const leftSize = this.dimensions(left);
    const rightSize = this.dimensions(right);
    const row = Math.max(left.row, right.row);
    const col = Math.max(left.col, right.col);
    const rowEnd = Math.min(left.row + leftSize.rows, right.row + rightSize.rows);
    const colEnd = Math.min(left.col + leftSize.cols, right.col + rightSize.cols);
    if (row >= rowEnd || col >= colEnd) throw getCustomError('#NULL!');
    return new SheetRange(row, col, rowEnd - row, colEnd - col, left.sheetId);
  }
  visitReferenceListExpression(expr: ReferenceListExpression): Value {
    const matrices = expr.items.map((item) => this.matrix(this.evaluate(item)));
    const cols = Math.max(...matrices.map((matrix) => matrix[0]?.length ?? 0));
    const rows: Scalar[][] = [];
    for (const matrix of matrices) {
      for (const line of matrix) {
        rows.push(Array.from({ length: cols }, (_, col) => line[col] ?? null));
      }
    }
    return rows;
  }
  visitInvokeExpression(expr: InvokeExpression): Value {
    const callee = this.evaluate(expr.callee);
    if (!(callee instanceof LambdaFunction)) throw getCustomError('#VALUE!');
    return this.invoke(callee, expr.params);
  }
  visitSpillExpression(expr: SpillExpression): Value {
    const value = this.evaluate(expr.value);
    if (!(value instanceof SheetRange)) throw getCustomError('#REF!');
    const { rows, cols } = this.dimensions(value);
    const spill = rows === 1 && cols === 1 ? this.cellDataMap.getSpillRange?.(value) : undefined;
    if (!spill || spill.rowCount < 1 || spill.colCount < 1) throw getCustomError('#REF!');
    const range = new SheetRange(
      value.row,
      value.col,
      spill.rowCount,
      spill.colCount,
      value.sheetId,
    );
    this.dimensions(range);
    return range;
  }
  visitArrayExpression(expr: ArrayExpression) {
    const result = expr.value.map((item) => this.getOneValue(this.evaluate(item)));
    if (expr.rowWidth === result.length) return result;
    const rows: Scalar[][] = [];
    for (let i = 0; i < result.length; i += expr.rowWidth)
      rows.push(result.slice(i, i + expr.rowWidth));
    return rows;
  }
  visitMissingExpression() {
    return null;
  }
  visitPostUnaryExpression(expr: PostUnaryExpression): Value {
    return this.mapUnary(this.evaluate(expr.left), (value) => {
      const result = this.parseNumber(value);
      switch (expr.operator.type) {
        case TokenType.PERCENT:
          return result * 0.01;
        default:
          throw getCustomError('#VALUE!');
      }
    });
  }
  private evaluate(expr: Expression): Value {
    const value: Value = expr.accept(this);
    if (typeof value === 'number' && !Number.isFinite(value)) throw getCustomError('#NUM!');
    return value;
  }
  private getRangeCellValue(value: Value): Scalar | Value[] {
    if (value instanceof LambdaFunction) throw getCustomError('#VALUE!');
    if (value instanceof SheetRange) {
      if (value.colCount === value.rowCount && value.colCount === 1) {
        return this.readCell(value);
      }
      throw getCustomError('#REF!');
    }
    return value;
  }

  private getOneValue(value: Value): Scalar {
    const result = this.getRangeCellValue(value);
    return Array.isArray(result) ? this.getOneValue(result[0] ?? null) : result;
  }
  private mapBinary(
    left: Value,
    right: Value,
    operation: (left: Scalar, right: Scalar) => Scalar,
  ): Value {
    if (left instanceof LambdaFunction || right instanceof LambdaFunction) {
      throw getCustomError('#VALUE!');
    }
    if (
      !(left instanceof SheetRange || Array.isArray(left)) &&
      !(right instanceof SheetRange || Array.isArray(right))
    ) {
      return operation(left, right);
    }
    const leftMatrix = this.matrix(left);
    const rightMatrix = this.matrix(right);
    const rows = Math.max(leftMatrix.length, rightMatrix.length);
    const cols = Math.max(leftMatrix[0]?.length ?? 0, rightMatrix[0]?.length ?? 0);
    const isScalar = (matrix: Scalar[][]) => matrix.length === 1 && matrix[0].length === 1;
    const hasShape = (matrix: Scalar[][]) =>
      matrix.length === rows && matrix.every((row) => row.length === cols);
    if (
      rows === 0 ||
      cols === 0 ||
      !(hasShape(leftMatrix) || isScalar(leftMatrix)) ||
      !(hasShape(rightMatrix) || isScalar(rightMatrix))
    ) {
      throw getCustomError('#VALUE!');
    }
    const result = Array.from({ length: rows }, (_, row) =>
      Array.from({ length: cols }, (_, col) =>
        operation(
          isScalar(leftMatrix) ? leftMatrix[0][0] : leftMatrix[row][col],
          isScalar(rightMatrix) ? rightMatrix[0][0] : rightMatrix[row][col],
        ),
      ),
    );
    return rows === 1 && cols === 1 ? result[0][0] : result;
  }
  private mapUnary(value: Value, operation: (value: Scalar) => Scalar): Value {
    if (value instanceof LambdaFunction) throw getCustomError('#VALUE!');
    if (!(value instanceof SheetRange || Array.isArray(value))) return operation(value);
    const matrix = this.matrix(value);
    const result = matrix.map((row) => row.map(operation));
    return result.length === 1 && result[0].length === 1 ? result[0][0] : result;
  }
  private parseNumber(value: Scalar): number {
    const result = Number(value);
    if (Number.isNaN(result)) {
      // Excel coerces numeric-looking text, including dates and times.
      if (typeof value === 'string') {
        const coerced = coerceNumericText(value);
        if (coerced !== null) return coerced;
      }
      throw getCustomError('#VALUE!');
    }
    if (!Number.isFinite(result)) throw getCustomError('#NUM!');
    return result;
  }

  private flatten(value: Value): ResultType[] {
    if (value instanceof SheetRange) {
      const { rows, cols } = this.dimensions(value);
      if (rows !== 1 || cols !== 1)
        return this.matrix(value)
          .flat()
          .map((item) => item ?? 0);
    }
    const result = this.getRangeCellValue(value);
    return Array.isArray(result) ? result.flatMap((item) => this.flatten(item)) : [result ?? 0];
  }

  private dimensions(range: SheetRange) {
    const sheet = this.cellDataMap.getSheetInfo(range.sheetId);
    if (!sheet) throw getCustomError('#REF!');
    const rows = range.rowCount || sheet.rowCount;
    const cols = range.colCount || sheet.colCount;
    if (
      ![range.row, range.col, rows, cols].every(Number.isInteger) ||
      range.row < 0 ||
      range.col < 0 ||
      rows <= 0 ||
      cols <= 0 ||
      range.row + rows > sheet.rowCount ||
      range.col + cols > sheet.colCount
    )
      throw getCustomError('#REF!');
    return { rows, cols };
  }

  private readCell(range: SheetRange): Scalar | ResultType[] {
    this.dimensions(range);
    const cell = this.cellDataMap.getCell(range);
    if (!cell) return null;
    const values = this.cellDataMap.handleCell(cell, range);
    return values.length === 1 ? values[0] : values.length ? values : null;
  }

  private matrix(value: Value): Scalar[][] {
    if (value instanceof LambdaFunction) throw getCustomError('#VALUE!');
    if (value instanceof SheetRange) {
      const { rows, cols } = this.dimensions(value);
      return Array.from({ length: rows }, (_, row) =>
        Array.from({ length: cols }, (_, col) =>
          this.getOneValue(
            this.readCell(new SheetRange(value.row + row, value.col + col, 1, 1, value.sheetId)),
          ),
        ),
      );
    }
    if (!Array.isArray(value)) return [[value]];
    return value.every(Array.isArray)
      ? value.map((row) => row.map((item: Value) => this.getOneValue(item)))
      : [value.map((item) => this.getOneValue(item))];
  }

  private checkArity(expr: CallExpression, min: number, max: number) {
    if (expr.params.length < min || expr.params.length > max) throw getCustomError('#VALUE!');
  }

  private boolean(value: Scalar): boolean {
    if (typeof value === 'string') {
      if (value.toUpperCase() === 'TRUE') return true;
      if (value.toUpperCase() === 'FALSE') return false;
      throw getCustomError('#VALUE!');
    }
    return Boolean(value);
  }

  private text(value: Scalar) {
    return value === null
      ? ''
      : typeof value === 'boolean'
        ? String(value).toUpperCase()
        : typeof value === 'number'
          ? generalNumberToText(value)
          : String(value);
  }

  private compare(left: Scalar, right: Scalar) {
    if (left === null)
      left = typeof right === 'string' ? '' : typeof right === 'boolean' ? false : 0;
    if (right === null)
      right = typeof left === 'string' ? '' : typeof left === 'boolean' ? false : 0;
    const rank = (value: Scalar) =>
      typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
    if (typeof left !== typeof right) return rank(left) - rank(right);
    const a = typeof left === 'string' ? left.toLowerCase() : Number(left);
    const b = typeof right === 'string' ? right.toLowerCase() : Number(right);
    return a === b ? 0 : a < b ? -1 : 1;
  }

  private functionValue(value: unknown): Value {
    if (value instanceof Error) throw value;
    if (value instanceof Date) return this.functionValue(convertDateToNumber(value));
    if (Array.isArray(value)) return value.map((item) => this.functionValue(item));
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw getCustomError('#NUM!');
      return value;
    }
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    throw getCustomError('#VALUE!');
  }

  private index(expr: CallExpression): Value {
    this.checkArity(expr, 2, 4);
    const source = this.evaluate(expr.params[0]);
    const matrix = source instanceof SheetRange ? undefined : this.matrix(source);
    const { rows, cols } =
      source instanceof SheetRange
        ? this.dimensions(source)
        : { rows: matrix!.length, cols: matrix![0]?.length ?? 0 };
    let row = Math.trunc(this.parseNumber(this.getOneValue(this.evaluate(expr.params[1]))));
    let col =
      expr.params.length >= 3
        ? Math.trunc(this.parseNumber(this.getOneValue(this.evaluate(expr.params[2]))))
        : 1;
    if (expr.params.length === 2 && rows === 1) {
      col = row;
      row = 1;
    }
    if (
      expr.params.length === 4 &&
      this.parseNumber(this.getOneValue(this.evaluate(expr.params[3]))) !== 1
    )
      throw getCustomError('#REF!');
    if (row < 0 || col < 0 || row > rows || col > cols) throw getCustomError('#REF!');
    if (source instanceof SheetRange) {
      return new SheetRange(
        source.row + Math.max(0, row - 1),
        source.col + Math.max(0, col - 1),
        row === 0 ? rows : 1,
        col === 0 ? cols : 1,
        source.sheetId,
      );
    }
    if (row === 0 && col === 0) return matrix!;
    if (row === 0) return matrix!.map((values) => [values[col - 1]]);
    return col === 0 ? matrix![row - 1] : matrix![row - 1][col - 1];
  }

  private offset(expr: CallExpression): SheetRange {
    this.checkArity(expr, 3, 5);
    const source = this.evaluate(expr.params[0]);
    if (!(source instanceof SheetRange)) throw getCustomError('#VALUE!');
    const { rows, cols } = this.dimensions(source);
    const number = (index: number) =>
      Math.trunc(this.parseNumber(this.getOneValue(this.evaluate(expr.params[index]))));
    const height =
      expr.params[3] && !(expr.params[3] instanceof MissingExpression) ? number(3) : rows;
    const width =
      expr.params[4] && !(expr.params[4] instanceof MissingExpression) ? number(4) : cols;
    if (height <= 0 || width <= 0) throw getCustomError('#REF!');
    const range = new SheetRange(
      source.row + number(1),
      source.col + number(2),
      height,
      width,
      source.sheetId,
    );
    this.dimensions(range);
    return range;
  }

  private letExpression(expr: CallExpression): Value {
    this.checkArity(expr, 3, 253);
    if (expr.params.length % 2 === 0) throw getCustomError('#VALUE!');
    const previous = new Map<string, Value | undefined>();
    try {
      for (let index = 0; index < expr.params.length - 1; index += 2) {
        const name = this.parameterName(expr.params[index]);
        if (previous.has(name)) throw getCustomError('#VALUE!');
        previous.set(name, this.scope.get(name));
        this.scope.set(name, this.evaluate(expr.params[index + 1]));
      }
      return this.evaluate(expr.params[expr.params.length - 1]);
    } finally {
      for (const [name, value] of previous) {
        if (value === undefined) this.scope.delete(name);
        else this.scope.set(name, value);
      }
    }
  }

  private lambdaExpression(expr: CallExpression): Value {
    this.checkArity(expr, 2, 253);
    const params: string[] = [];
    for (let index = 0; index < expr.params.length - 1; index++) {
      const name = this.parameterName(expr.params[index]);
      if (params.includes(name)) throw getCustomError('#VALUE!');
      params.push(name);
    }
    return new LambdaFunction(
      params,
      expr.params[expr.params.length - 1],
      new Map(this.scope),
      new Set(this.omitted),
    );
  }

  /** Reads the name slot of `LET` / `LAMBDA`; cell-like names such as `A1` are rejected. */
  private parameterName(expr: Expression): string {
    if (!(expr instanceof CellExpression) || expr.sheetName) throw getCustomError('#VALUE!');
    const { type, value } = expr.value;
    if (type !== TokenType.DEFINED_NAME && type !== TokenType.COLUMN) {
      throw getCustomError('#NAME?');
    }
    return value.toLowerCase();
  }

  private invoke(fn: LambdaFunction, params: Expression[]): Value {
    return this.callLambda(
      fn,
      params.map((item) =>
        item instanceof MissingExpression ? OMITTED_ARGUMENT : this.evaluate(item),
      ),
    );
  }

  /**
   * Binds `args` to the closure's parameters and evaluates the body. Parameters the caller did
   * not supply stay empty and are recorded in `omitted`, which is what `ISOMITTED` reads.
   */
  private callLambda(fn: LambdaFunction, args: unknown[]): Value {
    if (args.length > fn.params.length) throw getCustomError('#VALUE!');
    const scope = this.scope;
    const omitted = this.omitted;
    this.scope = new Map(fn.closure);
    this.omitted = new Set(fn.omitted);
    try {
      fn.params.forEach((name, index) => {
        const value = index < args.length ? args[index] : OMITTED_ARGUMENT;
        if (value === OMITTED_ARGUMENT) {
          this.scope.set(name, null);
          this.omitted.add(name);
        } else {
          this.scope.set(name, value as Value);
        }
      });
      return this.evaluate(fn.body);
    } finally {
      this.scope = scope;
      this.omitted = omitted;
    }
  }

  /** Lets a `MAP` / `REDUCE` / … helper run a closure with values instead of expressions. */
  private lambdaInvoker(fn: LambdaFunction): LambdaInvoker {
    return (args) => this.matrix(this.callLambda(fn, args));
  }

  /** `ISOMITTED(arg)`: TRUE when the caller passed no value for that lambda parameter. */
  private isOmitted(param: Expression): boolean {
    if (param instanceof MissingExpression) return true;
    if (!(param instanceof CellExpression) || param.sheetName) return false;
    const name = param.value.value.toLowerCase();
    return this.omitted.has(name) && this.scope.get(name) === null;
  }

  /**
   * `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW` and `BYCOL`. They live here rather than in
   * `functions.ts` because they have to run a `LAMBDA` closure, which only the interpreter owns.
   * The lambda is the last argument; the other arguments are evaluated left to right first.
   */
  private lambdaHelper(expr: CallExpression): Value {
    const name = expr.name.value;
    const args = expr.params.map((item) =>
      item instanceof MissingExpression ? undefined : this.evaluate(item),
    );
    const fn = args[args.length - 1];
    if (!(fn instanceof LambdaFunction)) throw getCustomError('#VALUE!');
    const call = this.lambdaInvoker(fn);
    const matrixOf = (value: Value | undefined) => {
      if (value === undefined) throw getCustomError('#VALUE!');
      return this.matrix(value);
    };
    switch (name) {
      case 'MAP':
        this.checkArity(expr, 2, 254);
        return this.functionValue(MAP(args.slice(0, -1).map(matrixOf), call));
      case 'REDUCE':
      case 'SCAN': {
        this.checkArity(expr, 2, 3);
        const rest = args.slice(0, -1);
        const initial =
          rest.length < 2 || rest[0] === undefined || rest[0] === null
            ? 0
            : this.getOneValue(rest[0]);
        const array = matrixOf(rest[rest.length - 1]);
        return this.functionValue((name === 'REDUCE' ? REDUCE : SCAN)(initial, array, call));
      }
      case 'MAKEARRAY':
        this.checkArity(expr, 3, 3);
        return this.functionValue(MAKEARRAY(args[0], args[1], call));
      case 'BYROW':
        this.checkArity(expr, 2, 2);
        return this.functionValue(BYROW(matrixOf(args[0]), call));
      case 'BYCOL':
        this.checkArity(expr, 2, 2);
        return this.functionValue(BYCOL(matrixOf(args[0]), call));
      default:
        throw getCustomError('#NAME?');
    }
  }

  /**
   * `GROUPBY` / `PIVOTBY`. The third (fourth for `PIVOTBY`) argument may be a `LAMBDA`, a bare
   * aggregate name (`SUM`, `COUNT`, …) or its text form, so it is resolved here instead of being
   * evaluated like a normal argument; the rest are plain ranges / scalars.
   */
  private groupbyHelper(expr: CallExpression): Value {
    const isGroup = expr.name.value === 'GROUPBY';
    this.checkArity(expr, isGroup ? 3 : 4, isGroup ? 8 : 11);
    const argument = (index: number) => {
      const param = expr.params[index];
      if (!param || param instanceof MissingExpression) return undefined;
      const value = this.evaluate(param);
      return value instanceof SheetRange ? this.matrix(value) : value;
    };
    const { aggregates, rowWise } = this.groupAggregates(expr.params[isGroup ? 2 : 3]);
    const options = normalizeGroupOptions(
      argument(isGroup ? 3 : 4),
      argument(isGroup ? 4 : 5),
      argument(isGroup ? 5 : 6),
      isGroup ? undefined : argument(7),
      isGroup ? undefined : argument(8),
      isGroup ? argument(7) : undefined,
    );
    const filter = argument(isGroup ? 6 : 9);
    if (isGroup) {
      return this.functionValue(
        GROUPBY(argument(0), argument(1), aggregates, options, filter, rowWise),
      );
    }
    // `PIVOTBY` stacks aggregates along the column axis, which is a different layout, so the
    // row-wise vector stays unsupported there.
    if (rowWise) throw getCustomError('#VALUE!');
    const relative = this.groupRelative(expr.params[10]);
    return this.functionValue(
      PIVOTBY(argument(0), argument(1), argument(2), aggregates, options, filter, relative),
    );
  }

  /**
   * Resolves the `function` argument of `GROUPBY` / `PIVOTBY`. A `HSTACK(...)` vector of
   * functions yields one aggregation per item, laid out column-wise; the vertical `VSTACK(...)`
   * form (row-wise aggregations) is not modelled yet.
   */
  private groupAggregates(param: Expression): {
    aggregates: GroupAggregate[];
    /** `VSTACK(...)` stacks the aggregates along rows instead of columns. */
    rowWise: boolean;
  } {
    if (param instanceof CallExpression) {
      const name = param.name.value.toUpperCase();
      if (name === 'HSTACK' || name === 'VSTACK') {
        if (param.params.length === 0) throw getCustomError('#VALUE!');
        return {
          aggregates: param.params.map((item) => this.groupAggregate(item)),
          rowWise: name === 'VSTACK',
        };
      }
    }
    return { aggregates: [this.groupAggregate(param)], rowWise: false };
  }

  /**
   * Resolves one aggregate of `GROUPBY` / `PIVOTBY` into a one-column reducer plus its caption. A
   * two argument function (`PERCENTOF`, or a `LAMBDA(subset, totalset, …)`) also receives the
   * totals `relative_to` selected; one-argument aggregates are never handed the second matrix.
   */
  private groupAggregate(param: Expression): GroupAggregate {
    if (param instanceof MissingExpression) throw getCustomError('#VALUE!');
    const forFunction = (fn: (...args: unknown[]) => unknown): GroupAggregator => {
      // Fixed two-parameter functions declare `length === 2`; the variadic aggregates (`SUM`,
      // `COUNT`, …) take the whole matrix as their first argument and ignore anything else.
      const wantsTotals = fn.length >= 2;
      return (values, totals) =>
        this.scalarResult(wantsTotals && totals ? fn(values, totals) : fn(values));
    };
    if (param instanceof CellExpression && !param.sheetName) {
      // A bare name is a function reference; `SUM` never reaches evaluation as a value.
      const name = param.value.value.toUpperCase();
      const fn = this.cellDataMap.getFunction(name);
      if (typeof fn !== 'function') throw getCustomError('#VALUE!');
      return { run: forFunction(fn), caption: name };
    }
    const value = this.evaluate(param);
    if (value instanceof LambdaFunction) {
      const call = this.lambdaInvoker(value);
      return {
        run: (values, totals) => this.scalarResult(call(totals ? [values, totals] : [values])),
        caption: 'Values',
      };
    }
    if (typeof value === 'string' && value.trim()) {
      const name = value.trim().toUpperCase();
      const fn = this.cellDataMap.getFunction(name);
      if (typeof fn !== 'function') throw getCustomError('#VALUE!');
      return { run: forFunction(fn), caption: name };
    }
    throw getCustomError('#VALUE!');
  }

  /**
   * Resolves `PIVOTBY`'s `relative_to`: a number from 0 to 4 choosing the totalset the aggregation
   * function receives (0 column totals, 1 row totals, 2 grand totals, 3 parent column total,
   * 4 parent row total). Anything else is `#VALUE!`.
   */
  private groupRelative(param: Expression | undefined): RelativeTotals {
    if (!param || param instanceof MissingExpression) return 0;
    const value = this.evaluate(param);
    const amount = this.getOneValue(value);
    const numeric =
      typeof amount === 'number'
        ? amount
        : typeof amount === 'string' && amount.trim()
          ? Number(amount)
          : Number.NaN;
    if (!Number.isInteger(numeric) || numeric < 0 || numeric > 4) {
      throw getCustomError('#VALUE!');
    }
    return numeric as RelativeTotals;
  }

  /** Unwraps the 1×1 result of an aggregate; anything larger is `#VALUE!` like a bad lambda. */
  private scalarResult(result: unknown): ResultType {
    if (result instanceof Error) throw result;
    if (Array.isArray(result)) {
      const matrix = this.matrix(result);
      if (matrix.length !== 1 || matrix[0].length !== 1) throw getCustomError('#CALC!');
      const value = matrix[0][0];
      return value === null || value === undefined ? '' : value;
    }
    if (typeof result === 'boolean' || typeof result === 'string' || typeof result === 'number') {
      return result;
    }
    return '';
  }

  private indirect(expr: CallExpression): SheetRange {
    this.checkArity(expr, 1, 2);
    const text = this.text(this.getOneValue(this.evaluate(expr.params[0])));
    const a1 =
      expr.params.length === 1 || this.boolean(this.getOneValue(this.evaluate(expr.params[1])));
    try {
      const scanner = new Scanner(text);
      const expression = new Parser(scanner.scan(), scanner.sheetReferences).parse()[0];
      const valid = (node: Expression): boolean => {
        if (node instanceof CellRangeExpression) return valid(node.left) && valid(node.right);
        return (
          node instanceof CellExpression &&
          (Boolean(this.cellDataMap.getDefinedName(node.value.value)) ||
            (a1 ? node.value.type !== TokenType.R1C1 : node.value.type === TokenType.R1C1))
        );
      };
      if (!valid(expression)) throw getCustomError('#REF!');
      const range = this.evaluate(expression);
      if (!(range instanceof SheetRange)) throw getCustomError('#REF!');
      this.dimensions(range);
      return range;
    } catch (error) {
      if (anyError(error)) throw getCustomError('#REF!');
      throw error;
    }
  }
}
