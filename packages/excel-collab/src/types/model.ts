import { ResultType, ExternalWorkbookSnapshot } from './parser';
import { IRange } from './range';
import type { ModelRoot, ModelJSON } from './yjs';
import type { YEvent } from 'yjs';

export type ChartType =
  | 'bar'
  | 'line'
  | 'scatter'
  | 'bubble'
  | 'pie'
  | 'doughnut'
  | 'polarArea'
  | 'radar'
  | 'area'
  | 'stackedBar'
  | 'stackedArea';

export type ChartDisplayOptions = {
  showXAxis?: boolean;
  showYAxis?: boolean;
  xAxisTitle?: string;
  yAxisTitle?: string;
  showLegend?: boolean;
  legendPosition?: 'top' | 'bottom' | 'left' | 'right';
  showDataLabels?: boolean;
  /** One `#RRGGBB` color per series; an empty string keeps the default palette color. */
  seriesColors?: string[];
  yAxisMin?: number;
  yAxisMax?: number;
  yAxisMajorUnit?: number;
  /** Mixed-series chart: chart type per series. When provided, overrides `DrawingElement.chartType`
   *  dataset-by-dataset. An empty entry falls back to `chartType`. Length may be less than
   *  series count — missing entries also fall back. Example: `['bar', 'line']` = column + line combo. */
  seriesTypes?: ChartType[];
};

export type SparklineType = 'line' | 'column' | 'winLoss';
export type Sparkline = {
  source: IRange;
  type: SparklineType;
  color?: string;
  markers?: boolean;
};

export enum EVerticalAlign {
  TOP,
  MIDDLE,
  BOTTOM,
}
export enum EHorizontalAlign {
  LEFT,
  CENTER,
  RIGHT,
  JUSTIFY,
  DISTRIBUTED,
  FILL,
  /** Centered across this cell and the empty cells to its right that share the alignment. */
  CENTER_CONTINUOUS,
}
export enum EUnderLine {
  NONE = 0,
  SINGLE,
  DOUBLE,
}

export type BorderType =
  | 'thin'
  | 'hair'
  | 'dotted'
  | 'dashed'
  | 'dashDot'
  | 'dashDotDot'
  | 'double'
  | 'medium'
  | 'mediumDashed'
  | 'mediumDashDot'
  | 'mediumDashDotDot'
  | 'slantDashDot'
  | 'thick';

export type BorderItem = {
  color: string;
  type: BorderType;
};
/**
 * XML to model
 * 1. styleId = worksheets_*.xml worksheet.sheetData.row.c.s
 * 2. styles = styles.xml styleSheet
 * 3. xf = styles.cellXfs.xf[styleId]
 * 4. fillColor = xf.applyFill != undefined && xf.fillId != undefined && styles.fills.fill[xf.fillId]
 * 5. font = xf.applyFont != undefined && xf.fontId != undefined && styles.fonts.font[xf.fontId]
 * 6. fontColor = font.color,fontSize = font.sz,isBold= font.b,isItalic=font.i,underline=font.u,fontFamily=font.name
 * 7. alignment = xf.ApplyAlignment != undefined && xf.alignment != undefined
 * 8. verticalAlign = alignment.vertical,horizontalAlign = alignment.horizontal,isWrapText = alignment.wrapText
 * 9. numberFormat = xl.applyNumberFormat != undefined && styles.numFmts.numFmt.find(v => v.numFmtId === xf.numFmtId).formatCode
 *
 * model to XML
 */
export interface StyleType {
  fontColor: string;
  fillColor: string;
  fontSize: number;
  fontFamily: string;
  /** References a workbook-level named style; direct cell formatting still takes precedence. */
  styleName?: string;
  verticalAlign: EVerticalAlign;
  horizontalAlign: EHorizontalAlign;
  isWrapText: boolean;
  underline: EUnderLine;
  isItalic: boolean;
  isBold: boolean;
  isStrike: boolean;
  numberFormat: string;
  /** Indent level applied to left/right aligned text. */
  indent: number;
  /** Rotation in degrees, -90 to 90; positive rotates counterclockwise like Excel. */
  textRotation: number;
  borderLeft?: BorderItem;
  borderRight?: BorderItem;
  borderTop?: BorderItem;
  borderBottom?: BorderItem;
  borderDiagonalUp?: BorderItem;
  borderDiagonalDown?: BorderItem;
  /** False makes this cell editable while its worksheet is protected; defaults to true. */
  locked?: boolean;
}
export type NamedStyle = {
  name: string;
  style: Partial<Omit<StyleType, 'styleName'>>;
};
export type WorkbookTheme = {
  name: string;
  colors: Record<string, string>;
  fonts: {
    major: string;
    minor: string;
  };
};
export type PageSetup = {
  paperSize?: number;
  orientation?: 'portrait' | 'landscape';
  scale?: number;
  fitToWidth?: number;
  fitToHeight?: number;
  margins?: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    header: number;
    footer: number;
  };
  printArea?: IRange;
  repeatRows?: { start: number; end: number };
  headerFooter?: {
    oddHeader?: string;
    oddFooter?: string;
    evenHeader?: string;
    evenFooter?: string;
    firstHeader?: string;
    firstFooter?: string;
    differentFirst?: boolean;
    differentOddEven?: boolean;
  };
};
export type WorkbookProtection = {
  lockStructure?: boolean;
  lockWindows?: boolean;
  protectionHash?: string;
};
/**
 * Raw VBA parts captured from an imported macro-enabled package. They are carried verbatim and
 * never inspected or executed, so a macro-enabled workbook keeps its macros across a round trip.
 */
export type VbaProjectParts = {
  /** `xl/vbaProject.bin` exactly as it was read. */
  project: Uint8Array;
  /** `xl/vbaProjectSignature.bin`, when the source package carried a VBA signature. */
  signature?: Uint8Array;
};
/** One part of an imported SmartArt diagram, carried verbatim so export can write it back. */
export type SmartArtPart = {
  /** Path of the part inside `xl/diagrams/`, e.g. `data1.xml` or `_rels/data1.xml.rels`. */
  name: string;
  /** Diagram role, or `other` for the relationship and pre-rendered drawing parts. */
  kind: 'data' | 'layout' | 'quickStyle' | 'colors' | 'other';
  bytes: Uint8Array;
  /** Content type the source package declared for the part, when it declared one. */
  contentType?: string;
};

