import { convertToWorkbook, convertToXLSXData, exportToCsv } from '../exportExcel';
import { importExcel } from '../importExcel';
import { initHeadlessController } from '../../../controller/headless';
import { getCustomWidthOrHeightKey, getWorksheetKey } from '../../../util';
import { EHorizontalAlign } from '../../../types';
import { unzipSync } from 'fflate';

describe('exportWorkbook.test.ts', () => {
  test('exportToCsv returns empty string when there is no sheet', () => {
    const controller = initHeadlessController();
    expect(exportToCsv(controller)).toBe('');
  });

  test('empty-valued cells are skipped when building the worksheet', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([['', 'keep']], [[{}, {}]], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    });
    const workbook = await convertToWorkbook(controller);
    expect(workbook.GetCellValue('Sheet1', 'A1').value).toBe('');
    expect(workbook.GetCellValue('Sheet1', 'B1').value).toBe('keep');
  });

  test('round trips custom row heights', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([['x']], [[{}]], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    });
    controller.setRowHeight(2, 60);
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.customHeight[getCustomWidthOrHeightKey(id, 2)]).toBeDefined();
  });

  test('exports a deleted defined-name target as #REF! rather than an invalid cell address', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      controller.setDefineName(
        {
          row: 1,
          col: 0,
          rowCount: 1,
          colCount: 1,
          sheetId: controller.getCurrentSheetId(),
        },
        'deletedname',
      );
      controller.deleteRow(1, 1);
      expect(controller.toJSON().definedNames.deletedname).toMatchObject({
        row: -1,
        col: -1,
      });
      const workbook = await convertToWorkbook(controller);
      expect(workbook.GetDefinedName().definedNames).toContainEqual(
        expect.objectContaining({ Name: 'deletedname', RefersTo: '#REF!' }),
      );
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});

describe('round trips added in the feature pass', () => {
  test('auto filter range survives export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['h', 'v'],
        ['a', 1],
      ],
      [],
      {
        row: 0,
        col: 0,
        rowCount: 2,
        colCount: 2,
        sheetId,
      },
    );
    controller.addFilter({ row: 0, col: 0, rowCount: 2, colCount: 2, sheetId });
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.autoFilter[id]?.range).toMatchObject({
      row: 0,
      col: 0,
      rowCount: 2,
      colCount: 2,
    });
    expect(Object.keys(model.definedNames)).toHaveLength(0);
  });

  test('indent, rotation and justify alignment survive export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [['x']],
      [
        [
          {
            indent: 2,
            textRotation: -45,
            horizontalAlign: EHorizontalAlign.JUSTIFY,
          },
        ],
      ],
      { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId },
    );
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.worksheets[getWorksheetKey(id, 0, 0)]).toMatchObject({
      indent: 2,
      textRotation: -45,
      horizontalAlign: EHorizontalAlign.JUSTIFY,
    });
  });

  test('stacked text orientation survives XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([['stacked']], [[{ textRotation: 255 }]], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    });
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.worksheets[getWorksheetKey(id, 0, 0)]?.textRotation).toBe(255);
  });
});

describe('round trips of links, comments, validation and freeze panes', () => {
  test('cell metadata and frozen panes survive export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const a1 = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    controller.setCellValue('link', a1);
    controller.updateCellMeta({ hyperlink: 'https://example.com/', comment: 'note' }, a1);
    controller.updateCellMeta(
      { validation: { type: 'list', source: 'Yes,No' } },
      { ...a1, row: 1 },
    );
    controller.setFreeze(1, 2);
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.worksheets[getWorksheetKey(id, 0, 0)]).toMatchObject({
      hyperlink: 'https://example.com/',
      comment: 'note',
    });
    expect(model.worksheets[getWorksheetKey(id, 1, 0)]?.validation).toEqual({
      type: 'list',
      source: 'Yes,No',
    });
    expect(model.workbook[id]).toMatchObject({ freezeRow: 1, freezeCol: 2 });
  });
});

