import * as fc from 'fast-check';
import { format, tokenize, isValidFormat } from 'numfmt';

// ---------------------------------------------------------------------------
// 数字格式字符串 Fuzz 测试
//
// 不变量:
//   对任何畸形的格式字符串，numfmt 的 format / tokenize / isValidFormat
//   要么正常返回，要么抛普通 Error。绝不 crash（TypeError / RangeError）。
// ---------------------------------------------------------------------------

const SEEDS: string[] = [
  '0',
  '0.00',
  '#,##0.00',
  '[Red]0.00',
  'yyyy/mm/dd',
  'yyyy-mm-dd',
  'hh:mm',
  '0.00%',
  '$#,##0.00',
  '#,##0;(#,##0);"-"',
  ';;;',
  '@',
  '0E+00',
  'General',
  'yyyy"年"m"月"d"日"',
  '[$-409]#,##0.00',
  '[>=100]"Big";[<0]"Neg";0',
];

function mutate(input: string): string {
  if (input.length === 0) return input;
  const mutations: Array<() => string> = [
    () => input.slice(0, Math.floor(Math.random() * input.length)),
    () => input + String.fromCharCode(Math.floor(Math.random() * 128)),
    () => {
      const pos = Math.floor(Math.random() * input.length);
      return input.slice(0, pos) + input.slice(pos + 1);
    },
    () => {
      const pos = Math.floor(Math.random() * (input.length + 1));
      return (
        input.slice(0, pos) +
        String.fromCharCode(Math.floor(Math.random() * 128)) +
        input.slice(pos)
      );
    },
    () => {
      if (input.length < 2) return input;
      const pos = Math.floor(Math.random() * (input.length - 1));
      return input.slice(0, pos) + input[pos + 1] + input[pos] + input.slice(pos + 2);
    },
    () => input.toUpperCase(),
    () => input.toLowerCase(),
  ];
  return mutations[Math.floor(Math.random() * mutations.length)]();
}

describe('number format fuzzing', () => {
  test('every seed format survives 100 mutations without crashing format()', () => {
    const samples = [0, 1234.56, -100, 0.25, 0, 1e10];
    for (const seed of SEEDS) {
      let current = seed;
      for (let i = 0; i < 100; i++) {
        current = mutate(current);
        for (const value of samples) {
          try {
            format(current, value as number);
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError) {
              throw new Error(
                `format() crashed for pattern "${current}" value ${value}: ${error.message}`,
              );
            }
          }
        }
      }
    }
    console.log(
      `  [numfmt-fuzz] ${SEEDS.length} seeds × 100 mutations × ${samples.length} values = ${
        SEEDS.length * 100 * samples.length
      } format calls → 0 crashes`,
    );
  });

  test('every seed format survives 100 mutations without crashing tokenize()', () => {
    for (const seed of SEEDS) {
      let current = seed;
      for (let i = 0; i < 100; i++) {
        current = mutate(current);
        try {
          tokenize(current);
        } catch (error) {
          if (error instanceof TypeError || error instanceof RangeError) {
            throw new Error(`tokenize() crashed for "${current}": ${error.message}`);
          }
        }
      }
    }
    console.log(`  [numfmt-fuzz] ${SEEDS.length} seeds × 100 tokenize calls → 0 crashes`);
  });

  test('isValidFormat returns true/false without crashing on 100 mutations of every seed', () => {
    for (const seed of SEEDS) {
      let current = seed;
      for (let i = 0; i < 100; i++) {
        current = mutate(current);
        try {
          const result = isValidFormat(current);
          expect(typeof result).toBe('boolean');
        } catch (error) {
          if (error instanceof TypeError || error instanceof RangeError) {
            throw new Error(`isValidFormat() crashed for "${current}": ${error.message}`);
          }
        }
      }
    }
    console.log(`  [numfmt-fuzz] ${SEEDS.length} seeds × 100 isValidFormat calls → 0 crashes`);
  });

  test('random byte strings produce either valid formats or graceful errors — no crashes', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 40 }),
        fc.oneof(fc.float({ noNaN: true, noDefaultInfinity: true }), fc.integer()),
        (bytes, value) => {
          const pattern = new TextDecoder('ascii', { fatal: false }).decode(new Uint8Array(bytes));
          try {
            format(pattern, value as number);
            tokenize(pattern);
            isValidFormat(pattern);
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError) {
              throw new Error(`numfmt crash for pattern "${pattern}": ${error.message}`);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
    console.log('  [numfmt-fuzz] 500 random patterns → 0 crashes');
  });
});
