import { ModelCellType, Coordinate, CellMeta, ConditionalFormatRule } from './model';
import type { Doc } from 'yjs';
import type { Remote } from 'comlink';
import { IRange } from './range';
import { WorkerMethod } from './event';
import { LANGUAGE_LIST } from '../util';

export type LanguageType = (typeof LANGUAGE_LIST)[number];

export type MentionDirectoryEntry = {
  id: string;
  name: string;
  email?: string;
};

export interface OptionItem {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface CanvasOverlayPosition {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type ActiveCellType = ModelCellType & Coordinate & CanvasOverlayPosition;

export type Point = [x: number, y: number];

export enum ScrollStatus {
  NONE = 0,
  VERTICAL,
  HORIZONTAL,
}

export enum EditorStatus {
  NONE = 0,
  EDIT_CELL,
  EDIT_FORMULA_BAR,
}

export type ThemeType = 'dark' | 'light';

export type ClipboardData = {
  'text/plain': string;
  'text/html': string;
  'custom/model': CustomClipboardData | null;
  'image/png': Blob | null;
};

/**
 * Interface representing the hooks for clipboard operations and document handling.
 */
export interface IHooks {
  /**
   * The worker method for handling remote operations.
   */
  worker: Remote<WorkerMethod>;

  /**
   * The Yjs Doc object.
   */
  doc: Doc;
}

/**
 * Cell metadata and conditional formats of a copied range, as offsets from its top-left cell.
 * The clipboard HTML only carries values and styles; this lets another editor restore the rest.
 */
export type ClipboardSnapshot = {
  rowCount: number;
  colCount: number;
  meta: Array<{ row: number; col: number } & CellMeta>;
  rules: Array<
    ConditionalFormatRule extends infer R
      ? R extends ConditionalFormatRule
        ? Omit<R, 'id' | 'range'> & { range: Omit<IRange, 'sheetId'> }
        : never
      : never
  >;
};

export type CustomClipboardData = {
  type: 'cut' | 'copy';
  range: IRange;
  floatElementUuid: string;
  clipboardId?: string;
  snapshot?: ClipboardSnapshot;
};

export type DocumentItem = {
  id: string;
  name?: string;
  create_time: string;
  content?: string;
};

export type MetaDialog =
  | 'hyperlink'
  | 'comment'
  | 'validation'
  | 'sort'
  | 'pasteSpecial'
  | 'series'
  | 'removeDuplicates'
  | 'conditionalFormat'
  | 'textToColumns'
  | 'sparkline'
  | 'pivotTable';