/** The four `dgm:relIds` roles a SmartArt `graphicFrame` refers to. */
export type SmartArtRole = 'data' | 'layout' | 'quickStyle' | 'colors';

/**
 * Raw SmartArt source captured from an imported sheet. Editing a diagram is not supported, so the
 * placeholder stays a static shape, but the diagram parts, the drawing relationship ids and the
 * `graphicFrame` are carried along so export can restore the original object.
 */
export type SmartArtSource = {
  /** uuid of the placeholder drawing element the diagram was imported as. */
  uuid: string;
  /** `<xdr:graphicFrame>` markup (namespace declarations included); export recomputes its xfrm. */
  frame: string;
  /** `dgm:relIds` ids the source `graphicFrame` used, per diagram role. */
  relationshipIds: Partial<Record<SmartArtRole, string>>;
  parts: SmartArtPart[];
};

/** Captured SmartArt sources, keyed by the sheet id their placeholders live on. */
export type SmartArtState = Record<string, SmartArtSource[]>;
export type IterationSettings = {
  /** When true, circular references are resolved by repeated Gauss-Seidel relaxation instead of #REF!. */
  enabled: boolean;
  /** Maximum relaxation passes; Excel default 100. */
  maxIterations?: number;
  /** Stop iterating when every changed cell moves by less than this amount; Excel default 1e-3. */
  maxChange?: number;
};
export type WorkbookSettings = {
  /** Iterative calculation (allowed circular references). */
  iteration?: IterationSettings;
};
export interface WorksheetType {
  sheetId: string;
  name: string;
  isHide: boolean;
  rowCount: number;
  colCount: number;
  sort: number; // sort
  tabColor?: string;
  /** Number of rows frozen at the top of the sheet. */
  freezeRow?: number;
  /** Number of columns frozen at the left of the sheet. */
  freezeCol?: number;
  /** Row boundary for a scrollable split pane. */
  splitRow?: number;
  /** Column boundary for a scrollable split pane. */
  splitCol?: number;
  /** When true, editing the sheet is blocked until it is unprotected. */
  isProtected?: boolean;
  /** Legacy Excel 16-bit password hash (`sheetProtection@password`); unprotecting requires it. */
  protectionHash?: string;
  /** Per-sheet print settings. */
  pageSetup?: PageSetup;
}
export interface ModelScroll {
  row: number;
  col: number;
}
export type SplitPane = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
export type SplitPaneScroll = Record<SplitPane, ModelScroll>;
export interface ScrollValue extends ModelScroll {
  top: number;
  left: number;
  scrollLeft: number;
  scrollTop: number;
  panes?: SplitPaneScroll;
}

export type ValidationOperator =
  | 'between'
  | 'notBetween'
  | 'equal'
  | 'notEqual'
  | 'greaterThan'
  | 'lessThan'
  | 'greaterThanOrEqual'
  | 'lessThanOrEqual';

/**
 * Data validation of a cell. `list` takes comma-separated values or a range reference;
 * the numeric kinds compare the entry with `value1` / `value2`; `custom` must evaluate to a
 * truthy formula result (`value1` / `value2` may also be formulas or references).
 */
export type DataValidationItem =
  | { type: 'list'; source: string }
  | {
      type: 'whole' | 'decimal' | 'date' | 'textLength';
      operator: ValidationOperator;
      value1: string;
      value2?: string;
    }
  | { type: 'custom'; formula: string };

export type CommentItem = {
  id: string;
  author: string;
  text: string;
  time: number;
  /** Set on the first item: the whole thread is marked resolved. */
  resolved?: boolean;
  /** Display names of collaborators mentioned with `@name`. */
  mentions?: string[];
};

export type MentionRecipient = {
  id: string;
  name: string;
  email?: string;
  clientId?: number;
};

export type MentionNotification = {
  recipients: MentionRecipient[];
  from: string;
  cell: string;
  text: string;
  time: number;
};

/** Cell fields that are neither content nor style; they stay out of format-only operations. */
export interface CellMeta {
  /** External URL, or `#Sheet1!A1` for a jump inside the workbook. */
  hyperlink?: string;
  /** A plain note, or a thread of comments (newest last). */
  comment?: string | CommentItem[];
  validation?: DataValidationItem;
  sparkline?: Sparkline;
}

export type ConditionalFormatRule = {
  id: string;
  range: IRange;
  stopIfTrue?: boolean;
} & (
  | {
      type: 'cellValue';
      operator: ValidationOperator;
      value1: string;
      value2?: string;
      style: Partial<StyleType>;
    }
  | {
      type: 'colorScale';
      minColor: string;
      maxColor: string;
      midColor?: string;
    }
  | { type: 'dataBar'; color: string }
  | {
      type: 'top10';
      rank: number;
      percent?: boolean;
      bottom?: boolean;
      style: Partial<StyleType>;
    }
  | {
      type: 'aboveAverage';
      below?: boolean;
      equal?: boolean;
      stdDev?: number;
      style: Partial<StyleType>;
    }
  | { type: 'duplicateValues'; unique?: boolean; style: Partial<StyleType> }
  | { type: 'expression'; formula: string; style: Partial<StyleType> }
  | {
      type: 'iconSet';
      iconSet: '3Arrows' | '3TrafficLights1' | '3Symbols' | '4Arrows' | '5Arrows';
      reverse?: boolean;
      showValue?: boolean;
    }
);

export type SortKey = { col: number; order: SortOrder };

export type SeriesDirection = 'rows' | 'columns';
export type SeriesType = 'linear' | 'growth' | 'date';
export type SeriesDateUnit = 'day' | 'weekday' | 'month' | 'year';
/** Options of the "Series" dialog; `stop` bounds the values, the range bounds the count. */
export type SeriesOptions = {
  type: SeriesType;
  step: number;
  stop?: number;
  dateUnit?: SeriesDateUnit;
  /**
   * Best-fit trend from the leading numbers of each line (linear: least squares, growth:
   * exponential). Step and stop are ignored and the leading values are replaced by the fit.
   */
  trend?: boolean;
};

export type TextToColumnsOptions =
  | {
      type: 'delimited';
      delimiters: string[];
      textQualifier?: string;
      consecutive?: boolean;
    }
  | { type: 'fixedWidth'; breaks: number[] };

