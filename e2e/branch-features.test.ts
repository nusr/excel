import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { MAIN_CANVAS, sleep, test, expect } from './util';

// CI WebKit uses CPU canvas rendering, so these multi-export workflows can exceed 30s there.
test.beforeEach(({ browserName }) => {
  test.slow(browserName === 'webkit', 'Slow CPU-rendered WebKit on CI');
});

type ExportedModel = {
  workbook: Record<string, { sheetId: string; sort: number }>;
  worksheets: Record<string, { value: unknown; formula?: string }>;
  tables?: Record<
    string,
    { name: string; range: { rowCount: number; colCount: number }; columns: { name: string }[] }
  >;
  customHeight: Record<string, { outlineGroups?: unknown[]; isHide?: boolean }>;
  workbookProtection?: Record<string, unknown>;
};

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

async function openContextMenu(page: Page, x = 80, y = 57) {
  await page.getByTestId(MAIN_CANVAS).click({ button: 'right', position: { x, y } });
  await expect(page.getByTestId('context-menu')).toBeVisible();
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

async function roundTripXlsx(page: Page) {
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByRole('menuitem', { name: /export/i }).hover();
  await sleep(200);
  const pending = page.waitForEvent('download');
  await page.getByTestId('menubar-export-more-xlsx').click();
  const download = await pending;
  const file = await download.path();
  if (!file) throw new Error('XLSX export did not produce a file');
  await fillCell(page, 'D1', 'changed after export');
  await selectRange(page, 'D1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('changed after export');
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-import-input').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await readFile(file),
  });
  await page.keyboard.press('Escape');
}

function cell(model: ExportedModel, row: number, col: number) {
  return model.worksheets[`${lastSheetId(model)}_${row}_${col}`];
}

function lastSheetId(model: ExportedModel) {
  const sheet = Object.values(model.workbook).sort((a, b) => b.sort - a.sort)[0];
  if (!sheet) throw new Error('Exported workbook has no sheets');
  return sheet.sheetId;
}

test('flash fill infers a pattern from examples and preserves them', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await fillCell(page, 'A1', 'Ada Lovelace');
  await fillCell(page, 'B1', 'Lovelace, Ada');
  await fillCell(page, 'A2', 'Grace Hopper');
  await fillCell(page, 'B2', 'Hopper, Grace');
  await fillCell(page, 'A3', 'Linus Torvalds');
  await selectRange(page, 'B1:B3');
  await openContextMenu(page, 160);
  await page.getByTestId('context-menu-flash-fill').click();

  await selectRange(page, 'B3');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Torvalds, Linus');
  const model = await exportModel(page);
  expect(cell(model, 0, 1)?.value).toBe('Lovelace, Ada');
  expect(cell(model, 1, 1)?.value).toBe('Hopper, Grace');
});

test('array formulas report blocked spills and recover when the blocker is removed', async ({
  page,
}) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await fillCell(page, 'B1', 'blocked');
  await fillCell(page, 'A1', '={1,2}');

  await expect.poll(async () => cell(await exportModel(page), 0, 0)?.value).toBe('#SPILL!');
  await selectRange(page, 'B1');
  await page.keyboard.press('Backspace');
  await expect.poll(async () => cell(await exportModel(page), 0, 1)?.value).toBe(2);
  await selectRange(page, 'B1');
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await expect.poll(async () => cell(await exportModel(page), 0, 1)?.value).toBe(2);
});

test('a table evaluates structured references and expands after an adjacent write', async ({
  page,
}) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await fillCell(page, 'A1', 'Product');
  await fillCell(page, 'B1', 'Amount');
  await fillCell(page, 'A2', 'Book');
  await fillCell(page, 'B2', '10');
  await selectRange(page, 'A1:B2');
  await openContextMenu(page);
  await page.getByTestId('context-menu-format-as-table').click();

  let model = await exportModel(page);
  const table = Object.values(model.tables ?? {})[0];
  expect(table).toMatchObject({
    range: { rowCount: 2, colCount: 2 },
    columns: [{ name: 'Product' }, { name: 'Amount' }],
  });
  await fillCell(page, 'A3', 'Pen');
  await fillCell(page, 'B3', '5');
  await fillCell(page, 'D1', `=SUM(${table.name}[Amount])`);
  await expect
    .poll(async () => {
      model = await exportModel(page);
      return cell(model, 0, 3)?.value;
    })
    .toBe(15);
  expect(Object.values(model.tables ?? {})[0].range.rowCount).toBe(3);
  await roundTripXlsx(page);
  await expect
    .poll(async () => {
      model = await exportModel(page);
      return cell(model, 0, 3)?.formula;
    })
    .toBe(`=SUM(${table.name}[Amount])`);
  expect(Object.values(model.tables ?? {})[0]?.range.rowCount).toBe(3);
  await expect.poll(async () => cell(await exportModel(page), 0, 3)?.value).toBe(15);
});

