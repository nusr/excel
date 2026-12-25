import { zipSync } from 'fflate';
import { readSheetExtras } from '../sheetXml';

const encoder = new TextEncoder();

const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function buildPackage(drawingXml: string): Uint8Array {
  return zipSync({
    'xl/workbook.xml': encoder.encode(
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': encoder.encode(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    'xl/worksheets/sheet1.xml': encoder.encode(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><drawing r:id="rId1"/></worksheet>`,
    ),
    'xl/worksheets/_rels/sheet1.xml.rels': encoder.encode(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`,
    ),
    'xl/drawings/drawing1.xml': encoder.encode(drawingXml),
  });
}

function anchor(from: { col: number; row: number }, body: string): string {
  return `<xdr:twoCellAnchor><xdr:from><xdr:col>${from.col}</xdr:col><xdr:colOff>9525</xdr:colOff><xdr:row>${from.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${from.col + 3}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${from.row + 3}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${body}<xdr:clientData/></xdr:twoCellAnchor>`;
}

describe('sheetXml shapes', () => {
  test('parses shape geometry, colors, text and text boxes', () => {
    const shapeBody = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="Rounded"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm rot="900000"><a:ext cx="1143000" cy="762000"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="ff0000"/></a:solidFill><a:ln w="25400"><a:solidFill><a:srgbClr val="00ff00"/></a:solidFill></a:ln></xdr:spPr><xdr:txBody><a:p><a:r><a:rPr sz="1400" b="1" i="true"><a:solidFill><a:srgbClr val="0000ff"/></a:solidFill></a:rPr><a:t>Hi</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const textBoxBody = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="3" name="Text"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="857250" cy="571500"/></a:xfrm><a:prstGeom prst="rect"/><a:ln><a:noFill/></a:ln></xdr:spPr><xdr:txBody><a:p><a:r><a:t>Caption</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const themedBody = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="4" name="Themed"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="ellipse"/></xdr:spPr><xdr:style><a:lnRef idx="0"/><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef></xdr:style></xdr:sp>`;
    const data = buildPackage(
      `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}">${anchor({ col: 1, row: 2 }, shapeBody)}${anchor({ col: 4, row: 6 }, textBoxBody)}${anchor({ col: 7, row: 9 }, themedBody)}</xdr:wsDr>`,
    );

    const [shape, textBox, themed] = readSheetExtras(data).shapes('Sheet1', 'sheet-1');
    expect(shape).toMatchObject({
      title: 'Rounded',
      type: 'shape',
      shapeType: 'roundRect',
      sheetId: 'sheet-1',
      fromCol: 1,
      fromRow: 2,
      width: 120,
      height: 80,
      imageAngle: 15,
      shapeFillColor: '#FF0000',
      shapeLineColor: '#00FF00',
      shapeLineWidth: 2,
      shapeText: 'Hi',
      shapeTextColor: '#0000FF',
      shapeFontSize: 14,
      shapeFontBold: true,
      shapeFontItalic: true,
    });
    expect(textBox).toMatchObject({
      title: 'Text',
      type: 'shape',
      shapeType: 'textBox',
      shapeText: 'Caption',
      width: 90,
      height: 60,
    });
    expect(themed).toMatchObject({
      title: 'Themed',
      shapeType: 'ellipse',
      shapeFillColor: '#4472C4',
      width: 100,
      height: 50,
    });
  });

  test('reads character spacing from the run properties', () => {
    const wide = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="5" name="Wide"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr><xdr:txBody><a:p><a:r><a:rPr sz="1100" spc="250"/><a:t>Wide</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const tight = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="6" name="Tight"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr><xdr:txBody><a:p><a:r><a:rPr sz="1100" spc="-150"/><a:t>Tight</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const plain = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="7" name="Plain"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr><xdr:txBody><a:p><a:r><a:rPr sz="1100"/><a:t>Plain</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const data = buildPackage(
      `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}">${anchor({ col: 0, row: 0 }, wide)}${anchor({ col: 3, row: 0 }, tight)}${anchor({ col: 6, row: 0 }, plain)}</xdr:wsDr>`,
    );

    const [wideShape, tightShape, plainShape] = readSheetExtras(data).shapes('Sheet1', 'sheet-1');
    expect(wideShape).toMatchObject({ shapeText: 'Wide', shapeTextSpacing: 2.5 });
    expect(tightShape).toMatchObject({ shapeText: 'Tight', shapeTextSpacing: -1.5 });
    // No `spc` means no spacing at all, so the field stays absent instead of becoming 0.
    expect(plainShape?.shapeTextSpacing).toBeUndefined();
  });

  test('parses multi-run rich text into per-run colors', () => {
    const rich = `<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="8" name="Rich"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr><xdr:txBody><a:p><a:r><a:rPr sz="1100"><a:solidFill><a:srgbClr val="ff0000"/></a:solidFill></a:rPr><a:t>Red </a:t></a:r><a:r><a:rPr sz="1100"><a:solidFill><a:srgbClr val="00ff00"/></a:solidFill></a:rPr><a:t>Green</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    const data = buildPackage(
      `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}">${anchor({ col: 0, row: 0 }, rich)}</xdr:wsDr>`,
    );

    const [shape] = readSheetExtras(data).shapes('Sheet1', 'sheet-1');
    expect(shape).toMatchObject({
      shapeText: 'Red Green',
      shapeTextColor: '#FF0000',
      shapeTextRuns: [
        { text: 'Red ', color: '#FF0000' },
        { text: 'Green', color: '#00FF00' },
      ],
    });
  });

  test('imports SmartArt as a static placeholder', () => {
    const smartArtBody = `<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="4" name="Diagram"/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="1143000"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
    const data = buildPackage(
      `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}" xmlns:r="${R}">${anchor({ col: 3, row: 8 }, smartArtBody)}</xdr:wsDr>`,
    );

    const [shape] = readSheetExtras(data).shapes('Sheet1', 'sheet-1');
    expect(shape).toMatchObject({
      title: 'SmartArt',
      type: 'shape',
      shapeType: 'rect',
      shapeText: 'SmartArt',
      width: 200,
      height: 120,
      fromCol: 3,
      fromRow: 8,
    });
  });
});
