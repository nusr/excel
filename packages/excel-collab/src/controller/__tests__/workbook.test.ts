import { IController } from '../../types';
import { initHeadlessController } from '../headless';

describe('workbook.test.ts', () => {
  let controller: IController;
  beforeEach(() => {
    controller = initHeadlessController();
    controller.addSheet();
  });
  describe('rename', () => {
    test('ok', () => {
      controller.renameSheet('test');
      expect(controller.getSheetInfo()?.name).toEqual('test');
    });
    test('not changed', () => {
      controller.renameSheet('Sheet1');
      expect(controller.getSheetInfo()?.name).toEqual('Sheet1');
    });
    test('empty', () => {
      const oldName = controller.getSheetInfo()?.name;
      controller.renameSheet('');
      expect(controller.getSheetInfo()?.name).toEqual(oldName);
    });
    test('exist', () => {
      controller.addSheet();
      controller.renameSheet('Sheet1');
      expect(controller.getSheetInfo()?.name).not.toEqual('Sheet1');
    });
  });
  describe('delete sheet', () => {
    test('ok', () => {
      const sheetId = controller.getCurrentSheetId();
      controller.addSheet();
      expect(controller.getSheetList()).toHaveLength(2);
      controller.deleteSheet(controller.getCurrentSheetId());
      expect(controller.getSheetList()).toHaveLength(1);
      expect(controller.getCurrentSheetId()).toEqual(sheetId);
    });
    test('no exist', () => {
      controller.addSheet();
      const len = controller.getSheetList().length;
      controller.deleteSheet('test43434');
      expect(controller.getSheetList()).toHaveLength(len);
    });
  });
  describe('sheet', () => {
    test('adjusts print ranges and repeated rows when rows or columns are inserted and deleted', () => {
      const sheetId = controller.getCurrentSheetId();
      controller.updateSheetInfo({
        pageSetup: {
          printArea: { row: 1, col: 2, rowCount: 3, colCount: 4, sheetId },
          repeatRows: { start: 0, end: 1 },
        },
      });

      controller.addRow(1, 2, true);
      expect(controller.getSheetInfo(sheetId)?.pageSetup).toMatchObject({
        printArea: { row: 3, rowCount: 3 },
        repeatRows: { start: 0, end: 3 },
      });
      controller.deleteRow(0, 1);
      expect(controller.getSheetInfo(sheetId)?.pageSetup).toMatchObject({
        printArea: { row: 2, rowCount: 3 },
        repeatRows: { start: 0, end: 2 },
      });

      controller.addCol(0, 1, true);
      expect(controller.getSheetInfo(sheetId)?.pageSetup?.printArea).toMatchObject({
        col: 3,
        colCount: 4,
      });
      controller.deleteCol(0, 1);
      expect(controller.getSheetInfo(sheetId)?.pageSetup?.printArea).toMatchObject({
        col: 2,
        colCount: 4,
      });
    });

    test('copies print settings and rebinds the print area on duplicate and cross-workbook copy', () => {
      const sourceId = controller.getCurrentSheetId();
      controller.updateSheetInfo({
        pageSetup: {
          paperSize: 9,
          printArea: { row: 1, col: 2, rowCount: 3, colCount: 4, sheetId: sourceId },
        },
      });
      const duplicate = controller.duplicateSheet(sourceId)!;
      expect(duplicate.pageSetup).toMatchObject({
        paperSize: 9,
        printArea: { row: 1, col: 2, rowCount: 3, colCount: 4, sheetId: duplicate.sheetId },
      });

      const target = initHeadlessController();
      try {
        target.addSheet();
        const copied = controller.copySheetTo(target, sourceId)!;
        expect(copied.pageSetup).toMatchObject({
          paperSize: 9,
          printArea: { row: 1, col: 2, rowCount: 3, colCount: 4, sheetId: copied.sheetId },
        });
      } finally {
        target.destroy();
        target.getHooks().doc.destroy();
      }
    });

    test('addSheet', () => {
      expect(controller.getScroll()).toEqual({
        top: 0,
        left: 0,
        row: 0,
        col: 0,
        scrollLeft: 0,
        scrollTop: 0,
      });
      expect(controller.getSheetList()).toHaveLength(1);
      controller.addSheet();
      expect(controller.getSheetList()).toHaveLength(2);
    });

    test('hideSheet', () => {
      const sheetId = controller.getCurrentSheetId();
      controller.addSheet();
      controller.hideSheet(controller.getCurrentSheetId());
      expect(controller.getCurrentSheetId()).toEqual(sheetId);
      expect(controller.getSheetList()).toHaveLength(2);
    });

    test('unhideSheet', () => {
      controller.addSheet();
      const sheetId = controller.getCurrentSheetId();
      controller.hideSheet(sheetId);
      controller.unhideSheet(sheetId);
      expect(controller.getCurrentSheetId()).toEqual(sheetId);
      expect(controller.getSheetList()).toHaveLength(2);
    });
    test('update', () => {
      const sheetInfo = controller.getSheetInfo(controller.getCurrentSheetId())!;

      controller.updateSheetInfo({ colCount: 10, isHide: true }, controller.getCurrentSheetId());
      const newSheetInfo = controller.getSheetInfo(controller.getCurrentSheetId())!;
      expect(newSheetInfo.colCount).not.toEqual(sheetInfo.colCount);
      expect(newSheetInfo.isHide).not.toEqual(sheetInfo.isHide);
    });
  });

  describe('sheetId', () => {
    test('get', () => {
      expect(!!controller.getCurrentSheetId()).toBeTruthy();
    });
    test('set', () => {
      const old = controller.getCurrentSheetId();
      controller.setCurrentSheetId('333');
      expect(controller.getCurrentSheetId()).toEqual(old);
      controller.setCurrentSheetId(old);
      expect(controller.getCurrentSheetId()).toEqual(old);

      controller.addSheet();
      expect(controller.getCurrentSheetId()).not.toEqual(old);
    });
  });

  describe('workbook structure protection', () => {
    test('blocks sheet structure changes but permits worksheet data and dimensions', async () => {
      const current = controller.getCurrentSheetId();
      const second = controller.addSheet()!;
      expect(controller.protectWorkbook(true, 'secret')).toBe(true);

      expect(controller.isWorkbookStructureProtected()).toBe(true);
      expect(controller.hasWorkbookProtectionPassword()).toBe(true);
      controller.addSheet();
      controller.renameSheet('Renamed', second.sheetId);
      controller.hideSheet(second.sheetId);
      controller.moveSheet(second.sheetId, current);
      controller.duplicateSheet(second.sheetId);
      controller.updateSheetInfo({ name: 'Renamed directly' }, second.sheetId);
      controller.deleteSheet(second.sheetId);

      expect(controller.getSheetList()).toHaveLength(2);
      expect(controller.getSheetInfo(second.sheetId)?.name).toBe(second.name);
      expect(controller.getSheetInfo(second.sheetId)?.isHide).toBe(false);
      controller.setCellValue('still editable', {
        sheetId: current,
        row: 0,
        col: 0,
        rowCount: 1,
        colCount: 1,
      });
      controller.updateSheetInfo({ colCount: 12 }, current);
      expect(
        controller.getCell({ sheetId: current, row: 0, col: 0, rowCount: 1, colCount: 1 }),
      ).toMatchObject({ value: 'still editable' });
      expect(controller.getSheetInfo(current)?.colCount).toBe(12);

      expect(controller.protectWorkbook(false, 'wrong')).toBe(false);
      expect(controller.isWorkbookStructureProtected()).toBe(true);
      expect(await controller.unprotectWorkbook('secret')).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(false);
      expect(controller.hasWorkbookProtectionPassword()).toBe(false);
    });

    test('blocks copies into a protected workbook and moves out of one', () => {
      const source = initHeadlessController();
      const target = initHeadlessController();
      try {
        source.addSheet();
        const sourceId = source.getCurrentSheetId();
        source.addSheet();
        target.addSheet();
        target.protectWorkbook(true);
        expect(source.copySheetTo(target, sourceId)).toBeUndefined();
        expect(target.getSheetList()).toHaveLength(1);

        target.protectWorkbook(false);
        source.protectWorkbook(true);
        expect(source.copySheetTo(target, sourceId, true)).toBeUndefined();
        expect(source.getSheetList()).toHaveLength(2);
      } finally {
        source.destroy();
        source.getHooks().doc.destroy();
        target.destroy();
        target.getHooks().doc.destroy();
      }
    });
  });

  describe('workbook window protection', () => {
    test('locks windows only and blocks freeze and split changes', () => {
      const sheetId = controller.getCurrentSheetId();
      expect(controller.protectWorkbook(true, 'secret', { lockWindows: true })).toBe(true);
      expect(controller.isWorkbookWindowsProtected()).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(false);
      expect(controller.hasWorkbookProtectionPassword()).toBe(true);

      controller.setFreeze(2, 2, sheetId);
      controller.setSplit(3, 3, sheetId);
      expect(controller.getSheetInfo(sheetId)?.freezeRow ?? 0).toBe(0);
      expect(controller.getSheetInfo(sheetId)?.freezeCol ?? 0).toBe(0);
      expect(controller.getSheetInfo(sheetId)?.splitRow ?? 0).toBe(0);
      expect(controller.getSheetInfo(sheetId)?.splitCol ?? 0).toBe(0);
    });

    test('allows freeze and split while only the structure is locked', () => {
      const sheetId = controller.getCurrentSheetId();
      expect(controller.protectWorkbook(true, 'secret')).toBe(true);
      controller.setFreeze(2, 2, sheetId);
      expect(controller.getSheetInfo(sheetId)?.freezeRow).toBe(2);
    });

    test('keeps an existing hash when adding the window lock later', () => {
      expect(controller.protectWorkbook(true, 'secret')).toBe(true);
      expect(
        controller.protectWorkbook(true, undefined, { lockStructure: false, lockWindows: true }),
      ).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(true);
      expect(controller.isWorkbookWindowsProtected()).toBe(true);
      expect(controller.protectWorkbook(false, 'wrong')).toBe(false);
      expect(controller.isWorkbookWindowsProtected()).toBe(true);
    });

    test('rejects an empty options object', () => {
      expect(controller.protectWorkbook(true, 'secret', {})).toBe(false);
      expect(controller.isWorkbookWindowsProtected()).toBe(false);
    });

    test('unprotect clears both locks with one password', async () => {
      const sheetId = controller.getCurrentSheetId();
      expect(controller.protectWorkbook(true, 'secret', { lockWindows: true })).toBe(true);
      expect(await controller.unprotectWorkbook('wrong')).toBe(false);
      expect(controller.isWorkbookWindowsProtected()).toBe(true);
      expect(await controller.unprotectWorkbook('secret')).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(false);
      expect(controller.isWorkbookWindowsProtected()).toBe(false);
      expect(controller.hasWorkbookProtectionPassword()).toBe(false);

      controller.setFreeze(2, 2, sheetId);
      expect(controller.getSheetInfo(sheetId)?.freezeRow).toBe(2);
    });
  });
});
