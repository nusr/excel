import { convertToWorkbook, convertToXLSXData, exportToCsv } from '../exportExcel';
import { importExcel } from '../importExcel';
import { initHeadlessController } from '../../../controller/headless';
import { getCustomWidthOrHeightKey, getWorksheetKey, legacyPasswordHash } from '../../../util';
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

  test('XLSX export omits derived spill cells so they do not block recalculation on import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const range = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    controller.setCell([['={1,2}']], [], range);
    await vi.waitFor(() =>
      expect(controller.getCell({ ...range, col: 1 })?.spillAnchor).toBeDefined(),
    );

    const imported = await importExcel(await convertToXLSXData(controller));
    const importedSheetId = Object.keys(imported.workbook)[0];

    expect(imported.worksheets[getWorksheetKey(importedSheetId, 0, 1)]).toBeUndefined();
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

  test('round trips row and column outlines, including collapsed groups', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.groupRows(1, 3, sheetId);
    controller.toggleOutline('row', 1, controller.getRow(1, sheetId).outlineGroups![0].id, sheetId);
    controller.groupCols(1, 3, sheetId);
    controller.toggleOutline('col', 1, controller.getCol(1, sheetId).outlineGroups![0].id, sheetId);

    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const sheetXml = new TextDecoder().decode(files['xl/worksheets/sheet2.xml']);
    const summaryRow = /<row\b[^>]*r="2"[^>]*>/.exec(sheetXml)?.[0] ?? '';
    expect(summaryRow).toContain('outlineLevel="1"');
    expect(summaryRow).toContain('collapsed="1"');

    const model = await importExcel(data);
    const importedSheetId = Object.keys(model.workbook)[0];
    expect(model.customHeight[getCustomWidthOrHeightKey(importedSheetId, 1)]).toMatchObject({
      outlineLevel: 1,
      isHide: false,
      outlineGroups: [expect.objectContaining({ start: 1, end: 3, collapsed: true })],
    });
    expect(model.customHeight[getCustomWidthOrHeightKey(importedSheetId, 2)]?.isHide).toBe(true);
    expect(model.customWidth[getCustomWidthOrHeightKey(importedSheetId, 1)]).toMatchObject({
      outlineLevel: 1,
      isHide: false,
      outlineGroups: [expect.objectContaining({ start: 1, end: 3, collapsed: true })],
    });
    expect(model.customWidth[getCustomWidthOrHeightKey(importedSheetId, 2)]?.isHide).toBe(true);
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
  test('tables and their styles survive XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
      [],
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId },
    );
    const table = controller.createTable(
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId },
      { name: 'People', style: 'TableStyleMedium4' },
    )!;
    controller.updateTableFilter(table.id, {
      col: 1,
      value: { type: 'normal', value: ['Engineer'] },
    });

    const data = await convertToXLSXData(controller);
    const tableXml = new TextDecoder().decode(unzipSync(data)['xl/tables/table1.xml']);
    expect(tableXml).toContain('colId="1"');
    expect(tableXml).toContain('val="Engineer"');
    const model = await importExcel(data);
    const importedTable = Object.values(model.tables ?? {})[0];
    expect(importedTable).toMatchObject({
      name: 'People',
      style: 'TableStyleMedium4',
      range: { row: 0, col: 0, rowCount: 2, colCount: 2 },
      columns: [{ name: 'Name' }, { name: 'Role' }],
      filters: { '1': { type: 'normal', value: ['Engineer'] } },
    });
  });

  test('table total rows and summary functions survive XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        ['Name', 'Value'],
        ['Ada', 42],
      ],
      [],
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId },
    );
    const table = controller.createTable(
      { row: 0, col: 0, rowCount: 2, colCount: 2, sheetId },
      { name: 'People' },
    )!;
    controller.setTableTotalRow(table.id, true);
    controller.setTableTotalFunction(table.id, 1, 'sum');

    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const tableXml = new TextDecoder().decode(files['xl/tables/table1.xml']);
    expect(tableXml).toContain('totalsRowCount="1"');
    expect(tableXml).toContain('totalsRowFunction="sum"');

    const model = await importExcel(data);
    expect(Object.values(model.tables ?? {})[0]).toMatchObject({
      name: 'People',
      totalRow: true,
      range: { rowCount: 3 },
      columns: [{ name: 'Name' }, { name: 'Value', totalFunction: 'sum' }],
    });
  });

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

  test('sparklines survive XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([[1], [3], [2]], [], {
      row: 0,
      col: 0,
      rowCount: 3,
      colCount: 1,
      sheetId,
    });
    const location = { row: 0, col: 1, rowCount: 1, colCount: 1, sheetId };
    controller.updateCellMeta(
      {
        sparkline: {
          source: { row: 0, col: 0, rowCount: 3, colCount: 1, sheetId },
          type: 'line',
          color: '#FF0000',
          markers: true,
        },
      },
      location,
    );

    const model = await importExcel(await convertToXLSXData(controller));
    const id = Object.keys(model.workbook)[0];
    expect(model.worksheets[getWorksheetKey(id, 0, 1)]?.sparkline).toMatchObject({
      source: { row: 0, col: 0, rowCount: 3, colCount: 1, sheetId: id },
      type: 'line',
      color: '#FF0000',
      markers: true,
    });
  });

  test('advanced conditional formats survive XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const range = { row: 0, col: 0, rowCount: 4, colCount: 1, sheetId };
    controller.setCell([[1], [2], [2], [9]], [], range);
    controller.setConditionalFormat({
      id: 'top',
      range,
      type: 'top10',
      rank: 2,
      percent: true,
      style: { fillColor: '#FF0000' },
    });
    controller.setConditionalFormat({
      id: 'average',
      range,
      type: 'aboveAverage',
      below: true,
      equal: true,
      stdDev: 1,
      style: { isBold: true },
    });
    controller.setConditionalFormat({
      id: 'duplicate',
      range,
      type: 'duplicateValues',
      unique: true,
      style: { isItalic: true },
    });
    controller.setConditionalFormat({
      id: 'expression',
      range,
      type: 'expression',
      formula: '=A1>2',
      style: { fontColor: '#00FF00' },
    });
    controller.setConditionalFormat({
      id: 'icons',
      range,
      type: 'iconSet',
      iconSet: '3Arrows',
      reverse: true,
      showValue: false,
    });

    const model = await importExcel(await convertToXLSXData(controller));
    const rules = Object.values(model.conditionalFormats);
    expect(rules.find((rule) => rule.type === 'top10')).toMatchObject({
      rank: 2,
      percent: true,
      style: { fillColor: '#FF0000' },
    });
    expect(rules.find((rule) => rule.type === 'aboveAverage')).toMatchObject({
      below: true,
      equal: true,
      stdDev: 1,
    });
    expect(rules.find((rule) => rule.type === 'duplicateValues')).toMatchObject({ unique: true });
    expect(rules.find((rule) => rule.type === 'expression')).toMatchObject({ formula: 'A1>2' });
    expect(rules.find((rule) => rule.type === 'iconSet')).toMatchObject({
      iconSet: '3Arrows',
      reverse: true,
      showValue: false,
    });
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

describe('round trips of split panes', () => {
  test('split boundaries and the bottom-right starting cell survive XLSX export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setSplit(2, 1);
    controller.scrollPane('bottomRight', controller.getColWidth(1), controller.getRowHeight(2));
    const expectedXSplit = controller.getColWidth(0) * 15;
    const expectedYSplit = (controller.getRowHeight(0) + controller.getRowHeight(1)) * 15;

    const data = await convertToXLSXData(controller);
    const xml = new TextDecoder().decode(unzipSync(data)['xl/worksheets/sheet2.xml']);
    const pane = /<pane\b([^>]*)>/.exec(xml)?.[1];
    expect(pane).toContain('topLeftCell="C4"');
    expect(Number(/\bxSplit="([^"]+)"/.exec(pane ?? '')?.[1])).toBeCloseTo(expectedXSplit);
    expect(Number(/\bySplit="([^"]+)"/.exec(pane ?? '')?.[1])).toBeCloseTo(expectedYSplit);

    const model = await importExcel(data);
    const id = Object.keys(model.workbook)[0];
    expect(model.workbook[id]).toMatchObject({ splitRow: 2, splitCol: 1 });
    expect(model.scroll[id]).toEqual({ row: 3, col: 2 });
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
        chartType: 'stackedArea',
        chartOptions: {
          showLegend: false,
          showXAxis: false,
          showYAxis: true,
          xAxisTitle: 'Quarter',
          yAxisTitle: 'Revenue',
          showDataLabels: true,
        },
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
      {
        uuid: 'stacked-bar-chart',
        title: 'Stacked Totals',
        type: 'chart',
        chartType: 'stackedBar',
        chartRange: { row: 0, col: 0, rowCount: 1, colCount: 3, sheetId },
        sheetId,
        fromRow: 5,
        fromCol: 8,
        marginX: 0,
        marginY: 0,
        width: 400,
        height: 300,
        originWidth: 400,
        originHeight: 300,
      },
    );
    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const chartXml = new TextDecoder().decode(files['xl/charts/chart1.xml']);
    expect(chartXml).toContain('<grouping val="stacked"');
    expect(chartXml).not.toContain('<legend');
    const names = Object.keys(files);
    expect(names.some((name) => name.startsWith('xl/charts/chart'))).toBe(true);
    expect(names.some((name) => name.startsWith('xl/media/image'))).toBe(true);
    const model = await importExcel(data);
    const drawings = Object.values(model.drawings);
    expect(drawings).toHaveLength(3);
    expect(drawings.find((drawing) => drawing.type === 'floating-picture')).toMatchObject({
      fromRow: 2,
      fromCol: 1,
      imageSrc: expect.stringContaining('data:image/png;base64,'),
    });
    expect(drawings.find((drawing) => drawing.type === 'chart')).toMatchObject({
      title: 'Totals',
      chartType: 'stackedArea',
      chartOptions: {
        showLegend: false,
        showXAxis: false,
        showYAxis: true,
        xAxisTitle: 'Quarter',
        yAxisTitle: 'Revenue',
        showDataLabels: true,
      },
      chartRange: { row: 0, col: 0, rowCount: 1, colCount: 3, sheetId: '1' },
      fromRow: 5,
      fromCol: 0,
    });
    expect(drawings.map((drawing) => drawing.chartType)).toContain('stackedBar');
  });

  test('shapes and text boxes round-trip as drawings', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.addDrawing(
      {
        uuid: 'rect-shape',
        title: 'Box',
        type: 'shape',
        shapeType: 'rect',
        shapeText: 'Hello',
        shapeFillColor: '#5B9BD5',
        shapeLineColor: '#41719C',
        shapeLineWidth: 1,
        shapeTextColor: '#FFFFFF',
        shapeFontSize: 12,
        shapeTextSpacing: 1.5,
        imageAngle: 15,
        sheetId,
        fromRow: 2,
        fromCol: 1,
        marginX: 3,
        marginY: 4,
        width: 140,
        height: 90,
        originWidth: 140,
        originHeight: 90,
      },
      {
        uuid: 'text-box',
        title: 'Text',
        type: 'shape',
        shapeType: 'textBox',
        shapeText: 'Caption',
        sheetId,
        fromRow: 6,
        fromCol: 4,
        marginX: 0,
        marginY: 0,
        width: 180,
        height: 60,
        originWidth: 180,
        originHeight: 60,
      },
    );
    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const drawingXml = new TextDecoder().decode(files['xl/drawings/drawing1.xml']);
    expect(drawingXml).toContain('prst="rect"');
    expect(drawingXml).toContain('Hello');
    expect(drawingXml).toContain('Caption');
    expect(drawingXml).toContain('rot="900000"');
    expect(drawingXml).toContain('spc="150"');
    const model = await importExcel(data);
    const drawings = Object.values(model.drawings);
    expect(drawings).toHaveLength(2);
    expect(drawings.find((drawing) => drawing.shapeText === 'Hello')).toMatchObject({
      type: 'shape',
      shapeType: 'rect',
      title: 'Box',
      shapeFillColor: '#5B9BD5',
      shapeLineColor: '#41719C',
      shapeTextSpacing: 1.5,
      imageAngle: 15,
      fromRow: 2,
      fromCol: 1,
    });
    expect(drawings.find((drawing) => drawing.shapeText === 'Caption')).toMatchObject({
      type: 'shape',
      shapeType: 'textBox',
    });
  });

  test('rich-text runs round-trip through the XLSX shape', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.addDrawing({
      uuid: 'rich-shape',
      title: 'Rich',
      type: 'shape',
      shapeType: 'rect',
      shapeText: 'Red Green',
      shapeTextColor: '#FF0000',
      shapeTextRuns: [
        { text: 'Red ', color: '#FF0000' },
        { text: 'Green', color: '#00FF00' },
      ],
      sheetId,
      fromRow: 1,
      fromCol: 1,
      marginX: 0,
      marginY: 0,
      width: 120,
      height: 60,
      originWidth: 120,
      originHeight: 60,
    });
    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const drawingXml = new TextDecoder().decode(files['xl/drawings/drawing1.xml']);
    expect(drawingXml).toContain('Red');
    expect(drawingXml).toContain('Green');
    const model = await importExcel(data);
    const drawing = Object.values(model.drawings).find((item) => item.title === 'Rich');
    expect(drawing?.shapeTextRuns).toEqual([
      { text: 'Red ', color: '#FF0000' },
      { text: 'Green', color: '#00FF00' },
    ]);
  });

  test('polar area charts round-trip as filled radar charts', async () => {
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
    controller.addDrawing({
      uuid: 'polar-chart',
      title: 'Polar',
      type: 'chart',
      chartType: 'polarArea',
      chartOptions: { showLegend: false },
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
    });
    const data = await convertToXLSXData(controller);
    const files = unzipSync(data);
    const chartXml = new TextDecoder().decode(files['xl/charts/chart1.xml']);
    expect(chartXml).toContain('radarChart');
    expect(chartXml).toMatch(/<(?:\w+:)?radarStyle[^>]*val="filled"/);
    const model = await importExcel(data);
    const drawings = Object.values(model.drawings);
    expect(drawings).toHaveLength(1);
    expect(drawings[0]).toMatchObject({
      title: 'Polar',
      chartType: 'polarArea',
      chartOptions: { showLegend: false },
      chartRange: { row: 0, col: 0, rowCount: 1, colCount: 3, sheetId: '1' },
    });
  });

  test('chart series colors and y-axis bounds round-trip', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(
      [
        [1, 2, 3],
        [4, 5, 6],
      ],
      [],
      { row: 0, col: 0, rowCount: 2, colCount: 3, sheetId },
    );
    controller.addDrawing({
      uuid: 'styled-chart',
      title: 'Styled',
      type: 'chart',
      chartType: 'bar',
      chartOptions: {
        seriesColors: ['#FF0000', '#00FF00'],
        yAxisMin: 1,
        yAxisMax: 9,
        yAxisMajorUnit: 2,
      },
      chartRange: { row: 0, col: 0, rowCount: 2, colCount: 3, sheetId },
      sheetId,
      fromRow: 5,
      fromCol: 0,
      marginX: 0,
      marginY: 0,
      width: 400,
      height: 300,
      originWidth: 400,
      originHeight: 300,
    });
    const data = await convertToXLSXData(controller);
    const chartXml = new TextDecoder().decode(unzipSync(data)['xl/charts/chart1.xml']);
    expect(chartXml).toContain('FF0000');
    expect(chartXml).toContain('00FF00');

    const model = await importExcel(data);
    expect(Object.values(model.drawings)[0]).toMatchObject({
      chartType: 'bar',
      chartOptions: {
        seriesColors: ['#ff0000', '#00ff00'],
        yAxisMin: 1,
        yAxisMax: 9,
        yAxisMajorUnit: 2,
      },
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

describe('round trips of page setup', () => {
  test('preserves layout, margins, print area, repeated rows and headers', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      const sheetId = controller.getCurrentSheetId();
      controller.updateSheetInfo({
        pageSetup: {
          paperSize: 1,
          orientation: 'landscape',
          scale: 85,
          fitToWidth: 1,
          fitToHeight: 0,
          margins: {
            top: 0.6,
            bottom: 0.7,
            left: 0.4,
            right: 0.5,
            header: 0.2,
            footer: 0.3,
          },
          printArea: { row: 1, col: 2, rowCount: 4, colCount: 3, sheetId },
          repeatRows: { start: 0, end: 1 },
          headerFooter: {
            oddHeader: '&CPage &P',
            oddFooter: '&R&A',
            differentFirst: true,
          },
        },
      });

      const model = await importExcel(await convertToXLSXData(controller));
      const imported = Object.values(model.workbook)[0].pageSetup;
      expect(imported).toMatchObject({
        paperSize: 1,
        orientation: 'landscape',
        scale: 85,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: {
          top: 0.6,
          bottom: 0.7,
          left: 0.4,
          right: 0.5,
          header: 0.2,
          footer: 0.3,
        },
        printArea: { row: 1, col: 2, rowCount: 4, colCount: 3, sheetId: '1' },
        repeatRows: { start: 0, end: 1 },
        headerFooter: { oddHeader: '&CPage &P', oddFooter: '&R&A', differentFirst: true },
      });
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});

describe('round trips of workbook structure protection', () => {
  test('preserves the structure lock and password hash in workbook XML', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      expect(controller.protectWorkbook(true, 'secret')).toBe(true);

      const data = await convertToXLSXData(controller);
      const workbookXml = new TextDecoder().decode(unzipSync(data)['xl/workbook.xml']);
      expect(workbookXml).toContain(
        `<workbookProtection lockStructure="1" workbookPassword="${legacyPasswordHash('secret')}"/>`,
      );

      const model = await importExcel(data);
      expect(model.workbookProtection).toEqual({
        lockStructure: true,
        protectionHash: legacyPasswordHash('secret'),
      });
      controller.fromJSON(model);
      expect(controller.isWorkbookStructureProtected()).toBe(true);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });

  test('preserves the window lock in workbook XML', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      expect(controller.protectWorkbook(true, undefined, { lockWindows: true })).toBe(true);

      const data = await convertToXLSXData(controller);
      const workbookXml = new TextDecoder().decode(unzipSync(data)['xl/workbook.xml']);
      expect(workbookXml).toContain('<workbookProtection lockWindows="1"/>');

      const model = await importExcel(data);
      expect(model.workbookProtection).toEqual({ lockWindows: true });
      controller.fromJSON(model);
      expect(controller.isWorkbookWindowsProtected()).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(false);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});
