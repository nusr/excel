import { applyFlashFillPattern, inferFlashFillPattern } from '../flashFill';

describe('Flash Fill patterns', () => {
  test('reorders source words and retains literal separators', () => {
    const pattern = inferFlashFillPattern(
      ['Ada Lovelace', 'Grace Hopper'],
      ['Lovelace, Ada', 'Hopper, Grace'],
    );

    expect(pattern).toBeDefined();
    if (!pattern) throw new Error('Expected a pattern for reordered names');
    expect(applyFlashFillPattern('Linus Torvalds', pattern)).toBe('Torvalds, Linus');
  });

  test('infers prefix and case transformations', () => {
    const pattern = inferFlashFillPattern(
      ['John Smith', 'grace hopper'],
      ['J. SMITH', 'G. HOPPER'],
    );

    expect(pattern).toBeDefined();
    if (!pattern) throw new Error('Expected a pattern for transformed names');
    expect(applyFlashFillPattern('ada lovelace', pattern)).toBe('A. LOVELACE');
  });

  test('rejects constant and ambiguous examples', () => {
    expect(inferFlashFillPattern(['Ada Lovelace', 'Grace Hopper'], ['Guest', 'Guest'])).toBe(
      undefined,
    );
    expect(inferFlashFillPattern(['Kim Kim', 'Lee Lee'], ['Kim', 'Lee'])).toBe(undefined);
  });

  test('rejects inconsistent example shapes and missing source tokens', () => {
    expect(
      inferFlashFillPattern(['Ada Lovelace', 'Grace Hopper'], ['Lovelace, Ada', 'Hopper-Ada']),
    ).toBeUndefined();
    const pattern = inferFlashFillPattern(
      ['Ada Lovelace', 'Grace Hopper'],
      ['Lovelace, Ada', 'Hopper, Grace'],
    );
    expect(pattern && applyFlashFillPattern('NoName', pattern)).toBeUndefined();
  });
});