describe('round trips of batch-3 features', () => {
  test('validation kinds, filter criteria, conditional formats, protection and links', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const a1 = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    controller.setCell(
      [
        ['h', 'v'],
        ['a', 1],
        ['b', 5],
        ['c', 9],
      ],
      [],
      { ...a1, rowCount: 4, colCount: 2 },
    );
    controller.updateCellMeta(
      {
        validation: {
          type: 'whole',
          operator: 'between',
          value1: '1',
          value2: '9',
        },
      },
      { ...a1, row: 1, col: 1 },
    );
    controller.updateCellMeta(
      { validation: { type: 'custom', formula: '=B3>0' } },
      { ...a1, row: 2, col: 1 },
    );
    controller.updateCellMeta({ hyperlink: '#Sheet1!B4' }, { ...a1, row: 3 });
    controller.addFilter({ ...a1, rowCount: 4, colCount: 2 });
    controller.updateFilter(sheetId, {
      col: 1,
      value: {
        type: 'custom',
        operator: 'and',
        conditions: [{ operator: 'greaterThan', value: 2 }],
      },
    });
    controller.updateFilter(sheetId, {
      col: 0,
      value: { type: 'normal', value: ['a', 'b'] },
    });
    controller.setConditionalFormat({
      id: 'cf1',
      range: { ...a1, row: 1, col: 1, rowCount: 3 },
      type: 'cellValue',
      operator: 'greaterThan',
      value1: '4',
      style: { fillColor: '#FFC7CE', fontColor: '#9C0006', isBold: true },
    });
    controller.setConditionalFormat({
      id: 'cf2',
      range: { ...a1, row: 1, col: 1, rowCount: 3 },
      type: 'dataBar',
      color: '#638EC6',
    });
    controller.protectSheet(true);
    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.worksheets[getWorksheetKey(id, 1, 1)]?.validation).toEqual({
      type: 'whole',
      operator: 'between',
      value1: '1',
      value2: '9',
    });
    expect(model.worksheets[getWorksheetKey(id, 2, 1)]?.validation).toEqual({
      type: 'custom',
      formula: '=B3>0',
    });
    expect(model.worksheets[getWorksheetKey(id, 3, 0)]?.hyperlink).toBe('#Sheet1!B4');
    expect(model.autoFilter[id]?.filters).toEqual({
      '0': { type: 'normal', value: ['a', 'b'] },
      '1': {
        type: 'custom',
        operator: 'and',
        conditions: [{ operator: 'greaterThan', value: 2 }],
      },
    });
    const rules = Object.values(model.conditionalFormats);
    expect(rules).toHaveLength(2);
    expect(rules.find((rule) => rule.type === 'cellValue')).toMatchObject({
      operator: 'greaterThan',
      value1: '4',
      style: { fillColor: '#FFC7CE', fontColor: '#9C0006', isBold: true },
    });
    expect(rules.find((rule) => rule.type === 'dataBar')).toMatchObject({
      color: '#638EC6',
    });
    expect(model.workbook[id].isProtected).toBe(true);
  });

  test('charts and pictures round-trip as drawings', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([[1, 2, 3]], [], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 3,
      sheetId,
    });
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    controller.addDrawing(
      {
        uuid: 'pic',
        title: 'dot',
        type: 'floating-picture',
        sheetId,
        fromRow: 2,
        fromCol: 1,
        marginX: 3,
        marginY: 4,
        width: 10,
        height: 10,
        originWidth: 1,
        originHeight: 1,
        imageSrc: `data:image/png;base64,${png}`,
      },
      {
        uuid: 'chart',
        title: 'Totals',
        type: 'chart',
        chartType: 'bar',
        chartRange: { row: 0, col: 0, rowCount: 1, colCount: 3, sheetId },
        sheetId,
        fromRow: 5,
        fromCol: 0,
        marginX: 0,
        marginY: 0,
        width: 400,
        height: 300,
        originWidth: 400,
        originHeight: 300,
      },
    );
    const data = await convertToXLSXData(controller);
    const names = Object.keys(unzipSync(data));
    expect(names.some((name) => name.startsWith('xl/charts/chart'))).toBe(true);
    expect(names.some((name) => name.startsWith('xl/media/image'))).toBe(true);
    const model = await importExcel(data);
    const drawings = Object.values(model.drawings);
    expect(drawings).toHaveLength(2);
    expect(drawings.find((drawing) => drawing.type === 'floating-picture')).toMatchObject({
      fromRow: 2,
      fromCol: 1,
      imageSrc: expect.stringContaining('data:image/png;base64,'),
    });
    expect(drawings.find((drawing) => drawing.type === 'chart')).toMatchObject({
      title: 'Totals',
      chartType: 'bar',
      chartRange: { row: 0, col: 0, rowCount: 1, colCount: 3, sheetId: '1' },
      fromRow: 5,
      fromCol: 0,
    });
  });
});

describe('round trips of protection passwords and center across selection', () => {
  test('the legacy password hash and centerContinuous alignment survive export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([['title']], [[{ horizontalAlign: EHorizontalAlign.CENTER_CONTINUOUS }]], {
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
      sheetId,
    });
    controller.protectSheet(true, 'abc');
    const data = await convertToXLSXData(controller);
    const xml = new TextDecoder().decode(unzipSync(data)['xl/worksheets/sheet2.xml']);
    expect(xml).toContain('<sheetProtection password="CC1A"');
    const model = await importExcel(data);
    const id = Object.keys(model.workbook)[0];
    expect(model.workbook[id]).toMatchObject({
      isProtected: true,
      protectionHash: 'CC1A',
    });
    expect(model.worksheets[getWorksheetKey(id, 0, 0)]?.horizontalAlign).toBe(
      EHorizontalAlign.CENTER_CONTINUOUS,
    );
  });
});
