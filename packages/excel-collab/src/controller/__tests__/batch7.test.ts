import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import {
  getExpansionRegion,
  getCurrentRegion,
  parseClipboardSnapshot,
  placeClipboardSnapshot,
} from '../../util';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('remove duplicates selection expansion', () => {
  const grid: Record<string, string> = {
    '0:0': 'k',
    '1:0': 'a',
    '2:0': 'a',
    '0:1': 'v',
    '1:1': '1',
  };
  const getCell = (row: number, col: number) =>
    grid[`${row}:${col}`] ? { value: grid[`${row}:${col}`] } : undefined;
  const bounds = { rowCount: 100, colCount: 30 };

  test('offers the surrounding region for a single column next to data', () => {
    expect(
      getExpansionRegion(getCell, { row: 0, col: 0, rowCount: 3, colCount: 1 }, bounds),
    ).toEqual({ row: 0, col: 0, rowCount: 3, colCount: 2 });
  });

  test('no offer for a multi-column selection or an isolated column', () => {
    expect(
      getExpansionRegion(getCell, { row: 0, col: 0, rowCount: 3, colCount: 2 }, bounds),
    ).toBeUndefined();
    expect(
      getExpansionRegion(getCell, { row: 0, col: 5, rowCount: 3, colCount: 1 }, bounds),
    ).toBeUndefined();
  });

  test('getCurrentRegion still grows from a single cell', () => {
    expect(getCurrentRegion(getCell, { row: 2, col: 0 }, bounds)).toEqual({
      row: 0,
      col: 0,
      rowCount: 3,
      colCount: 2,
    });
  });
});

describe('pasting into another editor', () => {
  async function copyIn(source: IController, range: IRange) {
    source.setActiveRange(range);
    await source.copy();
  }

  function setupSource() {
    const source = initHeadlessController();
    source.addSheet();
    const a1 = cell(source, 0, 0);
    source.setCell(
      [
        [1, 2],
        [3, 4],
      ],
      [],
      { ...a1, rowCount: 2, colCount: 2 },
    );
    source.updateCellMeta(
      {
        comment: 'note',
        validation: { type: 'whole', operator: 'between', value1: '1', value2: '9' },
      },
      a1,
    );
    source.updateCellMeta({ hyperlink: 'https://example.com' }, cell(source, 1, 1));
    source.setConditionalFormat({
      id: 'cf',
      range: { ...a1, rowCount: 4, colCount: 1 },
      type: 'dataBar',
      color: '#638EC6',
    });
    return { source, range: { ...a1, rowCount: 2, colCount: 2 } };
  }

  test('"All" restores comments, validation, links and the clipped conditional formats', async () => {
    const { source, range } = setupSource();
    await copyIn(source, range);
    const target = initHeadlessController();
    target.addSheet();
    target.updateCellMeta({ comment: 'old' }, cell(target, 6, 5));
    target.setActiveRange(cell(target, 5, 4));
    await target.paste();

    expect(target.getCell(cell(target, 5, 4))).toMatchObject({
      value: 1,
      comment: 'note',
      validation: { type: 'whole', value1: '1' },
    });
    expect(target.getCell(cell(target, 6, 5))).toMatchObject({
      value: 4,
      hyperlink: 'https://example.com',
    });
    // The pasted cell had no comment in the source, so "All" clears the old one.
    expect(target.getCell(cell(target, 6, 5))?.comment).toBeUndefined();
    const rules = target.getConditionalFormats();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      type: 'dataBar',
      range: { row: 5, col: 4, rowCount: 2, colCount: 1 },
    });
    source.destroy();
    target.destroy();
  });

  test('"Comments" only brings comments, transposed when asked', async () => {
    const { source, range } = setupSource();
    await copyIn(source, range);
    const target = initHeadlessController();
    target.addSheet();
    target.setCellValue('keep', cell(target, 0, 0));
    target.setActiveRange(cell(target, 0, 0));
    await target.pasteSpecial('comments');
    expect(target.getCell(cell(target, 0, 0))).toMatchObject({ value: 'keep', comment: 'note' });
    expect(target.getCell(cell(target, 0, 0))?.validation).toBeUndefined();
    expect(target.getConditionalFormats()).toHaveLength(0);
    source.destroy();
    target.destroy();
  });

  test('"Values" carries no metadata and the source editor keeps its own path', async () => {
    const { source, range } = setupSource();
    await copyIn(source, range);
    const target = initHeadlessController();
    target.addSheet();
    target.setActiveRange(cell(target, 0, 0));
    await target.pasteSpecial('values');
    expect(target.getCell(cell(target, 0, 0))?.comment).toBeUndefined();
    expect(target.getConditionalFormats()).toHaveLength(0);
    source.destroy();
    target.destroy();
  });
});

