import * as fc from 'fast-check';
import { numberFormat } from '../../numberFormat';

const patterns = [
  'General',
  '0',
  '0.00',
  '#,##0',
  '#,##0.00',
  '0.00%',
  '0.00E+00',
  'yyyy-mm-dd',
  'hh:mm:ss',
  '$#,##0.00',
];

const finiteArb = fc.oneof(
  fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
  fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e15, max: 1e15 }),
);

describe('number format properties', () => {
  test('formatting any finite number with a known pattern returns a string', () => {
    fc.assert(
      fc.property(finiteArb, fc.constantFrom(...patterns), (value, pattern) => {
        expect(typeof numberFormat(value, pattern)).toBe('string');
      }),
    );
  });

  test('percent formatting equals scaling by 100 before applying the plain pattern', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (value) => {
        expect(numberFormat(value, '0.00%')).toBe(`${numberFormat(value * 100, '0.00')}%`);
      }),
    );
  });

  test('grouped integer formatting only inserts thousands separators', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), (value) => {
        expect(numberFormat(value, '#,##0').replaceAll(',', '')).toBe(String(value));
      }),
    );
  });

  test('the general format round-trips safe integers', () => {
    fc.assert(
      fc.property(fc.integer({ min: -10_000_000_000, max: 10_000_000_000 }), (value) => {
        expect(Number(numberFormat(value))).toBe(value);
      }),
    );
  });

  test('date serials format as calendar dates', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2_958_465 }), (serial) => {
        expect(numberFormat(serial, 'yyyy-mm-dd')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }),
    );
  });
});
