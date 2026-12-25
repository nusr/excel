import { unzipSync } from 'fflate';
import { convertToXLSXData } from '../exportExcel';
import { importExcel } from '../importExcel';
import { injectPivotTables, type PivotExportTable } from '../pivotXml';
import { checkExcelize, loadExcelize } from '../excelize';
import { initHeadlessController } from '../../../controller/headless';
import type { IController, PivotTableItem } from '../../../types';

const decoder = new TextDecoder();

/** Sheet1!A1:D4 — headers plus three data rows. */
const DATA = [
  ['Region', 'Product', 'Sales', 'Qty'],
  ['East', 'Apple', 100, 1],
  ['West', 'Apple', 200, 2],
  ['East', 'Pear', 50, 3],
];

const PIVOT_SOURCE = { row: 0, col: 0, rowCount: 4, colCount: 4 };
const PIVOT_TARGET = { row: 0, col: 6, rowCount: 1, colCount: 1 };

function makeController(withPivot: boolean): IController {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(
    DATA,
    DATA.map((row) => row.map(() => ({}))),
    { row: 0, col: 0, rowCount: DATA.length, colCount: DATA[0].length, sheetId },
  );
  if (withPivot) {
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'SalesPivot',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [{ col: 1 }],
        valueFields: [
          { col: 2, agg: 'sum' },
          { col: 3, agg: 'average' },
        ],
        showGrandTotals: true,
      },
    );
  }
  return controller;
}

/** Minimal xlsx package (one blank sheet) to inject pivot parts into. */
async function emptyPackage(): Promise<Uint8Array> {
  const controller = initHeadlessController();
  controller.addSheet();
  return convertToXLSXData(controller);
}

/** Restores an export into a fresh controller, the way the menu bar does after an import. */
async function restore(data: Uint8Array): Promise<IController> {
  const controller = initHeadlessController();
  controller.fromJSON(await importExcel(data));
  return controller;
}

function xml(data: Uint8Array | undefined): string {
  return data ? decoder.decode(data) : '';
}

function relationshipIds(xmlText: string): string[] {
  return Array.from(xmlText.matchAll(/\bId="([^"]+)"/g), (match: RegExpMatchArray) => match[1]);
}

function expectWellFormed(xmlText: string) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

/** The persisted fields, without the ids that are regenerated on every import. */
function summary(controller: IController): Array<Omit<PivotTableItem, 'id'>> {
  return controller.getPivotTables().map(({ id: _id, ...rest }) => rest);
}

