import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { MAIN_CANVAS, activateRibbonTab, sleep, test, expect } from './util';

// Exporting and importing the pivot package goes through Excelize WASM, which is slow on CI WebKit.
test.beforeEach(({ browserName }) => {
  test.slow(browserName === 'webkit', 'Slow CPU-rendered WebKit on CI');
});

type ExportedModel = {
  workbook: Record<string, { sheetId: string; sort: number }>;
  pivotTables?: Record<
    string,
    {
      source: { row: number; col: number; rowCount: number; colCount: number };
      target: { row: number; col: number };
      rowFields: Array<{ col: number }>;
      colFields: Array<{ col: number }>;
      valueFields: Array<{ col: number; agg: string }>;
      showGrandTotals?: boolean;
      calculatedFields?: Array<{ name: string; formula: string }>;
    }
  >;
  worksheets: Record<string, { value: unknown }>;
};

const DATA = [
  ['Region', 'Product', 'Sales'],
  ['East', 'A', '10'],
  ['West', 'B', '20'],
  ['East', 'A', '5'],
];

async function addSheet(page: Page) {
  await page.getByTestId('sheet-bar-add-sheet').click();
}

async function selectRange(page: Page, reference: string) {
  const input = page.getByTestId('formula-bar-name-input');
  await input.fill(reference);
  await input.press('Enter');
}

