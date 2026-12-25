import { unzipSync, zipSync } from 'fflate';
import {
  injectWorkbookStyles,
  parseNamedStyles,
  parseWorkbookTheme,
  readSheetExtras,
} from '../sheetXml';
import { convertToXLSXData } from '../exportExcel';
import { importExcel } from '../importExcel';
import { initHeadlessController } from '../../../controller/headless';
import { getWorksheetKey, WORKBOOK_THEMES } from '../../../util';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Trimmed down `xl/theme/theme1.xml` as Excelize writes it. */
const OFFICE_THEME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="5B9BD5"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="4472C4"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light" panose="020F0302020204030204"/><a:ea typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri" panose="020F0502020204030204"/><a:ea typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/** Trimmed down `xl/styles.xml` as Excelize writes it, with one bold / filled cell style. */
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font><font><b val="1"/><sz val="18"/><name val="Calibri Light"/><color rgb="FF5B9BD5"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF5B9BD5"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="true" applyFill="true"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function buildPackage(): Uint8Array {
  return zipSync({
    'xl/theme/theme1.xml': encoder.encode(OFFICE_THEME_XML),
    'xl/styles.xml': encoder.encode(STYLES_XML),
  });
}

describe('workbook theme and named style parts', () => {
  test('injects the workbook theme into xl/theme/theme1.xml', () => {
    const data = injectWorkbookStyles(buildPackage(), { theme: WORKBOOK_THEMES[1] });
    const theme = parseWorkbookTheme(unzipSync(data));
    expect(theme).toEqual({
      name: 'Ocean',
      colors: {
        text1: '#000000',
        background1: '#FFFFFF',
        text2: '#44546A',
        background2: '#E7E6E6',
        accent1: '#0F6B78',
        accent2: '#36A9AE',
        accent3: '#5B8FA8',
        accent4: '#F2A65A',
        accent5: '#5B9BD5',
        accent6: '#70AD47',
      },
      fonts: { major: 'Trebuchet MS', minor: 'Arial' },
    });
    const xml = decoder.decode(unzipSync(data)['xl/theme/theme1.xml']);
    // The rest of Excel's theme (dk2 / lt2 / format scheme) must survive the patch.
    expect(xml).toContain('<a:dk2><a:srgbClr val="44546A"/></a:dk2>');
    expect(xml).toContain('<a:fmtScheme name="Ocean">');
    expect(xml).toContain('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"');
  });

  test('injects named styles and links the cell style that resolves to them', () => {
    const data = injectWorkbookStyles(buildPackage(), {
      namedStyles: [{ name: 'Ocean Title', styleIndex: 1 }],
      cellStyles: { 1: 'Ocean Title' },
    });
    const files = unzipSync(data);
    const parsed = parseNamedStyles(files);
    expect(parsed.namedStyles).toEqual([
      {
        name: 'Ocean Title',
        style: {
          fontSize: 18,
          fontFamily: 'Calibri Light',
          isBold: true,
          fontColor: '#5B9BD5',
          fillColor: '#5B9BD5',
        },
      },
    ]);
    expect(parsed.styleNames).toEqual({ 1: 'Ocean Title' });

    const xml = decoder.decode(files['xl/styles.xml']);
    // Excelize's own style table is preserved; the named style is appended to it.
    expect(xml).toContain('<cellStyleXfs count="2">');
    expect(xml).toContain('<cellXfs count="2">');
    expect(xml).toContain('<cellStyle name="Normal" xfId="0" builtinId="0"/>');
    expect(xml).toContain('<cellStyle name="Ocean Title" xfId="1" builtinId="0"/>');
    expect(xml).toContain('fillId="2" borderId="0" xfId="1"');
  });

  test('leaves the package untouched when there is nothing to write', () => {
    const data = buildPackage();
    expect(injectWorkbookStyles(data, {})).toBe(data);
  });

  test('exposes the parts through readSheetExtras', () => {
    const data = injectWorkbookStyles(buildPackage(), {
      theme: WORKBOOK_THEMES[2],
      namedStyles: [{ name: 'Forest Title', styleIndex: 1 }],
    });
    const extras = readSheetExtras(data);
    expect(extras.workbookTheme()?.name).toBe('Forest');
    expect(extras.namedStyles().namedStyles.map((style) => style.name)).toEqual(['Forest Title']);
  });

  test('writes theme references for a named style defined with theme: colours and fonts', () => {
    const data = injectWorkbookStyles(buildPackage(), {
      namedStyles: [
        {
          name: 'Theme Accent',
          styleIndex: 1,
          style: {
            fontFamily: 'theme:major',
            fontColor: 'theme:accent2',
            fillColor: 'theme:accent2',
            isBold: true,
          },
        },
      ],
    });
    const files = unzipSync(data);
    const xml = decoder.decode(files['xl/styles.xml']);
    // accent2 is index 5 in OOXML's clrScheme order (lt1, dk1, lt2, dk2, accent1…6).
    expect(xml).toContain('<fgColor theme="5"/>');
    expect(xml).toContain('<color theme="5"/>');
    expect(xml).toContain('<name val="+mj-lt"/>');
    // The theme entries are copies: no colour element carries both a theme index and an rgb.
    for (const match of xml.matchAll(/<(?:color|fgColor)\b([^>]*)\/>/g)) {
      if (/\btheme="/.test(match[1])) expect(match[1]).not.toContain('rgb=');
    }
    expect(parseNamedStyles(files).namedStyles).toEqual([
      {
        name: 'Theme Accent',
        style: {
          fontSize: 18,
          fontFamily: 'theme:major',
          isBold: true,
          fontColor: 'theme:accent2',
          fillColor: 'theme:accent2',
        },
      },
    ]);
  });

  test('keeps explicit RGB colours on a named style', () => {
    const data = injectWorkbookStyles(buildPackage(), {
      namedStyles: [
        { name: 'Plain Accent', styleIndex: 1, style: { fontColor: '#5B9BD5', isBold: true } },
      ],
    });
    const files = unzipSync(data);
    const xml = decoder.decode(files['xl/styles.xml']);
    // No theme entries are added, so the resolved font / fill are reused as they are.
    expect(xml).toContain('<color rgb="FF5B9BD5"/>');
    expect(xml).toContain('<fgColor rgb="FF5B9BD5"/>');
    expect(xml).toContain('<fonts count="2">');
    expect(xml).toContain('<fills count="3">');
    expect(parseNamedStyles(files).namedStyles).toEqual([
      {
        name: 'Plain Accent',
        style: {
          fontSize: 18,
          fontFamily: 'Calibri Light',
          isBold: true,
          fontColor: '#5B9BD5',
          fillColor: '#5B9BD5',
        },
      },
    ]);
  });
});

describe('named style round trip', () => {
  test('preserves the theme, the named styles and the cell style name', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setWorkbookTheme(WORKBOOK_THEMES[1]);
    controller.setNamedStyle({
      name: 'Ocean Title',
      style: { fontFamily: 'theme:major', fontSize: 20, isBold: true, fontColor: 'theme:accent1' },
    });
    const range = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    controller.setCell([['Quarterly']], [[{}]], range);
    expect(controller.applyNamedStyle('Ocean Title', range)).toBe(true);
    expect(controller.getCell(range)?.styleName).toBe('Ocean Title');

    const model = await importExcel(await convertToXLSXData(controller));

    expect(model.workbookTheme).toMatchObject({ name: 'Ocean' });
    expect(model.workbookTheme?.colors.accent1).toBe('#0F6B78');
    expect(model.workbookTheme?.fonts.major).toBe('Trebuchet MS');
    const names = Object.values(model.namedStyles ?? {}).map((style) => style.name);
    expect(names).toContain('Ocean Title');
    const importedSheetId = Object.values(model.workbook)[0].sheetId;
    expect(model.worksheets[getWorksheetKey(importedSheetId, 0, 0)]).toMatchObject({
      value: 'Quarterly',
      styleName: 'Ocean Title',
      fontSize: 20,
      fontFamily: 'Trebuchet MS',
      fontColor: '#0F6B78',
      isBold: true,
    });

    const restored = initHeadlessController();
    restored.fromJSON(model);
    expect(restored.getWorkbookTheme()).toEqual(model.workbookTheme);
    // The named style definition keeps its `theme:` references; only cells are resolved.
    expect(
      restored.getNamedStyles().find((style) => style.name === 'Ocean Title')?.style,
    ).toMatchObject({
      fontSize: 20,
      fontFamily: 'theme:major',
      fontColor: 'theme:accent1',
      isBold: true,
    });
    expect(restored.getCell({ ...range, sheetId: importedSheetId })?.styleName).toBe('Ocean Title');
  });

  test('keeps theme:accent2 and the theme font on a named style across export and import', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    controller.setWorkbookTheme(WORKBOOK_THEMES[1]);
    controller.setNamedStyle({
      name: 'Accent Note',
      style: {
        fontFamily: 'theme:major',
        fontColor: 'theme:accent2',
        fillColor: 'theme:accent2',
        isBold: true,
      },
    });
    const range = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    controller.setCell([['Note']], [[{}]], range);
    expect(controller.applyNamedStyle('Accent Note', range)).toBe(true);

    const exported = await convertToXLSXData(controller);
    const stylesXml = decoder.decode(unzipSync(exported)['xl/styles.xml']);
    expect(stylesXml).toContain('<color theme="5"/>');
    expect(stylesXml).toContain('<fgColor theme="5"/>');
    expect(stylesXml).toContain('<name val="+mj-lt"/>');
    expect(
      parseNamedStyles(unzipSync(exported)).namedStyles.find(
        (style) => style.name === 'Accent Note',
      )?.style,
    ).toMatchObject({
      fontFamily: 'theme:major',
      isBold: true,
      fontColor: 'theme:accent2',
      fillColor: 'theme:accent2',
    });
    const model = await importExcel(exported);
    expect(model.namedStyles?.['accent note']?.style).toMatchObject({
      fontFamily: 'theme:major',
      fontColor: 'theme:accent2',
      fillColor: 'theme:accent2',
    });
    // The resolved appearance of the cell is unchanged.
    const importedSheetId = Object.values(model.workbook)[0].sheetId;
    expect(model.worksheets[getWorksheetKey(importedSheetId, 0, 0)]).toMatchObject({
      value: 'Note',
      styleName: 'Accent Note',
      fontFamily: 'Trebuchet MS',
      fontColor: '#36A9AE',
      fillColor: '#36A9AE',
    });
  });
});

