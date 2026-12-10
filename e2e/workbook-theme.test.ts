import { expect, MAIN_CANVAS, test, decodeImageData } from './util';

test('workbook themes update themed cell styles', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.getByTestId('formula-bar-name-input').fill('A1');
  await page.getByTestId('formula-bar-name-input').press('Enter');
  await page.keyboard.type('Report');
  await page.keyboard.press('Enter');
  await page.getByTestId('formula-bar-name-input').fill('A1');
  await page.getByTestId('formula-bar-name-input').press('Enter');
  await page.getByTestId('toolbar-cell-styles-trigger').click();
  await page.getByRole('menuitem', { name: 'Accent', exact: true }).click();
  await expect(page.getByTestId('toolbar-bold')).toHaveAttribute('aria-pressed', 'true');

  const cellColor = async () => {
    const image = await decodeImageData(
      await page.getByTestId(MAIN_CANVAS).screenshot({ scale: 'css' }),
    );
    const offset = (56 * image.width + 120) * 4;
    return Array.from(image.data.subarray(offset, offset + 3));
  };
  await expect.poll(cellColor).toEqual([68, 114, 196]);
  await page.getByTestId('toolbar-workbook-theme-trigger').click();
  await page.getByRole('menuitem', { name: 'Ocean', exact: true }).click();
  await expect.poll(cellColor).toEqual([15, 107, 120]);
  await page.getByTestId(MAIN_CANVAS).dblclick({ position: { x: 80, y: 57 } });
  await expect(page.getByTestId('formula-editor')).toHaveCSS(
    'background-color',
    'rgb(15, 107, 120)',
  );
  await expect(page.getByTestId('formula-editor')).toHaveCSS('font-weight', '700');
});
