import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { sleep, test, expect } from './util';

// Exporting the model through the JSON menu is slow under CPU-rendered WebKit.
test.beforeEach(({ browserName }) => {
  test.slow(browserName === 'webkit', 'Slow CPU-rendered WebKit on CI');
});

type ExportedModel = {
  workbook: Record<string, { sheetId: string; sort: number }>;
  worksheets: Record<string, { value: unknown }>;
};

const SALES = [
  ['Region', 'Month', 'Amount'],
  ['East', 'Jan', '10'],
  ['West', 'Jan', '20'],
  ['East', 'Feb', '30'],
  ['West', 'Feb', '40'],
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

async function fillSales(page: Page) {
  await addSheet(page);
  for (let row = 0; row < SALES.length; row++) {
    for (let col = 0; col < SALES[row].length; col++) {
      await fillCell(page, `${String.fromCharCode(65 + col)}${row + 1}`, SALES[row][col]);
    }
  }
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

/** Reads a rectangle of cell values in row-major order. */
async function readGrid(
  page: Page,
  rowCount: number,
  colCount: number,
  startRow = 0,
  startCol = 0,
) {
  const model = await exportModel(page);
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from(
      { length: colCount },
      (_, col) => cell(model, startRow + row, startCol + col)?.value ?? '',
    ),
  );
}

test('SEQUENCE spills into neighbouring cells and A1# addresses the whole range', async ({
  page,
}) => {
  await addSheet(page);
  await fillCell(page, 'A1', '=SEQUENCE(3,2)');

  await expect
    .poll(() => readGrid(page, 3, 2), { intervals: [500, 1000, 2000] })
    .toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);

  await fillCell(page, 'D1', '=SUM(A1#)');
  await expect.poll(async () => cell(await exportModel(page), 0, 3)?.value).toBe(21);
});

test('DROP removing every row reports #CALC!', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', '=SEQUENCE(2,1)');
  await fillCell(page, 'C1', '=DROP(A1#,2)');
  await expect.poll(async () => cell(await exportModel(page), 0, 2)?.value).toBe('#CALC!');
});

test('LAMBDA helpers map over an array and reduce it', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', '=MAP(SEQUENCE(3),LAMBDA(v,v*2))');
  await fillCell(page, 'C1', '=REDUCE(0,SEQUENCE(3),LAMBDA(a,v,a+v))');

  const model = await exportModel(page);
  expect([cell(model, 0, 0)?.value, cell(model, 1, 0)?.value, cell(model, 2, 0)?.value]).toEqual([
    2, 4, 6,
  ]);
  expect(cell(model, 0, 2)?.value).toBe(6);
});

test('GROUPBY aggregates rows, detects headers and appends the grand total', async ({ page }) => {
  await fillSales(page);
  await fillCell(page, 'E1', '=GROUPBY(A1:A5,C1:C5,SUM)');

  await expect
    .poll(() => readGrid(page, 4, 2, 0, 4), { intervals: [500, 1000, 2000] })
    .toEqual([
      ['Region', 'Amount'],
      ['East', 40],
      ['West', 60],
      ['Total', 100],
    ]);
});

test('GROUPBY lays out a HSTACK aggregate vector column by column', async ({ page }) => {
  await fillSales(page);
  await fillCell(page, 'E1', '=GROUPBY(A1:A5,C1:C5,HSTACK(SUM,COUNT),3)');

  await expect
    .poll(() => readGrid(page, 5, 3, 0, 4), { intervals: [500, 1000, 2000] })
    .toEqual([
      ['Region', 'Amount', 'Amount'],
      ['', 'SUM', 'COUNT'],
      ['East', 40, 2],
      ['West', 60, 2],
      ['Total', 100, 4],
    ]);
});

test('PIVOTBY cross-tabulates row and column fields with totals', async ({ page }) => {
  await fillSales(page);
  await fillCell(page, 'E1', '=PIVOTBY(A2:A5,B2:B5,C2:C5,SUM)');

  await expect
    .poll(() => readGrid(page, 4, 4, 0, 4), { intervals: [500, 1000, 2000] })
    .toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10, 30, 40],
      ['West', 20, 40, 60],
      ['Total', 30, 70, 100],
    ]);
});

test('PIVOTBY relative_to hands the grand total to PERCENTOF', async ({ page }) => {
  await fillSales(page);
  await fillCell(page, 'E1', '=PIVOTBY(A2:A5,B2:B5,C2:C5,PERCENTOF,0,1,0,1,0,,2)');

  await expect
    .poll(() => readGrid(page, 4, 4, 0, 4), { intervals: [500, 1000, 2000] })
    .toEqual([
      ['Row Labels', 'Jan', 'Feb', 'Total'],
      ['East', 10 / 100, 30 / 100, 40 / 100],
      ['West', 20 / 100, 40 / 100, 60 / 100],
      ['Total', 30 / 100, 70 / 100, 1],
    ]);
});
