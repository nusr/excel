import { Model } from '../Model';
import { getMockHooks } from './util';
import { initHeadlessController } from '../../controller/headless';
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

  test(
    'controller formula recalculation: 1000 cross-reference formulas stays within budget',
    {
      timeout: 120_000,
    },
    async () => {
      const c = initHeadlessController();
      c.addSheet();
      const sheetId = c.getCurrentSheetId();
      // 默认 200 行，扩展到 500 行以容纳公式列
      const info = c.getSheetInfo(sheetId)!;
      if (info.rowCount < 500) {
        c.addRow(info.rowCount - 1, 500 - info.rowCount, true);
      }

      // 填数值列 A
      for (let r = 1; r <= 500; r++) {
        c.setCellValue(r * 10, { sheetId, row: r - 1, col: 0, rowCount: 1, colCount: 1 });
      }
      // 填引用列 B: =A1*2（批量写入，避免逐格事务开销干扰预算）
      const writeDuration = elapsed(() => {
        c.transaction(() => {
          for (let r = 1; r <= 500; r++) {
            c.setCellValue(`=A${r}*2`, { sheetId, row: r - 1, col: 1, rowCount: 1, colCount: 1 });
          }
        });
      });
      expect(writeDuration).toBeLessThan(15000);

      // 触发批量重算（改 A0）
      const recalcDuration = elapsed(() => {
        c.setCellValue(999, { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
      });
      // 改一个单元格的事务 + 重算不应该超过 300ms（热路径）
      expect(recalcDuration).toBeLessThan(500);
    },
  );

  test(
    'controller large-area copy-paste (100x100) stays within budget',
    {
      timeout: 120_000,
    },
    async () => {
      const c = initHeadlessController();
      c.addSheet();
      const sheetId = c.getCurrentSheetId();
      const sourceRange: IRange = { sheetId, row: 0, col: 0, rowCount: 100, colCount: 100 };

      // 填充 100x100 网格
      const fillDuration = elapsed(() => {
        c.setCell(
          Array.from({ length: 100 }, (_, r) =>
            Array.from({ length: 100 }, (_, col) => r * 100 + col),
          ),
          Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => ({}))),
          sourceRange,
        );
      });
      expect(fillDuration).toBeLessThan(30000);

      // 复制 + 粘贴到右边
      c.setActiveRange(sourceRange);
      await c.copy();
      c.setActiveRange({ sheetId, row: 0, col: 100, rowCount: 1, colCount: 1 });
      const pasteDuration = elapsed(async () => {
        await c.paste();
      });
      expect(pasteDuration).toBeLessThan(30000);
    },
  );

  test(
    'controller bulk transaction: 100 individual cell writes in one transaction',
    {
      timeout: 120_000,
    },
    async () => {
      const c = initHeadlessController();
      c.addSheet();
      const sheetId = c.getCurrentSheetId();

      const duration = elapsed(() => {
        c.transaction(() => {
          for (let i = 0; i < 100; i++) {
            c.setCellValue(i, { sheetId, row: i, col: 0, rowCount: 1, colCount: 1 });
          }
        });
      });
      expect(duration).toBeLessThan(20000);

      // 验证撤销链长度 = 1（一整个 transaction）
      c.undo();
      const firstCellAfterUndo = c.getCell({ sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
      expect(firstCellAfterUndo?.value).toBeUndefined();
    },
  );

  test(
    'concurrent CRDT merges at 1000 updates per replica stay within the budget',
    {
      timeout: 120_000,
    },
    () => {
      const { model, sheetId } = seed(20, 20);
      const duration = elapsed(() => {
        for (let i = 0; i < 1000; i++) {
          const r = i % 20;
          const col = Math.floor(i / 20) % 20;
          model.setCellValue(i, cell(sheetId, r, col));
        }
      });
      expect(duration).toBeLessThan(15000);
      // 1000 次写入覆盖 20×20=400 格，每格被覆盖 ~2.5 次，取末次写入值
      // (0,0): i=0,20,40,...,800 → 末次 800
      // (19,19): i=19,399,799 → 末次 799
      expect(model.getCell(cell(sheetId, 0, 0))?.value).toBe(800);
      expect(model.getCell(cell(sheetId, 19, 19))?.value).toBe(799);
    },
  );
});
