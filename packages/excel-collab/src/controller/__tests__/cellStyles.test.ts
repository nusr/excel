import { initHeadlessController } from '../headless';
import { WORKBOOK_THEMES } from '../../util';

describe('cell styles and workbook themes', () => {
  test('applies named styles and persists custom styles and themes through JSON', () => {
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
      controller.setCell([['Report']], [[{}]], range);
      controller.setNamedStyle({
        name: 'Report heading',
        style: { fontSize: 16, isBold: true, fontColor: 'theme:accent1' },
      });

      expect(controller.applyNamedStyle('REPORT HEADING', range)).toBe(true);
      expect(controller.getCell(range)).toMatchObject({
        value: 'Report',
        styleName: 'Report heading',
      });

      controller.setWorkbookTheme(WORKBOOK_THEMES[1]);
      const json = controller.toJSON();
      expect(json.namedStyles?.['report heading']).toMatchObject({
        name: 'Report heading',
        style: { fontSize: 16, isBold: true, fontColor: 'theme:accent1' },
      });
      expect(json.workbookTheme).toEqual(WORKBOOK_THEMES[1]);

      controller.fromJSON(json);
      expect(controller.getCell(range)?.styleName).toBe('Report heading');
      expect(controller.getNamedStyles()).toContainEqual(
        expect.objectContaining({ name: 'Report heading' }),
      );
      expect(controller.getWorkbookTheme()).toEqual(WORKBOOK_THEMES[1]);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });

  test('built-in named styles are available without changing legacy JSON snapshots', () => {
    const controller = initHeadlessController();
    try {
      expect(controller.getNamedStyles().map(({ name }) => name)).toContain('Title');
      expect(controller.toJSON().namedStyles).toBeUndefined();
      expect(controller.toJSON().workbookTheme).toBeUndefined();
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});
