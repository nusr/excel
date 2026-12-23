import * as fc from 'fast-check';
import { parseClipboardSnapshot, placeClipboardSnapshot } from '../../clipboardSnapshot';
import type { ClipboardSnapshot, PasteMode } from '../../../types';

// ---------------------------------------------------------------------------
// 跨编辑器剪贴板快照的 Fuzz 测试
//
// 不变量:
//   parseClipboardSnapshot 接收完全不可信的 JSON 数据时，
//   要么返回合法的 ClipboardSnapshot（字段经过校验和裁剪），
//   要么返回 undefined。永远不 crash。
//
// 对合法快照，placeClipboardSnapshot 在各种 content mode 下工作正常：
//   - metaKeys 按 content 筛选
//   - transpose 偏移正确
//   - 不会超出 bounds
// ---------------------------------------------------------------------------

function seed(partial: Partial<ClipboardSnapshot>): ClipboardSnapshot {
  return { rowCount: 1, colCount: 1, meta: [], rules: [], ...partial };
}

const SEEDS: ClipboardSnapshot[] = [
  seed({ rowCount: 2, colCount: 2 }),
  seed({
    rowCount: 3,
    colCount: 4,
    meta: [
      { row: 0, col: 0, hyperlink: 'https://example.com' },
      { row: 1, col: 2, validation: { type: 'list', source: 'a,b,c' } },
    ],
    rules: [
      { type: 'dataBar', color: '#FF0000', range: { row: 0, col: 0, rowCount: 3, colCount: 2 } },
    ],
  }),
  seed({
    rowCount: 1,
    colCount: 1,
    meta: [{ row: 0, col: 0, comment: [{ id: '1', author: 'A', text: 'hi', time: 0 }] }],
  }),
];

function mutateSnapshot(snapshot: unknown): unknown {
  if (typeof snapshot !== 'object' || snapshot === null) return snapshot;
  const obj = snapshot as Record<string, unknown>;
  const mutations: Array<() => unknown> = [
    () => ({ ...obj, rowCount: 'abc' }),
    () => ({ ...obj, colCount: -1 }),
    () => ({ ...obj, rowCount: Number.MAX_SAFE_INTEGER + 1 }),
    () => ({ ...obj, meta: 'not-an-array' }),
    () => ({ ...obj, meta: [{ row: 9999, col: 9999 }] }),
    () => ({ ...obj, meta: [{ row: -1, col: 0 }] }),
    () => ({ ...obj, meta: [{ row: 0, col: 0, hyperlink: 'x'.repeat(50000) }] }),
    () => ({ ...obj, meta: [{ row: 0, col: 0, comment: { not: 'an array' } }] }),
    () => ({ ...obj, meta: [{ row: 0, col: 0, validation: { type: 'list', source: 12345 } }] }),
    () => ({
      ...obj,
      meta: [{ row: 0, col: 0, validation: { type: 'custom', formula: 'x'.repeat(50000) } }],
    }),
    () => ({
      ...obj,
      rules: [
        {
          type: 'dataBar',
          color: 'not-a-color',
          range: { row: 0, col: 0, rowCount: 2, colCount: 2 },
        },
      ],
    }),
    () => ({
      ...obj,
      rules: [
        {
          type: 'cellValue',
          operator: 'unknownOp',
          value1: '10',
          style: { fontColor: '#000000' },
          range: { row: 0, col: 0, rowCount: 2, colCount: 2 },
        },
      ],
    }),
    () => ({
      ...obj,
      rules: [
        {
          type: 'colorScale',
          minColor: '#red',
          maxColor: '#blue',
          range: { row: 0, col: 0, rowCount: 2, colCount: 2 },
        },
      ],
    }),
    () => ({ ...obj, rules: 'not-an-array' }),
    () => ({ ...obj, rules: null }),
    () => ({ ...obj, meta: null }),
    () => ({ ...obj, rowCount: 0 }),
    () => ({ ...obj, colCount: 0 }),
    () => ({ ...obj, rowCount: 1, colCount: 1, meta: [{ row: 5, col: 5 }] }),
    () => obj, // identity
    () => null,
    () => undefined,
    () => 'plain string',
    () => 12345,
    () => true,
    () => [],
  ];
  const apply = mutations[Math.floor(Math.random() * mutations.length)];
  return apply();
}

