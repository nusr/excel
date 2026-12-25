import type { Map, Array } from 'yjs';
import type {
  WorksheetType,
  ModelCellType,
  CustomItem,
  DrawingElement,
  AutoFilterItem,
  TableItem,
  PivotTableItem,
  ModelScroll,
  ConditionalFormatRule,
  NamedStyle,
  WorkbookTheme,
  WorkbookProtection,
  WorkbookSettings,
  VbaProjectParts,
  SmartArtState,
} from './model';
import type { IRange } from './range';

export type StringKeyOf<T> = Extract<keyof T, string>;

// @ts-ignore
export interface TypedMap<Data extends Record<string, any>> extends Map<any> {
  /**
   * Constructor type is unusable with interface declaration, but this is how I would implement it:
   * new <Key extends StringKeyOf<Data>>(entries?: Iterable<[Key, Data[Key]]>): TypedMap<Data>;
   * */

  clone(): TypedMap<Data>;

  keys<Key extends StringKeyOf<Data>>(): IterableIterator<Key>;

  values<Key extends StringKeyOf<Data>>(): IterableIterator<Data[Key]>;

  entries<Key extends StringKeyOf<Data>>(): IterableIterator<[Key, Data[Key]]>;

  forEach<Key extends StringKeyOf<Data>>(
    f: (arg0: Data[Key], arg1: Key, arg2: TypedMap<Data>) => void,
  ): void;

  delete<Key extends StringKeyOf<Data>>(key: Key): void;

  set<Key extends StringKeyOf<Data>>(key: Key, value: Data[Key]): Data[Key];

  get<Key extends StringKeyOf<Data>>(key: Key): Data[Key] | undefined;

  has<Key extends StringKeyOf<Data>>(key: Key): boolean;

  [Symbol.iterator]<Key extends StringKeyOf<Data>>(): IterableIterator<[Key, Data[Key]]>;
  toJSON(): Convert<Data>;
}

export interface TypedArray<T> extends Array<any> {
  get(index: number): T | undefined;
}

export type YWorksheet = TypedMap<Record<string, boolean>>;
export type SharedSheet = WorksheetType & { rows: Array<string>; cols: Array<string> };
export type YWorkbook = TypedMap<Record<string, TypedMap<SharedSheet>>>;
export type YRange = TypedMap<Record<string, IRange>>;
export type YCustomSize = TypedMap<Record<string, CustomItem>>;
export type YDrawings = TypedMap<Record<string, TypedMap<DrawingElement>>>;
export type YAutoFilter = TypedMap<Record<string, TypedMap<AutoFilterItem>>>;
export type YTables = TypedMap<Record<string, TypedMap<TableItem>>>;
export type YPivotTables = TypedMap<Record<string, TypedMap<PivotTableItem>>>;
export type YConditionalFormats = TypedMap<Record<string, ConditionalFormatRule>>;
export type YScroll = TypedMap<Record<string, TypedMap<ModelScroll>>>;

export type YjsModelJson = {
  worksheets: YWorksheet; // key: sheetId_row_col
  workbook: YWorkbook; // key: sheetId  workbook.xml_workbook_sheets
  mergeCells: YRange; //key: ref worksheets_*.xml_worksheet_mergeCells
  currentSheetId: string;
  customHeight: YCustomSize; // key: sheetId_row worksheets_*.xml_worksheet_sheetData_customHeight
  customWidth: YCustomSize; // key: sheetId_col  worksheets_*.xml_worksheet_sheetData_customWidth
  definedNames: YRange; // key: defineName workbook.xml_workbook_definedNames
  drawings: YDrawings; // key: uuid, chart floatImage
  rangeMap: YRange; // key: sheetId
  autoFilter: YAutoFilter; // key: sheetId
  tables: YTables; // key: table id
  pivotTables: YPivotTables; // key: pivot table id
  conditionalFormats: YConditionalFormats; // key: rule id
  namedStyles: TypedMap<Record<string, NamedStyle>>;
  workbookTheme: TypedMap<Record<string, WorkbookTheme>>;
  workbookProtection: TypedMap<WorkbookProtection>;
  workbookSettings: TypedMap<Record<string, WorkbookSettings>>;
  scroll: YScroll; // key: sheetId
};

type Convert<T> =
  T extends Record<string, any>
    ? T extends TypedMap<infer U>
      ? Convert<U>
      : {
          [K in keyof T]: Convert<T[K]>;
        }
    : NonNullable<T>;

export type ModelJSON = Omit<
  Convert<YjsModelJson>,
  | 'workbook'
  | 'worksheets'
  | 'tables'
  | 'pivotTables'
  | 'namedStyles'
  | 'workbookTheme'
  | 'workbookProtection'
  | 'workbookSettings'
> & {
  workbook: Record<string, WorksheetType>;
  worksheets: Record<string, ModelCellType>;
  tables?: Record<string, TableItem>;
  pivotTables?: Record<string, PivotTableItem>;
  namedStyles?: Record<string, NamedStyle>;
  workbookTheme?: WorkbookTheme;
  workbookProtection?: WorkbookProtection;
  workbookSettings?: WorkbookSettings;
  /**
   * VBA parts of an imported macro-enabled package. Handed over by `importExcel` so a controller
   * can carry them; the model keeps them in runtime-only state, so `toJSON` never returns them.
   */
  vbaProject?: VbaProjectParts;
  /**
   * SmartArt sources of an imported workbook. Handed over by `importExcel` so a controller can
   * carry them; the model keeps them in runtime-only state, so `toJSON` never returns them.
   */
  smartArt?: SmartArtState;
};

export type ModelRoot = import('../protocol').SharedRoot;
