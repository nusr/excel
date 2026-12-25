import type { ErrorTypes } from '../util/constant';
import type { ResultType } from '../types';

/**
 * `LAMBDA` helper functions (`MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW`, `BYCOL`) that
 * `@formulajs/formulajs` does not provide.
 *
 * A `LAMBDA` is a closure owned by `interpreter.ts`, so a plain function registered in
 * `functions.ts` can never run it. The interpreter therefore dispatches these names itself and
 * passes a `LambdaInvoker` that binds the parameters and evaluates the body; everything below
 * stays a pure matrix transform, so no closure ever leaves the process.
 */

type Cell = ResultType | null;
type Matrix = Cell[][];

/** Runs the caller's lambda with already-resolved arguments (scalars or matrices) and returns
 * the spilled shape of its body. */
export type LambdaInvoker = (args: unknown[]) => Matrix;

const MAX_CELLS = 1_048_576;

function error(code: ErrorTypes): Error {
  return new Error(code);
}

/**
 * `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `BYROW` and `BYCOL` require a single value from the
 * lambda. Excel reports an array result as `#CALC!`.
 */
function scalarOf(result: Matrix): Cell {
  if (result.length !== 1 || result[0].length !== 1) throw error('#CALC!');
  return result[0][0];
}

function toNumber(value: unknown): number {
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw error('#NUM!');
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw error('#VALUE!');
}

function positiveInteger(value: unknown): number {
  const count = toNumber(value);
  if (!Number.isInteger(count) || count < 1) throw error('#VALUE!');
  return count;
}

/** `MAP(array1, [array2, …], lambda)` — every array must have the same shape. */
export function MAP(arrays: Matrix[], call: LambdaInvoker): Matrix {
  if (arrays.length === 0) throw error('#VALUE!');
  const rows = arrays[0].length;
  const cols = arrays[0][0]?.length ?? 0;
  if (rows < 1 || cols < 1) throw error('#VALUE!');
  for (const matrix of arrays) {
    if (matrix.length !== rows || matrix.some((row) => row.length !== cols)) {
      throw error('#VALUE!');
    }
  }
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) =>
      scalarOf(call(arrays.map((matrix) => matrix[row][col]))),
    ),
  );
}

/** `REDUCE([initial_value], array, lambda)` — folds the flattened array in row-major order. */
export function REDUCE(initial: Cell, array: Matrix, call: LambdaInvoker): Cell {
  let accumulator = initial;
  for (const row of array) {
    for (const value of row) accumulator = scalarOf(call([accumulator, value]));
  }
  return accumulator;
}

/** `SCAN([initial_value], array, lambda)` — like `REDUCE` but keeps every accumulator. */
export function SCAN(initial: Cell, array: Matrix, call: LambdaInvoker): Matrix {
  let accumulator = initial;
  return array.map((row) =>
    row.map((value) => {
      accumulator = scalarOf(call([accumulator, value]));
      return accumulator;
    }),
  );
}

/** `MAKEARRAY(rows, columns, lambda)` — the lambda receives 1-based row and column numbers. */
export function MAKEARRAY(rows: unknown, columns: unknown, call: LambdaInvoker): Matrix {
  const rowCount = positiveInteger(rows);
  const colCount = positiveInteger(columns);
  if (rowCount * colCount > MAX_CELLS) throw error('#NUM!');
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from({ length: colCount }, (_, col) => scalarOf(call([row + 1, col + 1]))),
  );
}

/** `BYROW(array, lambda)` — the lambda receives each row as a 1×N array. */
export function BYROW(array: Matrix, call: LambdaInvoker): Matrix {
  return array.map((row) => [scalarOf(call([row]))]);
}

/** `BYCOL(array, lambda)` — the lambda receives each column as an N×1 array. */
export function BYCOL(array: Matrix, call: LambdaInvoker): Matrix {
  const cols = array[0]?.length ?? 0;
  if (cols < 1) throw error('#VALUE!');
  return [
    Array.from({ length: cols }, (_, col) => scalarOf(call([array.map((row) => [row[col]])]))),
  ];
}