export interface ModelCellType extends Partial<StyleType>, CellMeta {
  value: ResultType;
  formula?: string;
  /** Computed array values owned by this formula cell. */
  spillValues?: ResultType[][];
  /** Formula cell key owning this read-only spill output cell. */
  spillAnchor?: string;
}

export type FindOptions = {
  query: string;
  matchCase?: boolean;
  /** Match the whole cell text instead of a substring. */
  wholeCell?: boolean;
  /** Search formula text instead of displayed values. */
  inFormulas?: boolean;
  scope?: 'sheet' | 'workbook';
  /** `wildcard` understands `*` and `?`; `regex` takes a JavaScript pattern. */
  mode?: 'plain' | 'wildcard' | 'regex';
  /** Only cells whose style contains every listed field match; alone it finds by format. */
  style?: Partial<StyleType>;
};

export type ReplaceOptions = FindOptions & {
  replacement: string;
  /** Style merged into every replaced cell; with an empty query it restyles format matches. */
  replacementStyle?: Partial<StyleType>;
};

export interface Coordinate {
  row: number;
  col: number;
}
export type ModelCellValue = ModelCellType & Pick<IRange, 'sheetId' | 'row' | 'col'>;

export interface CustomItem {
  len: number; // width or height
  isHide: boolean;
  outlineLevel?: number;
  outlineGroups?: OutlineGroup[];
  hiddenByOutline?: boolean;
  manuallyHidden?: boolean;
}

export type OutlineGroup = {
  id: string;
  start: number;
  end: number;
  level: number;
  collapsed: boolean;
};
export type CustomHeightOrWidthItem = Record<string, CustomItem>; // key: sheetId + '_' + row number or col number value: height or width

/** Preset geometry of a floating shape; `textBox` is a transparent rectangle with text only. */
export const SHAPE_TYPES = [
  'rect',
  'roundRect',
  'ellipse',
  'triangle',
  'diamond',
  'rightArrow',
  'leftArrow',
  'upArrow',
  'downArrow',
  'pentagon',
  'hexagon',
  'chevron',
  'star5',
  'cloud',
  'heart',
  'textBox',
] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

export type DrawingElement = {
  title: string;
  type: 'floating-picture' | 'chart' | 'shape';
  uuid: string;
  width: number;
  height: number;
  originWidth: number;
  originHeight: number;
  fromCol: number; // insert col
  fromRow: number; // insert row
  sheetId: string; // insert sheetId
  marginX: number; // the x distance of (fromCol, fromRow)
  marginY: number; // the Y distance of (fromCol, fromRow)
  imageAngle?: number;
  imageSrc?: string; // floating-picture src
  chartType?: ChartType;
  chartRange?: IRange; // chart reference range
  chartOptions?: ChartDisplayOptions;
  shapeType?: ShapeType; // shape / text box preset geometry
  shapeText?: string;
  shapeFillColor?: string; // #RRGGBB; empty or absent renders no fill
  shapeLineColor?: string; // #RRGGBB; empty or absent renders no outline
  shapeLineWidth?: number; // points
  shapeTextColor?: string;
  shapeFontSize?: number; // points
  shapeFontBold?: boolean;
  shapeFontItalic?: boolean;
  shapeTextSpacing?: number; // points between characters (`a:rPr@spc` / 100)
  /** Rich-text runs of the shape text; a missing color inherits `shapeTextColor`. */
  shapeTextRuns?: Array<{ text: string; color?: string }>;
};
export type WorksheetData = ModelCellValue[];

export type ChangeEventType = keyof ModelJSON | 'cellStyle' | 'antLine' | 'redo' | 'undo';
export interface EventType {
  changeSet: Set<ChangeEventType>;
}

export enum EMergeCellType {
  MERGE_CENTER = 0,
  MERGE_CELL,
  MERGE_CONTENT,
}

export interface MergeCellItem {
  range: IRange; // merge range
  type: EMergeCellType; // merge type
  firstCell: Coordinate; // first cell not empty
}

export type NumberFilter = {
  type: 'number';
  value: Array<{ type: string; value: number }>;
};

export type TextFilter = {
  type: 'text';
  value: Array<{ type: string; value: string }>;
};

export type ColorFilter = {
  type: 'color';
  value: string;
  colorType: 'fillColor' | 'fontColor';
};

export type NormalFilter = {
  type: 'normal';
  value: ResultType[];
};

export type FilterOperator =
  | 'equal'
  | 'notEqual'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'greaterThan'
  | 'greaterThanOrEqual'
  | 'lessThan'
  | 'lessThanOrEqual'
  | 'between'
  | 'notBetween'
  | 'empty'
  | 'notEmpty';

export type FilterCondition = {
  operator: FilterOperator;
  value?: string | number;
  value2?: string | number;
};

export type CustomFilter = {
  type: 'custom';
  operator: 'and' | 'or';
  conditions: FilterCondition[];
};

export type FilterValue = NormalFilter | NumberFilter | TextFilter | ColorFilter | CustomFilter;

export type AutoFilterItem = {
  range: IRange;
  col?: number;
  value?: FilterValue;
  filters?: Record<string, FilterValue>;
};

export type TableColumn = {
  name: string;
  totalFunction?: string;
};

export type TableTotalFunction = 'sum' | 'count' | 'average' | 'max' | 'min';

/** Aggregate function used by a pivot value field. */
export type PivotAggregate = 'sum' | 'count' | 'counta' | 'average' | 'max' | 'min';

/**
 * How the row labels are laid out:
 * - `tabular`: one column per row field, every row repeats all labels (the default).
 * - `outline`: one column per row field, a label only on the first row of its group.
 * - `compact`: one label column, the deepest label indented by two spaces per level.
 */
export type PivotLayout = 'tabular' | 'outline' | 'compact';

/**
 * A pivot calculated field: an item formula over the source column names (`Sales*Qty`). It adds a
 * virtual source column right after the real ones, so its index is `source.colCount + position`.
 */
export type PivotCalculatedField = {
  name: string;
  formula: string;
};

/** Bucket widths available for a date field (`groupBy` in OOXML uses the plurals). */
export type PivotDateUnit = 'year' | 'quarter' | 'month' | 'day';

