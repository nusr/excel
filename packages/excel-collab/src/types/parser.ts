import { IRange, WorksheetType, ModelCellType, TableItem } from '../types';
import { type SheetRange } from '../util/range';

export type ResultType = boolean | string | number;

/**
 * Enum representing various token types used in the parser.
 */
export enum TokenType {
  /**
   * Equal sign `=`.
   */
  EQUAL,

  /**
   * Not equal sign `<>`.
   */
  NOT_EQUAL,

  /**
   * Plus sign `+`.
   */
  PLUS,

  /**
   * Minus sign `-`.
   */
  MINUS,

  /**
   * Multiplication sign `*`.
   */
  STAR,

  /**
   * Division sign `/`.
   */
  SLASH,

  /**
   * Exponentiation sign `^`.
   */
  EXPONENT,

  /**
   * Greater than sign `>`.
   */
  GREATER,

  /**
   * Greater than or equal to sign `>=`.
   */
  GREATER_EQUAL,

  /**
   * Concatenation sign `&`.
   */
  CONCATENATE,

  /**
   * Colon `:` used as a range operator.
   */
  COLON,

  /**
   * Comma `,` used as a union operator.
   */
  COMMA,

  /**
   * Empty character `' '` used as an intersection operator.
   */
  EMPTY_CHAR,

  /**
   * Percent sign `%`.
   */
  PERCENT,

  /**
   * Spill operator `#` following a reference, e.g. `A1#`.
   */
  SPILL,

  /**
   * Less than sign `<`.
   */
  LESS,

  /**
   * Less than or equal to sign `<=`.
   */
  LESS_EQUAL,

  /**
   * String literal.
   */
  STRING,

  /**
   * Number literal (integer or float).
   */
  NUMBER,

  /**
   * Boolean literal (`TRUE` or `FALSE`).
   */
  BOOL,

  /**
   * Error value (e.g., `#DIV/0!`, `#NAME?`, `#N/A`, `#NULL!`, `#NUM!`, `#VALUE!`, `#GETTING_DATA`).
   */
  ERROR,

  /**
   * Reference error `#REF!`.
   */
  ERROR_REF,

  /**
   * Left bracket `(`.
   */
  LEFT_BRACKET,

  /**
   * Right bracket `)`.
   */
  RIGHT_BRACKET,

  /**
   * Left brace `{`.
   */
  lEFT_BRACE,

  /**
   * Right brace `}`.
   */
  RIGHT_BRACE,

  /**
   * Semicolon `;`.
   */
  SEMICOLON,

  /**
   * Exclamation mark `!`.
   */
  EXCLAMATION,

  /**
   * R1C1 reference style.
   */
  R1C1,

  /**
   * Sheet name followed by an exclamation mark `!`.
   */
  SHEET_NAME,

  /**
   * Cell reference (e.g., `A1`, `$A$1`).
   */
  CELL,

  /**
   * Column reference (e.g., `A`, `$A`).
   */
  COLUMN,

  /**
   * Row reference (e.g., `1`, `$1`).
   */
  ROW,

  /**
   * Defined name (e.g., named ranges or variables).
   */
  DEFINED_NAME,

  /**
   * Structured table reference (e.g., `Table1[Column]`).
   */
  STRUCTURED_REFERENCE,

  /**
   * Built-in Excel function followed by a left parenthesis `(`.
   */
  EXCEL_FUNCTION,

  /**
   * Reference function (e.g., `INDEX`, `OFFSET`, `INDIRECT`) followed by a left parenthesis `(`.
   */
  REF_FUNCTION,

  /**
   * Conditional reference function (e.g., `IF`, `CHOOSE`) followed by a left parenthesis `(`.
   */
  REF_FUNCTION_COND,

  /**
   * End of file.
   */
  EOF,
}

/** A 0-based rectangle inside an external workbook, tagged with the sheet name it lives on. */
export type ExternalArea = {
  sheet: string;
  row: number;
  col: number;
  rowCount: number;
  colCount: number;
};

/** A defined name read from an external workbook: the area it points at. */
export type ExternalNameSnapshot = ExternalArea;

/**
 * A table read from an external workbook. Column names come from the header row, and `rowCount`
 * covers the whole table so `[#All]` / `[#Headers]` resolve the way they do for local tables.
 */
