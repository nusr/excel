import * as fc from 'fast-check';
import { convertToXLSXData } from '../../exportExcel';
import { checkExcelize, loadExcelize } from '../../excelize';
import { initHeadlessController } from '../../../../controller/headless';
import type { IController, IRange } from '../../../../types';

const INPUT_COUNT = 6;

function cell(sheetId: string, row: number, col: number): IRange {
  return { sheetId, row, col, rowCount: 1, colCount: 1 };
}

function writeColumn(controller: IController, sheetId: string, col: number, values: number[]) {
  values.forEach((value, row) => {
    controller.setCell([[value]], [[{}]], cell(sheetId, row, col));
  });
}

function writeFormula(
  controller: IController,
  sheetId: string,
  row: number,
  col: number,
  source: string,
) {
  controller.setCell([[source]], [[{}]], cell(sheetId, row, col));
}

interface FormulaCase {
  source: string;
  expected: (a: number[], b: number[]) => number;
}

const cases: FormulaCase[] = [
  { source: '=SUM(A1:A6)', expected: (a) => a.reduce((sum, value) => sum + value, 0) },
  {
    source: '=AVERAGE(A1:A6)',
    expected: (a) => a.reduce((sum, value) => sum + value, 0) / a.length,
  },
  { source: '=MAX(A1:A6)', expected: (a) => Math.max(...a) },
  { source: '=MIN(A1:A6)', expected: (a) => Math.min(...a) },
  { source: '=COUNT(A1:A6)', expected: () => INPUT_COUNT },
  {
    source: '=SUM(A1:A6)+MAX(B1:B6)',
    expected: (a, b) => a.reduce((sum, value) => sum + value, 0) + Math.max(...b),
  },
  {
    source: '=ROUND(SUM(A1:A6)/COUNT(A1:A6),2)',
    expected: (a) => Math.round((a.reduce((sum, value) => sum + value, 0) / a.length) * 100) / 100,
  },
  { source: '=ABS(MIN(A1:A6))', expected: (a) => Math.abs(Math.min(...a)) },
];

describe('excelize differential engine', () => {
  test('formula results match Excelize CalcCellValue', async () => {
    const api = await loadExcelize();
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -100, max: 100 }), {
          minLength: INPUT_COUNT,
          maxLength: INPUT_COUNT,
        }),
        fc.array(fc.integer({ min: -100, max: 100 }), {
          minLength: INPUT_COUNT,
          maxLength: INPUT_COUNT,
        }),
        async (a, b) => {
          const controller = initHeadlessController();
          controller.addSheet();
          const sheetId = controller.getCurrentSheetId();
          writeColumn(controller, sheetId, 0, a);
          writeColumn(controller, sheetId, 1, b);
          cases.forEach((item, index) => {
            writeFormula(controller, sheetId, index, 2, item.source);
          });

          const bytes = await convertToXLSXData(controller);
          const file = checkExcelize(api.OpenReader(bytes));
          const sheet = file.GetSheetList().list[0];
          for (const [index, item] of cases.entries()) {
            const local = controller.getCell(cell(sheetId, index, 2))?.value;
            expect(typeof local).toBe('number');
            const expected = item.expected(a, b);
            expect(local as number).toBeCloseTo(expected, 8);

            const { value, error } = file.CalcCellValue(sheet, `C${index + 1}`);
            expect(error).toBeFalsy();
            expect(Number(value)).toBeCloseTo(local as number, 8);
          }
          controller.destroy();
        },
      ),
      { numRuns: 15 },
    );
  });
});
