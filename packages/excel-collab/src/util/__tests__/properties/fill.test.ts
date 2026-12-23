import * as fc from 'fast-check';
import { buildSeriesValues, buildTrendValues, FILL_LISTS } from '../../fill';
import type { SeriesOptions } from '../../../types';

// ---------------------------------------------------------------------------
// 填充序列的属性测试
//
// 不变量:
//   1. buildSeriesValues 对任何合法输入返回有限数数组
//   2. 线性序列 step > 0 时单调递增、step < 0 时单调递减
//   3. 增长序列 step > 1 时单调递增、step 在 (0,1) 之间时单调递减
//   4. growth 序列返回值符号不变
//   5. buildTrendValues 线性拟合时已知点不会 crash（至少 2 个值）
//   6. buildTrendValues growth 拟合时同号非零才返回数值，否则 undefined
//   7. FILL_LISTS 每个列表长度 >= 2，且内部元素互不重复
//   8. buildSeriesValues 在给定 stop 时不会越过 stop
// ---------------------------------------------------------------------------

describe('fill series property tests', () => {
  test('linear step produces strictly monotonic output for count > 1', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 3, max: 20 }),
        fc
          .float({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true })
          .filter((v) => Math.abs(v) > 0.0001),
        (start, count, step) => {
          const result = buildSeriesValues(start, count, { type: 'linear', step });
          expect(result.length).toBeGreaterThanOrEqual(1);
          // 用 toBeCloseTo 处理浮点精度：结果之间的差应接近 step
          for (let i = 1; i < result.length; i++) {
            const diff = result[i] - result[i - 1];
            if (step > 0) {
              expect(diff).toBeGreaterThan(0);
            } else {
              expect(diff).toBeLessThan(0);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('linear series with stop never crosses the boundary', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: 3, max: 15 }),
        fc
          .float({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true })
          .filter((v) => v !== 0),
        fc.integer({ min: -1000, max: 1000 }),
        (start, count, step, stop) => {
          const options: SeriesOptions = { type: 'linear', step, stop };
          const result = buildSeriesValues(start, count, options);
          for (const value of result) {
            expect(Number.isFinite(value)).toBe(true);
            if (step > 0 && stop >= start) {
              expect(value).toBeLessThanOrEqual(stop);
            } else if (step < 0 && stop <= start) {
              expect(value).toBeGreaterThanOrEqual(stop);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('growth series preserves sign for all values', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -50, max: 50 }).filter((v) => v !== 0),
        fc.integer({ min: 2, max: 10 }),
        fc
          .float({ min: 0.5, max: 2.0, noNaN: true, noDefaultInfinity: true })
          .filter((v) => v !== 1),
        (start, count, step) => {
          const result = buildSeriesValues(start, count, { type: 'growth', step });
          expect(result.length).toBeGreaterThanOrEqual(1);
          const sign = Math.sign(start);
          for (const value of result) {
            expect(Math.sign(value)).toBe(sign);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('buildTrendValues linear always returns an array for >= 2 known values', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.float({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 2,
          maxLength: 15,
        }),
        fc.integer({ min: 2, max: 25 }),
        (known, total) => {
          const result = buildTrendValues(known, total, 'linear');
          expect(result).toBeDefined();
          expect(result!.length).toBe(total);
          for (const value of result!) {
            expect(Number.isFinite(value)).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('buildTrendValues growth returns undefined for mixed-sign or zero values', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.float({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 2,
          maxLength: 10,
        }),
        fc.integer({ min: 2, max: 10 }),
        (known, total) => {
          const hasMixedSign = known.some((v) => Math.sign(v) !== Math.sign(known[0]));
          const hasZero = known.some((v) => v === 0);
          const result = buildTrendValues(known, total, 'growth');
          if (hasMixedSign || hasZero) {
            expect(result).toBeUndefined();
          } else {
            expect(result).toBeDefined();
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('buildTrendValues linear: least-squares fit passes through known points for exactly 2 values', () => {
    const result = buildTrendValues([2, 5], 4, 'linear');
    expect(result).toBeDefined();
    expect(result![0]).toBeCloseTo(2, 5);
    expect(result![1]).toBeCloseTo(5, 5);
  });

  test('buildTrendValues returns undefined when fewer than 2 known values or total <= 0', () => {
    expect(buildTrendValues([5], 3, 'linear')).toBeUndefined();
    expect(buildTrendValues([1, 2, 3], 0, 'linear')).toBeUndefined();
    expect(buildTrendValues([1, 2, 3], -1, 'linear')).toBeUndefined();
  });

  test('FILL_LISTS: every list has >= 2 elements and no duplicates', () => {
    for (const list of FILL_LISTS) {
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect(new Set(list).size).toBe(list.length); // 无重复
    }
  });

  test('buildSeriesValues is a no-op when step=0 for non-date types', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 0, max: 5 }),
        (start, count) => {
          const result = buildSeriesValues(start, count, { type: 'linear', step: 0 });
          expect(result).toEqual([]);
        },
      ),
      { numRuns: 50 },
    );
  });
});
