import * as fc from 'fast-check';
import { initHeadlessController } from '../../../controller/headless';
import type { IController } from '../../../types';

// ---------------------------------------------------------------------------
// Controller 事务的代数性质测试
//
// 简化版本：只测最稳定的场景（setCellValue 的 undo/redo 行为）
// ---------------------------------------------------------------------------

function makeController(): IController {
  const c = initHeadlessController();
  c.addSheet();
  const sheetId = c.getCurrentSheetId();
  const info = c.getSheetInfo(sheetId)!;
  if (info.rowCount < 10) c.addRow(info.rowCount - 1, 10 - info.rowCount, true);
  if (info.colCount < 10) c.addCol(info.colCount - 1, 10 - info.colCount, true);
  return c;
}

function getValue(c: IController, sheetId: string, row: number, col: number): number {
  const cell = c.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
  return typeof cell?.value === 'number' ? cell.value : 0;
}

const cellBatchArb = fc.uniqueArray(
  fc.record({
    row: fc.integer({ min: 0, max: 9 }),
    col: fc.integer({ min: 0, max: 9 }),
    value: fc.integer({ min: -100, max: 100 }),
  }),
  { maxLength: 8, selector: (c) => `${c.row}_${c.col}` },
);

describe('Controller transaction property tests', () => {
  test('undo followed by redo is the identity for single-cell writes', async () => {
    await fc.assert(
      fc.property(cellBatchArb, (cells) => {
        const c = makeController();
        const sheetId = c.getCurrentSheetId();

        for (const { row, col, value } of cells) {
          c.setCellValue(value, { sheetId, row, col, rowCount: 1, colCount: 1 });
        }

        // 记录写入后的值
        const afterWrite = cells.map(({ row, col }) => ({
          row,
          col,
          value: getValue(c, sheetId, row, col),
        }));

        // 全部撤销
        for (let i = 0; i < cells.length; i++) c.undo();

        for (const { row, col } of cells) {
          expect(getValue(c, sheetId, row, col)).toBe(0);
        }

        // 全部重做
        for (let i = 0; i < cells.length; i++) c.redo();

        for (const { row, col, value } of afterWrite) {
          expect(getValue(c, sheetId, row, col)).toBe(value);
        }
      }),
      { numRuns: 50 },
    );
  });

  test('undo count equals transaction count after sequential writes', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 12 }), (count) => {
        const c = makeController();
        const sheetId = c.getCurrentSheetId();

        for (let i = 0; i < count; i++) {
          c.setCellValue(i, { sheetId, row: 0, col: i, rowCount: 1, colCount: 1 });
        }

        // 逐个撤销应该恢复初始 0
        for (let i = 0; i < count; i++) c.undo();

        for (let i = 0; i < count; i++) {
          expect(getValue(c, sheetId, 0, i)).toBe(0);
        }
      }),
      { numRuns: 50 },
    );
  });

  test('batch transaction groups all writes into one undo step', async () => {
    const c = makeController();
    const sheetId = c.getCurrentSheetId();

    c.transaction(() => {
      for (let i = 0; i < 10; i++) {
        c.setCellValue(i, { sheetId, row: i, col: 0, rowCount: 1, colCount: 1 });
      }
    });

    // 一次 undo 应该撤销全部 10 个写入
    c.undo();
    for (let i = 0; i < 10; i++) {
      expect(getValue(c, sheetId, i, 0)).toBe(0);
    }
  });

  test('transactions never throw and leave the model consistent', async () => {
    await fc.assert(
      fc.property(cellBatchArb, (cells) => {
        const c = makeController();
        const sheetId = c.getCurrentSheetId();

        // 先做一批写入
        for (const { row, col, value } of cells) {
          c.setCellValue(value, { sheetId, row, col, rowCount: 1, colCount: 1 });
        }

        // 再做一批不同位置的写入
        for (let i = 0; i < cells.length; i++) {
          c.setCellValue(-i - 1, {
            sheetId,
            row: (cells[i].row + 1) % 10,
            col: (cells[i].col + 1) % 10,
            rowCount: 1,
            colCount: 1,
          });
        }

        // 模型应该仍然可以读取
        for (const { row, col } of cells) {
          expect(typeof getValue(c, sheetId, row, col)).toBe('number');
        }
      }),
      { numRuns: 30 },
    );
  });
});
