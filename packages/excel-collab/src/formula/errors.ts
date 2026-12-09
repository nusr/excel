import type { ErrorTypes } from '../util/constant';

export const getScannerError = (value: ErrorTypes) => new Error(value);