describe('pivot table xlsx parts', () => {
  test('writes the pivot cache, records and pivot table parts with their registrations', async () => {
    const data = await convertToXLSXData(makeController(true));
    const files = unzipSync(data);

    expect(
      Object.keys(files)
        .filter((path) => path.includes('pivotCache'))
        .sort(),
    ).toEqual([
      'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels',
      'xl/pivotCache/pivotCacheDefinition1.xml',
      'xl/pivotCache/pivotCacheRecords1.xml',
    ]);
    expect(
      Object.keys(files)
        .filter((path) => path.includes('pivotTables/'))
        .sort(),
    ).toEqual(['xl/pivotTables/_rels/pivotTable1.xml.rels', 'xl/pivotTables/pivotTable1.xml']);

    const cache = expectWellFormed(xml(files['xl/pivotCache/pivotCacheDefinition1.xml']));
    const worksheetSource = cache.getElementsByTagNameNS('*', 'worksheetSource')[0];
    expect(worksheetSource.getAttribute('ref')).toBe('A1:D4');
    expect(worksheetSource.getAttribute('sheet')).toBe('Sheet1');
    expect(cache.documentElement.getAttribute('recordCount')).toBe('3');
    expect(
      cache.documentElement.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id',
      ),
    ).toBe('rId1');
    const cacheFields = Array.from(cache.getElementsByTagNameNS('*', 'cacheField'));
    expect(cacheFields.map((field) => field.getAttribute('name'))).toEqual([
      'Region',
      'Product',
      'Sales',
      'Qty',
    ]);
    // The numeric columns carry their range, the text ones their distinct values.
    expect(xml(files['xl/pivotCache/pivotCacheDefinition1.xml'])).toContain(
      'containsNumber="1" minValue="50" maxValue="200"',
    );

    const records = expectWellFormed(xml(files['xl/pivotCache/pivotCacheRecords1.xml']));
    expect(records.documentElement.getAttribute('count')).toBe('3');
    expect(records.getElementsByTagNameNS('*', 'r')).toHaveLength(3);
    expect(records.getElementsByTagNameNS('*', 's')[0].getAttribute('v')).toBe('East');

    const pivotTable = expectWellFormed(xml(files['xl/pivotTables/pivotTable1.xml']));
    const root = pivotTable.documentElement;
    expect(root.getAttribute('name')).toBe('SalesPivot');
    expect(root.getAttribute('cacheId')).toBe('1');
    expect(pivotTable.getElementsByTagNameNS('*', 'location')[0].getAttribute('ref')).toBe('G1');
    const dataFields = Array.from(pivotTable.getElementsByTagNameNS('*', 'dataField'));
    expect(dataFields.map((field) => field.getAttribute('subtotal'))).toEqual(['sum', 'average']);
    expect(dataFields.map((field) => field.getAttribute('fld'))).toEqual(['2', '3']);
    const axisFieldIndex = (local: string) =>
      Array.from(
        pivotTable.getElementsByTagNameNS('*', local)[0].getElementsByTagNameNS('*', 'field'),
      ).map((field) => field.getAttribute('x'));
    expect(axisFieldIndex('rowFields')).toEqual(['0']);
    expect(axisFieldIndex('colFields')).toEqual(['1']);

    // Relationships: one per pivot table on the owner sheet, one per cache on the workbook.
    const workbookRels = xml(files['xl/_rels/workbook.xml.rels']);
    expect(
      workbookRels.split(
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition"',
      ),
    ).toHaveLength(2);
    expect(workbookRels).toContain('Target="pivotCache/pivotCacheDefinition1.xml"');
    const sheetRelsPath = Object.keys(files)
      .filter((path) => /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(path))
      .at(0) as string;
    const sheetRels = xml(files[sheetRelsPath]);
    expect(sheetRels).toContain(
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable"',
    );
    expect(sheetRels).toContain('Target="../pivotTables/pivotTable1.xml"');
    expect(sheetRels.split('Target="../pivotTables/pivotTable1.xml"')).toHaveLength(2);
    for (const rels of [workbookRels, sheetRels]) {
      const ids = relationshipIds(rels);
      expect(new Set(ids).size).toBe(ids.length);
    }

    // Content types: every new part declared exactly once.
    const contentTypes = xml(files['[Content_Types].xml']);
    const overrides = [
      '/xl/pivotCache/pivotCacheDefinition1.xml',
      '/xl/pivotCache/pivotCacheRecords1.xml',
      '/xl/pivotTables/pivotTable1.xml',
    ];
    for (const partName of overrides) {
      expect(contentTypes.split(`PartName="${partName}"`)).toHaveLength(2);
    }
    expect(contentTypes).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml',
    );

    // The workbook lists every cache, pointing at the relationship created for its definition.
    const workbookXml = xml(files['xl/workbook.xml']);
    const workbookDoc = expectWellFormed(workbookXml);
    const cacheEntry = workbookDoc.getElementsByTagNameNS('*', 'pivotCache')[0];
    expect(cacheEntry.getAttribute('cacheId')).toBe('1');
    const cacheRelId = cacheEntry.getAttributeNS(
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'id',
    );
    expect(workbookRels).toMatch(
      new RegExp(
        `<Relationship Id="${cacheRelId}" Type="[^"]+/pivotCacheDefinition" Target="pivotCache/pivotCacheDefinition1\\.xml"/>`,
      ),
    );
    // The cache list is sequenced after the elements that precede it in the workbook schema.
    expect(workbookXml.indexOf('<pivotCaches>')).toBeGreaterThan(
      workbookXml.indexOf('</calcPr>') >= 0
        ? workbookXml.indexOf('</calcPr>')
        : workbookXml.indexOf('</sheets>'),
    );

    // Excel is unavailable here, so the package is only re-opened with excelize-wasm.
    const api = await loadExcelize();
    expect(checkExcelize(api.OpenReader(data)).GetSheetList().list).toEqual(['Sheet1']);
  });

  test('keeps count (COUNT) and counta (COUNTA) as distinct aggregations', async () => {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Counts',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        valueFields: [
          { col: 1, agg: 'counta' },
          { col: 2, agg: 'count' },
        ],
        showGrandTotals: false,
      },
    );

    const data = await convertToXLSXData(controller);
    const pivotTable = expectWellFormed(xml(unzipSync(data)['xl/pivotTables/pivotTable1.xml']));
    expect(
      Array.from(pivotTable.getElementsByTagNameNS('*', 'dataField')).map((field) =>
        field.getAttribute('subtotal'),
      ),
    ).toEqual(['count', 'countNums']);

    const restored = await restore(data);
    expect(restored.getPivotTables()[0].valueFields.map((field) => field.agg)).toEqual([
      'counta',
      'count',
    ]);
  });

  test('restores the pivot tables when the export is imported again', async () => {
    const controller = await restore(await convertToXLSXData(makeController(true)));
    const restored = controller.getPivotTables();
    expect(restored).toHaveLength(1);
    const [pivot] = restored;
    expect(pivot.name).toBe('SalesPivot');
    expect(pivot.source).toEqual({ ...PIVOT_SOURCE, sheetId: '1' });
    expect(pivot.target).toEqual({ ...PIVOT_TARGET, sheetId: '1' });
    expect(pivot.headerRow).toBe(true);
    expect(pivot.showGrandTotals).toBe(true);
    expect(pivot.rowFields).toEqual([{ col: 0 }]);
    expect(pivot.colFields).toEqual([{ col: 1 }]);
    expect(pivot.valueFields).toEqual([
      { col: 2, agg: 'sum' },
      { col: 3, agg: 'average' },
    ]);
    // The definition is usable: refreshing rebuilds the same output (row label header row).
    expect(controller.refreshPivotTable(pivot.id)).toBe(true);
    expect(
      controller.getCell({ ...PIVOT_TARGET, row: PIVOT_TARGET.row + 1, sheetId: '1' })?.value,
    ).toBe('Region');
  });

  test('round trips twice without duplicating parts, relationships or overrides', async () => {
    const once = await convertToXLSXData(makeController(true));
    const first = await restore(once);
    const twice = await convertToXLSXData(first);
    const second = await restore(twice);

    expect(summary(second)).toEqual(summary(first));
    for (const data of [once, twice]) {
      const files = unzipSync(data);
      const pivotParts = Object.keys(files)
        .filter((path) => path.includes('pivot'))
        .sort();
      expect(pivotParts).toEqual([
        'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels',
        'xl/pivotCache/pivotCacheDefinition1.xml',
        'xl/pivotCache/pivotCacheRecords1.xml',
        'xl/pivotTables/_rels/pivotTable1.xml.rels',
        'xl/pivotTables/pivotTable1.xml',
      ]);
      const contentTypes = xml(files['[Content_Types].xml']);
      expect(contentTypes.split('PartName="/xl/pivotTables/pivotTable1.xml"')).toHaveLength(2);
      expect(
        xml(files['xl/_rels/workbook.xml.rels']).split(
          'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition"',
        ),
      ).toHaveLength(2);
    }
  });

  test('merges into an existing cache list instead of duplicating registrations', async () => {
    const once = await convertToXLSXData(makeController(true));
    const table: PivotExportTable = {
      name: 'SalesPivot',
      sheetName: 'Sheet1',
      sourceSheetName: 'Sheet1',
      sourceRef: 'A1:D4',
      targetRef: 'G1',
      headerRow: true,
      rowFields: [0],
      colFields: [1],
      valueFields: [
        { col: 2, agg: 'sum' },
        { col: 3, agg: 'average' },
      ],
      showGrandTotals: true,
      headers: DATA[0].map(String),
      rows: DATA.slice(1),
    };
    // Injecting the same table again must not add a second cache, part or relationship.
    const twice = unzipSync(injectPivotTables(once, [table]));
    const workbookXml = xml(twice['xl/workbook.xml']);
    expect(workbookXml.match(/<pivotCaches>/g)).toHaveLength(1);
    expect(workbookXml.match(/<pivotCache /g)).toHaveLength(1);
    expect(
      xml(twice['xl/_rels/workbook.xml.rels']).split(
        'Target="pivotCache/pivotCacheDefinition1.xml"',
      ),
    ).toHaveLength(2);
    expect(
      xml(twice['[Content_Types].xml']).split('PartName="/xl/pivotTables/pivotTable1.xml"'),
    ).toHaveLength(2);
    const sheetRels = xml(
      twice[Object.keys(twice).find((path) => path.endsWith('_rels/sheet2.xml.rels')) as string],
    );
    expect(sheetRels.split('Target="../pivotTables/pivotTable1.xml"')).toHaveLength(2);
  });

  test('leaves a workbook without pivot tables free of pivot parts', async () => {
    const files = unzipSync(await convertToXLSXData(makeController(false)));
    expect(Object.keys(files).some((path) => path.includes('pivot'))).toBe(false);
    expect(xml(files['[Content_Types].xml'])).not.toContain('pivot');
    const workbookRels = xml(files['xl/_rels/workbook.xml.rels']);
    expect(workbookRels).not.toContain('pivotCacheDefinition');
    for (const path of Object.keys(files)) {
      if (path.startsWith('xl/worksheets/_rels/')) expect(xml(files[path])).not.toContain('pivot');
    }
  });
});

