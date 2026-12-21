import * as fc from 'fast-check';
import { importCsv } from '../../importExcel';
import { Model } from '../../../../model/Model';
import { getMockHooks } from '../../../../model/__tests__/util';

// ---------------------------------------------------------------------------
// CSV / TSV / 分隔值 模糊测试
//
// 不变量：任何字符串作为 CSV 输入，要么返回合法 ModelJSON，要么抛 Error；
// 绝不能 crash（TypeError / RangeError / SyntaxError）。
// ---------------------------------------------------------------------------

const SEED_ROWS = [
  '1,2,3',
  'hello,"world, with comma",test',
  '"newline\ninside",normal',
  '"escaped "" quote"" here",1',
  'a\tb\tc',
  '  spaces  , "weird " , " "" "',
  '1,2,3\n4,5,6\n7,8,9',
  'a,b,c\r\nd,e,f',
  '',
  ',"",',
  ',\n,',
];

function mutateCsv(input: string): string {
  if (input.length === 0) {
    const fallbackChars = [',', '\n', '"', '\t', 'a', '1'];
    return fallbackChars[Math.floor(Math.random() * fallbackChars.length)];
  }
  const mutations: Array<() => string> = [
    () => input.slice(0, Math.floor(Math.random() * input.length)), // truncate
    () => {
      const pos = Math.floor(Math.random() * (input.length + 1));
      const junk = ['\t', ';', '|', ' ', '\x00', '\x1b', '\uFEFF', '\ufffd'][
        Math.floor(Math.random() * 8)
      ];
      return input.slice(0, pos) + junk + input.slice(pos); // insert garbage
    },
    () => {
      if (input.length < 2) return input;
      const pos = Math.floor(Math.random() * input.length);
      return input.slice(0, pos) + input.slice(pos + 1); // delete char
    },
    () => {
      const pos = Math.floor(Math.random() * input.length);
      return input.slice(0, pos) + (input[pos] === ',' ? '\t' : ',') + input.slice(pos + 1); // swap delimiter
    },
    () => input.replace(/"/g, (c) => (c === '"' ? '""' : c)), // double all quotes
    () => input.replace(/\n/g, '\r\n'), // CRLF normalize
    () => input.replace(/[,\n\r]/g, () => [';', '|', '\t'][Math.floor(Math.random() * 3)]), // replace all delimiters
    () => input + '\uFFFE\uFEFF\u0000', // append BOMs / nulls
  ];
  return mutations[Math.floor(Math.random() * mutations.length)]();
}

describe('CSV import fuzzing', () => {
  test('every seed survives 100 mutations without crashing', () => {
    for (const seed of SEED_ROWS) {
      let current = seed;
      for (let i = 0; i < 100; i++) {
        current = mutateCsv(current);
        try {
          const result = importCsv(current);
          // 返回值应该有 workbook + worksheets keys
          expect(result).toHaveProperty('workbook');
        } catch (error) {
          // 允许 Error；禁止 crash 类型
          if (
            error instanceof TypeError ||
            error instanceof RangeError ||
            error instanceof SyntaxError
          ) {
            throw new Error(
              `Engine crash for CSV "${current.slice(0, 40)}": ${(error as Error).message}`,
            );
          }
        }
      }
    }
    console.log(`  [csv-fuzz] ${SEED_ROWS.length} seeds × 100 mutations → 0 crashes`);
  });

  test('1000 random CSV strings never crash the importer', () => {
    let crashes = 0;
    let errors = 0;
    let successes = 0;
    for (let run = 0; run < 1000; run++) {
      const seed = SEED_ROWS[Math.floor(Math.random() * SEED_ROWS.length)];
      let current = seed;
      for (let i = 0; i < 1 + Math.floor(Math.random() * 10); i++) {
        current = mutateCsv(current);
      }
      try {
        const result = importCsv(current);
        expect(result).toHaveProperty('workbook');
        successes++;
      } catch (error) {
        if (
          error instanceof TypeError ||
          error instanceof RangeError ||
          error instanceof SyntaxError
        ) {
          crashes++;
          if (crashes <= 5)
            console.warn(
              `  [csv-fuzz] CRASHED at "${current.slice(0, 50)}": ${(error as Error).message}`,
            );
        } else {
          errors++;
        }
      }
    }
    console.log(
      `  [csv-fuzz] 1000 random: ${successes} ok, ${errors} graceful errors, ${crashes} crashes`,
    );
    expect(crashes).toBe(0);
  });

  test('fast-check: random delimiter-mutated CSV always safe', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.array(fc.string({ minLength: 0, maxLength: 10 }), {
            minLength: 0,
            maxLength: 10,
          }),
          { minLength: 0, maxLength: 10 },
        ),
        fc.constantFrom(',', '\t', ';', '|'),
        fc.constantFrom('\n', '\r\n', '\r'),
        async (rows, delim, newline) => {
          const text = rows.map((r) => r.join(delim)).join(newline);
          try {
            const result = importCsv(text);
            expect(result).toHaveProperty('workbook');
          } catch (error) {
            if (
              error instanceof TypeError ||
              error instanceof RangeError ||
              error instanceof SyntaxError
            ) {
              throw new Error(
                `Engine crash: ${(error as Error).message} for CSV ${JSON.stringify(text.slice(0, 30))}`,
              );
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// ModelJSON 畸形注入
//
// 不变量：Model.fromJSON 对任何 JSON 输入，要么接受（成功或部分成功），
// 要么优雅地抛出 Error；绝不能 crash。
// ---------------------------------------------------------------------------

function buildValidJson() {
  const model = new Model(getMockHooks());
  model.addSheet();
  const sheetId = model.getCurrentSheetId();
  model.setCellValue(42, { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 });
  model.addMergeCell({ sheetId, row: 1, col: 1, rowCount: 2, colCount: 2 });
  return model.toJSON();
}

function deepMutate(input: unknown): unknown {
  if (input === null || typeof input !== 'object') {
    // leaf：别搞 NaN/Symbol 这种 JSON 不支持的值
    const mutations = [
      () => undefined,
      () => null,
      () => '',
      () => '\u0000',
      () => '\uFEFF',
      () => 0,
      () => Math.floor(Math.random() * 1000) - 500,
      () => Math.random(),
      () => 'str_' + Math.random().toString(36).slice(2, 8),
      () => true,
      () => false,
    ];
    return mutations[Math.floor(Math.random() * mutations.length)]();
  }

  if (Array.isArray(input)) {
    const choices = ['truncate', 'append', 'delete', 'mutate-elem', 'empty'];
    const choice = choices[Math.floor(Math.random() * choices.length)];
    if (choice === 'truncate') return input.slice(0, Math.floor(Math.random() * input.length));
    if (choice === 'append') return [...input, Math.floor(Math.random() * 100)];
    if (choice === 'delete' && input.length > 0) {
      const idx = Math.floor(Math.random() * input.length);
      return [...input.slice(0, idx), ...input.slice(idx + 1)];
    }
    if (choice === 'empty') return [];
    return input.map((x) => deepMutate(x));
  }

  // object
  const obj = input as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) return {};
  const choices = ['delete-key', 'add-key', 'mutate-value', 'set-empty'];
  const choice = choices[Math.floor(Math.random() * choices.length)];
  if (choice === 'delete-key') {
    const key = keys[Math.floor(Math.random() * keys.length)];
    const copy = { ...obj };
    delete copy[key];
    return copy;
  }
  if (choice === 'add-key') {
    const key = `extra_${Math.random().toString(36).slice(2, 6)}`;
    return { ...obj, [key]: Math.floor(Math.random() * 100) };
  }
  if (choice === 'mutate-value') {
    const key = keys[Math.floor(Math.random() * keys.length)];
    return { ...obj, [key]: deepMutate(obj[key]) };
  }
  if (choice === 'set-empty') return {};
  return obj;
}

describe('ModelJSON malformed injection fuzzing', () => {
  test('500 mutations of valid JSON never crash fromJSON', () => {
    let crashes = 0;
    const valid = buildValidJson();
    for (let run = 0; run < 500; run++) {
      let current: unknown = valid;
      for (let step = 0; step < 1 + Math.floor(Math.random() * 3); step++) {
        current = deepMutate(current);
      }
      try {
        const model = new Model(getMockHooks());
        model.fromJSON(current as never);
      } catch (error) {
        if (
          error instanceof TypeError ||
          error instanceof RangeError ||
          error instanceof SyntaxError
        ) {
          crashes++;
          if (crashes <= 3)
            console.warn(`  [json-fuzz] CRASHED: ${(error as Error).message.slice(0, 80)}`);
        }
      }
    }
    console.log(`  [json-fuzz] 500 mutations → ${crashes} crashes`);
    expect(crashes).toBe(0);
  });

  test('fast-check: completely arbitrary JSON objects are handled safely', async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), async (garbage) => {
        try {
          const model = new Model(getMockHooks());
          model.fromJSON(garbage as never);
        } catch (error) {
          if (
            error instanceof TypeError ||
            error instanceof RangeError ||
            error instanceof SyntaxError
          ) {
            throw new Error(`Crash: ${(error as Error).message}`);
          }
        }
      }),
      { numRuns: 100 },
    );
    console.log(`  [json-fuzz] 100 fc.jsonObject runs → 0 crashes`);
  });
});
