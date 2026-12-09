import {
  applyPasteOperation,
  isBlankPasteCell,
  isPasteOperation,
  normalizePasteMode,
  transposeGrid,
  VALUE_PASTE_MODES,
} from '../paste';

describe('paste utilities', () => {
  test('recognizes paste operations and value-carrying modes', () => {
    expect(isPasteOperation('add')).toBe(true);
    expect(isPasteOperation('formats')).toBe(false);
    expect(VALUE_PASTE_MODES.has('all')).toBe(true);
    expect(VALUE_PASTE_MODES.has('comments')).toBe(false);
  });

  test.each([
    ['add', 10, 3, 13],
    ['subtract', 10, 3, 7],
    ['multiply', 10, 3, 30],
    ['divide', 10, 2, 5],
  ] as const)('applies %s operations', (operation, existing, source, expected) => {
    expect(applyPasteOperation(operation, existing, source)).toBe(expected);
  });

  test('handles empty, invalid, and divide-by-zero paste operands', () => {
    expect(applyPasteOperation('add', '', '')).toBe(0);
    expect(applyPasteOperation('add', 'text', 1)).toBeUndefined();
    expect(applyPasteOperation('divide', 10, 0)).toBe('#DIV/0!');
  });

  test('normalizes legacy paste modes', () => {
    expect(normalizePasteMode('transpose')).toEqual({
      content: 'all',
      options: { transpose: true },
    });
    expect(normalizePasteMode('skipBlanks')).toEqual({
      content: 'all',
      options: { skipBlanks: true },
    });
    expect(normalizePasteMode('multiply', { skipBlanks: true })).toEqual({
      content: 'values',
      options: { skipBlanks: true, operation: 'multiply' },
    });
    expect(normalizePasteMode('formats')).toEqual({
      content: 'formats',
      options: {},
    });
  });

  test('transposes ragged grids and identifies blank paste cells', () => {
    expect(transposeGrid([[1, 2], [3]], null)).toEqual([
      [1, 3],
      [2, null],
    ]);
    expect(isBlankPasteCell(undefined)).toBe(true);
    expect(isBlankPasteCell('', {})).toBe(true);
    expect(isBlankPasteCell('value')).toBe(false);
  });
});
