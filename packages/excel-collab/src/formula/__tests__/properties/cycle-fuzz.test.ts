import * as fc from 'fast-check';
import { initHeadlessController } from '../../../controller/headless';

// ---------------------------------------------------------------------------
// 公式循环依赖检测 Fuzz 测试
//
// 不变量:
//   1. A -> B -> A 的 2 环，两个公式都返回 #REF!（或至少一个返回错误）
//   2. A -> B -> C -> A 的 3 环同上
//   3. A -> B -> C -> A -> ... 的随机环（长度 2..6）同上
//   4. 非环形的长链 A -> B -> C -> D -> E（E 是数值）正确传播
// ---------------------------------------------------------------------------

const cellRef = (row: number, col: number) => `${String.fromCharCode(65 + col)}${row + 1}`;

describe('formula cycle detection fuzzing', () => {
  test('2-node cycle: =B1 and =A1 both produce #REF! or one produces error', () => {
    const c = initHeadlessController();
    c.addSheet();
    const sheetId = c.getCurrentSheetId();
    c.setCellValue('=B1', { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
    c.setCellValue('=A1', { sheetId, row: 0, col: 1, rowCount: 1, colCount: 1 });

    // 触发重算
    c.setCellValue(1, { sheetId, row: 10, col: 0, rowCount: 1, colCount: 1 });

    const a = c.getCell({ sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
    const b = c.getCell({ sheetId, row: 0, col: 1, rowCount: 1, colCount: 1 });
    const aIsError = a?.value === '#REF!' || a?.value === '#REF';
    const bIsError = b?.value === '#REF!' || b?.value === '#REF';
    expect(aIsError || bIsError).toBe(true);
  });

  test('3-node cycle all produce #REF! or at least one produces error', () => {
    const c = initHeadlessController();
    c.addSheet();
    const sheetId = c.getCurrentSheetId();
    c.setCellValue('=B1', { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
    c.setCellValue('=C1', { sheetId, row: 0, col: 1, rowCount: 1, colCount: 1 });
    c.setCellValue('=A1', { sheetId, row: 0, col: 2, rowCount: 1, colCount: 1 });

    c.setCellValue(1, { sheetId, row: 10, col: 0, rowCount: 1, colCount: 1 });

    const row = [0, 1, 2].map((col) =>
      c.getCell({ sheetId, row: 0, col, rowCount: 1, colCount: 1 }),
    );
    const any = row.some((cell) => cell?.value === '#REF!' || cell?.value === '#REF');
    expect(any).toBe(true);
  });

  test('random cycle length (2..6): every node is a formula pointing to the next', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), (cycleLen) => {
        const c = initHeadlessController();
        c.addSheet();
        const sheetId = c.getCurrentSheetId();

        const refs: string[] = [];
        for (let i = 0; i < cycleLen; i++) refs.push(cellRef(0, i));

        for (let i = 0; i < cycleLen; i++) {
          const next = refs[(i + 1) % cycleLen];
          c.setCellValue(`=${next}`, { sheetId, row: 0, col: i, rowCount: 1, colCount: 1 });
        }

        c.setCellValue(1, { sheetId, row: 10, col: 0, rowCount: 1, colCount: 1 });

        const values = refs.map(
          (_, i) => c.getCell({ sheetId, row: 0, col: i, rowCount: 1, colCount: 1 })?.value,
        );
        const hasError = values.some((v) => v === '#REF!' || v === '#REF');
        expect(hasError).toBe(true);
      }),
      { numRuns: 100 },
    );
    console.log('  [cycle-fuzz] 100 random cycles (2..6 nodes) → all detected');
  });

  test('non-cyclic long chain propagates correctly', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 10 }), (chainLen) => {
        const c = initHeadlessController();
        c.addSheet();
        const sheetId = c.getCurrentSheetId();

        const refs: string[] = [];
        for (let i = 0; i < chainLen; i++) refs.push(cellRef(0, i));

        c.setCellValue(42, { sheetId, row: 0, col: chainLen - 1, rowCount: 1, colCount: 1 });

        for (let i = 0; i < chainLen - 1; i++) {
          c.setCellValue(`=${refs[i + 1]}`, { sheetId, row: 0, col: i, rowCount: 1, colCount: 1 });
        }

        const first = c.getCell({ sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
        expect(first?.value).not.toBe('#REF!');
        expect(first?.value).toBe(42);
      }),
      { numRuns: 100 },
    );
    console.log('  [cycle-fuzz] 100 non-cyclic chains → all propagate');
  });

  test('self-referencing formula (A1 = A1) produces #REF!', () => {
    const c = initHeadlessController();
    c.addSheet();
    const sheetId = c.getCurrentSheetId();
    c.setCellValue('=A1', { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });

    c.setCellValue(1, { sheetId, row: 10, col: 0, rowCount: 1, colCount: 1 });

    const a = c.getCell({ sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
    expect(a?.value).toBe('#REF!');
  });
});
