import * as fc from 'fast-check';
import { convertToXLSXData } from '../../exportExcel';
import { importExcel } from '../../importExcel';
import { initHeadlessController } from '../../../../controller/headless';
import { getWorksheetKey } from '../../../../util';

const numberFormats = [undefined, '0.00', '#,##0', '0.00%'] as const;

const cellArb = fc.oneof(
  fc
    .tuple(fc.integer({ min: -100_000, max: 100_000 }), fc.constantFrom(...numberFormats))
    .map(([value, numberFormat]) => ({ value, numberFormat })),
  fc
    .stringMatching(/^[A-Za-z][A-Za-z0-9 _-]{0,7}$/)
    .map((value) => ({ value, numberFormat: undefined })),
  fc.boolean().map((value) => ({ value, numberFormat: undefined })),
);

const gridArb = fc.array(fc.array(cellArb, { minLength: 1, maxLength: 3 }), {
  minLength: 1,
  maxLength: 3,
});

describe('xlsx export/import round-trip properties', () => {
  test('values and number formats survive an export/import round-trip', async () => {
    await fc.assert(
      fc.asyncProperty(gridArb, async (grid) => {
        const controller = initHeadlessController();
        controller.addSheet();
        const sheetId = controller.getCurrentSheetId();
        controller.setCell(
          grid.map((row) => row.map((cell) => cell.value)),
          grid.map((row) =>
            row.map((cell) =>
              cell.numberFormat === undefined ? {} : { numberFormat: cell.numberFormat },
            ),
          ),
          { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId },
        );

        const model = await importExcel(await convertToXLSXData(controller));
        const id = Object.values(model.workbook)[0].sheetId;
        for (const [row, cells] of grid.entries()) {
          for (const [col, cell] of cells.entries()) {
            const imported = model.worksheets[getWorksheetKey(id, row, col)];
            expect(imported?.value).toEqual(cell.value);
            if (cell.numberFormat !== undefined) {
              expect(imported?.numberFormat).toEqual(cell.numberFormat);
            }
          }
        }
        controller.destroy();
      }),
      { numRuns: 8 },
    );
  });
});