describe('pivot table filters', () => {
  test('writes page fields for equality filters and caption filters for the rest', async () => {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Filtered',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        filterFields: [
          { col: 1, op: '=', value: 'Apple' },
          { col: 2, op: '>', value: 60 },
        ],
        showGrandTotals: false,
      },
    );
    const files = unzipSync(await convertToXLSXData(controller));
    const doc = expectWellFormed(xml(files['xl/pivotTables/pivotTable1.xml']));
    const pageFields = Array.from(doc.getElementsByTagNameNS('*', 'pageField'));
    // 'Apple' is the first distinct value of the Product column.
    expect(
      pageFields.map((field) => [field.getAttribute('fld'), field.getAttribute('item')]),
    ).toEqual([['1', '0']]);
    const filters = Array.from(doc.getElementsByTagNameNS('*', 'filter'));
    expect(filters.map((filter) => filter.getAttribute('type'))).toEqual(['captionGreaterThan']);
    expect(filters[0].getAttribute('stringValue1')).toBe('60');
    const pivotFields = Array.from(doc.getElementsByTagNameNS('*', 'pivotField'));
    expect(pivotFields[1].getAttribute('axis')).toBe('axisPage');
    expect(pivotFields[1].getAttribute('hidden')).toBe('1');
  });

  test('restores the filters on import', async () => {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Filtered',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        filterFields: [
          { col: 1, op: '=', value: 'Apple' },
          { col: 2, op: '>=', value: 100 },
        ],
        showGrandTotals: false,
      },
    );
    const restored = await restore(await convertToXLSXData(controller));
    expect(restored.getPivotTables()[0].filterFields).toEqual([
      { col: 1, op: '=', value: 'Apple' },
      { col: 2, op: '>=', value: 100 },
    ]);
  });

  test('writes every distinct cache value even past a thousand', async () => {
    // `sharedItems` is the field's item domain, so truncating it would hide rows in Excel.
    const rows = Array.from({ length: 1200 }, (_, index) => [`Item ${index}`, index]);
    const table: PivotExportTable = {
      name: 'Wide',
      sheetName: 'Sheet1',
      sourceSheetName: 'Sheet1',
      sourceRef: 'A1:B1201',
      targetRef: 'F1:G2',
      headerRow: true,
      rowFields: [0],
      colFields: [],
      valueFields: [{ col: 1, agg: 'sum' }],
      showGrandTotals: false,
      headers: ['Item', 'Amount'],
      rows,
    };
    const data = injectPivotTables(await emptyPackage(), [table]);
    const cache = expectWellFormed(xml(unzipSync(data)['xl/pivotCache/pivotCacheDefinition1.xml']));
    const shared = cache.getElementsByTagNameNS('*', 'sharedItems')[0];
    expect(shared.getAttribute('count')).toBe('1200');
    expect(shared.getElementsByTagNameNS('*', 's').length).toBe(1200);
  });
});

