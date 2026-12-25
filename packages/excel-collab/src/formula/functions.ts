import * as formulajs from '@formulajs/formulajs';
import type { ErrorTypes } from '../util/constant';
import { EXCEL_FUNCTIONS } from './excelFunctions';
import {
  CHOOSECOLS,
  CHOOSEROWS,
  DROP,
  EXPAND,
  FILTER,
  HSTACK,
  RANDARRAY,
  SEQUENCE,
  SORT,
  SORTBY,
  TAKE,
  TEXTAFTER,
  TEXTBEFORE,
  TEXTSPLIT,
  TOCOL,
  TOROW,
  UNIQUE,
  VSTACK,
  WRAPCOLS,
  WRAPROWS,
  XLOOKUP,
} from './dynamicArray';

/** Formula-engine functions that `@formulajs/formulajs` does not implement. */
const LOCAL_FUNCTIONS: Record<string, (...args: never[]) => unknown> = {
  CHOOSECOLS,
  CHOOSEROWS,
  DROP,
  EXPAND,
  FILTER,
  HSTACK,
  RANDARRAY,
  SEQUENCE,
  SORT,
  SORTBY,
  TAKE,
  TEXTAFTER,
  TEXTBEFORE,
  TEXTSPLIT,
  TOCOL,
  TOROW,
  UNIQUE,
  VSTACK,
  WRAPCOLS,
  WRAPROWS,
  XLOOKUP,
  ...EXCEL_FUNCTIONS,
};

export const getCustomError = (value: ErrorTypes) => {
  const { errors } = formulajs.utils;

  const res: Record<ErrorTypes, Error> = {
    '#GETTING_DATA': errors.data,
    '#DIV/0!': errors.div0,
    '#NULL!': errors.nil,
    '#NUM!': errors.num,
    '#REF!': errors.ref,
    '#VALUE!': errors.value,
    '#N/A': errors.na,
    '#NAME?': errors.name,
    '#SPILL!': new Error('#SPILL!'),
    '#CALC!': new Error('#CALC!'),
  };

  return res[value];
};

export const getFunction = (name: string) => {
  const normalized = name
    .toUpperCase()
    .replace(/^_XLFN\./, '')
    .replace(/^_XLWS\./, '');
  const local = LOCAL_FUNCTIONS[normalized];
  if (local) return local;
  let fun: unknown = formulajs;
  for (const part of normalized.split('.')) {
    if (
      !fun ||
      (typeof fun !== 'object' && typeof fun !== 'function') ||
      !Object.prototype.hasOwnProperty.call(fun, part)
    )
      throw getCustomError('#NAME?');
    fun = Reflect.get(fun, part);
  }
  if (typeof fun !== 'function') throw getCustomError('#NAME?');
  return fun;
};