/**
 * How a pivot field buckets its cells before grouping: dates by year / quarter / month / day,
 * numbers into fixed-width intervals (`0-99`, `100-199`, …).
 */
export type PivotFieldGrouping =
  | { type: 'date'; unit: PivotDateUnit }
  | { type: 'number'; size: number; start?: number };

/** A single grouping field (row / column / filter). */
export type PivotGroupField = {
  /** 0-based column index in the source range. */
  col: number;
  /** Buckets the cells before grouping; ungrouped when omitted. */
  grouping?: PivotFieldGrouping;
};

/** A value field to aggregate; `agg` selects the aggregation. */
export type PivotValueField = PivotGroupField & {
  agg: PivotAggregate;
  /** Optional custom label, e.g. `SUM of Sales`; auto-derived when omitted. */
  name?: string;
};

/** Optional filter predicate on a source column. */
export type PivotFilter = PivotGroupField & {
  op?: '=' | '<>' | '>' | '>=' | '<' | '<=' | 'contains';
  value?: ResultType;
};

/** Persisted pivot-table descriptor stored in `excel:pivotTables`. */
export type PivotTableItem = {
  id: string;
  name: string;
  /** The source data range (first row treated as headers). */
  source: IRange;
  /** Top-left cell of where the pivot output is written. */
  target: IRange;
  headerRow: boolean;
  rowFields: PivotGroupField[];
  colFields: PivotGroupField[];
  valueFields: PivotValueField[];
  filterFields?: PivotFilter[];
  showGrandTotals?: boolean;
  /**
   * Sorts the row groups. With `by: 'value'` (the default) `field` indexes `valueFields` and the
   * sort key is that value field's total across every column group; with `by: 'label'` `field`
   * indexes `rowFields` and the groups are ordered by that level's label.
   */
  sortBy?: { field: number; order: 'asc' | 'desc'; by?: 'value' | 'label' };
  /** Row label layout; `tabular` when omitted. */
  layout?: PivotLayout;
  /** Computed source columns, selectable as value fields after the real columns. */
  calculatedFields?: PivotCalculatedField[];
  /** When true, auto-refreshes after formula recalculation. Default true. */
  refreshOnCalc?: boolean;
};

export type TableItem = {
  id: string;
  name: string;
  range: IRange;
  style: string;
  headerRow: boolean;
  totalRow: boolean;
  columns: TableColumn[];
  filters?: Record<string, FilterValue>;
  showFirstColumn?: boolean;
  showLastColumn?: boolean;
  showRowStripes?: boolean;
  showColumnStripes?: boolean;
};

export type CreateTableOptions = Pick<
  TableItem,
  'name' | 'style' | 'showFirstColumn' | 'showLastColumn' | 'showRowStripes' | 'showColumnStripes'
>;

export type DefinedNameItem = { range: IRange; name: string };

/**
 * What a paste writes into the destination cells. `transpose` swaps rows and columns,
 * `skipBlanks` leaves destination cells alone where the source is empty, and the arithmetic
 * modes combine source and destination numbers.
 */
export type PasteMode =
  | 'all'
  | 'values'
  | 'formats'
  | 'transpose'
  | 'skipBlanks'
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'columnWidths'
  | 'comments'
  | 'validation'
  | 'link'
  | 'formulas'
  | 'formulasAndNumberFormats'
  | 'valuesAndNumberFormats'
  | 'allExceptBorders'
  | 'allMergingConditionalFormats';

export type PasteOperation = 'add' | 'subtract' | 'multiply' | 'divide';
/**
 * Extra switches of the Paste Special dialog, combinable with any content mode. The legacy
 * single modes `transpose` / `skipBlanks` / `add` … map onto these.
 */
export type PasteOptions = {
  operation?: PasteOperation;
  skipBlanks?: boolean;
  transpose?: boolean;
};

/** A clipboard snapshot mapped onto a paste destination (see `placeClipboardSnapshot`). */
export type PlacedSnapshot = {
  /** Area the snapshot covers at the destination, clipped to the sheet. */
  area: IRange;
  /** Metadata to write per cell. */
  meta: Array<{ row: number; col: number; meta: CellMeta }>;
  /** Clears the metadata of the other cells in `area`, like a same-editor "All" paste. */
  replaceAllMeta: boolean;
  rules: ConditionalFormatRule[];
  /** "All" / "Formats" replace the target's rules; "All merging…" appends. */
  replaceRules: boolean;
};

export type SortOrder = 'ascending' | 'descending';

/**
 * Interface representing a base manager for handling models.
 */
export interface IBaseManager {
  /**
   * Populates the manager with data from a JSON object.
   *
   * @param json - The JSON object containing the model data.
   */
  fromJSON(json: ModelJSON): void;

  /**
   * Deletes all entries associated with the specified sheet ID.
   * If no sheet ID is provided, deletes current sheet.
   *
   * @param sheetId - Optional. The ID of the sheet whose entries should be deleted.
   */
  deleteAll(sheetId?: string): void;
}

/**
 * Interface representing a workbook manager.
 * Extends the IBaseManager interface.
 */
export interface IWorkbook extends IBaseManager {
  /**
   * Sets the current sheet ID.
   *
   * @param {string} id - The ID of the sheet to set as current.
   */
  setCurrentSheetId(id: string): void;

  /**
   * Gets the current sheet ID.
   *
   * @returns {string} The ID of the current sheet.
   */
  getCurrentSheetId(): string;

  /**
   * Adds a new sheet to the workbook.
   *
   * @returns {WorksheetType | undefined} The newly added sheet or undefined if the operation fails.
   */
  addSheet(): WorksheetType | undefined;

  /**
   * Deletes a sheet from the workbook.
   *
   * @param {string} [sheetId] - The ID of the sheet to delete. If not provided, the current sheet will be deleted.
   */
  deleteSheet(sheetId?: string): void;

  /**
   * Hides a sheet in the workbook.
   *
   * @param sheetId - The ID of the sheet to hide.
   */
  hideSheet(sheetId?: string): void;

  /**
   * Unhide a sheet in the workbook.
   *
   * @param sheetId - The ID of the sheet to unhide.
   */
  unhideSheet(sheetId: string): void;

