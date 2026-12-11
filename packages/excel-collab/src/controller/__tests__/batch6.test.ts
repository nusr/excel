import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import { collectOfflineMentions, resolveUserName, getWorksheetKey } from '../../util';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}
const column = (controller: IController, col: number, rows: number) =>
  Array.from({ length: rows }, (_, row) => controller.getCell(cell(controller, row, col))?.value);

describe('remove duplicates', () => {
  test('keeps the first row per key, compares displayed text ignoring case', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        ['a', 1, 'x'],
        ['A', 1, 'y'],
        ['b', 1, 'z'],
        ['a', 2, 'w'],
        ['b', 1, 'v'],
      ],
      [],
      { ...cell(controller, 0, 0), rowCount: 5, colCount: 3 },
    );
    const range = { ...cell(controller, 0, 0), rowCount: 5, colCount: 3 };
    expect(controller.removeDuplicates(range, [0, 1])).toBe(2);
    expect(column(controller, 0, 5)).toEqual(['a', 'b', 'a', undefined, undefined]);
    expect(column(controller, 2, 5)).toEqual(['x', 'z', 'w', undefined, undefined]);
    expect(controller.removeDuplicates({ ...range, rowCount: 3 }, [0])).toBe(1);
    expect(column(controller, 2, 3)).toEqual(['x', 'z', undefined]);
  });

  test('leaves cells outside the range alone and refuses merged cells', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        [1, 'keep'],
        [1, 'keep2'],
      ],
      [],
      {
        ...cell(controller, 0, 0),
        rowCount: 2,
        colCount: 2,
      },
    );
    expect(controller.removeDuplicates({ ...cell(controller, 0, 0), rowCount: 2 }, [0])).toBe(1);
    expect(column(controller, 1, 2)).toEqual(['keep', 'keep2']);
    controller.addMergeCell({ ...cell(controller, 5, 0), colCount: 2 });
    expect(
      controller.removeDuplicates({ ...cell(controller, 4, 0), rowCount: 3, colCount: 2 }, [0]),
    ).toBe(0);
  });
});

describe('paste special switches', () => {
  async function setup() {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        [1, ''],
        [2, 3],
      ],
      [
        [{ isBold: true }, {}],
        [{}, {}],
      ],
      {
        ...cell(controller, 0, 0),
        rowCount: 2,
        colCount: 2,
      },
    );
    controller.setCell(
      [
        [10, 10],
        [10, 10],
      ],
      [],
      {
        ...cell(controller, 4, 4),
        rowCount: 2,
        colCount: 2,
      },
    );
    controller.setActiveRange({ ...cell(controller, 0, 0), rowCount: 2, colCount: 2 });
    await controller.cut();
    controller.setActiveRange(cell(controller, 4, 4));
    return controller;
  }
  const block = (controller: IController) =>
    [4, 5].map((row) => [4, 5].map((col) => controller.getCell(cell(controller, row, col))?.value));

  test('values + add + skip blanks + transpose combine, and a cut is not moved', async () => {
    const controller = await setup();
    await controller.pasteSpecial('values', {
      operation: 'add',
      skipBlanks: true,
      transpose: true,
    });
    // Transposed source: [[1, 2], ['', 3]]; the blank leaves its target untouched.
    expect(block(controller)).toEqual([
      [11, 12],
      [10, 13],
    ]);
    expect(controller.getCell(cell(controller, 4, 4))?.isBold).toBeUndefined();
    expect(controller.getCell(cell(controller, 0, 0))?.value).toBe(1);
  });

  test('formats with transpose move the style to the transposed cell', async () => {
    const controller = await setup();
    controller.setActiveRange(cell(controller, 4, 4));
    await controller.pasteSpecial('all', { transpose: true });
    expect(controller.getCell(cell(controller, 4, 4))).toMatchObject({ value: 1, isBold: true });
    expect(controller.getCell(cell(controller, 4, 5))?.value).toBe(2);
    expect(controller.getCell(cell(controller, 5, 4))?.value).toBe('');
  });

  test('all merging conditional formats copies the rules onto the pasted area', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([[1], [2]], [], { ...cell(controller, 0, 0), rowCount: 2 });
    controller.setConditionalFormat({
      id: 'bar',
      range: { ...cell(controller, 0, 0), rowCount: 5 },
      type: 'dataBar',
      color: '#638EC6',
    });
    controller.setActiveRange({ ...cell(controller, 0, 0), rowCount: 2 });
    await controller.copy();
    controller.setActiveRange(cell(controller, 3, 2));
    await controller.pasteSpecial('allMergingConditionalFormats');
    const rules = controller.getConditionalFormats();
    expect(rules).toHaveLength(2);
    expect(rules.find((rule) => rule.id !== 'bar')?.range).toMatchObject({
      row: 3,
      col: 2,
      rowCount: 2,
      colCount: 1,
    });
  });
});

