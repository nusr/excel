import type { ModelCellType, NamedStyle, StyleType, WorkbookTheme } from '../types';

export const DEFAULT_WORKBOOK_THEME: WorkbookTheme = {
  name: 'Office',
  colors: {
    text1: '#000000',
    background1: '#FFFFFF',
    text2: '#44546A',
    background2: '#E7E6E6',
    hyperlink: '#0563C1',
    followedHyperlink: '#954F72',
    accent1: '#4472C4',
    accent2: '#ED7D31',
    accent3: '#A5A5A5',
    accent4: '#FFC000',
    accent5: '#5B9BD5',
    accent6: '#70AD47',
  },
  fonts: {
    major: 'Arial',
    minor: 'Arial',
  },
};

export const WORKBOOK_THEMES: WorkbookTheme[] = [
  DEFAULT_WORKBOOK_THEME,
  {
    name: 'Ocean',
    colors: {
      ...DEFAULT_WORKBOOK_THEME.colors,
      accent1: '#0F6B78',
      accent2: '#36A9AE',
      accent3: '#5B8FA8',
      accent4: '#F2A65A',
    },
    fonts: { major: 'Trebuchet MS', minor: 'Arial' },
  },
  {
    name: 'Forest',
    colors: {
      ...DEFAULT_WORKBOOK_THEME.colors,
      accent1: '#548235',
      accent2: '#70AD47',
      accent3: '#A9D18E',
      accent4: '#C65911',
    },
    fonts: { major: 'Georgia', minor: 'Arial' },
  },
];

export const DEFAULT_NAMED_STYLES: NamedStyle[] = [
  {
    name: 'Title',
    style: { fontFamily: 'theme:major', fontSize: 18, isBold: true, fontColor: 'theme:accent1' },
  },
  {
    name: 'Heading 1',
    style: { fontFamily: 'theme:major', fontSize: 14, isBold: true, fontColor: 'theme:accent1' },
  },
  {
    name: 'Accent',
    style: { fillColor: 'theme:accent1', fontColor: '#FFFFFF', isBold: true },
  },
  {
    name: 'Good',
    style: { fillColor: '#E2F0D9', fontColor: '#375623' },
  },
  {
    name: 'Neutral',
    style: { fillColor: '#FFF2CC', fontColor: '#7F6000' },
  },
  {
    name: 'Bad',
    style: { fillColor: '#FCE4D6', fontColor: '#9C0006' },
  },
];

/**
 * Lightens (`tint > 0`) or darkens (`tint < 0`) a colour, the way Excel applies the `tint`
 * attribute of an OOXML colour: hue and saturation are kept and only the HLS lightness moves, so
 * `tint = 1` is white and `tint = -1` is black. Excel spells its six palette levels as
 * `tint="0.8"` / `"0.6"` / `"0.4"` (lighter 80 / 60 / 40 %) and `"-0.25"` / `"-0.5"`
 * (darker 25 / 50 %).
 *
 * Interpolating per RGB channel instead would misplace saturated colours — Office accent 2
 * darker 25 % is `#C55A11`, while a channel lerp yields `#B25E25` — so the HLS path is
 * deliberate, even though Excel peeks at its own 8-bit palette and can land 1–2 steps away.
 */
export function applyTint(color: string, tint: number): string {
  const hex = color.replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(hex) || !Number.isFinite(tint) || tint === 0) return color;
  const amount = Math.max(-1, Math.min(1, tint));
  const channels = [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const max = Math.max(...channels);
  const min = Math.min(...channels);
  const lightness = (max + min) / 2;
  const target = Math.max(
    0,
    Math.min(1, amount < 0 ? lightness * (1 + amount) : lightness * (1 - amount) + amount),
  );
  if (target === lightness) return `#${hex.toUpperCase()}`;
  const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1) || 1);
  let hue = 0;
  if (max !== min) {
    if (max === channels[0]) hue = ((channels[1] - channels[2]) / (max - min) + 6) % 6;
    else if (max === channels[1]) hue = (channels[2] - channels[0]) / (max - min) + 2;
    else hue = (channels[0] - channels[1]) / (max - min) + 4;
    hue /= 6;
  }
  // Each channel is 120° apart on the hue wheel; HLS → RGB for the new lightness.
  const toChannel = (offset: number) => {
    const k = (offset + hue * 12) % 12;
    const a = saturation * Math.min(target, 1 - target);
    return Math.round(
      255 * Math.max(0, Math.min(1, target - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))),
    );
  };
  const rgb = [toChannel(0), toChannel(8), toChannel(4)];
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

function themeColor(value: string, theme: WorkbookTheme): string {
  const [key, ...options] = value.slice('theme:'.length).split(';');
  const base =
    theme.colors[key] ??
    Object.entries(theme.colors).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1] ??
    value;
  const tint = options.find((option) => option.startsWith('tint='))?.slice('tint='.length);
  const amount = tint === undefined ? Number.NaN : Number(tint);
  return Number.isFinite(amount) && amount !== 0 ? applyTint(base, amount) : base;
}

function resolveThemeReferences(style: Partial<StyleType>, theme: WorkbookTheme) {
  const result = { ...style };
  for (const key of ['fontColor', 'fillColor'] as const) {
    const value = result[key];
    if (value?.startsWith('theme:')) result[key] = themeColor(value, theme);
  }
  if (result.fontFamily === 'theme:major') result.fontFamily = theme.fonts.major;
  if (result.fontFamily === 'theme:minor') result.fontFamily = theme.fonts.minor;
  for (const key of [
    'borderLeft',
    'borderRight',
    'borderTop',
    'borderBottom',
    'borderDiagonalUp',
    'borderDiagonalDown',
  ] as const) {
    const border = result[key];
    if (border?.color.startsWith('theme:')) {
      result[key] = { ...border, color: themeColor(border.color, theme) };
    }
  }
  return result;
}

export function resolveWorkbookCellStyle(
  cell: Partial<ModelCellType>,
  namedStyles: Record<string, NamedStyle>,
  theme: WorkbookTheme,
  baseStyle: Partial<StyleType> = {},
): Partial<StyleType> {
  const styleName = cell.styleName?.toLowerCase();
  const namedStyle = styleName
    ? (namedStyles[styleName] ??
      Object.values(namedStyles).find((item) => item.name.toLowerCase() === styleName) ??
      DEFAULT_NAMED_STYLES.find((item) => item.name.toLowerCase() === styleName))
    : undefined;
  const directStyle: Partial<StyleType> = {
    fontColor: cell.fontColor,
    fillColor: cell.fillColor,
    fontSize: cell.fontSize,
    fontFamily: cell.fontFamily,
    verticalAlign: cell.verticalAlign,
    horizontalAlign: cell.horizontalAlign,
    isWrapText: cell.isWrapText,
    underline: cell.underline,
    isItalic: cell.isItalic,
    isBold: cell.isBold,
    isStrike: cell.isStrike,
    numberFormat: cell.numberFormat,
    indent: cell.indent,
    textRotation: cell.textRotation,
    borderLeft: cell.borderLeft,
    borderRight: cell.borderRight,
    borderTop: cell.borderTop,
    borderBottom: cell.borderBottom,
    borderDiagonalUp: cell.borderDiagonalUp,
    borderDiagonalDown: cell.borderDiagonalDown,
    locked: cell.locked,
  };
  for (const key of Object.keys(directStyle) as Array<keyof StyleType>) {
    if (directStyle[key] === undefined) delete directStyle[key];
  }
  return resolveThemeReferences(
    {
      ...baseStyle,
      ...namedStyle?.style,
      ...directStyle,
    },
    theme,
  );
}
