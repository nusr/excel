import { strFromU8, unzipSync } from 'fflate';
import { convertToXLSXData, exportToCsv } from '../../exportExcel';
import { initHeadlessController } from '../../../../controller/headless';
import type { IController } from '../../../../types';

function buildWorkbook(): IController {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(
    [
      [1, 2, '=SUM(A1:B1)'],
      ['alpha,beta', 'line\nbreak', true],
    ],
    [
      [{}, {}, {}],
      [{}, {}, {}],
    ],
    { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId },
  );
  controller.addMergeCell({ sheetId, row: 3, col: 2, rowCount: 2, colCount: 2 });
  return controller;
}

describe('golden exports', () => {
  test('CSV output is byte-for-byte stable', () => {
    const controller = buildWorkbook();
    expect(exportToCsv(controller)).toBe('1,2,3\r\n"alpha,beta","line\nbreak",TRUE');
    controller.destroy();
  });

  test('xlsx package layout and worksheet XML are stable', async () => {
    const controller = buildWorkbook();
    const files = unzipSync(await convertToXLSXData(controller));
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/app.xml',
      'docProps/core.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/sharedStrings.xml',
      'xl/styles.xml',
      'xl/theme/theme1.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    expect(strFromU8(files['xl/worksheets/sheet2.xml'])).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D5"></dimension><sheetViews><sheetView tabSelected="true" workbookViewId="0"></sheetView></sheetViews><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1" t="str"><f>=SUM(A1:B1)</f><v>3</v></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="b"><v>1</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="C4:D5"></mergeCell></mergeCells></worksheet>`,
    );
    const workbook = strFromU8(files['xl/workbook.xml']);
    expect(workbook).toContain('<sheet name="Sheet1" sheetId="2" r:id="rId4"></sheet>');
    controller.destroy();
  });
});
