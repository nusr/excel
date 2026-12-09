import { checkValidationValue, compareWithOperator, toComparable } from '../validation';

describe('data validation helpers', () => {
  test('converts empty, numeric, and date values to comparable numbers', () => {
    expect(toComparable('', false)).toBeUndefined();
    expect(toComparable('12.5', false)).toBe(12.5);
    expect(toComparable('12.5', true)).toBe(12.5);
    expect(toComparable('not-a-number', false)).toBeUndefined();
    expect(toComparable('2026-12-09', true)).toBeDefined();
  });

  test.each([
    ['between', 5, 1, 10, true],
    ['notBetween', 12, 1, 10, true],
    ['equal', 5, 5, undefined, true],
    ['notEqual', 5, 4, undefined, true],
    ['greaterThan', 6, 5, undefined, true],
    ['lessThan', 4, 5, undefined, true],
    ['greaterThanOrEqual', 5, 5, undefined, true],
    ['lessThanOrEqual', 5, 5, undefined, true],
  ] as const)('compares %s values', (operator, entry, value1, value2, expected) => {
    expect(compareWithOperator(operator, entry, value1, value2)).toBe(expected);
  });

  test('requires both bounds for between operators and rejects missing bounds', () => {
    expect(compareWithOperator('between', 5)).toBe(false);
    expect(compareWithOperator('notBetween', 5, 1)).toBe(false);
  });

  test('checks whole and decimal validation rules', () => {
    expect(
      checkValidationValue({ type: 'whole', operator: 'greaterThan', value1: '0' }, undefined, 0),
    ).toBe(false);
    expect(
      checkValidationValue({ type: 'whole', operator: 'greaterThan', value1: '0' }, Number.NaN, 0),
    ).toBe(false);
    expect(
      checkValidationValue({ type: 'whole', operator: 'greaterThan', value1: '0' }, 1.5, 0),
    ).toBe(false);
    expect(
      checkValidationValue({ type: 'whole', operator: 'greaterThan', value1: '0' }, 1, 0),
    ).toBe(true);
    expect(
      checkValidationValue({ type: 'decimal', operator: 'greaterThan', value1: '1' }, 1.5, 1),
    ).toBe(true);
  });
});
