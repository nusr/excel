import { sleep, MAIN_CANVAS, test, expect, activateRibbonTab } from './util';

test('context menu supports keyboard opening and Escape dismissal', async ({
  page,
  browserName,
}) => {
  const canvas = page.getByTestId(MAIN_CANVAS);
  await canvas.focus();
  await page.keyboard.press(browserName === 'webkit' ? 'Shift+F10' : 'ContextMenu');
  const contextMenu = page.getByTestId('context-menu');
  await expect(contextMenu).toBeVisible();
  await expect(contextMenu).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('context-menu')).not.toBeVisible();
  await expect(canvas).toBeFocused();
});

test('canvas dialog stays open until confirmed or cancelled', async ({ page }) => {
  const canvas = page.getByTestId(MAIN_CANVAS);
  for (const action of ['cancel', 'confirm']) {
    await canvas.click({ button: 'right', position: { x: 90, y: 57 } });
    await page.getByTestId('context-menu-hyperlink').click();
    const input = page.getByTestId('context-menu-meta-input');
    await expect(input).toBeVisible();
    await input.fill('https://example.com');
    await page.getByTestId(`dialog-${action}-button`).click();
    await expect(input).not.toBeVisible();
    await expect(page.getByTestId('context-menu')).not.toBeVisible();
  }
});

test('right clicking an inactive sheet targets it and opens its color picker', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.getByRole('button', { name: 'Sheet1' }).click({ button: 'right' });
  await expect(page.getByTestId('sheet-bar-active-item')).toHaveText('Sheet1');
  await page.getByTestId('sheet-bar-context-menu-tab-color-trigger').click();
  await expect(page.getByLabel('red', { exact: true })).toBeVisible();
  await page.getByLabel('red', { exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('red', { exact: true })).not.toBeVisible();
  await expect(
    page
      .getByTestId('sheet-bar-context-menu')
      .locator('[role="menuitem"][data-testid="sheet-bar-context-menu-tab-color"]'),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sheet-bar-context-menu')).not.toBeVisible();
  await page.getByRole('button', { name: 'Sheet1' }).click({ button: 'right' });
  await page.getByTestId('sheet-bar-context-menu-tab-color-trigger').click();
  await page.getByLabel('red', { exact: true }).fill('255');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('sheet-bar-context-menu')).not.toBeVisible();
  await expect(page.getByTestId('sheet-bar-tab-color-item')).toBeVisible();
});

test('sheet context menu can hide and unhide a sheet', async ({ page }) => {
  await page.getByTestId('sheet-bar-add-sheet').click();
  await page.getByRole('button', { name: 'Sheet1' }).click({ button: 'right' });
  await page.getByTestId('sheet-bar-context-menu-hide').click();
  await expect(page.getByRole('button', { name: 'Sheet1' })).not.toBeVisible();
  await page.getByRole('button', { name: 'Sheet2' }).click({ button: 'right' });
  await page.getByTestId('sheet-bar-context-menu-unhide').click();
  await expect(page.getByTestId('sheet-bar-context-menu-unhide-dialog-select')).toBeVisible();
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByRole('button', { name: 'Sheet1' })).toBeVisible();
});

test('sheet context menu supports renaming and protection dialogs', async ({ page }) => {
  await page.getByRole('button', { name: 'Sheet1' }).click({ button: 'right' });
  await page.getByTestId('sheet-bar-context-menu-rename').click();
  await expect(page.getByTestId('sheet-bar-context-menu')).not.toBeVisible();
  const rename = page.getByRole('textbox', { name: 'Rename sheet' });
  await rename.fill('Renamed');
  await rename.press('Enter');
  await page.getByRole('button', { name: 'Renamed' }).click({ button: 'right' });
  await page.getByTestId('sheet-bar-context-menu-protect').click();
  await expect(page.getByTestId('sheet-bar-context-menu')).not.toBeVisible();
  await expect(page.getByTestId('sheet-protect-password')).toBeVisible();
  await page.getByTestId('dialog-confirm-button').click();
  await expect(page.getByTestId('sheet-protect-password')).not.toBeVisible();
  await page.getByRole('button', { name: 'Renamed' }).click({ button: 'right' });
  await expect(page.getByTestId('sheet-bar-context-menu-protect')).toHaveText('Unprotect Sheet');
  await page.getByTestId('sheet-bar-context-menu-protect').click();
  await expect(page.getByTestId('sheet-bar-context-menu')).not.toBeVisible();
});

