import type { ModelCellType, NamedStyle, StyleType, WorkbookTheme } from '../types';

export const DEFAULT_WORKBOOK_THEME: WorkbookTheme = {
  name: 'Office',
  colors: {
    text1: '#000000',
    background1: '#FFFFFF',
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

function themeColor(value: string, theme: WorkbookTheme): string {
  const key = value.slice('theme:'.length);
  return (
    theme.colors[key] ??
    Object.entries(theme.colors).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1] ??
    value
  );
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
