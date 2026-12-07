import { vi } from 'vitest';
import { renderCell, INDENT_SIZE } from '../util';
import { dpr } from '../../util';
import { EHorizontalAlign } from '../../types';

function createContext(charWidth: number) {
  const fillText = vi.fn();
  const ctx = {
    font: '',
    fillStyle: '',
    measureText: (text: string) => ({
      width: [...text].length * charWidth,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    fillText,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fillText };
}

describe('renderCell', () => {
  test('does not draw text when it cannot fit in the cell', () => {
    const fillText = vi.fn();
    const ctx = {
      font: '',
      fillStyle: '',
      measureText: () => ({
        width: 30,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 2,
      }),
      fillText,
    } as unknown as CanvasRenderingContext2D;

    renderCell(ctx, { left: 20, top: 20, width: 10, height: 5 }, { value: 'too large' });

    expect(fillText).not.toHaveBeenCalled();
  });

  test('renders explicit line breaks as separate wrapped lines', () => {
    const { ctx, fillText } = createContext(6);
    renderCell(
      ctx,
      { left: 0, top: 0, width: 120, height: 60 },
      { value: 'first\nsecond', isWrapText: true },
    );

    expect(fillText.mock.calls.map(([text]) => text)).toEqual(['first', 'second']);
  });

  test('preserves vertical space for blank lines', () => {
    const regular = createContext(6);
    renderCell(
      regular.ctx,
      { left: 0, top: 0, width: 120, height: 100 },
      { value: 'first\nsecond', isWrapText: true },
    );
    const regularGap = regular.fillText.mock.calls[1][2] - regular.fillText.mock.calls[0][2];

    const blank = createContext(6);
    renderCell(
      blank.ctx,
      { left: 0, top: 0, width: 120, height: 100 },
      { value: 'first\n\nsecond', isWrapText: true },
    );
    const blankGap = blank.fillText.mock.calls[1][2] - blank.fillText.mock.calls[0][2];

    expect(blankGap).toBeGreaterThan(regularGap);
  });

  test('wraps long words to the cell width', () => {
    const { ctx, fillText } = createContext(10);
    const result = renderCell(
      ctx,
      { left: 0, top: 0, width: 30, height: 60 },
      { value: 'abcdef', isWrapText: true },
    );

    const lines = fillText.mock.calls.map(([text]) => text);
    expect(lines.join('')).toBe('abcdef');
    expect(lines.length).toBeGreaterThan(1);
    expect(result.width).toBeLessThanOrEqual(30);
  });

  test('indent shifts left-aligned text to the right', () => {
    const plain = createContext(6);
    renderCell(plain.ctx, { left: 0, top: 0, width: 120, height: 30 }, { value: 'abc' });
    const indented = createContext(6);
    renderCell(
      indented.ctx,
      { left: 0, top: 0, width: 120, height: 30 },
      { value: 'abc', indent: 2 },
    );
    expect(
      (indented.fillText.mock.calls[0][1] - plain.fillText.mock.calls[0][1]) / dpr(),
    ).toBeCloseTo(2 * INDENT_SIZE);
  });

  test('justified text spreads the words of wrapped lines but not the last line', () => {
    // 10 css px per character: "aa bb cc dd" is 110px wide and wraps in a 100px cell.
    const { ctx, fillText } = createContext(10 * dpr());
    renderCell(
      ctx,
      { left: 0, top: 0, width: 100, height: 80 },
      { value: 'aa bb cc dd', horizontalAlign: EHorizontalAlign.JUSTIFY },
    );
    const calls = fillText.mock.calls.map(([text, x]) => [text, x / dpr()] as [string, number]);
    // The first line is drawn word by word and ends flush with the right padding.
    expect(calls.slice(0, 5).map(([text]) => text)).toEqual(['aa', ' ', 'bb', ' ', 'cc']);
    const lineGap = 3;
    expect(calls[4][1] + 20).toBeCloseTo(100 - lineGap);
    // The final line stays left-aligned as a single run.
    expect(calls.at(-1)?.[0].trim()).toBe('dd');
    expect(calls.at(-1)?.[1]).toBe(lineGap);
  });

  test('fill alignment repeats the text across the cell', () => {
    const { ctx, fillText } = createContext(5);
    renderCell(
      ctx,
      { left: 0, top: 0, width: 60, height: 30 },
      { value: 'ab', horizontalAlign: EHorizontalAlign.FILL },
    );
    expect(fillText.mock.calls.length).toBeGreaterThan(1);
    expect(fillText.mock.calls.every(([text]) => text === 'ab')).toBe(true);
  });

  test('rotated text is drawn through a rotated context and reports its bounding box', () => {
    const rotate = vi.fn();
    const translate = vi.fn();
    const { ctx, fillText } = createContext(6);
    Object.assign(ctx, { rotate, translate, save: vi.fn(), restore: vi.fn() });
    const size = renderCell(
      ctx,
      { left: 0, top: 0, width: 120, height: 60 },
      { value: 'abcdefghijkl', textRotation: 90 },
    );
    expect(rotate).toHaveBeenCalledWith(-Math.PI / 2);
    expect(fillText).toHaveBeenCalledTimes(1);
    // Vertical text needs more height than width.
    expect(size.height).toBeGreaterThan(size.width);
  });

  test('stacked text draws characters on successive lines and measures required height', () => {
    const { ctx, fillText } = createContext(6);
    const size = renderCell(
      ctx,
      { left: 0, top: 0, width: 120, height: 100 },
      { value: 'A😀B', textRotation: 255 },
    );
    expect(fillText.mock.calls.map(([text]) => text)).toEqual(['A', '😀', 'B']);
    expect(fillText.mock.calls[0][2]).toBeLessThan(fillText.mock.calls[1][2]);
    expect(fillText.mock.calls[1][2]).toBeLessThan(fillText.mock.calls[2][2]);
    expect(size.height).toBeGreaterThan(size.width);
  });
});
