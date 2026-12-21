import {
  EditorStatus,
  OptionItem,
  WorksheetType,
  DrawingElement,
  StyleType,
  IRange,
  TableItem,
  NamedStyle,
} from '../../types';
import { createStore } from 'zustand/vanilla';

export type FloatElementItem = DrawingElement & {
  labels: string[];
  datasets: Array<{ label: string; data: number[] }>;
  top: number;
  left: number;
};

/** Ribbon tabs, mirroring Excel for the web. */
export type RibbonTab = 'home' | 'insert' | 'data' | 'review' | 'view';

export const RIBBON_TABS: RibbonTab[] = ['home', 'insert', 'data', 'review', 'view'];

export interface CoreStore {
  editorStatus: EditorStatus;
  editorInitialValue?: string;
  canRedo: boolean;
  canUndo: boolean;
  activeUuid: string;
  currentSheetId: string;
  isFilter: boolean;
  defineNames: string[];
  fontFamilies: OptionItem[];
  sheetList: WorksheetType[];
  isWorkbookProtected: boolean;
  drawings: FloatElementItem[];
  /** Style picked up by the format painter; applied to the next selection. */
  formatPainterStyle?: Partial<StyleType>;
  /** Which find/replace panel is open, if any. */
  findReplace?: 'find' | 'replace';
  /** Mirror of the controller's view zoom for the toolbar. */
  zoom: number;
  formulaReferences: Array<{ range: IRange; color: string; active: boolean }>;
  tables: TableItem[];
  namedStyles: NamedStyle[];
  /** Active ribbon tab shown in the toolbar. */
  ribbonTab: RibbonTab;
}

export type CoreStoreAction = {
  setActiveUuid(uuid: string): void;
  setEditorStatus(status: EditorStatus, initialValue?: string): void;
  setDefineNames(list: string[]): void;
  setFontFamilies(list: OptionItem[]): void;
  setSheetList(list: WorksheetType[]): void;
  setDrawings(drawings: FloatElementItem[]): void;
  setFormatPainterStyle(style: Partial<StyleType> | undefined): void;
  setFindReplace(mode: 'find' | 'replace' | undefined): void;
  setZoom(zoom: number): void;
  setFormulaReferences(references: CoreStore['formulaReferences']): void;
  setRibbonTab(tab: RibbonTab): void;
};

const initState: CoreStore = {
  editorStatus: EditorStatus.NONE,
  canRedo: false,
  canUndo: false,
  activeUuid: '',
  currentSheetId: '',
  isFilter: false,
  defineNames: [],
  sheetList: [],
  fontFamilies: [],
  drawings: [],
  zoom: 1,
  formulaReferences: [],
  tables: [],
  namedStyles: [],
  isWorkbookProtected: false,
  ribbonTab: 'home',
};

export const createCoreStore = () =>
  createStore<CoreStore & CoreStoreAction>((set) => ({
    ...initState,
    setActiveUuid(uuid) {
      set({ activeUuid: uuid });
    },
    setEditorStatus(status, initialValue) {
      set({ editorStatus: status, editorInitialValue: initialValue });
    },
    setDefineNames(list) {
      set({ defineNames: list });
    },
    setFontFamilies(list) {
      set({ fontFamilies: list });
    },
    setSheetList(list) {
      set({ sheetList: list });
    },
    setDrawings(drawings) {
      set({ drawings: drawings });
    },
    setFormatPainterStyle(style) {
      set({ formatPainterStyle: style });
    },
    setFindReplace(mode) {
      set({ findReplace: mode });
    },
    setZoom(zoom) {
      set({ zoom });
    },
    setFormulaReferences(formulaReferences) {
      set({ formulaReferences });
    },
    setRibbonTab(tab) {
      set({ ribbonTab: tab });
    },
  }));