describe('pivot table value sort', () => {
  function sortedController(order: 'asc' | 'desc'): IController {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Sorted',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: false,
        sortBy: { field: 0, order },
      },
    );
    return controller;
  }

  test('writes sortType and an autoSortScope on the outermost row field', async () => {
    const files = unzipSync(await convertToXLSXData(sortedController('desc')));
    const doc = expectWellFormed(xml(files['xl/pivotTables/pivotTable1.xml']));
    const rowField = Array.from(doc.getElementsByTagNameNS('*', 'pivotField')).find(
      (field) => field.getAttribute('axis') === 'axisRow',
    );
    expect(rowField?.getAttribute('sortType')).toBe('descending');
    const reference = rowField?.getElementsByTagNameNS('*', 'reference')[0];
    // -2 (4294967294) is the data-field placeholder, `x` picks which one.
    expect(reference?.getAttribute('field')).toBe('4294967294');
    expect(reference?.getElementsByTagNameNS('*', 'x')[0].getAttribute('v')).toBe('0');
    // Only the outermost row field carries the sort.
    expect(
      Array.from(doc.getElementsByTagNameNS('*', 'pivotField')).filter((field) =>
        field.hasAttribute('sortType'),
      ),
    ).toHaveLength(1);
  });

  test('leaves the row field unsorted when no sort is set', async () => {
    const files = unzipSync(await convertToXLSXData(makeController(true)));
    expect(xml(files['xl/pivotTables/pivotTable1.xml'])).not.toContain('sortType');
    expect(xml(files['xl/pivotTables/pivotTable1.xml'])).not.toContain('autoSortScope');
  });

  test('restores the sort on import', async () => {
    const restored = await restore(await convertToXLSXData(sortedController('asc')));
    expect(restored.getPivotTables()[0].sortBy).toEqual({ field: 0, order: 'asc' });
  });

  test('writes the sorted row order into the output cells', async () => {
    const controller = sortedController('desc');
    const sheetId = controller.getCurrentSheetId();
    const labels = [0, 1, 2].map(
      (offset) =>
        controller.getCell({
          sheetId,
          row: PIVOT_TARGET.row + 1 + offset,
          col: PIVOT_TARGET.col,
          rowCount: 1,
          colCount: 1,
        })?.value ?? '',
    );
    // West 200, East 150.
    expect(labels).toEqual(['West', 'East', '']);
  });
});