export type ExternalTableSnapshot = ExternalArea & {
  columns: string[];
  headerRow: boolean;
  totalRow: boolean;
};

/**
 * Read-only value snapshot of an externally linked workbook, used to resolve references like
 * `[Book.xlsx]Sheet1!A1`, `[Book.xlsx]TaxRate` and `[Book.xlsx]Table1[Amount]`. Sheets are keyed
 * by name and cells by their 0-based `"row:col"` coordinate; values are the ones the workbook
 * carried when it was imported (formulas inside the snapshot are not recalculated). Defined names
 * and tables are keyed by their lower-cased name.
 */
export type ExternalWorkbookSnapshot = {
  sheets: Record<string, Record<string, ResultType>>;
  definedNames?: Record<string, ExternalNameSnapshot>;
  tables?: Record<string, ExternalTableSnapshot>;
};

/**
 * Interface representing a map of cell data operations.
 */
export interface CellDataMap {
  /**
   * Sets the value of a specified range of cells.
   * @param range - The range of cells to set the value for.
   * @param value - A 2D array of values to set in the specified range.
   */
  set: (range: IRange, value: ResultType[][]) => void;

  /**
   * Retrieves the data of a specific cell within a range.
   * @param range - The range containing the cell to retrieve.
   * @returns The data of the specified cell, or undefined if the cell does not exist.
   */
  getCell: (range: IRange) => ModelCellType | undefined;

  /**
   * Retrieves information about a worksheet.
   * @param sheetId - The ID of the sheet to retrieve information for (optional).
   * @param sheetName - The name of the sheet to retrieve information for (optional).
   * @returns The information of the specified worksheet, or undefined if the sheet does not exist.
   */
  getSheetInfo: (sheetId?: string, sheetName?: string) => WorksheetType | undefined;

  /**
   * Sets a defined name for a specific range.
   * @param name - The name to define.
   * @param value - The range to associate with the defined name.
   */
  setDefinedName: (name: string, value: IRange) => void;

  /**
   * Retrieves the range associated with a defined name.
   * @param name - The defined name to look up.
   * @returns The range associated with the defined name, or undefined if the name does not exist.
   */
  getDefinedName: (name: string) => SheetRange | undefined;

  /**
   * Retrieves the current table metadata for structured-reference evaluation.
   */
  getTables: () => TableItem[];

  /**
   * Handles the data of a specific cell.
   * @param value - The data of the cell to handle.
   * @param coord - The coordinates of the cell to handle.
   * @returns An array of results from handling the cell data.
   */
  handleCell: (
    value: ModelCellType | undefined,
    coord: Pick<IRange, 'sheetId' | 'row' | 'col'>,
  ) => ResultType[];

  /**
   * Retrieves the spill region size of a dynamic-array anchor cell.
   * @param range - The single anchor cell to inspect.
   * @returns The spilled row/column counts, or undefined when the cell does not spill.
   */
  getSpillRange?: (range: IRange) => Pick<IRange, 'rowCount' | 'colCount'> | undefined;

  /**
   * Retrieves a function by its name.
   * @param name - The name of the function to retrieve.
   * @returns The function associated with the specified name, or undefined if the function does not exist.
   */
  getFunction: (name: string) => any;

  /**
   * Optional resolver for external workbook references like `[Book.xlsx]Sheet1!A1`.
   * Return undefined to signal a missing external workbook (raises #REF!).
   * Returned result can be a single ResultType or a full IRange-like matrix.
   */
  getExternalCell?: (
    workbook: string,
    sheetName: string,
    cellRef: string,
  ) => ResultType | ResultType[][] | IRange | undefined;

  /**
   * Optional accessor for the whole snapshot of an external workbook, used to resolve its defined
   * names and structured references. Return undefined for an unknown workbook.
   */
  getExternalWorkbook?: (workbook: string) => ExternalWorkbookSnapshot | undefined;
}

/**
 * Represents the result of an interpretation process.
 */
export interface InterpreterResult {
  /**
   * An array of results produced by the interpreter.
   */
  result: ResultType[];

  /** Two-dimensional top-level array result, when the formula returns an array or range. */
  array?: ResultType[][];

  /**
   * An optional string representation of the expression that was interpreted.
   */
  expressionStr?: string;
}

export type ReferenceType = 'absolute' | 'mixed' | 'relative';

export type ConvertSheetName = (value: string) => string;
