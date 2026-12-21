import * as fc from 'fast-check';
import { parseFormula, CellDataMapImpl } from '../../eval';

// ---------------------------------------------------------------------------
// 公式引擎稳定性：AST mutation 模糊测试 + 随机公式 Monte Carlo
//
// 核心不变量：
//   对合法公式字符串，parser 要么成功返回 AST，要么优雅地抛 Error；
//   绝不能 crash（assert、TypeError、RangeError）。
//   对畸形公式，同上——要么返回 #ERROR!，要么抛普通 Error。
// ---------------------------------------------------------------------------

const SEEDS: string[] = [
  '=1',
  '=-1.5',
  '=A1',
  '=$A$1',
  '=SUM(A1:B5)',
  '=A1+B1*C1',
  '=(A1+B1)*(C1-D1)',
  '=IF(A1>0, A1, -A1)',
  '=ROUND(SUM(A1:A10), 2)',
  '=ABS(MAX(A1:B2, MIN(C1:D2)))',
  '=IF(AND(A1>0, B1<10), A1+B1, 0)',
  '=VLOOKUP(A1, B1:C10, 2, FALSE)',
  '=SUMIF(A1:A10, ">0", B1:B10)',
  '="hello "&A1',
  '=1/0',
  '=SQRT(-1)',
  '=A1:B5',
];

function mutateString(input: string): string {
  if (input.length === 0) return input;
  const mutations: Array<() => string> = [
    () => input.slice(0, Math.floor(Math.random() * input.length)), // truncate
    () => input + String.fromCharCode(Math.floor(Math.random() * 128)), // append garbage
    () => {
      const pos = Math.floor(Math.random() * input.length);
      return input.slice(0, pos) + input.slice(pos + 1); // delete char
    },
    () => {
      const pos = Math.floor(Math.random() * (input.length + 1));
      return (
        input.slice(0, pos) +
        String.fromCharCode(Math.floor(Math.random() * 128)) +
        input.slice(pos)
      ); // insert garbage
    },
    () => {
      if (input.length < 2) return input;
      const pos = Math.floor(Math.random() * (input.length - 1));
      return input.slice(0, pos) + input[pos + 1] + input[pos] + input.slice(pos + 2); // swap adjacent
    },
    () => input.toUpperCase(),
    () => input.toLowerCase(),
    () => {
      const pos = Math.floor(Math.random() * input.length);
      const char = input[pos];
      if (char >= 'a' && char <= 'z')
        return (
          input.slice(0, pos) + String.fromCharCode(char.charCodeAt(0) - 32) + input.slice(pos + 1)
        );
      if (char >= 'A' && char <= 'Z')
        return (
          input.slice(0, pos) + String.fromCharCode(char.charCodeAt(0) + 32) + input.slice(pos + 1)
        );
      return input;
    },
    () =>
      input.replace(/[A-Za-z]/g, (c) =>
        c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase(),
      ), // flip all letters
    () => input.replace(/[()]/g, (c) => (c === '(' ? ')' : '(')), // flip parens
    () =>
      input.replace(
        /[+\-*/<>!=]/g,
        (c) =>
          ({
            '+': '-',
            '-': '+',
            '*': '/',
            '/': '*',
            '>': '<',
            '<': '>',
            '=': '!=',
            '!': '=',
            '&': '|',
            '|': '&',
          })[c] ?? c,
      ), // flip operators
  ];
  const apply = mutations[Math.floor(Math.random() * mutations.length)];
  return apply();
}

/**
 * 对一个 seed 应用 N 次 mutation，每次 mutation 后调用 parseFormula。
 * 不变量：永远不 crash。
 */
function mutateAndParse(seed: string, iterations: number) {
  let current = seed;
  for (let i = 0; i < iterations; i++) {
    current = mutateString(current);
    if (!current.startsWith('=')) current = '=' + current;
    try {
      const result = parseFormula(current);
      // parse 应该要么返回 AST，要么抛 Error
      // 这里我们只看"不 crash"，返回值类型不约束
      void result;
    } catch (error) {
      // 正常路径：任何 Error 都可以接受
      if (!(error instanceof Error)) {
        throw new Error(`Non-Error thrown for "${current}": ${String(error)}`);
      }
      // TypeError / RangeError / SyntaxError 被认为是 crash
      if (
        error instanceof TypeError ||
        error instanceof RangeError ||
        error instanceof SyntaxError
      ) {
        throw new Error(`Engine crash for "${current}": ${error.message}`);
      }
    }
  }
}

