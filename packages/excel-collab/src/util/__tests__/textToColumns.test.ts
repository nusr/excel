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

  test.each([
    ['', [','], '"', ['']],
    ['\uFEFFa,b', [','], '"', ['\uFEFFa', 'b']],
    ['a"b"c,1', [','], '"', ['abc', '1']],
    ['"unclosed,field', [','], '"', ['unclosed,field']],
    ['a\nb,c', [','], '"', ['a\nb', 'c']],
    ["'a;b';c", [';'], "'", ['a;b', 'c']],
    ['a,b;c', [',', ';'], '"', ['a', 'b', 'c']],
  ])('preserves delimiter and quoting behavior for %j', (text, delimiters, qualifier, expected) => {
    expect(
      splitTextToColumns(text, {
        type: 'delimited',
        delimiters,
        textQualifier: qualifier,
      }),
    ).toEqual(expected);
  });
});
