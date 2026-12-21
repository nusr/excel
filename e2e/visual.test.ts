import type { Page } from '@playwright/test';
import { clickFirstCell, decodeImageData, expect, MAIN_CANVAS, sleep, test } from './util';

test.skip(
  ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
  'Canvas pixels are compared on desktop Chromium',
);

/** Waits for fonts and the next paint, then screenshots the grid canvas as raw RGBA pixels. */
async function capture(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await sleep(200);
  return decodeImageData(await page.getByTestId(MAIN_CANVAS).screenshot({ scale: 'css' }));
}

function changedRatio(before: { data: Uint8ClampedArray }, after: { data: Uint8ClampedArray }) {
  const length = Math.min(before.data.length, after.data.length);
  let changed = 0;
  for (let index = 0; index < length; index += 4) {
    if (
      Math.abs(before.data[index] - after.data[index]) > 8 ||
      Math.abs(before.data[index + 1] - after.data[index + 1]) > 8 ||
      Math.abs(before.data[index + 2] - after.data[index + 2]) > 8
    ) {
      changed++;
    }
  }
  return changed / (length / 4);
}

test('formatting changes the rendered pixels', async ({ page }) => {
  await page.keyboard.press('Escape');
  await page.keyboard.type('Visual regression');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');

  const before = await capture(page);
  await page.getByTestId('toolbar-bold').click();
  await expect(page.getByTestId('toolbar-bold')).toHaveAttribute('aria-pressed', 'true');
  const after = await capture(page);

  expect(changedRatio(before, after)).toBeGreaterThan(0);
});

test('toggling formatting off restores the original pixels', async ({ page }) => {
  await page.keyboard.press('Escape');
  await page.keyboard.type('Visual regression');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');

  // Compare with the grid focused both times, so the selection chrome matches.
  await clickFirstCell(page);
  const before = await capture(page);
  await page.getByTestId('toolbar-bold').click();
  await expect(page.getByTestId('toolbar-bold')).toHaveAttribute('aria-pressed', 'true');
  await capture(page);
  await page.getByTestId('toolbar-bold').click();
  await expect(page.getByTestId('toolbar-bold')).toHaveAttribute('aria-pressed', 'false');
  await clickFirstCell(page);
  const restored = await capture(page);

  // Antialiasing may vary slightly between paints; layout and content may not.
  expect(changedRatio(before, restored)).toBeLessThan(0.05);
});

test('canvas matches the committed visual baseline', async ({ page }) => {
  test.skip(
    process.env.VISUAL_BASELINE !== '1',
    'Set VISUAL_BASELINE=1 to compare against the committed screenshot baseline',
  );
  await expect(page.getByTestId(MAIN_CANVAS)).toHaveScreenshot('workbook-canvas.png', {
    maxDiffPixelRatio: 0.02,
  });
});