test('workbook protection blocks sheet creation until the correct password is entered', async ({
  page,
}) => {
  const sheetCount = () => page.getByTestId('sheet-bar-list').locator(':scope > *').count();
  const before = await sheetCount();
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-workbook-protection').click();
  await page.getByTestId('workbook-protect-password').fill('secret');
  await page.getByTestId('dialog-confirm-button').click();
  await page.getByTestId('sheet-bar-add-sheet').click();
  await expect.poll(sheetCount).toBe(before);

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-workbook-protection').click();
  await page.getByTestId('workbook-protect-password').fill('wrong');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('workbook-protect-password')).toBeVisible();
  await expect(page.getByTestId('workbook-protect-password')).toBeEnabled();
  await page.getByTestId('workbook-protect-password').fill('secret');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('workbook-protect-password')).toBeHidden();
  await page.getByTestId('sheet-bar-add-sheet').click();
  await expect.poll(sheetCount).toBe(before + 1);
});

test('workbook window protection blocks freezing panes until unprotected', async ({ page }) => {
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-workbook-protection').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Structure', { exact: true }).click();
  await dialog.getByText('Windows', { exact: true }).click();
  await page.getByTestId('dialog-confirm-button').click();

  // Freeze at a cell that produces non-zero freeze row/col (A1 would cancel freezing).
  await openContextMenu(page, 200, 110);
  await page.getByTestId('context-menu-freeze').click();
  await openContextMenu(page, 200, 110);
  await expect(page.getByTestId('context-menu-freeze')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-workbook-protection').click();
  await page.getByTestId('dialog-confirm-button').click();
  await expect.poll(async () => (await exportModel(page)).workbookProtection).toBeUndefined();

  await openContextMenu(page, 200, 110);
  await page.getByTestId('context-menu-freeze').click();
  await openContextMenu(page, 200, 110);
  await expect(page.getByTestId('context-menu-unfreeze')).toBeVisible();
});

test('page setup validates ranges and retains settings when reopened', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-page-setup').click();
  await page.getByLabel('Print area', { exact: true }).fill('A1:B4');
  await page.getByLabel('Repeat rows', { exact: true }).fill('3:1');
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByRole('alert')).toContainText('Enter valid page settings');
  await page.getByLabel('Repeat rows', { exact: true }).fill('1:2');
  await page.getByLabel('Odd-page header', { exact: true }).fill('Quarterly report');
  await page.getByTestId('dialog-confirm-button').click();

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByTestId('menubar-page-setup').click();
  await expect(page.getByLabel('Print area', { exact: true })).toHaveValue('A1:B4');
  await expect(page.getByLabel('Repeat rows', { exact: true })).toHaveValue('1:2');
  await expect(page.getByLabel('Odd-page header', { exact: true })).toHaveValue('Quarterly report');
  await page.getByTestId('dialog-cancel-button').click();
});

test('row outline groups can be collapsed, expanded and removed', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await selectRange(page, 'A1:A3');
  await openContextMenu(page, 40, 57);
  await page.getByTestId('context-menu-group-rows').click();
  let model = await exportModel(page);
  const key = `${lastSheetId(model)}_1`;
  expect(model.customHeight[key]?.outlineGroups).toHaveLength(1);

  await page.getByTestId(MAIN_CANVAS).click({ position: { x: 6, y: 57 } });
  model = await exportModel(page);
  expect(model.customHeight[key]?.isHide).toBe(true);
  await page.getByTestId(MAIN_CANVAS).click({ position: { x: 6, y: 57 } });
  model = await exportModel(page);
  expect(model.customHeight[key]?.isHide).toBe(false);
  await selectRange(page, 'A1:A3');
  await openContextMenu(page, 40, 57);
  await page.getByTestId('context-menu-ungroup-rows').click();
  model = await exportModel(page);
  expect(model.customHeight[key]?.outlineGroups ?? []).toHaveLength(0);
});
