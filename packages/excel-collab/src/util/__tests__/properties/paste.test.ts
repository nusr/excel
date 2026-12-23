import * as fc from 'fast-check';
import type { PasteMode, PasteOperation, PasteOptions, ResultType } from '../../../types';
import {
  applyPasteOperation,
  isPasteOperation,
  normalizePasteMode,
  transposeGrid,
} from '../../paste';

// ---------------------------------------------------------------------------
// 剪贴板粘贴管线的属性测试
//
// 不变量:
//   1. normalizePasteMode 对任何输入都稳定返回 { content, options }，
//      且 content 不是 legacy 模式
//   2. normalizePasteMode 的 options 与传入的 options 合并不丢失
//   3. transposeGrid 转置两次等于恒等（当 fill 与 grid 现有元素类型兼容时）
//   4. applyPasteOperation 对合法操作数执行正确运算
//   5. applyPasteOperation 对非法操作数跳过（返回 undefined），不 crash
//   6. divide-by-zero 返回 '#DIV/0!'
//   7. transposeGrid 对空矩阵、单列、单行不 crash
// ---------------------------------------------------------------------------

const LEGACY_MODES: PasteMode[] = ['transpose', 'skipBlanks'];
const OPERATION_MODES: PasteMode[] = ['add', 'subtract', 'multiply', 'divide'];
const CONTENT_MODES: PasteMode[] = [
  'all',
  'values',
  'formulas',
  'formats',
  'comments',
  'validation',
  'allExceptBorders',
  'allMergingConditionalFormats',
  'valuesAndNumberFormats',
  'formulasAndNumberFormats',
  'columnWidths',
  'link',
];

const ALL_MODES = [...LEGACY_MODES, ...OPERATION_MODES, ...CONTENT_MODES];

const numberArb = fc.float({
  min: Math.fround(-1e12),
  max: Math.fround(1e12),
  noNaN: true,
  noDefaultInfinity: true,
});

const operationArb: fc.Arbitrary<PasteOperation> = fc.constantFrom(
  'add',
  'subtract',
  'multiply',
  'divide',
);

describe('paste pipeline property tests', () => {
  test('normalizePasteMode never returns a legacy mode as content', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...ALL_MODES), fc.object(), (mode, options) => {
        const result = normalizePasteMode(mode as PasteMode, options as PasteOptions);
        expect(result.content).not.toBe('transpose');
        expect(result.content).not.toBe('skipBlanks');
        expect(ALL_MODES).toContain(result.content);
      }),
      { numRuns: 100 },
    );
  });

  test('normalizePasteMode merges provided options without clobbering explicit values', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...ALL_MODES),
        fc.record({
          transpose: fc.boolean(),
          skipBlanks: fc.boolean(),
          operation: fc.option(operationArb),
        }),
        (mode, inputOptions) => {
          const result = normalizePasteMode(mode as PasteMode, inputOptions as PasteOptions);
          // 显式传入的 options 应该保留（除非被 legacy 模式覆盖——此时覆盖是设计意图）
          if (
            !LEGACY_MODES.includes(mode as PasteMode) &&
            !OPERATION_MODES.includes(mode as PasteMode)
          ) {
            if (inputOptions.transpose) expect(result.options.transpose).toBe(true);
            if (inputOptions.skipBlanks) expect(result.options.skipBlanks).toBe(true);
            if (inputOptions.operation)
              expect(result.options.operation).toBe(inputOptions.operation);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  test('transposeGrid: transposing twice is the identity for regular integer grids', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        (rows, cols) => {
          // 构造 rows × cols 的网格
          const grid: number[][] = [];
          for (let r = 0; r < rows; r++) {
            grid.push([]);
            for (let col = 0; col < cols; col++) {
              grid[r].push(r * cols + col);
            }
          }
          const fill = 0;
          const once = transposeGrid(grid, fill);
          const twice = transposeGrid(once, fill);
          expect(twice.length).toBe(grid.length);
          for (let r = 0; r < grid.length; r++) {
            expect(twice[r].length).toBe(grid[r].length);
            for (let col = 0; col < grid[r].length; col++) {
              expect(twice[r][col]).toBe(grid[r][col]);
            }
          }
        },
      ),
      { numRuns: 50 },
    );

    // 额外直接验证几个边界场景
    expect(transposeGrid(transposeGrid([[1, 2, 3]], 0), 0)).toEqual([[1, 2, 3]]);
    expect(transposeGrid(transposeGrid([[1], [2], [3]], 0), 0)).toEqual([[1], [2], [3]]);
    expect(transposeGrid(transposeGrid([], 0), 0)).toEqual([]);
  });

  test('transposeGrid handles empty grid, single row, and single column without crashing', () => {
    expect(transposeGrid([], null)).toEqual([]);
    expect(transposeGrid([[1, 2, 3]], null)).toEqual([[1], [2], [3]]);
    expect(transposeGrid([[1], [2], [3]], null)).toEqual([[1, 2, 3]]);
    expect(transposeGrid([[]], null)).toEqual([]);
  });

  test('applyPasteOperation is a no-op (returns undefined) when either operand is non-numeric', async () => {
    await fc.assert(
      fc.property(
        operationArb,
        fc.oneof(numberArb, fc.string(), fc.boolean(), fc.constant('')),
        fc.oneof(numberArb, fc.string(), fc.boolean(), fc.constant('')),
        (op, a, b) => {
          const numericA = Number(a === '' ? 0 : (a as number | string));
          const numericB = Number(b === '' ? 0 : (b as number | string));
          const result = applyPasteOperation(op, a as ResultType, b as ResultType);
          if (Number.isNaN(numericA) || Number.isNaN(numericB)) {
            expect(result).toBeUndefined();
          } else if (op === 'divide' && numericB === 0) {
            expect(result).toBe('#DIV/0!');
          } else {
            expect(typeof result).toBe('number');
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('applyPasteOperation returns a number for all four operations on numeric operands', async () => {
    await fc.assert(
      fc.property(numberArb, numberArb, (a, b) => {
        const existing: ResultType = a;
        const source: ResultType = b;
        // 所有操作都应返回 number（除了 divide by zero）
        expect(typeof applyPasteOperation('add', existing, source)).toBe('number');
        expect(typeof applyPasteOperation('subtract', existing, source)).toBe('number');
        expect(typeof applyPasteOperation('multiply', existing, source)).toBe('number');
        if (b !== 0) {
          expect(typeof applyPasteOperation('divide', existing, source)).toBe('number');
        } else {
          expect(applyPasteOperation('divide', existing, source)).toBe('#DIV/0!');
        }
      }),
      { numRuns: 200 },
    );
  });

  test('isPasteOperation recognises exactly the four mathematical operators', () => {
    expect(isPasteOperation('add')).toBe(true);
    expect(isPasteOperation('subtract')).toBe(true);
    expect(isPasteOperation('multiply')).toBe(true);
    expect(isPasteOperation('divide')).toBe(true);
    expect(isPasteOperation('transpose')).toBe(false);
    expect(isPasteOperation('skipBlanks')).toBe(false);
    expect(isPasteOperation('formats')).toBe(false);
    expect(isPasteOperation('all')).toBe(false);
  });
});