test('drawing context menu opens a dialog and closes it independently', async ({ page }) => {
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await activateRibbonTab(page, 'insert');
  await page.getByTestId('toolbar-chart').click();
  const drawing = page.getByTestId('float-element');
  await expect(drawing).toBeVisible();
  await drawing.click({ button: 'right' });
  await page.getByTestId('float-element-context-menu-select-data').click();
  await expect(page.getByTestId('dialog-select-data-input')).toBeVisible();
  await expect(page.getByTestId('float-element-context-menu')).not.toBeVisible();
  await page.getByTestId('dialog-cancel-button').click();
  await expect(page.getByTestId('dialog-select-data-input')).not.toBeVisible();
  await drawing.click({ button: 'right' });
  await page.getByTestId('float-element-context-menu-copy').click();
  await expect(page.getByTestId('float-element-context-menu')).not.toBeVisible();
});

test('drawing resize persists after pointer release', async ({ page }) => {
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await activateRibbonTab(page, 'insert');
  await page.getByTestId('toolbar-chart').click();
  const drawing = page.getByTestId('float-element');
  await drawing.click();
  const before = await drawing.boundingBox();
  expect(before).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const rightHandle = await page.getByTestId('float-element-resize-right').boundingBox();
  const rightHandleCenter = rightHandle && rightHandle.x + rightHandle.width / 2;
  const resizeFromRight =
    rightHandleCenter !== null && rightHandleCenter >= 40 && rightHandleCenter < viewport!.width;
  const handle = await page
    .getByTestId(`float-element-resize-${resizeFromRight ? 'right' : 'left'}`)
    .boundingBox();
  expect(handle).not.toBeNull();
  const x = handle!.x + handle!.width / 2;
  const y = handle!.y + handle!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (resizeFromRight ? -40 : 40), y, { steps: 4 });
  await page.mouse.up();
  await drawing.click();
  await expect
    .poll(async () => (await drawing.boundingBox())?.width)
    .toBeCloseTo(before!.width - 40, 0);
});

test('context menu stays inside the viewport near the canvas edge', async ({ page }) => {
  const canvas = page.getByTestId(MAIN_CANVAS);
  const canvasBox = await canvas.boundingBox();
  expect(canvasBox).not.toBeNull();
  await canvas.click({
    button: 'right',
    position: { x: canvasBox!.width - 30, y: canvasBox!.height - 30 },
  });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
});

test('open context menu with right click', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter some data
  await page.keyboard.type('Test Data');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await sleep(100);

  // Right click to open context menu
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 40, y: 40 },
  });
  await sleep(200);

  // Check if context menu appears
  const contextMenu = page.getByTestId('context-menu');
  await expect(contextMenu).toBeVisible();
});

test('context menu copy option', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter data
  await page.keyboard.type('Copy Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');

  // Right click to open context menu
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 90, y: 57 },
  });
  await sleep(100);

  // Click copy in context menu
  const copyButton = page.getByTestId('context-menu-copy');
  await expect(copyButton).toBeVisible();
  await copyButton.click();
  await expect(page.getByTestId('context-menu')).not.toBeVisible();
  await sleep(50);

  // Move to next cell and paste
  await page.keyboard.press('ArrowDown');
  await page.getByTestId('toolbar-paste').click();
  await sleep(50);

  // Verify paste worked
  await expect(page.getByTestId('formula-bar-name-input')).toHaveValue('A2');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Copy Test');
});

