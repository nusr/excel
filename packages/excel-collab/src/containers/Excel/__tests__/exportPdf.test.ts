import { initHeadlessController } from '../../../controller/headless';
import {
  paginatePageColumns,
  paginatePageRows,
  paginateRows,
  convertToPDFData,
} from '../exportPdf';

function pdfText(data: Uint8Array): string {
  return new TextDecoder().decode(data);
}

function pdfPageCount(data: Uint8Array): number {
  return pdfText(data).match(/\/Type\s*\/Page\b/g)?.length ?? 0;
}

describe('PDF export pagination', () => {
  test('splits rows at the available page height without dropping oversized rows', () => {
    expect(paginateRows([20, 30, 60, 10], 50)).toEqual([
      [0, 2],
      [2, 3],
      [3, 4],
    ]);
  });

  test('repeats configured title rows on later pages without dropping body rows', () => {
    expect(paginatePageRows([20, 20, 20, 20, 20], 50, { start: 0, end: 0 })).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
    ]);
  });

  test('splits columns into horizontal pages when they do not fit', () => {
    expect(paginatePageColumns([40, 40, 40], 80)).toEqual([[0, 1], [2]]);
  });

  test('uses the configured paper size and orientation for PDF pages', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      const sheetId = controller.getCurrentSheetId();
      controller.setCell([['print']], [], {
        row: 0,
        col: 0,
        rowCount: 1,
        colCount: 1,
        sheetId,
      });
      controller.updateSheetInfo({
        pageSetup: {
          paperSize: 1,
          orientation: 'landscape',
          fitToWidth: 1,
          fitToHeight: 0,
          margins: {
            top: 0.5,
            bottom: 0.5,
            left: 0.5,
            right: 0.5,
            header: 0.3,
            footer: 0.3,
          },
        },
      });
      const pdf = pdfText(await convertToPDFData(controller));
      expect(pdf).toMatch(/\/MediaBox\s*\[\s*0\s+0\s+792(?:\.0*)?\s+612(?:\.0*)?\s*\]/);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });

  test('preserves page dimensions when worksheets use different orientations', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      controller.updateSheetInfo({
        pageSetup: { paperSize: 1, orientation: 'landscape', fitToWidth: 1, fitToHeight: 0 },
      });
      controller.addSheet();
      controller.updateSheetInfo({
        pageSetup: { paperSize: 1, orientation: 'portrait', fitToWidth: 1, fitToHeight: 0 },
      });

      const pdf = pdfText(await convertToPDFData(controller));
      expect(pdf).toMatch(/\/MediaBox\s*\[\s*0\s+0\s+792(?:\.0*)?\s+612(?:\.0*)?\s*\]/);
      expect(pdf).toMatch(/\/MediaBox\s*\[\s*0\s+0\s+612(?:\.0*)?\s+792(?:\.0*)?\s*\]/);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });

  test('limits rendered PDF content to the configured print area', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      const sheetId = controller.getCurrentSheetId();
      controller.setCell(
        Array.from({ length: 60 }, (_, row) => [`row ${row + 1}`]),
        [],
        { row: 0, col: 0, rowCount: 60, colCount: 1, sheetId },
      );
      controller.updateSheetInfo({
        pageSetup: { paperSize: 9, orientation: 'portrait', fitToWidth: 1, fitToHeight: 0 },
      });
      const full = await convertToPDFData(controller);
      expect(pdfPageCount(full)).toBeGreaterThan(1);

      controller.updateSheetInfo({
        pageSetup: {
          ...controller.getSheetInfo()?.pageSetup,
          printArea: { row: 0, col: 0, rowCount: 5, colCount: 1, sheetId },
        },
      });
      const limited = await convertToPDFData(controller);
      expect(pdfPageCount(limited)).toBe(1);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});
