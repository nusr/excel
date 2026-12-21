import { Scanner } from './scanner';
import { Parser } from './parser';
import { Interpreter } from './interpreter';
import type {
  CellDataMap,
  InterpreterResult,
  IRange,
  ResultType,
  Coordinate,
  WorksheetType,
  ModelCellType,
  TableItem,
  RequestFormulas,
  ResponseFormulas,
} from '../types';
import { isFormula, getWorksheetKey, convertWorksheetKey, SheetRange, anyError } from '../util';
import { isEqual as deepEqual } from 'es-toolkit';
import { getFunction, getCustomError } from './functions';
export { renameFormulaSheetReferences } from './renameFormulaSheetReferences';

const dataSources = new WeakMap<CellDataMap, number>();
let nextDataSource = 0;
const MAX_FORMULA_DEPENDENCY_DEPTH = 1024;

export function parseFormula(
  formula: string,
  currentCoord: Pick<IRange, 'sheetId' | 'row' | 'col'> = {
    row: 0,
    col: 0,
    sheetId: '',
  },
  cellData: CellDataMap = new CellDataMapImpl(),
  cache: Map<string, InterpreterResult> = new Map<string, InterpreterResult>(),
  errorCache: Map<string, Error> = new Map<string, Error>(),
): InterpreterResult {
  if (!dataSources.has(cellData)) dataSources.set(cellData, ++nextDataSource);
  const active = new Set<string>();
  const evaluate = (source: string, coord: typeof currentCoord): InterpreterResult => {
    const sheetId = coord.sheetId || cellData.getSheetInfo()?.sheetId || '';
    const key = JSON.stringify([dataSources.get(cellData), sheetId, coord.row, coord.col, source]);
    if (active.has(key)) throw getCustomError('#REF!');
    const cachedError = errorCache.get(key);
    if (cachedError) throw cachedError;
    const cached = cache.get(key);
    if (cached) return cached;
    if (active.size >= MAX_FORMULA_DEPENDENCY_DEPTH) {
      throw getCustomError('#NUM!');
    }
    active.add(key);
    try {
      const expressions = new Parser(new Scanner(source).scan()).parse();
      const result: InterpreterResult = {
        ...new Interpreter(expressions, { ...coord, sheetId }, cellData).interpretResult(),
        expressionStr: expressions.map((item) => item.toString()).join(''),
      };
      cache.set(key, result);
      return result;
    } catch (error) {
      const code = anyError(error);
      if (code) errorCache.set(key, getCustomError(code));
      throw error;
    } finally {
      active.delete(key);
    }
  };
  const handleCell = cellData.handleCell;
  const getSpillRange = cellData.getSpillRange;
  cellData.handleCell = (value, coord): ResultType[] => {
    if (!value) return [];
    if (value.spillAnchor) {
      const anchor = convertWorksheetKey(value.spillAnchor);
      const formula = anchor && cellData.getCell({ ...anchor, rowCount: 1, colCount: 1 });
      if (anchor && formula?.formula) {
        const array = evaluate(formula.formula, anchor).array;
        const result = array?.[coord.row - anchor.row]?.[coord.col - anchor.col];
        return [result ?? ''];
      }
    }
    return value.formula ? evaluate(value.formula, coord).result : [value.value];
  };
  cellData.getSpillRange = (range) => {
    const anchor = { row: range.row, col: range.col, sheetId: range.sheetId };
    const cell = cellData.getCell({ ...anchor, rowCount: 1, colCount: 1 });
    if (!cell?.formula || cell.spillAnchor) return undefined;
    const array = evaluate(cell.formula, anchor).array;
    const rowCount = array?.length ?? 0;
    const colCount = array?.[0]?.length ?? 0;
    if (!array || rowCount === 0 || colCount === 0 || (rowCount === 1 && colCount === 1)) {
      return undefined;
    }
    return { rowCount, colCount };
  };
  try {
    return evaluate(formula, currentCoord);
  } catch (error) {
    const value = anyError(error);
    if (value) return { result: [value] };
    throw error;
  } finally {
    cellData.handleCell = handleCell;
    if (getSpillRange) cellData.getSpillRange = getSpillRange;
    else delete cellData.getSpillRange;
  }
}

