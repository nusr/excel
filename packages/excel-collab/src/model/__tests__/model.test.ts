import { vi } from 'vitest';
import { Model } from '..';
import { SheetRange } from '../../util';
import { ModelJSON, RequestFormulas, IHooks } from '../../types';
import { getMockHooks } from './util';
import { Doc } from 'yjs';

describe('model.test.ts', () => {
  let model: Model;
  beforeEach(() => {
    model = new Model(getMockHooks());
  });
  test('should call computeFormulas', async () => {
    const mockTestHooks: any = {
      worker: {
        computeFormulas: vi.fn(),
      },
      doc: new Doc(),
    };

    const model = new Model(mockTestHooks as Pick<IHooks, 'doc' | 'worker'>);
    model.addSheet();
    model.setCellValue('=sum(1,1)', new SheetRange(0, 0, 1, 1, ''));
    await model.computeFormulas();
    const sheetId = model.getCurrentSheetId();
    const result: RequestFormulas = {
      currentSheetId: sheetId,
      definedNames: {},
      tables: [],
      workbook: [model.getSheetInfo()!],
      worksheets: { [`${sheetId}_0_0`]: { formula: '=sum(1,1)', value: '' } },
    };
    expect(mockTestHooks.worker.computeFormulas).toHaveBeenCalledWith(result, expect.any(Function));
  });
  test('normal', () => {
    expect(model.getSheetList()).toHaveLength(0);
    model.addSheet();
    expect(model.getSheetList()).toHaveLength(1);
  });
  test('setCellValue', () => {
    model.addSheet();
    expect(model.getCell(new SheetRange(0, 0, 1, 1, ''))).toBeUndefined();
    model.setCell([['test']], [], new SheetRange(0, 0, 1, 1, model.getCurrentSheetId()));
    expect(model.getCell(new SheetRange(0, 0, 1, 1, ''))).toEqual({
      value: 'test',
    });
  });
  test('toJSON', () => {
    const result: ModelJSON = {
      scroll: {},
      workbook: {},
      mergeCells: {},
      worksheets: {},
      customHeight: {},
      customWidth: {},
      definedNames: {},
      currentSheetId: '',
      drawings: {},
      rangeMap: {},
      autoFilter: {},
      tables: {},
      conditionalFormats: {},
      pivotTables: {},
    };
    expect(model.toJSON()).toEqual(result);
  });
  test('fromJSON', () => {
    const json: ModelJSON = {
      scroll: {},
      currentSheetId: '',
      rangeMap: {},
      workbook: {
        '1': {
          sheetId: '1',
          isHide: false,
          rowCount: 200,
          colCount: 200,
          name: 'Sheet1',
          sort: 0,
        },
      },
      mergeCells: {},
      customHeight: {},
      customWidth: {},
      definedNames: {},
      worksheets: {
        '1_0_0': {
          value: '1',
        },
        '1_2_2': {
          formula: '=Sheet1!A1',
          value: '1',
        },
      },
      drawings: {},
      autoFilter: {},
      tables: {},
      conditionalFormats: {},
      pivotTables: {},
    };
    model.fromJSON(json);
    const result: ModelJSON = {
      scroll: {},
      currentSheetId: '',
      workbook: {
        '1': {
          sheetId: '1',
          isHide: false,
          rowCount: 200,
          colCount: 200,
          name: 'Sheet1',
          sort: 0,
        },
      },
      mergeCells: {},
      customHeight: {},
      customWidth: {},
      definedNames: {},
      worksheets: {
        '1_0_0': {
          value: 1,
        },
        '1_2_2': {
          formula: '=Sheet1!A1',
          value: 1,
        },
      },
      drawings: {},
      rangeMap: {},
      autoFilter: {},
      tables: {},
      conditionalFormats: {},
      pivotTables: {},
    };
    expect(model.toJSON()).toEqual(result);
  });
  test('fromJSON empty', () => {
    model.fromJSON({} as unknown as ModelJSON);
    const result: ModelJSON = {
      scroll: {},
      workbook: {},
      mergeCells: {},
      worksheets: {},
      customHeight: {},
      customWidth: {},
      definedNames: {},
      currentSheetId: '',
      drawings: {},
      rangeMap: {},
      autoFilter: {},
      tables: {},
      conditionalFormats: {},
      pivotTables: {},
    };
    expect(model.toJSON()).toEqual(result);
  });
});

describe('formula input tracking', () => {
  test('style-only edits do not recompute formulas, content edits do', async () => {
    const computeFormulas = vi.fn(async (_data, cb) => cb({ list: [] }));
    const model = new Model({ worker: { computeFormulas } as any, doc: new Doc() });
    model.addSheet();
    const range = new SheetRange(0, 0, 1, 1, model.getCurrentSheetId());
    model.setCellValue('=1+1', range);
    await model.computeFormulas();
    expect(computeFormulas).toHaveBeenCalledTimes(1);
    model.updateCellStyle({ isBold: true }, range);
    await model.computeFormulas();
    expect(computeFormulas).toHaveBeenCalledTimes(1);
    model.setCellValue('=2+2', range);
    await model.computeFormulas();
    expect(computeFormulas).toHaveBeenCalledTimes(2);
    model.destroy();
  });

  test('snapshots are reused until the document changes', () => {
    const model = new Model(getMockHooks());
    model.addSheet();
    const root = model.getRoot();
    const first = root.snapshot();
    expect(root.snapshot()).toBe(first);
    model.setCellValue(1, new SheetRange(0, 0, 1, 1, model.getCurrentSheetId()));
    const second = root.snapshot();
    expect(second).not.toBe(first);
    expect(Object.values(second.worksheets)).toEqual([{ value: 1 }]);
    model.transaction(() => {
      model.setCellValue(2, new SheetRange(0, 0, 1, 1, model.getCurrentSheetId()));
      expect(Object.values(root.snapshot().worksheets)).toEqual([{ value: 2 }]);
    });
    model.destroy();
  });
});