  /**
   * Renames a sheet in the workbook.
   *
   * @param {string} sheetName - The new name for the sheet.
   * @param {string} [sheetId] - The ID of the sheet to rename. If not provided, the current sheet will be renamed.
   */
  renameSheet(sheetName: string, sheetId?: string): void;

  /**
   * Moves a sheet in front of another sheet, or to the end when no target is given.
   *
   * @param sheetId - The ID of the sheet to move.
   * @param beforeSheetId - The ID of the sheet the moved sheet is placed before.
   */
  moveSheet(sheetId: string, beforeSheetId?: string): void;

  /**
   * Gets information about a sheet in the workbook.
   *
   * @param {string} [sheetId] - The ID of the sheet to get information about. If not provided, information about the current sheet will be returned.
   * @returns {WorksheetType | undefined} The sheet information or undefined if the sheet does not exist.
   */
  getSheetInfo(sheetId?: string): WorksheetType | undefined;

  /**
   * Updates information about a sheet in the workbook.
   *
   * @param {Partial<WorksheetType>} data - The data to update the sheet with.
   * @param {string} [sheetId] - The ID of the sheet to update. If not provided, the current sheet will be updated.
   */
  updateSheetInfo(data: Partial<WorksheetType>, sheetId?: string): void;

  /**
   * Gets a list of all sheets in the workbook.
   *
   * @returns {WorksheetType[]} An array of all sheets in the workbook.
   */
  getSheetList(): WorksheetType[];

  /**
   * Validates a sheet in the workbook.
   *
   * @param {WorksheetType} data - The sheet data to validate.
   * @returns {boolean} True if the sheet is valid, false otherwise.
   */
  validateSheet(data: WorksheetType): boolean;
}

export type ActiveRange = {
  isMerged: boolean;
  range: IRange; // merge range
};

/**
 * Interface representing a range map manager.
 * Extends the IBaseManager interface.
 */
export interface IRangeMap extends IBaseManager {
  /**
   * Sets the active range.
   * @param range - The range to be set as active.
   */
  setActiveRange(range: IRange): void;

  /**
   * Gets the active range.
   * @param range - Optional parameter to specify a range.
   * @returns The active range.
   */
  getActiveRange(range?: IRange): ActiveRange;

  /**
   * Validates the specified range.
   * @param range - The range to be validated.
   * @returns True if the range is valid, otherwise false.
   */
  validateRange(range: IRange): boolean;
}

/**
 * Interface representing a scroll manager.
 * Extends the IBaseManager interface.
 */
export interface IScroll extends IBaseManager {
  /**
   * Retrieves the scroll information for a given sheet.
   *
   * @param sheetId - Optional. The ID of the sheet to get the scroll information for. If not provided, the default sheet is used.
   * @returns The scroll information for the specified sheet.
   */
  getScroll(sheetId?: string): ModelScroll;

  /**
   * Sets the scroll information for a given sheet.
   *
   * @param value - The scroll information to set. This is a partial object, meaning only the properties that need to be updated can be provided.
   * @param sheetId - Optional. The ID of the sheet to set the scroll information for. If not provided, the default sheet is used.
   * @returns A boolean indicating whether the operation was successful.
   */
  setScroll(value: Partial<ModelScroll>, sheetId?: string): boolean;
}

/**
 * Interface representing a manager for handling drawing elements.
 * Extends the IBaseManager interface.
 */
export interface IDrawings extends IBaseManager {
  /**
   * Retrieves a list of drawing elements for a specified sheet.
   * @param sheetId - Optional ID of the sheet to get drawings from.
   * @returns An array of DrawingElement objects.
   */
  getDrawingList(sheetId?: string): DrawingElement[];

  /**
   * Adds one or more drawing elements.
   * @param data - The drawing elements to add.
   */
  addDrawing(...data: DrawingElement[]): void;

  /**
   * Updates a drawing element identified by its UUID.
   * @param uuid - The unique identifier of the drawing element to update.
   * @param value - Partial object containing the properties to update.
   */
  updateDrawing(uuid: string, value: Partial<DrawingElement>): void;

  /**
   * Deletes a drawing element identified by its UUID.
   * @param uuid - The unique identifier of the drawing element to delete.
   */
  deleteDrawing(uuid: string): void;

  /**
   * Adds columns to the drawing.
   * @param colIndex - The index at which to start adding columns.
   * @param count - The number of columns to add.
   */
  addCol(colIndex: number, count: number): void;

  /**
   * Adds rows to the drawing.
   * @param rowIndex - The index at which to start adding rows.
   * @param count - The number of rows to add.
   */
  addRow(rowIndex: number, count: number): void;

  /**
   * Deletes columns from the drawing.
   * @param colIndex - The index at which to start deleting columns.
   * @param count - The number of columns to delete.
   */
  deleteCol(colIndex: number, count: number): void;

  /**
   * Deletes rows from the drawing.
   * @param rowIndex - The index at which to start deleting rows.
   * @param count - The number of rows to delete.
   */
  deleteRow(rowIndex: number, count: number): void;

  /**
   * Validates a drawing element.
   * @param item - The drawing element to validate.
   * @returns A boolean indicating whether the drawing element is valid.
   */
  validateDrawing(item: DrawingElement): boolean;
}

/**
 * Interface representing a manager for defined names in a spreadsheet.
 * Extends the IBaseManager interface.
 */
export interface IDefinedName extends IBaseManager {
  /**
   * Retrieves the defined name for a given range.
   * @param range - The range for which to get the defined name.
   * @returns The defined name as a string.
   */
  getDefineName(range: IRange): string;

  /**
   * Sets a defined name for a given range.
   * @param range - The range to which the defined name will be assigned.
   * @param name - The name to assign to the range.
   * @returns A boolean indicating whether the operation was successful.
   */
  setDefineName(range: IRange, name: string): boolean;

  /**
   * Checks if a defined name exists and returns the corresponding range.
   * @param name - The name to check.
   * @returns The range associated with the defined name, or undefined if the name does not exist.
   */
  checkDefineName(name: string): IRange | undefined;

  /**
   * Retrieves a list of all defined names.
   * @returns An array of DefinedNameItem objects representing all defined names.
   */
  getDefineNameList(): DefinedNameItem[];

  /**
   * Validates a defined name to ensure it meets the required criteria.
   * @param name - The name to validate.
   * @returns A boolean indicating whether the name is valid.
   */
  validateDefinedName(name: string): boolean;
}

