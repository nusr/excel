import type { ResultType, ExternalWorkbookSnapshot } from './parser';
import type { IRange } from './range';
import type {
  WorksheetType,
  ChangeEventType,
  AutoFilterItem,
  TableItem,
  ScrollValue,
  ConditionalFormatRule,
  NamedStyle,
  WorkbookTheme,
  IterationSettings,
} from './model';
import type { ThemeType, CanvasOverlayPosition } from './components';
import { type IController } from './controller';
import { ModelJSON } from './yjs';

export interface IWindowSize {
  width: number;
  height: number;
}

export interface IPosition {
  top: number;
  left: number;
}
export type RequestFormulas = {
  worksheets: ModelJSON['worksheets'];
  definedNames: Record<string, IRange>;
  currentSheetId: string;
  workbook: WorksheetType[];
  tables?: TableItem[];
  /** When provided, circular references are relaxed via Gauss-Seidel iteration. */
  iteration?: IterationSettings;
  /**
   * Read-only snapshots of externally linked workbooks, keyed by normalised workbook name
   * (lower-cased file name without the path). Used to resolve `[Book.xlsx]Sheet1!A1`.
   */
  externalWorkbooks?: Record<string, ExternalWorkbookSnapshot>;
};

export type ResponseFormulas = {
  list: Array<{
    key: string;
    newValue: ResultType;
    sheetId: string;
    spillValues?: ResultType[][];
  }>;
  result?: ResultType[];
};

export type RequestRender = {
  changeSet: Set<ChangeEventType>;
  theme: ThemeType;
  canvasSize: CanvasOverlayPosition;
  headerSize: IWindowSize;
  currentSheetInfo: WorksheetType;
  scroll: ScrollValue;
  range: IRange;
  copyRange: IRange | undefined;
  currentMergeCells: IRange[];
  autoFilter?: AutoFilterItem;
  tables?: TableItem[];
  /** View zoom; row/column sizes sent in `customHeight` / `customWidth` are unscaled. */
  zoom?: number;
  conditionalFormats?: ConditionalFormatRule[];
  namedStyles?: Record<string, NamedStyle>;
  workbookTheme?: WorkbookTheme;
  /** Workbook names and sheet metadata used to evaluate formula-based conditional rules. */
  conditionalFormulaContext?: Omit<RequestFormulas, 'worksheets'>;
  /** Numeric source values for the visible sheet's sparklines, keyed by cell key. */
  sparklineValues?: Record<string, number[]>;
  formulaReferences?: Array<{ range: IRange; color: string; active: boolean }>;
  /**
   * Sheet data and custom sizes of the current sheet. Omitted when unchanged since the
   * previous render; the worker keeps the last values it received.
   */
  customHeight?: ModelJSON['customHeight'];
  customWidth?: ModelJSON['customWidth'];
  sheetData?: ModelJSON['worksheets'];
};
export type RequestInit = { canvas: OffscreenCanvas; dpr: number };

export type ResponseRender = {
  rowMap: Record<string, number>;
  colMap: Record<string, number>;
};

/**
 * Interface representing the main view of a worker.
 */
export interface WorkerMainView {
  /**
   * Renders the view with the provided data.
   * @param data - The data required to render the view.
   */
  render(data: RequestRender): void;

  /**
   * Resizes the view based on the provided window size.
   * @param data - The new size of the window.
   */
  resize(data: IWindowSize): void;
}

/**
 * Represents a set of methods that a worker can perform.
 */
export type WorkerMethod = {
  /**
   * Initializes the worker with the given data.
   * @param data - The initialization data.
   */
  init(data: RequestInit): void;

  /**
   * Resizes the worker's window with the given size data.
   * @param data - The window size data.
   */
  resize(data: IWindowSize): void;

  /**
   * Renders data and executes a callback upon completion.
   * @param data - The render request data.
   * @param cb - The callback to execute with the render response data.
   * @returns A promise that resolves when the render is complete.
   */
  render(data: RequestRender, cb: (data: ResponseRender) => void): Promise<void>;

  /**
   * Computes formulas and executes a callback with the results.
   * @param data - The formulas request data.
   * @param cb - The callback to execute with the formulas response data.
   * @returns A promise that resolves to a boolean indicating success.
   */
  computeFormulas(data: RequestFormulas, cb: (data: ResponseFormulas) => boolean): Promise<boolean>;
  /** Evaluates a single formula against the given snapshot (custom data validation). */
  evaluateFormula(
    data: RequestFormulas,
    formula: string,
    coordinate: Pick<IRange, 'sheetId' | 'row' | 'col'>,
  ): Promise<ResultType>;

  /**
   * Verifies a protection hash. Runs in the worker so a large `spinCount` does not block the UI.
   * @returns Whether `password` matches `stored`.
   */
  verifyProtectionPassword(stored: string, password: string): Promise<boolean>;
};

export type WorkerType = Pick<WorkerMethod, 'computeFormulas' | 'evaluateFormula'>;

export type HitInfoResult = {
  row: number;
  col: number;
  marginX: number;
  marginY: number;
};
export type EventData = {
  position?: HitInfoResult;
  x: number;
  y: number;
  controller: IController;
};

export interface ModalValue {
  type: 'filter' | 'validation' | 'comment';
  row: number;
  col: number;
  x: number;
  y: number;
  tableId?: string;
}

export type ModalProps = ModalValue & { hide(): void };

/**
 * Interface representing an event handler for pointer events.
 */
export interface EventHandler {
  /**
   * Handles the pointer move event.
   *
   * @param data - The event data.
   * @param event - The pointer event on an HTML canvas element.
   * @returns A boolean indicating whether the event was handled, or a ModalValue.
   */
  pointerMove(data: EventData, event: React.PointerEvent<HTMLCanvasElement>): boolean | ModalValue;

  /**
   * Handles the pointer down event.
   *
   * @param data - The event data.
   * @param event - The pointer event on an HTML canvas element.
   * @returns A boolean indicating whether the event was handled, or a ModalValue.
   */
  pointerDown(data: EventData, event: React.PointerEvent<HTMLCanvasElement>): boolean | ModalValue;

  /**
   * Handles the pointer up event. Optional; only handlers that track drags need it.
   *
   * @returns A boolean indicating whether the event was handled.
   */
  pointerUp?(data: EventData, event: React.PointerEvent<HTMLCanvasElement>): boolean;

  /**
   * Returns the CSS cursor to show while hovering (no button pressed), or an empty string.
   */
  getCursor?(data: EventData): string;
}
