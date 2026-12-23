import { importExcel } from '../importExcel';
import { checkExcelize, loadExcelize } from '../excelize';

describe('importXLSX.test.ts', () => {
  test('imports cells, formulas, number formats and merges from a real xlsx', async () => {
    const api = await loadExcelize();
    const file = api.NewFile();
    for (const name of ['Sheet2', 'Sheet3', 'Sheet4', 'Sheet5']) {
      checkExcelize(file.NewSheet(name));
    }
    file.SetCellValue('Sheet1', 'A1', 0.25);
    const { style } = checkExcelize(file.NewStyle({ CustomNumFmt: '0.00%' }));
    checkExcelize(file.SetCellStyle('Sheet1', 'A1', 'A1', style));
    checkExcelize(file.SetCellFormula('Sheet1', 'B1', '=SUM(A1,B1)'));
    checkExcelize(file.MergeCell('Sheet5', 'B2', 'C3'));
    const { buffer, error } = file.WriteToBuffer();
    expect(error).toBeNull();
    const model = await importExcel(new Uint8Array(buffer as ArrayBuffer));

    const names = Object.values(model.workbook)
      .map((v) => v.name)
      .sort();
    expect(names).toEqual(['Sheet1', 'Sheet2', 'Sheet3', 'Sheet4', 'Sheet5']);

    const cells = Object.values(model.worksheets);
    expect(cells.some((c) => c.formula === '=SUM(A1,B1)')).toBe(true);
    expect(cells.some((c) => c.numberFormat === '0.00%')).toBe(true);

    const mergeKeys = Object.keys(model.mergeCells);
    expect(mergeKeys.some((k) => k.startsWith('Sheet5!'))).toBe(true);
    expect(
      Object.values(model.mergeCells).some(
        (m) => m.row === 1 && m.col === 1 && m.rowCount === 2 && m.colCount === 2,
      ),
    ).toBe(true);
  });
});