/**
 * Interface representing a manager for merged cells in a spreadsheet.
 * Extends the IBaseManager interface.
 */
export interface IMergeCell extends IBaseManager {
  /**
   * Retrieves a list of merged cell ranges for a given sheet.
   *
   * @param sheetId - Optional. The ID of the sheet to retrieve merged cells from. If not provided, retrieves merged cells from the current sheet.
   * @returns An array of IRange objects representing the merged cell ranges.
   */
  getMergeCellList(sheetId?: string): IRange[];

  /**
   * Adds a merged cell range to the spreadsheet.
   *
   * @param range - The range of cells to merge, represented as an IRange object.
   * @param type - Optional. The type of merge to perform, represented as an EMergeCellType. Defaults to a standard merge if not provided.
   */
  addMergeCell(range: IRange, type?: EMergeCellType): void;

  /**
   * Deletes a merged cell range from the spreadsheet.
   *
   * @param range - The range of cells to unmerge, represented as an IRange object.
   */
  deleteMergeCell(range: IRange): void;
}

/**
 * Interface representing a row manager with methods to manipulate rows in a spreadsheet.
 * Extends the IBaseManager interface.
 */
export interface IRow extends IBaseManager {
  /**
   * Hides a specified number of rows starting from the given row index.
   * @param rowIndex - The index of the first row to hide.
   * @param count - The number of rows to hide.
   */
  hideRow(rowIndex: number, count: number): void;

  /**
   * Unhide a specified number of rows starting from the given row index.
   * @param rowIndex - The index of the first row to unhide.
   * @param count - The number of rows to unhide.
   */
  unhideRow(rowIndex: number, count: number): void;

  /**
   * Retrieves a row object from the specified row index and optional sheet ID.
   * @param row - The index of the row to retrieve.
   * @param sheetId - Optional. The ID of the sheet from which to retrieve the row.
   * @returns A CustomItem representing the row.
   */
  getRow(row: number, sheetId?: string): CustomItem;

  setRowItem(row: number, item: Partial<CustomItem>, sheetId?: string): void;

  /**
   * Sets the height of a specified row in the spreadsheet.
   * @param row - The index of the row to set the height for.
   * @param height - The height to set for the row.
   * @param sheetId - Optional. The ID of the sheet in which to set the row height.
   */
  setRowHeight(row: number, height: number, sheetId?: string): void;
}

/**
 * Interface representing column management operations.
 * Extends the IBaseManager interface.
 */
export interface ICol extends IBaseManager {
  /**
   * Hides a specified number of columns starting from the given column index.
   * @param colIndex - The index of the column to start hiding from.
   * @param count - The number of columns to hide.
   */
  hideCol(colIndex: number, count: number): void;

  /**
   * Unhide a specified number of columns starting from the given column index.
   * @param colIndex - The index of the column to start unhide from.
   * @param count - The number of columns to unhide.
   */
  unhideCol(colIndex: number, count: number): void;

  /**
   * Retrieves the column information for the specified column index.
   * @param col - The index of the column to retrieve.
   * @param sheetId - Optional. The ID of the sheet containing the column.
   * @returns The column information as a CustomItem.
   */
  getCol(col: number, sheetId?: string): CustomItem;

  setColItem(col: number, item: Partial<CustomItem>, sheetId?: string): void;

  /**
   * Sets the width of the specified column.
   * @param col - The index of the column to set the width for.
   * @param width - The width to set for the column.
   * @param sheetId - Optional. The ID of the sheet containing the column.
   */
  setColWidth(col: number, width: number, sheetId?: string): void;
}
/**
 * Interface representing a worksheet with various operations.
 * Extends the IBaseManager interface.
 */
export interface IWorksheet extends IBaseManager {
  /**
   * Adds columns to the worksheet.
   *
   * @param {number} colIndex - The index at which to start adding columns.
   * @param {number} count - The number of columns to add.
   * @param {boolean} [isRight] - Whether to add columns to the right of the specified index.
   */
  addCol(colIndex: number, count: number, isRight?: boolean): void;

  /**
   * Adds rows to the worksheet.
   *
   * @param {number} rowIndex - The index at which to start adding rows.
   * @param {number} count - The number of rows to add.
   * @param {boolean} [isAbove] - Whether to add rows above the specified index.
   */
  addRow(rowIndex: number, count: number, isAbove?: boolean): void;

  /**
   * Deletes columns from the worksheet.
   *
   * @param {number} colIndex - The index at which to start deleting columns.
   * @param {number} count - The number of columns to delete.
   */
  deleteCol(colIndex: number, count: number): void;

  /**
   * Deletes rows from the worksheet.
   *
   * @param {number} rowIndex - The index at which to start deleting rows.
   * @param {number} count - The number of rows to delete.
   */
  deleteRow(rowIndex: number, count: number): void;

  /**
   * Pastes a range of cells.
   *
   * @param {IRange} fromRange - The range of cells to paste.
   * @param {boolean} isCut - Whether the operation is a cut-paste.
   * @param {PasteMode} [mode] - Which parts of the cells to paste; defaults to everything.
   * @returns {IRange} - The range of cells that were pasted.
   */
  pasteRange(fromRange: IRange, isCut: boolean, mode?: PasteMode, options?: PasteOptions): IRange;
  /** Writes clipboard metadata / conditional formats copied in another editor. */
  applyClipboardSnapshot(placed: PlacedSnapshot): void;

  /**
   * Sorts the rows of a range by one or more columns. Rows move as a whole; later keys break
   * ties of earlier ones.
   *
   * @param {IRange} range - The rows to sort.
   * @param {SortKey[]} keys - Columns (absolute indices) and directions, most significant first.
   */
  sortRange(range: IRange, keys: SortKey[]): void;

  /**
   * Finds cells whose text (or formula) matches the query, in reading order.
   */
  findCells(options: FindOptions): IRange[];

  /**
   * Replaces the query in the given cells (or in every match when omitted).
   *
   * @returns The number of cells changed.
   */
  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number;

  /**
   * Extends the values of `source` into `target` (which must contain `source`) as a series:
   * numbers and dates step, text ending in a number counts up, anything else repeats.
   */
  autoFill(source: IRange, target: IRange): void;
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void;
  flashFill(range: IRange): number;
  /** Keeps the first row of each distinct key (columns `cols`); returns the rows removed. */
  removeDuplicates(range: IRange, cols: number[]): number;