describe('formula engine mutation fuzzing', () => {
  test('every seed survives 100 mutations without crashing', () => {
    for (const seed of SEEDS) {
      expect(() => mutateAndParse(seed, 100)).not.toThrow();
    }
    console.log(
      `  [fuzz] ${SEEDS.length} seeds × 100 mutations each = ${SEEDS.length * 100} parses → 0 crashes`,
    );
  });

  test('random byte garbage produces either valid or gracefully rejected formulas', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 80 }),
        async (bytes) => {
          const candidate =
            '=' +
            new TextDecoder('ascii', { fatal: false }).decode(new Uint8Array(bytes as number[]));
          try {
            const result = parseFormula(candidate);
            void result;
          } catch (error) {
            // 允许普通 Error；禁止 crash 类型
            if (
              error instanceof TypeError ||
              error instanceof RangeError ||
              error instanceof SyntaxError
            ) {
              throw new Error(`Engine crash for "${candidate}": ${error.message}`);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
    console.log(`  [fuzz] 500 random byte arrays → 0 crashes`);
  });

  test('monte carlo: 2000 random formulas all parse or reject gracefully', () => {
    const samples = 2000;
    let errors = 0;
    let crashes = 0;
    for (let run = 0; run < samples; run++) {
      const seed = SEEDS[Math.floor(Math.random() * SEEDS.length)];
      let current = seed;
      const iters = 1 + Math.floor(Math.random() * 20); // 1-20 mutations
      for (let i = 0; i < iters; i++) {
        current = mutateString(current);
      }
      try {
        parseFormula(current.startsWith('=') ? current : '=' + current);
      } catch (error) {
        if (
          error instanceof TypeError ||
          error instanceof RangeError ||
          error instanceof SyntaxError
        ) {
          crashes++;
          if (crashes <= 5)
            console.warn(`  [MC] CRASHED at "${current}": ${(error as Error).message}`);
        } else {
          errors++;
        }
      }
    }
    console.log(
      `  [MC] formula: ${samples} samples → ${errors} graceful errors, ${crashes} crashes`,
    );
    expect(crashes).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 公式求值稳定性：随机公式 + 随机单元格数据 → 不 crash
// ---------------------------------------------------------------------------

const FUNCTION_NAMES = [
  'ABS',
  'ROUND',
  'FLOOR',
  'CEIL',
  'SUM',
  'AVERAGE',
  'MAX',
  'MIN',
  'COUNT',
  'SQRT',
  'PI',
  'IF',
  'AND',
  'OR',
  'NOT',
  'TRUE',
  'FALSE',
  'CONCAT',
  'LEN',
  'UPPER',
  'LOWER',
  'TRIM',
  'NOW',
  'TODAY',
];

function randomFormula(depth: number = 0): string {
  if (depth > 4 || Math.random() < 0.3) {
    // leaf
    const choice = Math.random();
    if (choice < 0.4) return String(Math.floor(Math.random() * 200) - 100); // number
    if (choice < 0.7) return `A${Math.floor(Math.random() * 20) + 1}`; // cell ref
    if (choice < 0.9) {
      const a = Math.floor(Math.random() * 18) + 1;
      const b = a + Math.floor(Math.random() * 5) + 1;
      return `A${a}:B${b}`; // range
    }
    return '"hello"'; // string
  }

  const choice = Math.random();
  if (choice < 0.5) {
    // function call
    const name = FUNCTION_NAMES[Math.floor(Math.random() * FUNCTION_NAMES.length)];
    const args = Math.floor(Math.random() * 3) + 1;
    const parts: string[] = [];
    for (let i = 0; i < args; i++) parts.push(randomFormula(depth + 1));
    return `${name}(${parts.join(', ')})`;
  }
  // operator expression
  const left = randomFormula(depth + 1);
  const right = randomFormula(depth + 1);
  const ops = ['+', '-', '*', '/', '>', '<', '=', '<>', '&'];
  const op = ops[Math.floor(Math.random() * ops.length)];
  if (Math.random() < 0.3) return `(${left} ${op} ${right})`;
  return `${left} ${op} ${right}`;
}

describe('formula evaluation Monte Carlo', () => {
  test('3000 random formulas evaluate without crashing the interpreter', () => {
    const cells = new CellDataMapImpl();
    const sheetId = cells.getSheetInfo()!.sheetId;
    for (let r = 0; r < 20; r++) {
      for (let c = 0; c < 10; c++) {
        cells.set({ row: r, col: c, sheetId, rowCount: 1, colCount: 1 }, [
          [Math.floor(Math.random() * 100) - 50],
        ]);
      }
    }

    let crashes = 0;
    for (let run = 0; run < 3000; run++) {
      const formula = '=' + randomFormula();
      try {
        parseFormula(formula, { row: 0, col: 0, sheetId: cells.getSheetInfo()!.sheetId }, cells);
      } catch (error) {
        if (
          error instanceof TypeError ||
          error instanceof RangeError ||
          error instanceof SyntaxError
        ) {
          crashes++;
          if (crashes <= 3)
            console.warn(`  [MC] eval crash at "${formula}": ${(error as Error).message}`);
        }
        // 其他 Error 是正常的 (#DIV/0!, #REF!, #VALUE!)
      }
    }
    console.log(`  [MC] eval: 3000 random formulas → ${crashes} crashes`);
    expect(crashes).toBe(0);
  });
});