describe('offline mentions', () => {
  test('collects mentions of the user newer than the last visit, oldest first', () => {
    const cells = {
      [getWorksheetKey('s1', 0, 1)]: {
        comment: [
          { id: '1', author: 'Ann', text: 'old @Bob', time: 5, mentions: ['Bob'] },
          { id: '2', author: 'Ann', text: 'new @Bob', time: 20, mentions: ['Bob'] },
          { id: '3', author: 'Bob', text: 'self @Bob', time: 30, mentions: ['Bob'] },
          { id: '4', author: 'Ann', text: '@Cy', time: 40, mentions: ['Cy'] },
        ],
      },
      [getWorksheetKey('s1', 2, 0)]: {
        comment: [{ id: '5', author: 'Dan', text: 'hi @Bob', time: 15, mentions: ['Bob'] }],
      },
      [getWorksheetKey('s1', 3, 0)]: { comment: 'legacy note' },
    };
    expect(collectOfflineMentions(cells, { s1: 'Data' }, 'Bob', 10)).toEqual([
      { from: 'Dan', cell: 'Data!A3', text: 'hi @Bob', time: 15 },
      { from: 'Ann', cell: 'Data!B1', text: 'new @Bob', time: 20 },
    ]);
  });

  test('a generated user name is remembered; a provided one wins', () => {
    localStorage.removeItem('excel-collab-user-name');
    const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((values) => {
      if (!(values instanceof Uint16Array)) throw new Error('Expected Uint16Array');
      values[0] = 0;
      return values;
    });
    try {
      const first = resolveUserName(undefined, 'User');
      expect(first).toBe('User 1000');
      expect(random).toHaveBeenCalledOnce();
      expect(resolveUserName(undefined, 'User')).toBe(first);
      expect(resolveUserName(' Alice ', 'User')).toBe('Alice');
      expect(random).toHaveBeenCalledOnce();
    } finally {
      random.mockRestore();
      localStorage.removeItem('excel-collab-user-name');
    }
  });

  test('rejects biased random values and accepts the upper boundary', () => {
    localStorage.removeItem('excel-collab-user-name');
    const samples = [63000, 65535, 62999];
    const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((values) => {
      if (!(values instanceof Uint16Array)) throw new Error('Expected Uint16Array');
      const sample = samples.shift();
      if (sample === undefined) throw new Error('Unexpected random request');
      values[0] = sample;
      return values;
    });
    try {
      expect(resolveUserName(undefined, 'User')).toBe('User 9999');
      expect(random).toHaveBeenCalledTimes(3);
      expect(resolveUserName(undefined, 'User')).toBe('User 9999');
      expect(random).toHaveBeenCalledTimes(3);
    } finally {
      random.mockRestore();
      localStorage.removeItem('excel-collab-user-name');
    }
  });
});

