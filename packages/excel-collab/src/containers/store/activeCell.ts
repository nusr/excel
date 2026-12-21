import type { CanvasOverlayPosition, ModelCellType } from '../../types';
import { DEFAULT_POSITION } from '../../util';
import { createStore } from 'zustand/vanilla';

export type CellStoreType = CanvasOverlayPosition & {
  defineName: string;
  value: string; // real value
  displayValue: string; // display value
  cell?: ModelCellType;
  row: number;
  col: number;
  rowCount: number;
  colCount: number;
  hasRowOutline: boolean;
  hasColOutline: boolean;
};

const cellData: CellStoreType = {
  value: '',
  displayValue: '',
  cell: undefined,
  row: 0,
  col: 0,
  left: DEFAULT_POSITION,
  top: DEFAULT_POSITION,
  width: 0,
  height: 0,
  defineName: '',
  rowCount: 1,
  colCount: 1,
  hasRowOutline: false,
  hasColOutline: false,
};

export const createActiveCellStore = () => createStore<CellStoreType>(() => ({ ...cellData }));
