import {
  applyTint,
  DEFAULT_WORKBOOK_THEME,
  resolveWorkbookCellStyle,
  WORKBOOK_THEMES,
} from '../workbookStyle';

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

describe('theme colours with tints', () => {
  /**
   * Excel's palette swatches for the six Office accent colours. Excel rounds them on its own
   * 8-bit palette, so a faithful HLS tint can sit a step or two away; a per-channel RGB lerp
   * misses far worse (accent 2 darker 25 % would be `#B25E25` instead of `#C55A11`).
   */
  const PALETTE: Array<[string, Array<[number, string]>]> = [
    [
      '#4472C4',
      [
        [0.8, '#D9E2F3'],
        [0.6, '#B4C7E7'],
        [0.4, '#8FAADC'],
        [-0.25, '#2F5597'],
        [-0.5, '#203864'],
      ],
    ],
    [
      '#ED7D31',
      [
        [0.8, '#FBE5D6'],
        [0.6, '#F8CBAD'],
        [0.4, '#F4B183'],
        [-0.25, '#C55A11'],
        [-0.5, '#833C0C'],
      ],
    ],
    [
      '#A5A5A5',
      [
        [0.8, '#EDEDED'],
        [0.6, '#D9D9D9'],
        [0.4, '#C9C9C9'],
        [-0.25, '#7B7B7B'],
        [-0.5, '#525252'],
      ],
    ],
    [
      '#FFC000',
      [
        [0.8, '#FFF2CC'],
        [0.6, '#FFE699'],
        [0.4, '#FFD966'],
        [-0.25, '#BF9000'],
        [-0.5, '#7F6000'],
      ],
    ],
    [
      '#5B9BD5',
      [
        [0.8, '#DEEBF7'],
        [0.6, '#BDD7EE'],
        [0.4, '#9DC3E6'],
        [-0.25, '#2E75B6'],
        [-0.5, '#1F4E79'],
      ],
    ],
    [
      '#70AD47',
      [
        [0.8, '#E2F0D9'],
        [0.6, '#C6E0B4'],
        [0.4, '#A9D08E'],
        [-0.25, '#548235'],
        [-0.5, '#375623'],
      ],
    ],
  ];
  const channels = (color: string) =>
    [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16));

  test('lightens and darkens a colour like Excel does', () => {
    // Excel's "accent1, lighter 40%" / "darker 25%" for the Office accent1.
    expect(applyTint('#4472C4', 0.4)).toBe('#8FAADC');
    expect(applyTint('#4472C4', -0.25)).toBe('#2F5597');
    expect(applyTint('#4472C4', 0)).toBe('#4472C4');
    expect(applyTint('not-a-colour', 0.4)).toBe('not-a-colour');
  });

  test('stays within one palette step of every lighter / darker swatch', () => {
    const misses: string[] = [];
    for (const [color, levels] of PALETTE) {
      for (const [tint, swatch] of levels) {
        const got = applyTint(color, tint);
        const delta = Math.max(
          ...channels(got).map((channel, index) => Math.abs(channel - channels(swatch)[index])),
        );
        if (delta > 2) misses.push(`${color} tint ${tint}: ${got} vs Excel ${swatch}`);
      }
    }
    expect(misses).toEqual([]);
  });

  test('reaches white and black, clamps out-of-range tints, and canonically cases hex', () => {
    expect(applyTint('#4472C4', 1)).toBe('#FFFFFF');
    expect(applyTint('#4472C4', -1)).toBe('#000000');
    expect(applyTint('#4472C4', 3)).toBe('#FFFFFF');
    expect(applyTint('#4472C4', -3)).toBe('#000000');
    expect(applyTint('#4472c4', 0.4)).toBe('#8FAADC');
    expect(applyTint('#4472c4', Number.NaN)).toBe('#4472c4');
  });

  test('resolves `theme:<slot>;tint=<n>` on named styles and borders', () => {
    const theme = {
      ...WORKBOOK_THEMES[0],
      colors: { ...WORKBOOK_THEMES[0].colors, accent1: '#4472C4' },
    };
    expect(
      resolveWorkbookCellStyle(
        { styleName: 'Tinted' },
        {
          tinted: {
            name: 'Tinted',
            style: {
              fontColor: 'theme:accent1;tint=0.4',
              borderBottom: { type: 'thin' as const, color: 'theme:accent1;tint=-0.25' },
            },
          },
        },
        theme,
      ),
    ).toMatchObject({
      fontColor: '#8FAADC',
      borderBottom: { type: 'thin', color: '#2F5597' },
    });
  });

  test('resolves the second text / background slots and the hyperlink colours', () => {
    const style = { styleName: 'Slots' };
    const namedStyles = {
      slots: {
        name: 'Slots',
        style: {
          fontColor: 'theme:text2',
          fillColor: 'theme:background2',
          borderTop: { type: 'thin' as const, color: 'theme:hyperlink' },
        },
      },
    };
    expect(resolveWorkbookCellStyle(style, namedStyles, DEFAULT_WORKBOOK_THEME)).toMatchObject({
      fontColor: '#44546A',
      fillColor: '#E7E6E6',
      borderTop: { type: 'thin', color: '#0563C1' },
    });
  });
});