describe('pivot table layout', () => {
  function layoutController(layout: 'tabular' | 'outline' | 'compact'): IController {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Layouted',
        headerRow: true,
        rowFields: [{ col: 0 }, { col: 1 }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: false,
        layout,
      },
    );
    return controller;
  }

  test('writes the compact and outline flags', async () => {
    const compact = expectWellFormed(
      xml(
        unzipSync(await convertToXLSXData(layoutController('compact')))[
          'xl/pivotTables/pivotTable1.xml'
        ],
      ),
    ).documentElement;
    expect(compact.getAttribute('compact')).toBe('1');
    expect(compact.getAttribute('compactData')).toBe('1');
    expect(compact.getAttribute('outline')).toBe('0');

    const outline = expectWellFormed(
      xml(
        unzipSync(await convertToXLSXData(layoutController('outline')))[
          'xl/pivotTables/pivotTable1.xml'
        ],
      ),
    ).documentElement;
    expect(outline.getAttribute('compact')).toBe('0');
    expect(outline.getAttribute('outline')).toBe('1');
    expect(outline.getAttribute('outlineData')).toBe('1');
  });

  test('writes tabular flags when the layout is tabular', async () => {
    const tabular = expectWellFormed(
      xml(
        unzipSync(await convertToXLSXData(layoutController('tabular')))[
          'xl/pivotTables/pivotTable1.xml'
        ],
      ),
    ).documentElement;
    expect(tabular.getAttribute('compact')).toBe('0');
    expect(tabular.getAttribute('outline')).toBe('0');
  });

  test('restores the layout on import', async () => {
    for (const layout of ['compact', 'outline', 'tabular'] as const) {
      const restored = await restore(await convertToXLSXData(layoutController(layout)));
      expect(restored.getPivotTables()[0].layout).toBe(layout);
    }
  });

  test('writes one indented label column for the compact layout', async () => {
    const controller = layoutController('compact');
    const sheetId = controller.getCurrentSheetId();
    const read = (row: number, col: number) =>
      controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 })?.value ?? '';
    // Header row keeps the outermost field name, the data starts one column later.
    expect(read(PIVOT_TARGET.row, PIVOT_TARGET.col)).toBe('Region');
    expect(read(PIVOT_TARGET.row, PIVOT_TARGET.col + 1)).toBe('Sales');
    // Every row level collapses into one column; nested levels are indented via the cell
    // `indent` format rather than leading spaces, and each region gets a subtotal row.
    expect(
      [1, 2, 3, 4, 5].map((offset) => read(PIVOT_TARGET.row + offset, PIVOT_TARGET.col)),
    ).toEqual(['Apple', 'Pear', 'East Total', 'Apple', 'West Total']);
    const label = controller.getCell({
      sheetId,
      row: PIVOT_TARGET.row + 1,
      col: PIVOT_TARGET.col,
      rowCount: 1,
      colCount: 1,
    });
    expect(label?.indent).toBe(1);
    const subtotal = controller.getCell({
      sheetId,
      row: PIVOT_TARGET.row + 3,
      col: PIVOT_TARGET.col,
      rowCount: 1,
      colCount: 1,
    });
    expect(subtotal?.value).toBe('East Total');
    expect(subtotal?.indent).toBe(0);
  });
});

