import type { DataValidationItem, ValidationOperator } from '../types';
import { convertDateToNumber } from '../formula/numberFormat';

/** Numeric value of a manual entry: numbers as-is, dates via their serial number. */
export function toComparable(value: string, asDate: boolean): number | undefined {
  if (value === '') return undefined;
  const direct = Number(value);
  if (Number.isFinite(direct)) return direct;
  if (asDate && !Number.isNaN(Date.parse(value))) return convertDateToNumber(new Date(value));
  return undefined;
}

export function compareWithOperator(
  operator: ValidationOperator,
  entry: number,
  value1?: number,
  value2?: number,
): boolean {
  if (value1 === undefined) return false;
  switch (operator) {
    case 'between':
      return (
        value2 !== undefined &&
        entry >= Math.min(value1, value2) &&
        entry <= Math.max(value1, value2)
      );
    case 'notBetween':
      return (
        value2 !== undefined &&
        (entry < Math.min(value1, value2) || entry > Math.max(value1, value2))
      );
    case 'equal':
      return entry === value1;
    case 'notEqual':
      return entry !== value1;
    case 'greaterThan':
      return entry > value1;
    case 'lessThan':
      return entry < value1;
    case 'greaterThanOrEqual':
      return entry >= value1;
    case 'lessThanOrEqual':
      return entry <= value1;
  }
}

/** Whether `entry` (already converted to a number) satisfies a non-list, non-custom rule. */
export function checkValidationValue(
  validation: Exclude<DataValidationItem, { type: 'list' | 'custom' }>,
  entry: number | undefined,
  value1?: number,
  value2?: number,
): boolean {
  if (entry === undefined || Number.isNaN(entry)) return false;
  if (validation.type === 'whole' && !Number.isInteger(entry)) return false;
  return compareWithOperator(validation.operator, entry, value1, value2);
}
