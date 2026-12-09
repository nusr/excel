import { resolveWorkbookCellStyle, DEFAULT_WORKBOOK_THEME } from '../workbookStyle';

describe('resolveWorkbookCellStyle', () => {
  test('merges theme, named style, and direct formatting in precedence order', () => {
    const theme = {
      ...DEFAULT_WORKBOOK_THEME,
      colors: { ...DEFAULT_WORKBOOK_THEME.colors, accent1: '#123456' },
      fonts: { major: 'Georgia', minor: 'Arial' },
    };

    expect(
      resolveWorkbookCellStyle(
        { styleName: 'Title', fontSize: 12, fillColor: '#ABCDEF' },
        {
          title: {
            name: 'Title',
            style: {
              fontFamily: 'theme:major',
              fontSize: 18,
              fontColor: 'theme:accent1',
              fillColor: '#FFFFFF',
              isBold: true,
            },
          },
        },
        theme,
      ),
    ).toMatchObject({
      fontFamily: 'Georgia',
      fontSize: 12,
      fontColor: '#123456',
      fillColor: '#ABCDEF',
      isBold: true,
    });
  });

  test('resolves built-in styles against the active workbook theme', () => {
    const theme = {
      ...DEFAULT_WORKBOOK_THEME,
      colors: { ...DEFAULT_WORKBOOK_THEME.colors, accent1: '#0F6B78' },
    };
    expect(resolveWorkbookCellStyle({ styleName: 'Accent' }, {}, theme)).toMatchObject({
      fillColor: '#0F6B78',
      fontColor: '#FFFFFF',
    });
  });
});