/** Styles part with a bordered cell style, so themed border sides can be exercised. */
const BORDER_STYLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color theme="4"/></left><right/><top/><bottom style="medium"/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="true"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function buildBorderPackage(): Uint8Array {
  return zipSync({
    'xl/theme/theme1.xml': encoder.encode(OFFICE_THEME_XML),
    'xl/styles.xml': encoder.encode(BORDER_STYLES_XML),
  });
}

describe('named style theme tints', () => {
  test('writes tint and the text / background slots back as theme references', () => {
    const data = injectWorkbookStyles(buildPackage(), {
      namedStyles: [
        {
          name: 'Tinted Band',
          styleIndex: 1,
          style: {
            fontColor: 'theme:text2;tint=0.4',
            fillColor: 'theme:background2',
            isBold: true,
          },
        },
      ],
    });
    const xml = decoder.decode(unzipSync(data)['xl/styles.xml']);
    // dk2 is 3 and lt2 is 2 in OOXML's numbering (lt1, dk1, lt2, dk2, accents…).
    expect(xml).toContain('<color theme="3" tint="0.4"/>');
    expect(xml).toContain('<fgColor theme="2"/>');
    expect(parseNamedStyles(unzipSync(data)).namedStyles[0].style).toMatchObject({
      fontColor: 'theme:text2;tint=0.4',
      fillColor: 'theme:background2',
    });
  });

  test('copies a border entry so its themed sides keep the reference and tint', () => {
    const data = injectWorkbookStyles(buildBorderPackage(), {
      namedStyles: [
        {
          name: 'Accent Rule',
          styleIndex: 1,
          style: {
            borderLeft: { type: 'thin', color: 'theme:accent1;tint=0.4' },
            borderBottom: { type: 'thin', color: 'theme:accent2' },
          },
        },
      ],
    });
    const files = unzipSync(data);
    const xml = decoder.decode(files['xl/styles.xml']);
    expect(xml).toContain('<borders count="3">');
    expect(xml).toContain('<left style="thin"><color theme="4" tint="0.4"/></left>');
    // The side keeps the named style's own border type, not the base border's.
    expect(xml).toContain('<bottom style="thin"><color theme="5"/></bottom>');
    // The cell xf points at the themed copy instead of the original border.
    expect(xml).toContain('borderId="2"');
    expect(parseNamedStyles(files).namedStyles[0].style).toMatchObject({
      borderLeft: { type: 'thin', color: 'theme:accent1;tint=0.4' },
      borderBottom: { type: 'thin', color: 'theme:accent2' },
    });
  });
});

