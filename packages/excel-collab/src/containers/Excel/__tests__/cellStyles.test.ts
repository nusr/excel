import { initHeadlessController } from '../../../controller/headless';
import { WORKBOOK_THEMES } from '../../../util';
import { convertToXLSXData } from '../exportExcel';
import { importExcel } from '../importExcel';

test('exports named styles as their resolved workbook-theme cell formatting', async () => {
  const controller = initHeadlessController();
  try {
    controller.addSheet();
    const range = {
      sheetId: controller.getCurrentSheetId(),
      row: 0,
      col: 0,
      rowCount: 1,
      colCount: 1,
    };
    controller.setCell([['Title']], [[{}]], range);
    controller.applyNamedStyle('Accent', range);
    controller.setWorkbookTheme(WORKBOOK_THEMES[1]);

    const imported = await importExcel(await convertToXLSXData(controller));
    const sheetId = Object.keys(imported.workbook)[0];
    expect(imported.worksheets[`${sheetId}_0_0`]).toMatchObject({
      fillColor: WORKBOOK_THEMES[1].colors.accent1,
      fontColor: '#FFFFFF',
      isBold: true,
    });
  } finally {
    controller.destroy();
    controller.getHooks().doc.destroy();
  }
});