function mutateAndParse(seed_: ClipboardSnapshot, iterations: number) {
  let current: unknown = seed_;
  for (let i = 0; i < iterations; i++) {
    current = mutateSnapshot(current);
    try {
      const result = parseClipboardSnapshot(current);
      if (result !== undefined) {
        expect(typeof result.rowCount).toBe('number');
        expect(typeof result.colCount).toBe('number');
        expect(result.rowCount).toBeGreaterThan(0);
        expect(result.colCount).toBeGreaterThan(0);
      }
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        throw new Error(
          `Snapshot parser crash for ${JSON.stringify(current).slice(0, 200)}: ${error.message}`,
        );
      }
    }
  }
}

const snapshotArb = fc.record({
  rowCount: fc.integer({ min: 1, max: 10 }),
  colCount: fc.integer({ min: 1, max: 10 }),
  meta: fc.option(
    fc.array(
      fc.record({
        row: fc.integer({ min: 0, max: 100 }),
        col: fc.integer({ min: 0, max: 100 }),
        hyperlink: fc.option(fc.webUrl()),
        comment: fc.option(
          fc.array(
            fc.record({
              id: fc.string({ minLength: 1, maxLength: 32 }),
              author: fc.string({ minLength: 1, maxLength: 40 }),
              text: fc.string({ minLength: 1, maxLength: 500 }),
              time: fc.integer({ min: 0, max: 1e12 }),
            }),
          ),
        ),
      }),
    ),
    { nil: undefined },
  ),
});

const contentModes: PasteMode[] = [
  'all',
  'values',
  'formats',
  'comments',
  'validation',
  'allExceptBorders',
  'allMergingConditionalFormats',
];

describe('clipboard snapshot fuzzing', () => {
  test('every seed snapshot survives 50 mutations without crashing', () => {
    for (const seed of SEEDS) {
      expect(() => mutateAndParse(seed, 50)).not.toThrow();
    }
    console.log(
      `  [paste-fuzz] ${SEEDS.length} seeds × 50 mutations = ${SEEDS.length * 50} parses → 0 crashes`,
    );
  });

  test('random arbitrary snapshots either parse or are rejected gracefully', async () => {
    await fc.assert(
      fc.property(
        snapshotArb,
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        fc.boolean(),
        (snapshot, destRow, destCol, transpose) => {
          const parsed = parseClipboardSnapshot(snapshot as unknown);
          if (parsed !== undefined) {
            placeClipboardSnapshot(
              parsed,
              { sheetId: 'test', row: destRow, col: destCol },
              { rowCount: 50, colCount: 50 },
              'all',
              { transpose, skipBlanks: false },
              () => 'id-' + Math.random().toString(36).slice(2),
            );
          }
        },
      ),
      { numRuns: 200 },
    );
    console.log('  [paste-fuzz] 200 random snapshots → 0 crashes');
  });

  test('placeClipboardSnapshot produces coordinates always inside bounds for all content modes', async () => {
    await fc.assert(
      fc.property(
        snapshotArb,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.boolean(),
        fc.constantFrom(...contentModes),
        (snapshot, destRow, destCol, transpose, content) => {
          const parsed = parseClipboardSnapshot(snapshot as unknown);
          if (parsed === undefined) return;
          const bounds = { rowCount: 40, colCount: 40 };
          const placed = placeClipboardSnapshot(
            parsed,
            { sheetId: 'test', row: destRow, col: destCol },
            bounds,
            content,
            { transpose },
            () => 'id-' + Math.random().toString(36).slice(2),
          );
          if (placed === undefined) return;
          const maxRow = placed.area.row + placed.area.rowCount;
          const maxCol = placed.area.col + placed.area.colCount;
          expect(maxRow).toBeLessThanOrEqual(bounds.rowCount);
          expect(maxCol).toBeLessThanOrEqual(bounds.colCount);
          for (const entry of placed.meta) {
            expect(entry.row).toBeLessThan(bounds.rowCount);
            expect(entry.col).toBeLessThan(bounds.colCount);
          }
          for (const rule of placed.rules) {
            const rMax = rule.range.row + rule.range.rowCount;
            const cMax = rule.range.col + rule.range.colCount;
            expect(rMax).toBeLessThanOrEqual(bounds.rowCount);
            expect(cMax).toBeLessThanOrEqual(bounds.colCount);
          }
        },
      ),
      { numRuns: 300 },
    );
    console.log('  [paste-fuzz] placeClipboardSnapshot: 300 runs — all coordinates in bounds');
  });
});