describe('named styles that share a format', () => {
  test('keeps both names when two named styles format identically', async () => {
    const controller = initHeadlessController();
    controller.addSheet();
    const sheetId = controller.getCurrentSheetId();
    const style = { isBold: true, fontSize: 12 };
    controller.setNamedStyle({ name: 'Band A', style });
    controller.setNamedStyle({ name: 'Band B', style });
    controller.setCell([['A'], ['B']], [[{}], [{}]], {
      row: 0,
      col: 0,
      rowCount: 2,
      colCount: 1,
      sheetId,
    });
    const rangeA = { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId };
    const rangeB = { row: 1, col: 0, rowCount: 1, colCount: 1, sheetId };
    expect(controller.applyNamedStyle('Band A', rangeA)).toBe(true);
    expect(controller.applyNamedStyle('Band B', rangeB)).toBe(true);

    const model = await importExcel(await convertToXLSXData(controller));

    expect(Object.values(model.namedStyles ?? {}).map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['Band A', 'Band B']),
    );
    const importedSheetId = Object.values(model.workbook)[0].sheetId;
    const key = (row: number) => getWorksheetKey(importedSheetId, row, 0);
    expect(model.worksheets[key(0)]).toMatchObject({ value: 'A', styleName: 'Band A' });
    expect(model.worksheets[key(1)]).toMatchObject({ value: 'B', styleName: 'Band B' });
  });
});