describe('external clipboard paste switches', () => {
  async function pasteExternal(
    controller: IController,
    data: { html?: string; text?: string },
    options: Parameters<IController['pasteSpecial']>[1],
    mode: Parameters<IController['pasteSpecial']>[0] = 'all',
  ) {
    const item: Record<string, Blob> = {};
    if (data.html) item['text/html'] = new Blob([data.html], { type: 'text/html' });
    if (data.text) item['text/plain'] = new Blob([data.text], { type: 'text/plain' });
    await navigator.clipboard.write([new ClipboardItem(item)]);
    await controller.pasteSpecial(mode, options);
  }
  const value = (controller: IController, row: number, col: number) =>
    controller.getCell(cell(controller, row, col))?.value;

  test('plain text: transpose, skip blanks and add combine', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [
        [10, 10],
        [10, 10],
      ],
      [],
      { ...cell(controller, 0, 0), rowCount: 2, colCount: 2 },
    );
    controller.setActiveRange(cell(controller, 0, 0));
    // Rows "1 <blank>" / "2 3" transposed → "1 2" / "<blank> 3".
    await pasteExternal(
      controller,
      { text: '1\t\n2\t3' },
      { transpose: true, skipBlanks: true, operation: 'add' },
    );
    expect([
      [value(controller, 0, 0), value(controller, 0, 1)],
      [value(controller, 1, 0), value(controller, 1, 1)],
    ]).toEqual([
      [11, 12],
      [10, 13],
    ]);
  });

  test('HTML: skip blanks keeps the target value and style, transpose moves styles', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([['keep']], [[{ fillColor: '#00ff00' }]], cell(controller, 1, 0));
    controller.setActiveRange(cell(controller, 0, 0));
    await pasteExternal(
      controller,
      {
        html: '<table><tr><td style="font-weight:bold">A</td><td></td></tr></table>',
      },
      { transpose: true, skipBlanks: true },
    );
    expect(controller.getCell(cell(controller, 0, 0))).toMatchObject({ value: 'A', isBold: true });
    expect(controller.getCell(cell(controller, 1, 0))).toMatchObject({
      value: 'keep',
      fillColor: '#00ff00',
    });
    expect(controller.getCell(cell(controller, 0, 1))).toBeUndefined();
  });
});

describe('"All" paste carries conditional formats', () => {
  function setup() {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setCell([[1], [2]], [], { ...cell(controller, 0, 0), rowCount: 2 });
    controller.setConditionalFormat({
      id: 'src',
      range: { sheetId, row: 0, col: 0, rowCount: 2, colCount: 1 },
      type: 'dataBar',
      color: '#638EC6',
    });
    // An existing rule on C1:C4 is partly covered by the paste into C2:C3.
    controller.setConditionalFormat({
      id: 'dst',
      range: { sheetId, row: 0, col: 2, rowCount: 4, colCount: 1 },
      type: 'colorScale',
      minColor: '#ffffff',
      maxColor: '#ff0000',
    });
    controller.setActiveRange({ ...cell(controller, 0, 0), rowCount: 2 });
    return controller;
  }
  const rules = (controller: IController) =>
    controller
      .getConditionalFormats()
      .map((rule) => ({ type: rule.type, ...rule.range, sheetId: undefined }))
      .sort((a, b) => a.col - b.col || a.row - b.row);

  test('copy replaces the covered part of the target rules', async () => {
    const controller = setup();
    // Edits within 100ms merge into one undo step; keep the setup out of the paste's step.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await controller.copy();
    controller.setActiveRange(cell(controller, 1, 2));
    await controller.paste();
    expect(rules(controller)).toEqual([
      { type: 'dataBar', row: 0, col: 0, rowCount: 2, colCount: 1, sheetId: undefined },
      { type: 'colorScale', row: 0, col: 2, rowCount: 1, colCount: 1, sheetId: undefined },
      { type: 'dataBar', row: 1, col: 2, rowCount: 2, colCount: 1, sheetId: undefined },
      { type: 'colorScale', row: 3, col: 2, rowCount: 1, colCount: 1, sheetId: undefined },
    ]);
    await controller.undo();
    expect(rules(controller).map((rule) => rule.type)).toEqual(['dataBar', 'colorScale']);
  });

  test('cut moves the rules with the cells', async () => {
    const controller = setup();
    await controller.cut();
    controller.setActiveRange(cell(controller, 5, 5));
    await controller.paste();
    expect(rules(controller)).toEqual([
      { type: 'colorScale', row: 0, col: 2, rowCount: 4, colCount: 1, sheetId: undefined },
      { type: 'dataBar', row: 5, col: 5, rowCount: 2, colCount: 1, sheetId: undefined },
    ]);
  });

  test('values paste leaves conditional formats alone', async () => {
    const controller = setup();
    await controller.copy();
    controller.setActiveRange(cell(controller, 1, 2));
    await controller.pasteSpecial('values');
    expect(rules(controller).map((rule) => rule.type)).toEqual(['dataBar', 'colorScale']);
  });
});