  /**
   * Sets or clears hyperlink / comment / validation of every cell in the range.
   */
  updateCellMeta(meta: CellMeta, range: IRange): void;

  /**
   * Retrieves worksheet data.
   *
   * @param {string} [sheetId] - The ID of the sheet to retrieve.
   * @returns {WorksheetData} - The data of the worksheet.
   */
  getWorksheet(sheetId?: string): WorksheetData;

  /**
   * Sets the worksheet data.
   *
   * @param {WorksheetData} data - The data to set in the worksheet.
   */
  setWorksheet(data: WorksheetData): void;

  /**
   * Retrieves a cell from the worksheet.
   *
   * @param {IRange} range - The range of the cell to retrieve.
   * @returns {ModelCellType | undefined} - The cell data or undefined if not found.
   */
  getCell(range: IRange): ModelCellType | undefined;

  deleteCell(range: IRange): void;

  /**
   * Sets the value and style of a range of cells.
   *
   * @param {ResultType[][]} value - The values to set in the cells.
   * @param {Array<Array<Partial<StyleType>>>} style - The styles to apply to the cells.
   * @param {IRange} range - The range of cells to set.
   */
  setCell(value: ResultType[][], style: Array<Array<Partial<StyleType>>>, range: IRange): void;

  /**
   * Updates the style of a range of cells.
   *
   * @param {Partial<StyleType>} style - The style to apply to the cells.
   * @param {IRange} range - The range of cells to update.
   */
  updateCellStyle(style: Partial<StyleType>, range: IRange): void;

  /**
   * Sets the value of a cell.
   *
   * @param {ResultType} value - The value to set in the cell.
   * @param {IRange} range - The range of the cell to set.
   */
  setCellValue(value: ResultType, range: IRange): void;

  /**
   * Computes all formulas in the worksheet.
   */
  computeFormulas(): void;

  /**
   * Adds a merged cell range.
   *
   * @param {IRange} range - The range of cells to merge.
   * @param {EMergeCellType} [type] - The type of merge to apply.
   */
  addMergeCell(range: IRange, type?: EMergeCellType): void;
}

/**
 * Interface representing a filter manager that extends the base manager.
 * Provides methods to add, delete, get, and update filters.
 */
export interface IFilter extends IBaseManager {
  /**
   * Adds a filter to the specified range.
   * @param range - The range to which the filter will be applied.
   */
  addFilter(range: IRange): void;

  /**
   * Deletes a filter from the specified sheet.
   * @param sheetId - The optional ID of the sheet from which the filter will be deleted. If not provided, the filter will be deleted from the current sheet.
   */
  deleteFilter(sheetId?: string): void;

  /**
   * Retrieves the filter from the specified sheet.
   * @param sheetId - The optional ID of the sheet from which the filter will be retrieved. If not provided, the filter from the current sheet will be retrieved.
   * @returns The filter item if found, otherwise undefined.
   */
  getFilter(sheetId?: string): AutoFilterItem | undefined;

  /**
   * Updates the filter on the specified sheet with the given value.
   * @param sheetId - The ID of the sheet on which the filter will be updated.
   * @param value - The partial filter item containing the updated values.
   */
  updateFilter(sheetId: string, value: Partial<AutoFilterItem>): void;
}

export interface ITable extends IBaseManager {
  createTable(range: IRange, options?: Partial<CreateTableOptions>): TableItem | undefined;
  getTables(sheetId?: string): TableItem[];
  getTableFilter(id: string): AutoFilterItem | undefined;
  updateTableFilter(id: string, value: Partial<AutoFilterItem>): boolean;
  updateTable(id: string, value: Partial<Omit<TableItem, 'id'>>): void;
  setTableTotalRow(id: string, enabled: boolean): boolean;
  setTableTotalFunction(
    id: string,
    columnIndex: number,
    totalFunction: TableTotalFunction | undefined,
  ): boolean;
  deleteTable(id: string): void;
}

export interface IPivotTable extends IBaseManager {
  createPivotTable(
    source: IRange,
    target: IRange,
    options: Omit<PivotTableItem, 'id' | 'source' | 'target'>,
  ): PivotTableItem | undefined;
  getPivotTables(sheetId?: string): PivotTableItem[];
  getPivotTable(id: string): PivotTableItem | undefined;
  updatePivotTable(id: string, value: Partial<Omit<PivotTableItem, 'id'>>): void;
  /** Re-compute all enabled pivot tables whose source overlaps the given range. */
  refreshPivotTablesForRange(range: IRange): string[];
  refreshPivotTable(id: string): boolean;
  deletePivotTable(id: string): void;
}

export interface ICellStyles {
  getNamedStyles(): NamedStyle[];
  setNamedStyle(style: NamedStyle): void;
  applyNamedStyle(name: string, range: IRange): boolean;
  getWorkbookTheme(): WorkbookTheme;
  setWorkbookTheme(theme: WorkbookTheme): void;
}

