import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { activateRibbonTab, sleep, test, expect } from './util';

// Exporting and importing drawings goes through Excelize WASM, which is slow on CI WebKit.
test.beforeEach(({ browserName }) => {
  test.slow(browserName === 'webkit', 'Slow CPU-rendered WebKit on CI');
});

type ExportedModel = {
  drawings?: Record<
    string,
    {
      type: string;
      shapeType?: string;
      shapeText?: string;
      shapeTextRuns?: Array<{ text: string }>;
    }
  >;
};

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

async function insertEllipse(page: Page) {
  await activateRibbonTab(page, 'insert');
  await page.getByTestId('toolbar-shape').click();
  await page.getByTestId('toolbar-shape-ellipse').click();
  await expect(page.getByTestId('float-element-shape')).toBeVisible();
}

async function openShapeSettings(page: Page) {
  await page.getByTestId('float-element').click({ button: 'right' });
  await expect(page.getByTestId('float-element-context-menu')).toBeVisible();
  await page.getByTestId('float-element-context-menu-shape-settings').click();
  await expect(page.getByTestId('dialog-shape-add-run')).toBeVisible();
}

test('inserts a shape, edits its text and splits it into colored runs', async ({ page }) => {
  await insertEllipse(page);
  await expect(page.getByTestId('float-element-shape')).toHaveAttribute(
    'data-shape-type',
    'ellipse',
  );

  await openShapeSettings(page);
  await page.getByTestId('dialog-shape-text').locator('input').fill('Revenue');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('float-element-shape-text')).toHaveText('Revenue');

  // Adding a second run turns the single text box into per-run fields.
  await openShapeSettings(page);
  await page.getByTestId('dialog-shape-add-run').click();
  await page.getByTestId('dialog-shape-run-text-0').locator('input').fill('North ');
  await page.getByTestId('dialog-shape-run-text-1').locator('input').fill('42');
  await page.getByTestId('dialog-confirm-button').click();

  await expect(page.getByTestId('float-element-shape-text')).toHaveText('North 42');
  await expect(page.getByTestId('float-element-shape-text').locator('span')).toHaveCount(2);

  const drawings = Object.values((await exportModel(page)).drawings ?? {});
  expect(drawings).toHaveLength(1);
  expect(drawings[0]).toMatchObject({
    type: 'shape',
    shapeType: 'ellipse',
    shapeText: 'North 42',
    shapeTextRuns: [{ text: 'North ' }, { text: '42' }],
  });
});

test('round-trips a shape with rich text through XLSX export and import', async ({ page }) => {
  await insertEllipse(page);
  await openShapeSettings(page);
  await page.getByTestId('dialog-shape-text').locator('input').fill('Round trip');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('float-element-shape-text')).toHaveText('Round trip');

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

  await expect(page.getByTestId('float-element-shape')).toHaveAttribute(
    'data-shape-type',
    'ellipse',
  );
  await expect(page.getByTestId('float-element-shape-text')).toHaveText('Round trip');
  const drawings = Object.values((await exportModel(page)).drawings ?? {});
  expect(drawings[0]).toMatchObject({
    type: 'shape',
    shapeType: 'ellipse',
    shapeText: 'Round trip',
  });
});