const defaultSheetId = '_test_';
export class CellDataMapImpl implements CellDataMap {
  private readonly map = new Map<string, ModelCellType>();
  private readonly definedNameMap = new Map<string, SheetRange>();
  private tables: TableItem[] = [];
  private currentSheetId = defaultSheetId;
  private sheetList: WorksheetType[] = [
    {
      sheetId: defaultSheetId,
      name: '_test_',
      rowCount: 200,
      colCount: 30,
      isHide: false,
      sort: 1,
    },
  ];
  private getKey(row: number, col: number, sheetId: string) {
    const key = `${row}_${col}_${sheetId || this.currentSheetId}`;
    return key;
  }
  getFunction = getFunction;
  getTables = () => this.tables;
  setTables(tables: TableItem[]) {
    this.tables = tables;
  }
  setSheetList(list: WorksheetType[]) {
    this.sheetList = list;
    if (!list.some((sheet) => sheet.sheetId === this.currentSheetId)) {
      this.currentSheetId = list[0]?.sheetId ?? defaultSheetId;
    }
  }
  set(range: IRange, value: ResultType[][]): void {
    const { row, col, sheetId } = range;
    for (let i = 0; i < value.length; i++) {
      for (let j = 0; j < value[i].length; j++) {
        const key = this.getKey(row + i, col + j, sheetId);
        const t = value[i][j];
        if (typeof t === 'string' && isFormula(t)) {
          this.map.set(key, { formula: t, value: '' });
        } else {
          this.map.set(key, { value: t });
        }
      }
    }
  }
  getCell(range: IRange) {
    const { row, col, sheetId } = range;
    const key = this.getKey(row, col, sheetId);
    const item = this.map.get(key);
    return item;
  }
  getSheetInfo(sheetId?: string, sheetName?: string) {
    if (sheetName) {
      return this.sheetList.find((v) => v.name.toLowerCase() === sheetName.toLowerCase());
    }
    const realSheetId = sheetId || this.currentSheetId;
    return this.sheetList.find((v) => v.sheetId === realSheetId);
  }
  handleCell = (value: ModelCellType | undefined, _coord: Coordinate) => {
    if (value) {
      return [value.value];
    }
    return [];
  };
  setDefinedName(name: string, value: IRange) {
    const r = SheetRange.makeRange(value);
    this.definedNameMap.set(name.toLowerCase(), r);
  }
  getDefinedName(name: string) {
    const range = this.definedNameMap.get(name.toLowerCase());
    return range ? SheetRange.makeRange(range) : undefined;
  }
}

function createCellDataMap(eventData: RequestFormulas): CellDataMap {
  const { currentSheetId, worksheets, workbook, definedNames, tables = [] } = eventData;
  const names = new Map(
    Object.entries(definedNames).map(([name, range]) => [name.toLowerCase(), range]),
  );
  return {
    handleCell: () => {
      return [];
    },
    getFunction,
    getTables: () => tables,
    getCell: (range: IRange) => {
      const { row, col, sheetId } = range;
      const key = getWorksheetKey(sheetId || currentSheetId, row, col);
      return worksheets[key];
    },
    set: () => {
      throw getCustomError('#REF!');
    },
    getSheetInfo: (sheetId?: string, sheetName?: string) => {
      if (sheetName) {
        return workbook.find((v) => v.name.toLowerCase() === sheetName.toLowerCase());
      }
      const realSheetId = sheetId || currentSheetId;
      return workbook.find((v) => v.sheetId === realSheetId);
    },
    setDefinedName: () => {
      throw getCustomError('#REF!');
    },
    getDefinedName: (name: string) => {
      const r = names.get(name.toLowerCase());
      if (!r) {
        return r;
      }
      return SheetRange.makeRange(r);
    },
  };
}

/**
 * Evaluates one formula against a document snapshot, e.g. for custom data validation.
 * Returns the first result value, or the error code when evaluation fails.
 */
export function evaluateFormula(
  eventData: RequestFormulas,
  formula: string,
  coordinate: Pick<IRange, 'sheetId' | 'row' | 'col'>,
): ResultType {
  const cellDataMap = createCellDataMap(eventData);
  try {
    const result = parseFormula(formula, coordinate, cellDataMap);
    return result.result[0] ?? '';
  } catch (error) {
    return error instanceof Error ? error.message : '#VALUE!';
  }
}

export function computeFormulas(
  eventData: RequestFormulas,
  cb: (data: ResponseFormulas) => boolean,
) {
  const { worksheets } = eventData;
  const formulaCache = new Map<string, InterpreterResult>();
  const formulaErrorCache = new Map<string, Error>();
  const result: ResponseFormulas = {
    list: [],
  };
  const cellDataMap = createCellDataMap(eventData);
  for (const [k, data] of Object.entries(worksheets)) {
    const range = convertWorksheetKey(k);
    if (!range || !data?.formula) {
      continue;
    }
    const temp = parseFormula(data.formula, range, cellDataMap, formulaCache, formulaErrorCache);
    if (!temp) {
      continue;
    }
    let newValue = temp.result[0] ?? '';
    let spillValues =
      temp.array && (temp.array.length > 1 || (temp.array[0]?.length ?? 0) > 1)
        ? temp.array
        : undefined;
    if (spillValues && !canSpill(spillValues, k, range, eventData)) {
      newValue = '#SPILL!';
      spillValues = undefined;
    }
    if (newValue !== data.value || !deepEqual(spillValues, data.spillValues)) {
      result.list.push({
        key: k,
        newValue,
        sheetId: range.sheetId,
        ...(spillValues ? { spillValues } : {}),
      });
    }
  }
  return cb(result);
}

function canSpill(
  values: ResultType[][],
  anchorKey: string,
  anchor: Pick<IRange, 'sheetId' | 'row' | 'col'>,
  eventData: RequestFormulas,
): boolean {
  const sheet = eventData.workbook.find((item) => item.sheetId === anchor.sheetId);
  if (
    !sheet ||
    anchor.row + values.length > sheet.rowCount ||
    anchor.col + (values[0]?.length ?? 0) > sheet.colCount
  ) {
    return false;
  }
  for (let row = 0; row < values.length; row++) {
    for (let col = 0; col < values[row].length; col++) {
      if (row === 0 && col === 0) continue;
      const target =
        eventData.worksheets[getWorksheetKey(anchor.sheetId, anchor.row + row, anchor.col + col)];
      if (!target || target.spillAnchor === anchorKey) continue;
      if (target.spillAnchor) return false;
      if (target.formula || target.value !== '') return false;
    }
  }
  return true;
}
