import { initHeadlessController } from '../headless';

describe('row and column outlines', () => {
  let controller: ReturnType<typeof initHeadlessController>;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });
  afterEach(() => {
    controller.destroy();
    controller.getHooks().doc.destroy();
  });

  test('supports nested row groups and preserves their collapse state', () => {
    const sheetId = controller.getCurrentSheetId();
    const outer = controller.groupRows(1, 4);
    const inner = controller.groupRows(2, 2);

    expect(controller.getRow(1, sheetId).outlineLevel).toBe(1);
    expect(controller.getRow(2, sheetId).outlineLevel).toBe(2);
    controller.toggleOutline('row', 2, inner, sheetId);
    controller.hideRow(4, 1);
    controller.toggleOutline('row', 1, outer, sheetId);
    expect(controller.getRow(3, sheetId).isHide).toBe(true);

    controller.toggleOutline('row', 1, outer, sheetId);
    expect(controller.getRow(1, sheetId).isHide).toBe(false);
    expect(controller.getRow(2, sheetId).isHide).toBe(false);
    expect(controller.getRow(3, sheetId).isHide).toBe(true);
    expect(controller.getRow(4, sheetId).isHide).toBe(true);
    controller.unhideRow(4, 1);
    expect(controller.getRow(4, sheetId).isHide).toBe(false);
  });

  test('supports column groups, ungrouping and rejects partial overlaps', () => {
    const sheetId = controller.getCurrentSheetId();
    const outer = controller.groupCols(1, 4);
    controller.groupCols(2, 2);
    expect(controller.getCol(2, sheetId).outlineLevel).toBe(2);
    expect(() => controller.groupCols(4, 2)).toThrow(RangeError);

    controller.toggleOutline('col', 1, outer, sheetId);
    expect(controller.getColWidth(2, sheetId)).toBe(0);
    controller.toggleOutline('col', 1, outer, sheetId);
    expect(controller.getColWidth(2, sheetId)).toBeGreaterThan(0);

    expect(controller.ungroupCols(2, 2, sheetId)).toBe(true);
    expect(controller.getCol(2, sheetId).outlineLevel).toBe(1);
  });

  test('keeps row group ranges aligned when inserting and deleting rows', () => {
    const sheetId = controller.getCurrentSheetId();
    const groupId = controller.groupRows(1, 4, sheetId);

    controller.addRow(1, 1);
    expect(controller.getRow(2, sheetId).outlineGroups).toEqual([
      expect.objectContaining({ id: groupId, start: 1, end: 5 }),
    ]);

    controller.deleteRow(1, 1);
    expect(controller.getRow(1, sheetId).outlineGroups).toEqual([
      expect.objectContaining({ id: groupId, start: 1, end: 4 }),
    ]);
    controller.toggleOutline('row', 1, groupId, sheetId);
    expect(controller.getRow(2, sheetId).isHide).toBe(true);
  });

  test('keeps column group ranges aligned when inserting columns before a group', () => {
    const sheetId = controller.getCurrentSheetId();
    const groupId = controller.groupCols(2, 3, sheetId);

    controller.addCol(0, 1, false);

    expect(controller.getCol(3, sheetId).outlineGroups).toEqual([
      expect.objectContaining({ id: groupId, start: 3, end: 5 }),
    ]);
    controller.toggleOutline('col', 3, groupId, sheetId);
    expect(controller.getColWidth(4, sheetId)).toBe(0);
  });
});
