import * as fc from 'fast-check';
import { Model } from '../../Model';
import { getMockHooks } from '../util';
import type { IRange, ResultType, SortOrder } from '../../../types';

const ROWS = 60;
const COLS = 4;
const GRID_ROWS = 5;

interface Reference {
  /** Sparse absolute coordinates: `${row}_${col}` -> value. */
  cells: Map<string, ResultType>;
}

function key(row: number, col: number) {
  return `${row}_${col}`;
}

function read(reference: Reference, row: number, col: number): ResultType {
  return reference.cells.get(key(row, col)) ?? '';
}

function write(reference: Reference, row: number, col: number, value: ResultType) {
  if (value === '') reference.cells.delete(key(row, col));
  else reference.cells.set(key(row, col), value);
}

/** Shifts every tracked row at or below `from` by `delta` rows. */
function shiftRows(reference: Reference, from: number, delta: number) {
  const entries = Array.from(reference.cells.entries());
  reference.cells.clear();
  for (const [coordinate, value] of entries) {
    const [row, col] = coordinate.split('_').map(Number);
    const next = row >= from ? row + delta : row;
    if (next >= 0) reference.cells.set(key(next, col), value);
  }
}

function insertRows(reference: Reference, index: number, count: number, isAbove: boolean) {
  const at = Math.min(ROWS, Math.max(0, index + (isAbove ? 0 : 1)));
  shiftRows(reference, at, count);
}

function deleteRows(reference: Reference, index: number, count: number) {
  const removed = Math.min(count, ROWS - index);
  const entries = Array.from(reference.cells.entries());
  reference.cells.clear();
  for (const [coordinate, value] of entries) {
    const [row, col] = coordinate.split('_').map(Number);
    if (row < index) reference.cells.set(key(row, col), value);
    else if (row >= index + removed) reference.cells.set(key(row - removed, col), value);
  }
}

class RealSystem {
  readonly model: Model;
  readonly sheetId: string;

  constructor() {
    this.model = new Model(getMockHooks());
    this.model.addSheet();
    this.sheetId = this.model.getCurrentSheetId();
  }

  range(row: number, col: number): IRange {
    return { row, col, rowCount: 1, colCount: 1, sheetId: this.sheetId };
  }

  get(row: number, col: number): ResultType {
    return this.model.getCell(this.range(row, col))?.value ?? '';
  }

  set(row: number, col: number, value: ResultType): void {
    this.model.setCellValue(value, this.range(row, col));
  }
}

const valueArb = fc.oneof(
  fc.integer({ min: -50, max: 50 }),
  fc.constantFrom<ResultType>('alpha', 'beta', 'gamma'),
);

const cellArb = fc.record({
  row: fc.integer({ min: 0, max: ROWS - 1 }),
  col: fc.integer({ min: 0, max: COLS - 1 }),
});

class SetCell implements fc.Command<Reference, RealSystem> {
  constructor(
    private readonly row: number,
    private readonly col: number,
    private readonly value: ResultType,
  ) {}

  check(): boolean {
    return true;
  }

  run(reference: Reference, real: RealSystem): void {
    real.set(this.row, this.col, this.value);
    write(reference, this.row, this.col, this.value);
  }

  toString(): string {
    return `SetCell(${this.row},${this.col}=${String(this.value)})`;
  }
}

class InsertRow implements fc.Command<Reference, RealSystem> {
  constructor(
    private readonly index: number,
    private readonly count: number,
    private readonly isAbove: boolean,
  ) {}

  check(): boolean {
    return true;
  }

  run(reference: Reference, real: RealSystem): void {
    real.model.addRow(this.index, this.count, this.isAbove);
    insertRows(reference, this.index, this.count, this.isAbove);
  }

  toString(): string {
    return `InsertRow(${this.index},count=${this.count},above=${this.isAbove})`;
  }
}

class DeleteRow implements fc.Command<Reference, RealSystem> {
  constructor(
    private readonly index: number,
    private readonly count: number,
  ) {}

  check(): boolean {
    return true;
  }

  run(reference: Reference, real: RealSystem): void {
    real.model.deleteRow(this.index, this.count);
    deleteRows(reference, this.index, this.count);
  }

  toString(): string {
    return `DeleteRow(${this.index},count=${this.count})`;
  }
}

const commandArbs: fc.Arbitrary<fc.Command<Reference, RealSystem>>[] = [
  fc.tuple(cellArb, valueArb).map(([cell, value]) => new SetCell(cell.row, cell.col, value)),
  fc
    .tuple(fc.integer({ min: 0, max: ROWS - 1 }), fc.integer({ min: 1, max: 3 }), fc.boolean())
    .map(([index, count, isAbove]) => new InsertRow(index, count, isAbove)),
  fc
    .tuple(fc.integer({ min: 0, max: ROWS - 2 }), fc.integer({ min: 1, max: 3 }))
    .map(([index, count]) => new DeleteRow(index, count)),
];

