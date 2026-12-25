import { MAIN_CANVAS, test, expect, decodeImageData } from './util';

test.skip(
  ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
  'Pixel-based formula reference outlines are checked on desktop Chromium',
);

test('formula reference outlines follow the active argument and disappear on cancel', async ({
  page,
}) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.getByTestId('formula-editor-trigger').click();
  const editor = page.getByTestId('formula-editor');
  await editor.fill('=SUM(B8,C9)');
  await editor.press('ArrowLeft');

  const colors = async () => {
    const image = await decodeImageData(await page.getByTestId(MAIN_CANVAS).screenshot());
    let red = 0;
    let blue = 0;
    for (let i = 0; i < image.data.length; i += 4) {
      const [r, g, b] = image.data.subarray(i, i + 3);
      if (r > g + 30 && r > b + 30) red += r - g;
      if (b > r + 30 && b > g + 10) blue += b - r;
    }
    return { red, blue };
  };
  await expect
    .poll(async () => {
      const { red, blue } = await colors();
      return red > 0 && blue > red;
    })
    .toBe(true);

  for (let i = 0; i < 4; i++) await editor.press('ArrowLeft');
  await expect(editor).toHaveJSProperty('selectionStart', 6);
  await expect
    .poll(async () => {
      const { red, blue } = await colors();
      return blue > 0 && red > blue;
    })
    .toBe(true);

  await editor.press('Escape');
  if (await editor.isVisible()) await editor.press('Escape');
  await expect.poll(colors).toEqual({ red: 0, blue: 0 });
});