test('context menu cut option', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter data
  await page.keyboard.type('Cut Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');

  // Right click to open context menu
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 90, y: 57 },
  });
  await sleep(100);

  // Click cut in context menu
  const cutButton = page.getByTestId('context-menu-cut');
  await expect(cutButton).toBeVisible();
  await cutButton.click();
  await sleep(50);

  // Move to next cell and paste
  await page.keyboard.press('ArrowDown');
  await page.getByTestId('toolbar-paste').click();
  await sleep(50);

  // Verify paste worked
  await expect(page.getByTestId('formula-bar-name-input')).toHaveValue('A2');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Cut Test');

  // Verify original cell is empty
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('formula-bar-name-input')).toHaveValue('A1');
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('');
});

test('context menu paste option', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter data and copy
  await page.keyboard.type('Paste Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.getByTestId('toolbar-copy').click();
  await sleep(100);

  // Move to another cell
  await page.keyboard.press('ArrowDown');
  await sleep(50);

  // Right click to open context menu (using middle position to avoid UI elements)
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 100, y: 50 },
  });
  await sleep(200);

  // Click paste in context menu
  const pasteButton = page.getByTestId('context-menu-paste');
  await expect(pasteButton).toBeVisible();
  await pasteButton.click();
  await sleep(50);

  // Verify paste worked
  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Paste Test');
});

test('context menu keeps paste options in a submenu', async ({ page }) => {
  await page.keyboard.press('Escape');
  await page.keyboard.type('Paste Options Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.getByTestId('toolbar-copy').click();
  await sleep(100);
  await page.keyboard.press('ArrowDown');

  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 100, y: 50 },
  });
  const pasteOptions = page.getByTestId('context-menu-paste-options');
  await expect(pasteOptions).toBeVisible();
  await pasteOptions.hover();
  await sleep(200);
  await page.getByTestId('context-menu-paste-values').click();
  await sleep(50);

  await expect(page.getByTestId('formula-editor-trigger')).toHaveText('Paste Options Test');
});

test('context menu has insert row options', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter some data to stabilize the canvas
  await page.keyboard.type('Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await sleep(100);

  // Right click to open context menu
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 90, y: 57 },
  });
  await sleep(200);

  // Check if context menu appears first
  const contextMenu = page.getByTestId('context-menu');
  await expect(contextMenu).toBeVisible();

  // Check if insert row options exist
  const insertRowAbove = page.getByTestId('context-menu-insert-row-above');
  const insertRowBelow = page.getByTestId('context-menu-insert-row-below');

  await expect(insertRowAbove).toBeVisible();
  await expect(insertRowBelow).toBeVisible();
});

test('context menu has insert column options', async ({ page }) => {
  await page.keyboard.press('Escape');

  // Enter some data to stabilize the canvas
  await page.keyboard.type('Test');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await sleep(100);

  // Right click to open context menu
  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 90, y: 57 },
  });
  await sleep(200);

  // Check if insert column options exist
  const insertColumnLeft = page.getByTestId('context-menu-insert-column-left');
  const insertColumnRight = page.getByTestId('context-menu-insert-column-right');

  await expect(insertColumnLeft).toBeVisible();
  await expect(insertColumnRight).toBeVisible();
});

test('context menu has delete options', async ({ page }) => {
  await page.keyboard.press('Escape');

  await page.getByTestId(MAIN_CANVAS).click({
    button: 'right',
    position: { x: 10, y: 10 },
  });

  await expect(page.getByTestId('context-menu')).toBeVisible();
  const deleteButton = page.getByTestId('context-menu-delete');
  await expect(deleteButton).toBeVisible();
});

test('context menu uses the canvas position after a layout shift', async ({ page }) => {
  const canvas = page.getByTestId(MAIN_CANVAS);
  await canvas.click({ position: { x: 10, y: 10 } });
  await page.getByTestId('canvas-container').evaluate((element) => {
    element.style.transform = 'translateY(-20px)';
  });
  await canvas.click({ button: 'right', position: { x: 10, y: 10 } });
  await expect(page.getByTestId('context-menu-delete')).toBeVisible();
});
