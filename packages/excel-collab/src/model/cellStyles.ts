import {
  type ICellStyles,
  type IModel,
  type ModelJSON,
  type NamedStyle,
  type WorkbookTheme,
} from '../types';
import { DEFAULT_NAMED_STYLES, DEFAULT_WORKBOOK_THEME } from '../util';

function normalizeStyle(style: NamedStyle): NamedStyle {
  const name = style.name.trim();
  if (!name || name.length > 255) {
    throw new TypeError('A named style must have a name between 1 and 255 characters');
  }
  if (!style.style || typeof style.style !== 'object' || Array.isArray(style.style)) {
    throw new TypeError(`Named style "${name}" must contain a style object`);
  }
  return { name, style: { ...style.style } };
}

function normalizeTheme(theme: WorkbookTheme): WorkbookTheme {
  if (
    !theme ||
    typeof theme.name !== 'string' ||
    !theme.name.trim() ||
    !theme.colors ||
    typeof theme.colors !== 'object' ||
    !theme.fonts ||
    typeof theme.fonts.major !== 'string' ||
    !theme.fonts.major.trim() ||
    typeof theme.fonts.minor !== 'string' ||
    !theme.fonts.minor.trim()
  ) {
    throw new TypeError('A workbook theme requires a name, colors, and major/minor fonts');
  }
  for (const [name, color] of Object.entries(theme.colors)) {
    if (!name.trim() || !/^#[0-9a-f]{6}$/i.test(color)) {
      throw new TypeError(`Workbook theme color "${name}" must use #RRGGBB format`);
    }
  }
  if (Object.keys(theme.colors).length === 0) {
    throw new TypeError('A workbook theme must define at least one color');
  }
  return {
    name: theme.name.trim(),
    colors: { ...theme.colors },
    fonts: { major: theme.fonts.major.trim(), minor: theme.fonts.minor.trim() },
  };
}

export class CellStyles implements ICellStyles {
  constructor(private readonly model: IModel) {}

  fromJSON(json: ModelJSON) {
    const root = this.model.getRoot();
    const namedStyles = root.get('namedStyles');
    const themeMap = root.get('workbookTheme');
    namedStyles.clear();
    themeMap.clear();
    for (const style of Object.values(json.namedStyles ?? {}).map(normalizeStyle)) {
      const key = style.name.toLowerCase();
      if (namedStyles.has(key)) throw new TypeError(`Duplicate named style "${style.name}"`);
      namedStyles.set(key, style);
    }
    if (json.workbookTheme) {
      themeMap.set('theme', normalizeTheme(json.workbookTheme));
    }
  }

  getNamedStyles(): NamedStyle[] {
    const styles = new Map(DEFAULT_NAMED_STYLES.map((style) => [style.name.toLowerCase(), style]));
    for (const style of this.model.getRoot().get('namedStyles').values()) {
      styles.set(style.name.toLowerCase(), style);
    }
    return Array.from(styles.values(), (style) => ({
      name: style.name,
      style: { ...style.style },
    }));
  }

  setNamedStyle(value: NamedStyle): void {
    const style = normalizeStyle(value);
    this.model.transaction(() => {
      this.model.getRoot().get('namedStyles').set(style.name.toLowerCase(), style);
    });
  }

  applyNamedStyle(name: string, range: Parameters<ICellStyles['applyNamedStyle']>[1]): boolean {
    const style = this.getNamedStyles().find(
      (item) => item.name.toLowerCase() === name.trim().toLowerCase(),
    );
    if (!style) return false;
    this.model.updateCellStyle({ styleName: style.name }, range);
    return true;
  }

  getWorkbookTheme(): WorkbookTheme {
    const theme = this.model.getRoot().get('workbookTheme').get('theme');
    return normalizeTheme(theme ?? DEFAULT_WORKBOOK_THEME);
  }

  setWorkbookTheme(value: WorkbookTheme): void {
    const theme = normalizeTheme(value);
    this.model.transaction(() => {
      this.model.getRoot().get('workbookTheme').set('theme', theme);
    });
  }
}