export interface IBaseModel
  extends
    Pick<
      IWorkbook,
      | 'setCurrentSheetId'
      | 'getCurrentSheetId'
      | 'addSheet'
      | 'deleteSheet'
      | 'hideSheet'
      | 'unhideSheet'
      | 'renameSheet'
      | 'getSheetInfo'
      | 'updateSheetInfo'
      | 'getSheetList'
      | 'deleteAll'
      | 'fromJSON'
    >,
    Pick<IRangeMap, 'setActiveRange' | 'getActiveRange' | 'validateRange'>,
    Pick<
      IDrawings,
      'getDrawingList' | 'addDrawing' | 'updateDrawing' | 'deleteDrawing' | 'validateDrawing'
    >,
    Pick<
      IDefinedName,
      | 'getDefineName'
      | 'setDefineName'
      | 'checkDefineName'
      | 'getDefineNameList'
      | 'validateDefinedName'
    >,
    Pick<IMergeCell, 'getMergeCellList' | 'addMergeCell' | 'deleteMergeCell'>,
    Pick<IRow, 'hideRow' | 'getRow' | 'setRowHeight' | 'unhideRow'>,
    Pick<ICol, 'hideCol' | 'getCol' | 'setColWidth' | 'unhideCol'>,
    Pick<
      IWorksheet,
      | 'addRow'
      | 'deleteRow'
      | 'addCol'
      | 'deleteCol'
      | 'getCell'
      | 'setCell'
      | 'updateCellStyle'
      | 'getWorksheet'
      | 'setWorksheet'
      | 'setCellValue'
      | 'deleteCell'
    >,
    Pick<IFilter, 'addFilter' | 'getFilter' | 'deleteFilter' | 'updateFilter'>,
    Pick<
      ITable,
      | 'createTable'
      | 'getTables'
      | 'getTableFilter'
      | 'updateTableFilter'
      | 'updateTable'
      | 'setTableTotalRow'
      | 'setTableTotalFunction'
      | 'deleteTable'
    >,
    Pick<
      IPivotTable,
      | 'createPivotTable'
      | 'getPivotTables'
      | 'getPivotTable'
      | 'updatePivotTable'
      | 'refreshPivotTablesForRange'
      | 'refreshPivotTable'
      | 'deletePivotTable'
    >,
    ICellStyles {
  toJSON(): ModelJSON;
  canRedo(): boolean;
  canUndo(): boolean;
  undo(): void;
  redo(): void;
  transaction<T>(fn: () => T, origin?: SYNC_FLAG): T;
  clearHistory(): void;
}

export interface IEventEmitter<
  EventType extends Record<string, unknown> = Record<string, unknown>,
> {
  getEventLength<T extends keyof EventType>(name: T): number;
  on<T extends keyof EventType>(name: T, callback: (data: EventType[T]) => void): VoidFunction;
  emit<T extends keyof EventType>(name: T, data: EventType[T]): void;
  off<T extends keyof EventType>(name: T, callback?: (data: EventType[T]) => void): void;
}

export type ModelEventEmitterType = {
  modelChange: {
    event: YEvent<any>[];
  };
  toastMessage: {
    message: string;
    type: MessageType;
    duration?: number; // second
    testId?: string;
  };
};

/**
 * Interface representing a model with various functionalities.
 *
 */
export interface IModel
  extends
    IBaseModel,
    Pick<IScroll, 'getScroll' | 'setScroll'>,
    IEventEmitter<ModelEventEmitterType> {
  destroy(): void;
  getRowItem(row: number, sheetId?: string): CustomItem;
  getColItem(col: number, sheetId?: string): CustomItem;
  setRowItem(row: number, item: Partial<CustomItem>, sheetId?: string): void;
  setColItem(col: number, item: Partial<CustomItem>, sheetId?: string): void;
  /**
   * Pastes a range of cells.
   *
   * @param range - The range of cells to paste.
   * @param isCut - A boolean indicating if the operation is a cut-paste.
   * @param mode - Which parts of the cells to paste; defaults to everything.
   * @returns The range of cells that were pasted.
   */
  pasteRange(range: IRange, isCut: boolean, mode?: PasteMode, options?: PasteOptions): IRange;
  /** Writes clipboard metadata / conditional formats copied in another editor. */
  applyClipboardSnapshot(placed: PlacedSnapshot): void;

  sortRange(range: IRange, keys: SortKey[]): void;

  moveSheet(sheetId: string, beforeSheetId?: string): void;

  findCells(options: FindOptions): IRange[];

  replaceCells(options: ReplaceOptions, ranges?: IRange[]): number;

  autoFill(source: IRange, target: IRange): void;
  fillSeries(range: IRange, direction: SeriesDirection, options: SeriesOptions): void;
  flashFill(range: IRange): number;
  /** Keeps the first row of each distinct key (columns `cols`); returns the rows removed. */
  removeDuplicates(range: IRange, cols: number[]): number;

  updateCellMeta(meta: CellMeta, range: IRange): void;

  getConditionalFormats(sheetId?: string): ConditionalFormatRule[];

  /** Adds a rule, or replaces the one with the same id. */
  setConditionalFormat(rule: ConditionalFormatRule): void;

  deleteConditionalFormat(id: string): void;

  computeFormulas(): Promise<boolean>;

  /**
   * Registers (or, with `undefined`, removes) the read-only value snapshot of an externally
   * linked workbook. Snapshots are runtime-only: they are neither persisted nor shared and are
   * only used to resolve `[Book.xlsx]Sheet1!A1` style references.
   *
   * @param name - The workbook name as registered, e.g. `Book2.xlsx`.
   * @param snapshot - Sheet → cell (`"row:col"`, 0-based) → value.
   */
  setExternalWorkbook(name: string, snapshot: ExternalWorkbookSnapshot | undefined): void;

  /** Registered external workbook snapshots, keyed by normalised (lower-cased file) name. */
  getExternalWorkbooks(): Record<string, ExternalWorkbookSnapshot>;

  /** Names of the registered external workbooks, in registration order. */
  getExternalWorkbookNames(): string[];

  /**
   * Stores (or, with `undefined`, clears) the VBA parts of a macro-enabled source package.
   * They are runtime-only: never persisted, never shared, and never executed.
   */
  setVbaProject(parts: VbaProjectParts | undefined): void;

  /** VBA parts to write back on export; `undefined` for a macro-free workbook. */
  getVbaProject(): VbaProjectParts | undefined;

  /**
   * Stores (or, with `undefined`, clears) the SmartArt sources of the imported sheets. Like the
   * VBA parts they are runtime-only: never persisted, never shared.
   */
  setSmartArt(sources: SmartArtState | undefined): void;

  /** SmartArt sources to restore on export, keyed by sheet id. */
  getSmartArt(): SmartArtState | undefined;

  /**
   * Gets the root of the model.
   *
   * @returns The root of the model.
   */
  getRoot(): ModelRoot;
}

export type NumberFormatValue = number | string | boolean | Date | null | undefined;

export type UserItem = {
  range: IRange;
  clientId: number;
  /** Display name published through awareness, when the collaborator shares one. */
  name?: string;
};
export type MessageType = 'success' | 'error' | 'info' | 'warning';

export enum SYNC_FLAG {
  FORMULA_RESULT = 'formula-result',
  MODEL = 'model',
  SKIP_UPDATE = 'skip-update',
  SKIP_UNDO_REDO = 'skip-undo-redo',
  SKIP_UNDO_REDO_UPDATE = 'skip-undo-redo-update',
}
