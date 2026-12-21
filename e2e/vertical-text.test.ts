import { readFile } from 'node:fs/promises';
import { sleep, test, expect } from './util';

test('vertical text can be selected and saved in the workbook', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.keyboard.press('Escape');
  await page.keyboard.type('Stacked');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');

  const rotation = page.getByTestId('toolbar-text-rotation');
  await rotation.getByRole('button').click();
  await page.getByRole('option', { name: 'Vertical Text', exact: true }).click();
  await expect(rotation).toContainText('Vertical Text');

  await page.getByTestId('menubar-excel-trigger').click();
  await page.getByRole('menuitem', { name: /export/i }).hover();
  await sleep(200);
  const pending = page.waitForEvent('download');
  await page.getByTestId('menubar-export-json').click();
  const file = await (await pending).path();
  if (!file) throw new Error('JSON download did not produce a file');
  const workbook = JSON.parse(await readFile(file, 'utf8'));
  expect(Object.values(workbook.worksheets)).toContainEqual(
    expect.objectContaining({ value: 'Stacked', textRotation: 255 }),
  );
});
