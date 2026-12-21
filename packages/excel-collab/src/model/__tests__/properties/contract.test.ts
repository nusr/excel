import * as fc from 'fast-check';
import { z } from 'zod';
import { Model } from '../../Model';
import { getMockHooks } from '../util';
import type { IRange, ResultType } from '../../../types';

const resultValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const rangeSchema = z.object({
  sheetId: z.string(),
  row: z.number().int().min(0),
  col: z.number().int().min(0),
  rowCount: z.number().int().min(1),
  colCount: z.number().int().min(1),
});

const cellSchema = z.looseObject({
  value: resultValueSchema,
  formula: z.string().optional(),
});

const sheetSchema = z.looseObject({
  sheetId: z.string().min(1),
  name: z.string().min(1),
  sort: z.number(),
  isHide: z.boolean(),
  rowCount: z.number().int().min(1),
  colCount: z.number().int().min(1),
});

/** Contract of the persisted document. Unknown style keys are intentionally allowed. */
const modelSchema = z.looseObject({
  workbook: z.record(z.string(), sheetSchema),
  worksheets: z.record(z.string(), cellSchema),
  currentSheetId: z.string(),
  rangeMap: z.record(z.string(), rangeSchema),
  mergeCells: z.record(z.string(), rangeSchema),
  scroll: z.record(z.string(), z.looseObject({ row: z.number(), col: z.number() })),
});

const valueArb = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom<ResultType>('alpha', 'beta', '', 'true'),
  fc.boolean(),
);

const operationArb = fc.oneof(
  fc
    .record({
      row: fc.integer({ min: 0, max: 20 }),
      col: fc.integer({ min: 0, max: 20 }),
      value: valueArb,
    })
    .map((operation) => ({ type: 'set' as const, ...operation })),
  fc
    .record({
      row: fc.integer({ min: 0, max: 20 }),
      col: fc.integer({ min: 0, max: 20 }),
      rowCount: fc.integer({ min: 1, max: 3 }),
      colCount: fc.integer({ min: 1, max: 3 }),
    })
    .map((operation) => ({ type: 'merge' as const, ...operation })),
  fc
    .record({
      row: fc.integer({ min: 0, max: 20 }),
      count: fc.integer({ min: 1, max: 2 }),
    })
    .map((operation) => ({ type: 'insertRow' as const, ...operation })),
);

function createModel(): { model: Model; sheetId: string } {
  const model = new Model(getMockHooks());
  const { sheetId } = model.addSheet();
  return { model, sheetId };
}

function cellRange(sheetId: string, row: number, col: number): IRange {
  return { sheetId, row, col, rowCount: 1, colCount: 1 };
}

describe('ModelJSON contract', () => {
  test('every random edit produces a schema-valid, self-consistent document', async () => {
    await fc.assert(
      fc.property(fc.array(operationArb, { maxLength: 20 }), (operations) => {
        const { model, sheetId } = createModel();
        for (const operation of operations) {
          if (operation.type === 'set') {
            model.setCellValue(operation.value, cellRange(sheetId, operation.row, operation.col));
          } else if (operation.type === 'merge') {
            model.addMergeCell({
              sheetId,
              row: operation.row,
              col: operation.col,
              rowCount: operation.rowCount,
              colCount: operation.colCount,
            });
          } else {
            model.addRow(operation.row, operation.count);
          }
        }
        const json = model.toJSON();
        const parsed = modelSchema.safeParse(json);
        expect(parsed.error?.message).toBeUndefined();
        expect(parsed.success).toBe(true);

        const sheets = new Map(Object.entries(json.workbook));
        expect(sheets.size).toBeGreaterThan(0);
        for (const key of Object.keys(json.worksheets)) {
          const owner = key.slice(0, key.lastIndexOf('_', key.lastIndexOf('_') - 1));
          expect(sheets.has(owner)).toBe(true);
        }
        for (const range of Object.values(json.mergeCells)) {
          const sheet = sheets.get(range.sheetId);
          expect(sheet).toBeDefined();
          expect(range.row + range.rowCount).toBeLessThanOrEqual(sheet!.rowCount);
          expect(range.col + range.colCount).toBeLessThanOrEqual(sheet!.colCount);
        }

        // fromJSON accepts the document and reproduces it.
        const restored = new Model(getMockHooks());
        restored.fromJSON(json);
        expect(restored.toJSON().worksheets).toEqual(json.worksheets);
      }),
      { numRuns: 25 },
    );
  });

  test('malformed documents are rejected by the schema', () => {
    const { model, sheetId } = createModel();
    model.setCellValue(1, cellRange(sheetId, 0, 0));
    model.addMergeCell({ sheetId, row: 1, col: 1, rowCount: 2, colCount: 2 });
    const valid = model.toJSON();
    expect(modelSchema.safeParse(valid).success).toBe(true);

    const sheet = valid.workbook[sheetId];
    const mergeKey = Object.keys(valid.mergeCells)[0];
    const cellKey = Object.keys(valid.worksheets)[0];
    const invalid = [
      { ...valid, workbook: { [sheetId]: { ...sheet, rowCount: 0 } } },
      { ...valid, workbook: { [sheetId]: { ...sheet, rowCount: -1 } } },
      { ...valid, workbook: { [sheetId]: { ...sheet, colCount: 1.5 } } },
      { ...valid, workbook: { [sheetId]: { ...sheet, name: '' } } },
      { ...valid, worksheets: { [cellKey]: { value: { nested: true } } } },
      { ...valid, worksheets: { [cellKey]: {} } },
      { ...valid, mergeCells: { [mergeKey]: { ...valid.mergeCells[mergeKey], colCount: 0 } } },
      { ...valid, mergeCells: { [mergeKey]: { sheetId, row: 1, col: 1, rowCount: 2 } } },
      { ...valid, rangeMap: { [sheetId]: { row: 0, col: 0, rowCount: 1, colCount: 1 } } },
      { ...valid, currentSheetId: 42 },
    ];
    for (const document of invalid) {
      expect(modelSchema.safeParse(document).success).toBe(false);
    }
  });
});