async function fillCell(page: Page, reference: string, value: string) {
  await selectRange(page, reference);
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

async function fillData(page: Page) {
  await addSheet(page);
  for (let row = 0; row < DATA.length; row++) {
    for (let col = 0; col < DATA[row].length; col++) {
      await fillCell(page, `${String.fromCharCode(65 + col)}${row + 1}`, DATA[row][col]);
    }
  }
}

async function openContextMenu(page: Page, x = 80, y = 57) {
  await page.getByTestId(MAIN_CANVAS).click({ button: 'right', position: { x, y } });
  await expect(page.getByTestId('context-menu')).toBeVisible();
}

async function checkBox(page: Page, testId: string, index = 0) {
  await page.getByTestId(testId).nth(index).click();
}

async function exportModel(page: Page): Promise<ExportedModel> {
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByRole('menuitem', { name: /export/i }).hover();
  await sleep(200);
  const pending = page.waitForEvent('download');
  await page.getByTestId('menubar-export-json').click();
  const file = await (await pending).path();
  if (!file) throw new Error('JSON export did not produce a file');
  return JSON.parse(await readFile(file, 'utf8')) as ExportedModel;
}

function activeSheetId(model: ExportedModel) {
  const sheet = Object.values(model.workbook).sort((a, b) => b.sort - a.sort)[0];
  if (!sheet) throw new Error('Exported workbook has no sheets');
  return sheet.sheetId;
}

function cell(model: ExportedModel, row: number, col: number) {
  return model.worksheets[`${activeSheetId(model)}_${row}_${col}`];
}

test('creates a pivot table from the Insert tab and writes the summary', async ({ page }) => {
  await fillData(page);
  await selectRange(page, 'A1:C4');
  await activateRibbonTab(page, 'insert');
  await page.getByTestId('toolbar-pivot-table').click();

  await expect(page.getByTestId('pivot-table-dialog')).toBeVisible();
  await expect(page.getByTestId('pivot-source')).toHaveValue(/A1:C4/);
  await checkBox(page, 'pivot-row-field', 0);
  await checkBox(page, 'pivot-value-field', 2);
  await page.getByTestId('pivot-target').fill('F1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('pivot-table-dialog')).toBeHidden();

  // F1:G3 is the header row plus one row per region, summed by Sales.
  await expect
    .poll(async () => {
      const model = await exportModel(page);
      return [cell(model, 0, 5)?.value, cell(model, 0, 6)?.value, cell(model, 1, 5)?.value];
    })
    .toEqual(['Region', 'Sales', 'East']);
  const model = await exportModel(page);
  expect(cell(model, 1, 6)?.value).toBe(15);
  expect(cell(model, 2, 5)?.value).toBe('West');
  expect(cell(model, 2, 6)?.value).toBe(20);

  const tables = Object.values(model.pivotTables ?? {});
  expect(tables).toHaveLength(1);
  expect(tables[0]).toMatchObject({
    source: { row: 0, col: 0, rowCount: 4, colCount: 3 },
    target: { row: 0, col: 5 },
    rowFields: [{ col: 0 }],
    colFields: [],
    valueFields: [{ col: 2, agg: 'sum' }],
  });
});

test('creates a pivot table from the cell context menu with grand totals', async ({ page }) => {
  await fillData(page);
  await selectRange(page, 'A1:C4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-pivot-table').click();

  await expect(page.getByTestId('pivot-table-dialog')).toBeVisible();
  await checkBox(page, 'pivot-row-field', 0);
  await checkBox(page, 'pivot-value-field', 2);
  await checkBox(page, 'pivot-grand-totals');
  await page.getByTestId('pivot-target').fill('F1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('pivot-table-dialog')).toBeHidden();

  await expect
    .poll(async () => {
      const model = await exportModel(page);
      return [cell(model, 3, 5)?.value, cell(model, 3, 6)?.value];
    })
    .toEqual(['Grand Total', 35]);
  const tables = Object.values((await exportModel(page)).pivotTables ?? {});
  expect(tables[0]?.showGrandTotals).toBe(true);
});

test('groups a pivot row field into numeric buckets', async ({ page }) => {
  await fillData(page);
  await selectRange(page, 'A1:C4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-pivot-table').click();

  await expect(page.getByTestId('pivot-table-dialog')).toBeVisible();
  await checkBox(page, 'pivot-row-field', 2);
  await page.getByTestId('pivot-grouping-2').getByRole('button').click();
  await page.getByRole('option', { name: 'Number range', exact: true }).click();
  await page.getByTestId('pivot-grouping-interval').fill('10');
  await checkBox(page, 'pivot-value-field', 2);
  await page.getByTestId('pivot-target').fill('F1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('pivot-table-dialog')).toBeHidden();

  // Sales 5, 10 and 20 fall into 0-9, 10-19 and 20-29.
  await expect
    .poll(async () => {
      const model = await exportModel(page);
      return [cell(model, 1, 5)?.value, cell(model, 2, 5)?.value, cell(model, 3, 5)?.value];
    })
    .toEqual(['0-9', '10-19', '20-29']);
  const model = await exportModel(page);
  expect(cell(model, 1, 6)?.value).toBe(5);
  expect(cell(model, 2, 6)?.value).toBe(10);
  expect(cell(model, 3, 6)?.value).toBe(20);

  const tables = Object.values(model.pivotTables ?? {});
  expect(tables[0]?.rowFields).toEqual([{ col: 2, grouping: { type: 'number', size: 10 } }]);
});

test('adds a calculated field and aggregates it', async ({ page }) => {
  await fillData(page);
  await selectRange(page, 'A1:C4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-pivot-table').click();

  await expect(page.getByTestId('pivot-table-dialog')).toBeVisible();
  await page.getByTestId('pivot-calculated-add').click();
  await page.getByTestId('pivot-calculated-name').fill('Double');
  await page.getByTestId('pivot-calculated-formula').fill('Sales*2');
  await checkBox(page, 'pivot-row-field', 0);
  await checkBox(page, 'pivot-value-field', 3);
  await page.getByTestId('pivot-target').fill('F1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('pivot-table-dialog')).toBeHidden();

  await expect
    .poll(async () => {
      const model = await exportModel(page);
      return [cell(model, 0, 6)?.value, cell(model, 1, 6)?.value, cell(model, 2, 6)?.value];
    })
    .toEqual(['Double', 30, 40]);

  const tables = Object.values((await exportModel(page)).pivotTables ?? {});
  expect(tables[0]?.calculatedFields).toEqual([{ name: 'Double', formula: 'Sales*2' }]);
});

test('round-trips a pivot table through XLSX export and import', async ({ page }) => {
  await fillData(page);
  await selectRange(page, 'A1:C4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-pivot-table').click();
  await checkBox(page, 'pivot-row-field', 0);
  await checkBox(page, 'pivot-value-field', 2);
  await page.getByTestId('pivot-target').fill('F1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('pivot-table-dialog')).toBeHidden();
  await expect.poll(async () => cell(await exportModel(page), 1, 6)?.value).toBe(15);

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByRole('menuitem', { name: /export/i }).hover();
  await sleep(200);
  const pending = page.waitForEvent('download');
  await page.getByTestId('menubar-export-more-xlsx').click();
  const download = await pending;
  const file = await download.path();
  if (!file) throw new Error('XLSX export did not produce a file');

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-import-input').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await readFile(file),
  });
  await page.keyboard.press('Escape');

  await expect.poll(async () => cell(await exportModel(page), 1, 6)?.value).toBe(15);
  const tables = Object.values((await exportModel(page)).pivotTables ?? {});
  expect(tables).toHaveLength(1);
  expect(tables[0]).toMatchObject({
    rowFields: [{ col: 0 }],
    valueFields: [{ col: 2, agg: 'sum' }],
  });
});
