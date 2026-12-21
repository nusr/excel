import { Model } from '../Model';
import { getMockHooks } from './util';
import type { IRange } from '../../types';

function cell(sheetId: string, row: number, col: number): IRange {
  return { sheetId, row, col, rowCount: 1, colCount: 1 };
}

function seed(rows: number, cols: number): { model: Model; sheetId: string } {
  const model = new Model(getMockHooks());
  const { sheetId } = model.addSheet();
  const info = model.getSheetInfo(sheetId)!;
  if (rows > info.rowCount) model.addRow(info.rowCount - 1, rows - info.rowCount, true);
  if (cols > info.colCount) model.addCol(info.colCount - 1, cols - info.colCount, true);
  return { model, sheetId };
}

function elapsed(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

describe('performance budgets', () => {
  test('writing 2000 cells stays within the budget', { timeout: 120_000 }, () => {
    const { model, sheetId } = seed(400, 5);
    const duration = elapsed(() => {
      for (let row = 0; row < 400; row++) {
        for (let col = 0; col < 4; col++) {
          model.setCellValue(row * col, cell(sheetId, row, col));
        }
      }
    });
    expect(model.getCell(cell(sheetId, 399, 3))?.value).toBe(399 * 3);
    expect(duration).toBeLessThan(30000);
  });

  test('serializing and restoring 2000 cells stays within the budget', { timeout: 120_000 }, () => {
    const { model, sheetId } = seed(400, 5);
    for (let row = 0; row < 400; row++) {
      for (let col = 0; col < 4; col++) {
        model.setCellValue(`${row}:${col}`, cell(sheetId, row, col));
      }
    }
    let json: ReturnType<Model['toJSON']> | undefined;
    const serialize = elapsed(() => {
      json = model.toJSON();
    });
    const restored = new Model(getMockHooks());
    const restore = elapsed(() => restored.fromJSON(json!));
    expect(restored.getCell(cell(sheetId, 399, 3))?.value).toBe('399:3');
    expect(serialize).toBeLessThan(30000);
    expect(restore).toBeLessThan(30000);
  });

  test('sorting a 500x4 range stays within the budget', { timeout: 120_000 }, () => {
    const { model, sheetId } = seed(500, 4);
    for (let row = 0; row < 500; row++) {
      for (let col = 0; col < 4; col++) {
        model.setCellValue((row * 7 + col) % 1000, cell(sheetId, row, col));
      }
    }
    const duration = elapsed(() => {
      model.sortRange({ sheetId, row: 0, col: 0, rowCount: 500, colCount: 4 }, [
        { col: 0, order: 'ascending' },
      ]);
    });
    expect(duration).toBeLessThan(60000);
    const column = Array.from({ length: 500 }, (_, row) =>
      Number(model.getCell(cell(sheetId, row, 0))?.value),
    );
    expect(column).toEqual([...column].sort((a, b) => a - b));
  });

  test('memory growth for 2000 cells stays within the budget', { timeout: 120_000 }, () => {
    const { model, sheetId } = seed(400, 5);
    const before = process.memoryUsage().heapUsed;
    for (let row = 0; row < 400; row++) {
      for (let col = 0; col < 4; col++) {
        model.setCellValue(row + col, cell(sheetId, row, col));
      }
    }
    const growth = process.memoryUsage().heapUsed - before;
    expect(growth).toBeLessThan(200 * 1024 * 1024);
  });
});