describe('pivot table label sort', () => {
  function labelSortedController(order: 'asc' | 'desc'): IController {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'LabelSorted',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: false,
        sortBy: { field: 0, order, by: 'label' },
      },
    );
    return controller;
  }

  test('writes a data-only-free autoSortScope on the sorted row field', async () => {
    const files = unzipSync(await convertToXLSXData(labelSortedController('desc')));
    const doc = expectWellFormed(xml(files['xl/pivotTables/pivotTable1.xml']));
    const rowField = Array.from(doc.getElementsByTagNameNS('*', 'pivotField')).find(
      (field) => field.getAttribute('axis') === 'axisRow',
    );
    expect(rowField?.getAttribute('sortType')).toBe('descending');
    const area = rowField?.getElementsByTagNameNS('*', 'pivotArea')[0];
    // `dataOnly="0"` marks a label sort, `fieldPosition` the row level.
    expect(area?.getAttribute('dataOnly')).toBe('0');
    expect(area?.getAttribute('fieldPosition')).toBe('0');
    expect(area?.getElementsByTagNameNS('*', 'reference')[0].getAttribute('field')).toBe('0');
  });

  test('restores the label sort on import', async () => {
    const restored = await restore(await convertToXLSXData(labelSortedController('desc')));
    expect(restored.getPivotTables()[0].sortBy).toEqual({ field: 0, order: 'desc', by: 'label' });
  });

  test('writes the labels in the sorted order', async () => {
    const controller = labelSortedController('asc');
    const sheetId = controller.getCurrentSheetId();
    const labels = [0, 1, 2].map(
      (offset) =>
        controller.getCell({
          sheetId,
          row: PIVOT_TARGET.row + 1 + offset,
          col: PIVOT_TARGET.col,
          rowCount: 1,
          colCount: 1,
        })?.value ?? '',
    );
    // East and West in label order instead of the appearance order (East, West would be equal
    // here, so the source order East/West also proves descending differs).
    expect(labels).toEqual(['East', 'West', '']);
  });
});

