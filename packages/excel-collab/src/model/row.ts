import type { ModelJSON, IRow, CustomItem, IModel } from '../types';
import { CELL_HEIGHT, widthOrHeightKeyToData } from '../util';

export class RowManager implements IRow {
  private model: IModel;

  constructor(model: IModel) {
    this.model = model;
  }
  private get customHeight() {
    return this.model.getRoot().get('customHeight');
  }
  private getModel() {
    return this.customHeight!;
  }
  fromJSON(json: ModelJSON): void {
    const data = json.customHeight || {};
    const customHeight = this.customHeight;
    customHeight.clear();
    for (const [key, value] of Object.entries(data)) {
      const { sheetId, rowOrCol: row } = widthOrHeightKeyToData(key);
      if (!sheetId || row < 0) {
        continue;
      }
      const sheetInfo = this.model.getSheetInfo(sheetId);
      if (!sheetInfo || !Number.isInteger(row)) {
        continue;
      }
      if (typeof value.isHide === 'boolean' && typeof value.len === 'number') {
        customHeight.set(this.model.getRoot().sizeKey(sheetId, 'rows', row)!, value);
      }
    }
  }
  hideRow(rowIndex: number, count: number): void {
    this.toggleHideRow(rowIndex, count, true);
  }
  private toggleHideRow(rowIndex: number, count: number, isHide: boolean) {
    const sheetId = this.model.getCurrentSheetId();
    for (let i = 0; i < count; i++) {
      const r = rowIndex + i;
      const key = this.model.getRoot().sizeKey(sheetId, 'rows', r);
      if (key === undefined) throw new RangeError('Row is outside the worksheet');
      const old = this.getRow(r);

      if (isHide && old.isHide && !old.hiddenByOutline) continue;
      if (!isHide && !old.isHide && !old.manuallyHidden) {
        continue;
      }
      const newData = { ...old, isHide: isHide || old.hiddenByOutline === true };
      if (isHide && (old.outlineGroups?.length || old.hiddenByOutline))
        newData.manuallyHidden = true;
      else delete newData.manuallyHidden;

      this.getModel().set(key, newData);
    }
  }
  unhideRow(rowIndex: number, count: number): void {
    this.toggleHideRow(rowIndex, count, false);
  }
  getRow(row: number, sheetId?: string): CustomItem {
    const id = sheetId || this.model.getCurrentSheetId();
    const key = this.model.getRoot().sizeKey(id, 'rows', row);
    const temp =
      key === undefined
        ? undefined
        : (this.customHeight.get(key) ?? this.customHeight.get(`${id}_overflow:${row}`));
    if (!temp) {
      return {
        len: CELL_HEIGHT,
        isHide: false,
      };
    }
    return { ...temp };
  }
  setRowItem(row: number, item: Partial<CustomItem>, sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    const key = this.model.getRoot().sizeKey(id, 'rows', row);
    if (key === undefined) throw new RangeError('Row is outside the worksheet');
    const next = { ...this.getRow(row, id), ...item };
    for (const field of [
      'outlineGroups',
      'outlineLevel',
      'hiddenByOutline',
      'manuallyHidden',
    ] as const) {
      if (item[field] === undefined) delete next[field];
    }
    this.getModel().set(key, next);
  }
  /* jscpd:ignore-start */
  setRowHeight(row: number, height: number, sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    const key = this.model.getRoot().sizeKey(id, 'rows', row);
    if (key === undefined) throw new RangeError('Row is outside the worksheet');

    const oldData = this.getRow(row, sheetId);
    if (oldData.len === height) {
      return;
    }

    const newData = { ...oldData };
    newData.len = height;
    this.getModel().set(key, newData);
  }
  deleteAll(sheetId?: string): void {
    if (!this.customHeight) {
      return;
    }
    const id = sheetId || this.model.getCurrentSheetId();
    for (const key of this.customHeight.keys()) {
      const { sheetId } = widthOrHeightKeyToData(key);
      if (sheetId === id) {
        this.customHeight.delete(key);
      }
    }
  }
  /* jscpd:ignore-end */
}
