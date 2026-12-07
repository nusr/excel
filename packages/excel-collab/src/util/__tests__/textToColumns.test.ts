import { splitTextToColumns } from '../textToColumns';

describe('splitTextToColumns', () => {
  test('splits delimited text without breaking quoted values or escaped quotes', () => {
    expect(
      splitTextToColumns('a,"b,c","say ""hi"""', {
        type: 'delimited',
        delimiters: [','],
      }),
    ).toEqual(['a', 'b,c', 'say "hi"']);
  });

  test('can coalesce adjacent delimiters and sort fixed-width break positions', () => {
    expect(
      splitTextToColumns('a,,b', {
        type: 'delimited',
        delimiters: [','],
        consecutive: true,
      }),
    ).toEqual(['a', 'b']);
    expect(splitTextToColumns('abcdef', { type: 'fixedWidth', breaks: [4, 2, 2, 0] })).toEqual([
      'ab',
      'cd',
      'ef',
    ]);
  });
});