describe('clipboard snapshot validation', () => {
  test('drops malformed and out-of-range entries', () => {
    const snapshot = parseClipboardSnapshot({
      rowCount: 2,
      colCount: 2,
      meta: [
        { row: 0, col: 0, comment: 'ok', validation: { type: 'list', source: 'a,b' } },
        { row: 5, col: 0, comment: 'outside' },
        { row: 1, col: 1, validation: { type: 'whole', operator: 'drop table' } },
        { row: 1, col: 0, comment: [{ id: 1 }] },
      ],
      rules: [
        {
          type: 'dataBar',
          color: 'red;background:url(x)',
          range: { row: 0, col: 0, rowCount: 1, colCount: 1 },
        },
        { type: 'dataBar', color: '#fff', range: { row: 1, col: 1, rowCount: 9, colCount: 9 } },
        { type: 'unknown', range: { row: 0, col: 0, rowCount: 1, colCount: 1 } },
      ],
    });
    expect(snapshot?.meta).toEqual([
      { row: 0, col: 0, comment: 'ok', validation: { type: 'list', source: 'a,b' } },
    ]);
    expect(snapshot?.rules).toEqual([
      { type: 'dataBar', color: '#fff', range: { row: 1, col: 1, rowCount: 1, colCount: 1 } },
    ]);
    expect(
      parseClipboardSnapshot({ rowCount: -1, colCount: 2, meta: [], rules: [] }),
    ).toBeUndefined();
  });

  test('keeps valid fields while limiting and sanitizing untrusted entries', () => {
    const snapshot = parseClipboardSnapshot({
      rowCount: 1,
      colCount: 1,
      meta: [
        {
          row: 0,
          col: 0,
          hyperlink: 'x'.repeat(32768),
          comment: [{ id: 'id', author: 'author', text: 'text', time: 1, mentions: ['ok', 42] }],
          validation: { type: 'decimal', operator: 'between', value1: '1', extra: 'ignored' },
        },
        ...Array.from({ length: 10000 }, () => ({ row: 1, col: 0, comment: 'outside' })),
        { row: 0, col: 0, comment: 'past limit' },
      ],
      rules: [],
    });
    expect(snapshot?.meta).toEqual([
      {
        row: 0,
        col: 0,
        comment: [{ id: 'id', author: 'author', text: 'text', time: 1, mentions: ['ok'] }],
        validation: { type: 'decimal', operator: 'between', value1: '1' },
      },
    ]);
  });

  test('validates comment arrays and clips valid rule ranges independently', () => {
    const snapshot = parseClipboardSnapshot({
      rowCount: 2,
      colCount: 2,
      meta: [
        {
          row: 0,
          col: 0,
          comment: [
            { id: 'one', author: 'a', text: 'ok', time: 1, resolved: true, mentions: ['a', 1] },
          ],
        },
        { row: 0, col: 1, comment: [{ id: 'bad', author: 'a', text: 'x', time: Infinity }] },
      ],
      rules: [
        { type: 'dataBar', color: '#fff', range: { row: 1, col: 1, rowCount: 5, colCount: 3 } },
        { type: 'dataBar', color: '#fff', range: { row: 0, col: 0, rowCount: 0, colCount: 1 } },
      ],
    });
    expect(snapshot?.meta).toEqual([
      {
        row: 0,
        col: 0,
        comment: [{ id: 'one', author: 'a', text: 'ok', time: 1, resolved: true, mentions: ['a'] }],
      },
    ]);
    expect(snapshot?.rules).toEqual([
      { type: 'dataBar', color: '#fff', range: { row: 1, col: 1, rowCount: 1, colCount: 1 } },
    ]);
  });

  test('transposing swaps offsets and rule sizes', () => {
    const placed = placeClipboardSnapshot(
      {
        rowCount: 1,
        colCount: 3,
        meta: [{ row: 0, col: 2, comment: 'x' }],
        rules: [
          { type: 'dataBar', color: '#fff', range: { row: 0, col: 0, rowCount: 1, colCount: 3 } },
        ],
      },
      { sheetId: 's', row: 10, col: 10 },
      { rowCount: 100, colCount: 100 },
      'all',
      { transpose: true },
      () => 'id',
    );
    expect(placed?.area).toEqual({ sheetId: 's', row: 10, col: 10, rowCount: 3, colCount: 1 });
    expect(placed?.meta).toEqual([{ row: 12, col: 10, meta: { comment: 'x' } }]);
    expect(placed?.rules[0].range).toEqual({
      sheetId: 's',
      row: 10,
      col: 10,
      rowCount: 3,
      colCount: 1,
    });
  });
});