describe('pivot table calculated fields', () => {
  function calculatedController(): IController {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Calculated',
        headerRow: true,
        rowFields: [{ col: 0 }],
        colFields: [],
        // Column 4 is the virtual `Amount` column appended after the four source columns.
        valueFields: [{ col: 4, agg: 'sum' }],
        showGrandTotals: false,
        calculatedFields: [{ name: 'Amount', formula: 'Sales*Qty' }],
      },
    );
    return controller;
  }

  test('writes the formula on the calculated cache field with its records', async () => {
    const files = unzipSync(await convertToXLSXData(calculatedController()));
    const cache = expectWellFormed(xml(files['xl/pivotCache/pivotCacheDefinition1.xml']));
    const cacheFields = Array.from(cache.getElementsByTagNameNS('*', 'cacheField'));
    expect(cacheFields.map((field) => field.getAttribute('name'))).toEqual([
      'Region',
      'Product',
      'Sales',
      'Qty',
      'Amount',
    ]);
    const amount = cacheFields[4];
    expect(amount.getAttribute('formula')).toBe('Sales*Qty');
    // A calculated field is not backed by a database column.
    expect(amount.getAttribute('databaseField')).toBe('0');

    const records = expectWellFormed(xml(files['xl/pivotCache/pivotCacheRecords1.xml']));
    const rows = Array.from(records.getElementsByTagNameNS('*', 'r'));
    expect(rows).toHaveLength(3);
    // 100*1, 200*2, 50*3 — the calculated column is the last record value of each row.
    expect(
      rows.map((row) => {
        const values = Array.from(row.children);
        const last = values[values.length - 1];
        return last.getAttribute('v') ?? last.textContent;
      }),
    ).toEqual(['100', '400', '150']);
  });

  test('restores the calculated fields on import', async () => {
    const restored = await restore(await convertToXLSXData(calculatedController()));
    expect(restored.getPivotTables()[0].calculatedFields).toEqual([
      { name: 'Amount', formula: 'Sales*Qty' },
    ]);
  });

  test('recomputes after the calculated fields are updated', () => {
    const controller = calculatedController();
    const sheetId = controller.getCurrentSheetId();
    const pivot = controller.getPivotTables()[0];
    controller.updatePivotTable(pivot.id, {
      calculatedFields: [{ name: 'Total', formula: 'Sales+Qty' }],
      valueFields: [{ col: 4, agg: 'sum' }],
    });
    const updated = controller.getPivotTables()[0];
    expect(updated.calculatedFields).toEqual([{ name: 'Total', formula: 'Sales+Qty' }]);
    const cell = (row: number, col: number) =>
      controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 })?.value;
    expect(cell(0, 7)).toBe('Total');
    // East: (100+1) + (50+3) = 154, West: 200+2 = 202
    expect(cell(1, 7)).toBe(154);
    expect(cell(2, 7)).toBe(202);
  });

  test('rebuilds the pivot with the calculated value on refresh', async () => {
    const controller = calculatedController();
    const sheetId = controller.getCurrentSheetId();
    const pivot = controller.getPivotTables()[0];
    expect(pivot.calculatedFields).toEqual([{ name: 'Amount', formula: 'Sales*Qty' }]);
    const cell = (offset: number, column: number) =>
      controller.getCell({
        sheetId,
        row: PIVOT_TARGET.row + offset,
        col: PIVOT_TARGET.col + column,
        rowCount: 1,
        colCount: 1,
      })?.value;
    // East: 100*1 + 50*3 = 250, West: 200*2 = 400
    expect(cell(0, 0)).toBe('Region');
    expect(cell(0, 1)).toBe('Amount');
    expect(cell(1, 0)).toBe('East');
    expect(cell(1, 1)).toBe(250);
    expect(cell(2, 0)).toBe('West');
    expect(cell(2, 1)).toBe(400);
  });
});

