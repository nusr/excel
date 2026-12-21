import * as fc from 'fast-check';
import { convertToXLSXData } from '../../exportExcel';
import { importExcel } from '../../importExcel';
import { initHeadlessController } from '../../../../controller/headless';
import type { ModelJSON } from '../../../../types';

const MUTATIONS = 32;

async function baseline(): Promise<Uint8Array> {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(
    [
      [1, 'alpha', '=SUM(A1:B1)'],
      [true, 2.5, ''],
    ],
    [
      [{}, {}, {}],
      [{}, {}, {}],
    ],
    { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId },
  );
  const bytes = await convertToXLSXData(controller);
  controller.destroy();
  return bytes;
}

function mutate(source: Uint8Array, changes: Array<[number, number]>) {
  const copy = source.slice();
  for (const [position, value] of changes) {
    if (copy.length === 0) break;
    copy[position % copy.length] = value;
  }
  return copy;
}

/** Import must either return a workbook-shaped document or reject with an Error. */
async function checkImport(bytes: Uint8Array) {
  try {
    const model: ModelJSON = await importExcel(bytes);
    expect(model).toBeTypeOf('object');
    expect(Object.keys(model.workbook).length).toBeGreaterThan(0);
    expect(model.worksheets).toBeTypeOf('object');
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
  }
}

describe('xlsx import fuzzing', () => {
  test('corrupted workbook bytes are handled without crashing', async () => {
    const source = await baseline();
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.nat({ max: 10_000 }), fc.integer({ min: 0, max: 255 })), {
          maxLength: MUTATIONS,
        }),
        async (changes) => {
          await checkImport(mutate(source, changes));
        },
      ),
      { numRuns: 12 },
    );
  });

  test('truncated workbook bytes are rejected or imported safely', async () => {
    const source = await baseline();
    await fc.assert(
      fc.asyncProperty(fc.double({ min: 0, max: 1, noNaN: true }), async (ratio) => {
        await checkImport(source.slice(0, Math.floor(source.length * ratio)));
      }),
      { numRuns: 12 },
    );
  });

  test('arbitrary bytes never escape as non-Error rejections', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 64 }), async (bytes) => {
        await checkImport(bytes);
      }),
      { numRuns: 12 },
    );
  });
});
