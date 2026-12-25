import { bucketOf } from '../pivotGrouping';

// 2024-01-15, 2024-04-02, 2024-12-31, 2025-01-01 as Excel serials.
const SERIALS = { jan: 45306, apr: 45384, dec: 45657, nextJan: 45658 };

describe('util/pivotGrouping — dates', () => {
  test('buckets by year', () => {
    expect(bucketOf(SERIALS.jan, { type: 'date', unit: 'year' })).toEqual({
      label: '2024',
      order: Date.UTC(2024, 0, 1),
    });
    expect(bucketOf(SERIALS.nextJan, { type: 'date', unit: 'year' }).label).toBe('2025');
  });

  test('buckets by quarter', () => {
    expect(bucketOf(SERIALS.jan, { type: 'date', unit: 'quarter' }).label).toBe('2024-Q1');
    expect(bucketOf(SERIALS.apr, { type: 'date', unit: 'quarter' }).label).toBe('2024-Q2');
    expect(bucketOf(SERIALS.dec, { type: 'date', unit: 'quarter' }).label).toBe('2024-Q4');
  });

  test('buckets by month and keeps chronological order values', () => {
    const jan = bucketOf(SERIALS.jan, { type: 'date', unit: 'month' });
    const apr = bucketOf(SERIALS.apr, { type: 'date', unit: 'month' });
    expect(jan.label).toBe('2024-01');
    expect(apr.label).toBe('2024-04');
    expect(jan.order).toBeLessThan(apr.order);
  });

  test('buckets by day', () => {
    expect(bucketOf(SERIALS.jan, { type: 'date', unit: 'day' }).label).toBe('2024-01-15');
  });

  test('accepts ISO text and rejects unparsable cells', () => {
    expect(bucketOf('2024-04-02', { type: 'date', unit: 'month' }).label).toBe('2024-04');
    const blank = bucketOf('', { type: 'date', unit: 'month' });
    expect(blank.label).toBe('');
    expect(blank.order).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('util/pivotGrouping — numbers', () => {
  test('buckets into fixed-width intervals from zero', () => {
    expect(bucketOf(0, { type: 'number', size: 100 }).label).toBe('0-99');
    expect(bucketOf(99, { type: 'number', size: 100 }).label).toBe('0-99');
    expect(bucketOf(100, { type: 'number', size: 100 }).label).toBe('100-199');
    expect(bucketOf(250, { type: 'number', size: 100 }).label).toBe('200-299');
  });

  test('honours an explicit start', () => {
    expect(bucketOf(30, { type: 'number', size: 25, start: 10 }).label).toBe('10-34');
    expect(bucketOf(9, { type: 'number', size: 25, start: 10 }).label).toBe('-15-9');
  });

  test('sorts buckets by their lower bound and keeps text last', () => {
    expect(bucketOf(150, { type: 'number', size: 100 }).order).toBe(100);
    expect(bucketOf('n/a', { type: 'number', size: 100 }).order).toBe(Number.POSITIVE_INFINITY);
  });
});