describe('pivot table field grouping', () => {
  // 2024-01-15, 2024-04-02, 2025-01-01 as Excel date serials.
  const DATED = [
    ['Region', 'Date', 'Sales'],
    ['East', 45306, 10],
    ['West', 45384, 20],
    ['East', 45658, 30],
  ];

  function groupedController(): IController {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell(DATED as never, DATED.map((row) => row.map(() => ({}))) as never, {
      row: 0,
      col: 0,
      rowCount: DATED.length,
      colCount: 3,
      sheetId,
    });
    controller.createPivotTable(
      { row: 0, col: 0, rowCount: 3, colCount: 3, sheetId },
      { row: 0, col: 6, rowCount: 1, colCount: 1, sheetId },
      {
        name: 'Grouped',
        headerRow: true,
        rowFields: [{ col: 1, grouping: { type: 'date', unit: 'year' } }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: false,
      },
    );
    return controller;
  }

  test('writes the date grouping on the cache field', async () => {
    const files = unzipSync(await convertToXLSXData(groupedController()));
    const cache = expectWellFormed(xml(files['xl/pivotCache/pivotCacheDefinition1.xml']));
    const dateField = Array.from(cache.getElementsByTagNameNS('*', 'cacheField'))[1];
    const range = dateField.getElementsByTagNameNS('*', 'rangePr')[0];
    expect(range.getAttribute('groupBy')).toBe('years');
    // The numeric columns are untouched.
    const salesField = Array.from(cache.getElementsByTagNameNS('*', 'cacheField'))[2];
    expect(salesField.getElementsByTagNameNS('*', 'rangePr')).toHaveLength(0);
  });

  test('restores the grouping on import', async () => {
    const restored = await restore(await convertToXLSXData(groupedController()));
    expect(restored.getPivotTables()[0].rowFields).toEqual([
      { col: 1, grouping: { type: 'date', unit: 'year' } },
    ]);
  });

  test('writes and restores a numeric interval grouping', async () => {
    const controller = makeController(false);
    const sheetId = controller.getCurrentSheetId();
    controller.createPivotTable(
      { ...PIVOT_SOURCE, sheetId },
      { ...PIVOT_TARGET, sheetId },
      {
        name: 'Buckets',
        headerRow: true,
        rowFields: [{ col: 2, grouping: { type: 'number', size: 100 } }],
        colFields: [],
        valueFields: [{ col: 2, agg: 'sum' }],
        showGrandTotals: false,
      },
    );
    const files = unzipSync(await convertToXLSXData(controller));
    const cache = expectWellFormed(xml(files['xl/pivotCache/pivotCacheDefinition1.xml']));
    const field = Array.from(cache.getElementsByTagNameNS('*', 'cacheField'))[2];
    const range = field.getElementsByTagNameNS('*', 'rangePr')[0];
    expect(range.getAttribute('groupBy')).toBe('range');
    expect(range.getAttribute('groupInterval')).toBe('100');
    expect(range.getAttribute('startNum')).toBe('0');

    const restored = await restore(await convertToXLSXData(controller));
    expect(restored.getPivotTables()[0].rowFields).toEqual([
      { col: 2, grouping: { type: 'number', size: 100, start: 0 } },
    ]);
  });
});
