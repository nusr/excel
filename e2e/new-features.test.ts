import { MAIN_CANVAS, test, expect } from './util';
import type { Page } from '@playwright/test';

async function addSheet(page: Page) {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await expect(page.getByTestId('sheet-bar-active-item')).toBeVisible();
}

async function selectRange(page: Page, reference: string) {
  const nameInput = page.getByTestId('formula-bar-name-input');
  await nameInput.fill(reference);
  await nameInput.press('Enter');
}

async function fillCell(page: Page, reference: string, value: string) {
  await selectRange(page, reference);
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

async function importCsv(page: Page, name: string, contents: string) {
  await page.getByTestId('menubar-import-input').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(contents),
  });
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText(
    contents.split(/\r?\n/, 1)[0].split(',', 1)[0],
  );
}

async function openContextMenu(page: Page) {
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 90, y: 57 },
  });
  await expect(page.getByTestId('context-menu')).toBeVisible();
}

test('formula autocomplete inserts a function and shows its signature', async ({ page }) => {
  await addSheet(page);
  await page.getByTestId('formula-editor-trigger').click();
  await page.keyboard.type('=su');

  await expect(page.getByTestId('formula-suggest')).toBeVisible();
  const sum = page.getByTestId('formula-suggest-item').filter({ hasText: /^SUM$/ });
  await expect(sum).toBeVisible();
  await sum.click();
  await expect(page.getByTestId('formula-editor')).toHaveValue('=SUM(');
  await expect(page.getByTestId('formula-suggest-hint')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('find and replace updates all matching cells on the sheet', async ({ page }) => {
  await importCsv(page, 'find-replace.csv', 'e2e-find-target\ne2e-find-target\nleave-this-value');

  await page.getByTestId('toolbar-find-replace').click();
  await page.getByTestId('find-input').fill('e2e-find-target');
  await page.getByTestId('replace-input').fill('e2e-replaced');
  await page.getByTestId('replace-all').click();
  await page.getByTestId('find-replace-close').click();

  await selectRange(page, 'A1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('e2e-replaced');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('e2e-replaced');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('leave-this-value');
});

test('remove duplicates keeps one row and shifts following rows up', async ({ page }) => {
  await importCsv(page, 'remove-duplicates.csv', 'Name,Score\nAlpha,10\nAlpha,10\nBeta,20');
  await selectRange(page, 'A1:B4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-remove-duplicates').click();

  await expect(page.getByTestId('remove-duplicates-dialog')).toBeVisible();
  await page.getByTestId('dialog-confirm-button').click();

  await selectRange(page, 'A1');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Beta');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('20');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('');
});

test('fill series populates a selected range from its starting value', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', '2');
  await selectRange(page, 'A1:A4');
  await openContextMenu(page);
  await page.getByTestId('context-menu-series').click();

  await expect(page.getByTestId('series-dialog')).toBeVisible();
  await page.getByTestId('dialog-confirm-button').click();

  await selectRange(page, 'A4');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('5');
});

test('inserts a sparkline from a selected source range', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', '1');
  await fillCell(page, 'A2', '3');
  await fillCell(page, 'A3', '2');
  await selectRange(page, 'B1');
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 165, y: 57 },
  });
  await page.getByTestId('context-menu-sparkline').click();

  await expect(page.getByTestId('sparkline-dialog')).toBeVisible();
  await page.getByTestId('sparkline-source').fill('A1:A3');
  await page.getByTestId('dialog-confirm-button').click();

  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 165, y: 57 },
  });
  await expect(page.getByTestId('context-menu-remove-sparkline')).toBeVisible();
});

test('creates a top-N conditional-format rule', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', '1');
  await fillCell(page, 'A2', '5');
  await fillCell(page, 'A3', '3');
  await selectRange(page, 'A1:A3');
  await openContextMenu(page);
  await page.getByTestId('context-menu-conditional-format').click();

  await expect(page.getByTestId('conditional-format-dialog')).toBeVisible();
  await page.getByTestId('conditional-format-kind').getByRole('button').click();
  await page.getByRole('option', { name: 'Top/bottom values', exact: true }).click();
  await page.getByTestId('conditional-format-rank').fill('1');
  await page.getByTestId('dialog-confirm-button').click();

  await selectRange(page, 'A1:A3');
  await openContextMenu(page);
  await page.getByTestId('context-menu-conditional-format').click();
  await expect(page.getByTestId('conditional-format-rules')).toContainText('Top/bottom values');
});

test('splits the sheet at the active cell and can remove the split', async ({ page }) => {
  await addSheet(page);
  await selectRange(page, 'B2');
  const canvas = page.getByTestId(MAIN_CANVAS);
  const splitPoint = { x: 165, y: 79 };
  await canvas.click({ button: 'right', position: splitPoint });
  await page.getByTestId('context-menu-split').click();

  await canvas.click({ button: 'right', position: splitPoint });
  await expect(page.getByTestId('context-menu-unsplit')).toBeVisible();
  await page.getByTestId('context-menu-unsplit').click();
});

test('text to columns splits a cell using the configured delimiter', async ({ page }) => {
  await addSheet(page);
  await fillCell(page, 'A1', 'Ada,Lovelace');
  await selectRange(page, 'A1');
  await openContextMenu(page);
  await page.getByTestId('context-menu-text-to-columns').click();

  await expect(page.getByTestId('text-to-columns-dialog')).toBeVisible();
  await page.getByTestId('dialog-confirm-button').click();

  await selectRange(page, 'A1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Ada');
  await selectRange(page, 'B1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Lovelace');
});

test('list validation rejects values outside its allowed list', async ({ page }) => {
  await addSheet(page);
  await selectRange(page, 'A1');
  await openContextMenu(page);
  await page.getByTestId('context-menu-validation').click();

  await expect(page.getByTestId('validation-dialog')).toBeVisible();
  await page.getByTestId('validation-kind').getByRole('button').click();
  await page.getByRole('option', { name: 'List', exact: true }).click();
  await page.getByTestId('validation-value1').fill('Red,Blue');
  await page.getByTestId('dialog-confirm-button').click();

  await selectRange(page, 'A1');
  await page.keyboard.type('Green');
  await page.keyboard.press('Enter');
  await expect(page.getByText('"Green" is not in the allowed list')).toBeVisible();
  await selectRange(page, 'A1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('');
});