describe('editing operations model checking', () => {
  test('setCellValue/addRow/deleteRow match a reference row store', () => {
    fc.assert(
      fc.property(fc.commands(commandArbs, { maxCommands: 20 }), (commands) => {
        const real = new RealSystem();
        const reference: Reference = { cells: new Map() };
        fc.modelRun(() => ({ model: reference, real }), commands);
        for (let row = 0; row < ROWS; row++) {
          for (let col = 0; col < COLS; col++) {
            expect(real.get(row, col)).toEqual(read(reference, row, col));
          }
        }
      }),
      { numRuns: 30 },
    );
  });

  test('sortRange orders each column as a stable sort of the key column', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.array(fc.integer({ min: -100, max: 100 }), {
            minLength: GRID_ROWS,
            maxLength: GRID_ROWS,
          }),
          { minLength: COLS, maxLength: COLS },
        ),
        fc.integer({ min: 0, max: COLS - 1 }),
        fc.constantFrom<SortOrder>('ascending', 'descending'),
        (columns, keyCol, order) => {
          const real = new RealSystem();
          for (let col = 0; col < COLS; col++) {
            for (let row = 0; row < GRID_ROWS; row++) {
              real.set(row, col, columns[col][row]);
            }
          }
          const direction = order === 'ascending' ? 1 : -1;
          // Array.prototype.sort is stable in every supported engine.
          const expected = Array.from({ length: GRID_ROWS }, (_, row) => row).sort(
            (a, b) => (columns[keyCol][a] - columns[keyCol][b]) * direction,
          );
          real.model.sortRange(
            { row: 0, col: 0, rowCount: GRID_ROWS, colCount: COLS, sheetId: real.sheetId },
            [{ col: keyCol, order }],
          );
          for (let col = 0; col < COLS; col++) {
            for (let row = 0; row < GRID_ROWS; row++) {
              expect(real.get(row, col)).toEqual(columns[col][expected[row]]);
            }
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('merge cell constraints', () => {
  function rectangleArb() {
    return fc
      .record({
        row: fc.integer({ min: 0, max: ROWS - 1 }),
        col: fc.integer({ min: 0, max: COLS - 1 }),
        rowCount: fc.integer({ min: 1, max: 3 }),
        colCount: fc.integer({ min: 1, max: 3 }),
      })
      .map((range) => ({
        ...range,
        rowCount: Math.min(range.rowCount, ROWS - range.row),
        colCount: Math.min(range.colCount, COLS - range.col),
      }));
  }

  function signature(range: Omit<IRange, 'sheetId'>) {
    return `${range.row}:${range.col}:${range.rowCount}:${range.colCount}`;
  }

  test('every added merge is stored once and survives serialization', () => {
    fc.assert(
      fc.property(fc.array(rectangleArb(), { maxLength: 12 }), (rectangles) => {
        const model = new Model(getMockHooks());
        model.addSheet();
        const sheetId = model.getCurrentSheetId();
        const expected = new Set<string>();
        for (const rectangle of rectangles) {
          const range = { ...rectangle, sheetId };
          model.addMergeCell(range);
          if (rectangle.rowCount > 1 || rectangle.colCount > 1) expected.add(signature(rectangle));
        }
        const merges = model.getMergeCellList(sheetId);
        expect(new Set(merges.map(signature))).toEqual(expected);
        for (const merge of merges) {
          expect(merge.rowCount).toBeGreaterThanOrEqual(1);
          expect(merge.colCount).toBeGreaterThanOrEqual(1);
          expect(merge.row + merge.rowCount).toBeLessThanOrEqual(ROWS);
          expect(merge.col + merge.colCount).toBeLessThanOrEqual(COLS);
        }
        const restored = new Model(getMockHooks());
        restored.addSheet();
        restored.fromJSON(model.toJSON());
        expect(new Set(restored.getMergeCellList(sheetId).map(signature))).toEqual(expected);
      }),
      { numRuns: 25 },
    );
  });

  test('deleting a merge removes exactly that range', () => {
    fc.assert(
      fc.property(rectangleArb(), (rectangle) => {
        const model = new Model(getMockHooks());
        model.addSheet();
        const sheetId = model.getCurrentSheetId();
        const range = { ...rectangle, sheetId };
        model.addMergeCell(range);
        if (rectangle.rowCount === 1 && rectangle.colCount === 1) {
          expect(model.getMergeCellList(sheetId)).toHaveLength(0);
          return;
        }
        model.deleteMergeCell(range);
        expect(model.getMergeCellList(sheetId)).toHaveLength(0);
      }),
      { numRuns: 25 },
    );
  });
});
