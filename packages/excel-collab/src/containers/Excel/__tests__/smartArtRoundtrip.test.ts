import { unzipSync, zipSync } from 'fflate';
import { convertToData, convertToXLSXData } from '../exportExcel';
import { importExcel } from '../importExcel';
import { initHeadlessController } from '../../../controller/headless';
import type { DrawingElement, IController, SmartArtSource } from '../../../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';

const DRAWING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml';
const DIAGRAM_CONTENT_TYPES: Record<string, string> = {
  'xl/diagrams/data1.xml':
    'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml',
  'xl/diagrams/layout1.xml':
    'application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml',
  'xl/diagrams/quickStyle1.xml':
    'application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml',
  'xl/diagrams/colors1.xml':
    'application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml',
  'xl/diagrams/drawing1.xml':
    'application/vnd.openxmlformats-officedocument.drawingml.diagramDrawing+xml',
};
const DIAGRAM_RELATIONSHIPS: Record<string, string> = {
  data: `${R}/diagramData`,
  layout: `${R}/diagramLayout`,
  quickStyle: `${R}/diagramQuickStyle`,
  colors: `${R}/diagramColors`,
};

/** One SmartArt object: a two-cell anchor holding only a `graphicFrame`. */
const SMART_ART_DRAWING =
  `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}" xmlns:r="${R}" xmlns:dgm="${DGM}">` +
  '<xdr:twoCellAnchor>' +
  '<xdr:from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
  '<xdr:to><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>9</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
  '<xdr:graphicFrame macro="">' +
  '<xdr:nvGraphicFramePr><xdr:cNvPr id="4" name="Diagram 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>' +
  '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="1143000"/></xdr:xfrm>' +
  `<a:graphic><a:graphicData uri="${DGM}">` +
  '<dgm:relIds r:dm="rId1" r:lo="rId2" r:qs="rId3" r:cs="rId4"/>' +
  '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/>' +
  '</xdr:twoCellAnchor></xdr:wsDr>';

const SMART_ART_DRAWING_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS}">` +
  `<Relationship Id="rId1" Type="${DIAGRAM_RELATIONSHIPS.data}" Target="../diagrams/data1.xml"/>` +
  `<Relationship Id="rId2" Type="${DIAGRAM_RELATIONSHIPS.layout}" Target="../diagrams/layout1.xml"/>` +
  `<Relationship Id="rId3" Type="${DIAGRAM_RELATIONSHIPS.quickStyle}" Target="../diagrams/quickStyle1.xml"/>` +
  `<Relationship Id="rId4" Type="${DIAGRAM_RELATIONSHIPS.colors}" Target="../diagrams/colors1.xml"/>` +
  '</Relationships>';

/** The pre-rendered fallback drawing a diagram data part points at. */
const SMART_ART_PARTS: Record<string, string> = {
  'xl/diagrams/data1.xml': `<dgm:dataModel xmlns:dgm="${DGM}" xmlns:a="${A}"><dgm:ptLst/><dgm:cnxLst/></dgm:dataModel>`,
  'xl/diagrams/layout1.xml':
    `<dgm:layoutDef xmlns:dgm="${DGM}" uniqueId="{00000000-0000-0000-0000-000000000001}">` +
    '<dgm:title val=""/><dgm:desc val=""/><dgm:catLst/><dgm:sampDataLst/><dgm:styleDataLst/>' +
    '<dgm:clrDataLst/><dgm:layoutNode/></dgm:layoutDef>',
  'xl/diagrams/quickStyle1.xml': `<dgm:styleDef xmlns:dgm="${DGM}" uniqueId="{00000000-0000-0000-0000-000000000002}"/>`,
  'xl/diagrams/colors1.xml': `<dgm:colorsDef xmlns:dgm="${DGM}" uniqueId="{00000000-0000-0000-0000-000000000003}"/>`,
  'xl/diagrams/drawing1.xml': `<a:drawing xmlns:a="${A}"/>`,
};
const SMART_ART_DATA_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS}">` +
  `<Relationship Id="rId1" Type="${R}/diagramDrawing" Target="drawing1.xml"/>` +
  '</Relationships>';

function shape(uuid: string, sheetId: string): DrawingElement {
  return {
    uuid,
    title: 'Box',
    type: 'shape',
    shapeType: 'rect',
    sheetId,
    fromCol: 2,
    fromRow: 4,
    marginX: 0,
    marginY: 0,
    width: 200,
    height: 120,
    originWidth: 200,
    originHeight: 120,
    shapeText: 'Hello',
  };
}

/** A controller whose sheet already has a drawing part, so the fixture can be spliced in. */
async function basePackage(): Promise<Uint8Array> {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell([['Budget', 1]], [[{}, {}]], {
    row: 0,
    col: 0,
    rowCount: 1,
    colCount: 2,
    sheetId,
  });
  controller.addDrawing(shape('shape-1', sheetId));
  return convertToXLSXData(controller);
}

function addOverride(files: Record<string, Uint8Array>, path: string, contentType: string) {
  const xml = decoder.decode(files['[Content_Types].xml']);
  if (xml.includes(`PartName="/${path}"`)) return;
  const closing = xml.lastIndexOf('</Types>');
  files['[Content_Types].xml'] = encoder.encode(
    `${xml.slice(0, closing)}<Override PartName="/${path}" ContentType="${contentType}"/>${xml.slice(closing)}`,
  );
}

/** Turns the exported package into one a user would get from a workbook holding a SmartArt. */
function withSmartArt(data: Uint8Array): Uint8Array {
  const files = unzipSync(data);
  files['xl/drawings/drawing1.xml'] = encoder.encode(SMART_ART_DRAWING);
  files['xl/drawings/_rels/drawing1.xml.rels'] = encoder.encode(SMART_ART_DRAWING_RELS);
  for (const [path, xml] of Object.entries(SMART_ART_PARTS)) {
    files[path] = encoder.encode(xml);
    addOverride(files, path, DIAGRAM_CONTENT_TYPES[path]);
  }
  files['xl/diagrams/_rels/data1.xml.rels'] = encoder.encode(SMART_ART_DATA_RELS);
  addOverride(files, 'xl/drawings/drawing1.xml', DRAWING_CONTENT_TYPE);
  return zipSync(files);
}

function drawingPath(files: Record<string, Uint8Array>): string {
  return Object.keys(files)
    .filter((path) => /^xl\/drawings\/drawing\d+\.xml$/.test(path))
    .sort()[0];
}

function diagramParts(files: Record<string, Uint8Array>): string[] {
  return Object.keys(files)
    .filter((path) => path.startsWith('xl/diagrams/'))
    .sort();
}

function smartArtSources(model: { smartArt?: Record<string, SmartArtSource[]> }) {
  return Object.values(model.smartArt ?? {}).flat();
}

function xmlOf(files: Record<string, Uint8Array>, path: string): string {
  return files[path] ? decoder.decode(files[path]) : '';
}

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

function elements(doc: Document, local: string): Element[] {
  return Array.from(doc.getElementsByTagName('*')).filter((element) => element.localName === local);
}

function drawingRelationships(files: Record<string, Uint8Array>): string {
  return xmlOf(files, 'xl/drawings/_rels/drawing1.xml.rels');
}

function hasDiagramRelationship(xml: string, role: keyof typeof DIAGRAM_RELATIONSHIPS): boolean {
  return xml.includes(`Type="${DIAGRAM_RELATIONSHIPS[role]}"`);
}

describe('SmartArt round trip', () => {
  test('imports a graphicFrame as a placeholder and captures its source', async () => {
    const model = await importExcel(withSmartArt(await basePackage()));
    const drawings = Object.values(model.drawings ?? {});
    expect(drawings).toHaveLength(1);
    expect(drawings[0]).toMatchObject({
      title: 'SmartArt',
      type: 'shape',
      shapeType: 'rect',
      shapeText: 'SmartArt',
      fromCol: 2,
      fromRow: 4,
      width: 200,
      height: 120,
    });

    const [source] = smartArtSources(model);
    expect(source).toBeDefined();
    expect(source.uuid).toBe(drawings[0].uuid);
    expect(source.relationshipIds).toEqual({
      data: 'rId1',
      layout: 'rId2',
      quickStyle: 'rId3',
      colors: 'rId4',
    });
    expect(source.frame).toContain('graphicFrame');
    expect(source.parts.map((part) => part.name).sort()).toEqual([
      '_rels/data1.xml.rels',
      'colors1.xml',
      'data1.xml',
      'drawing1.xml',
      'layout1.xml',
      'quickStyle1.xml',
    ]);
    expect(partsOf(source, 'data')).toHaveLength(1);
  });

  test('writes the diagram parts, relationships and graphicFrame back', async () => {
    const model = await importExcel(withSmartArt(await basePackage()));
    const controller = initHeadlessController();
    controller.fromJSON(model);
    // The captured source stays runtime-only state on the model.
    expect(controller.toJSON().smartArt).toBeUndefined();

    const files = unzipSync(await convertToXLSXData(controller));

    const drawing = parse(xmlOf(files, drawingPath(files)));
    expect(elements(drawing, 'graphicFrame')).toHaveLength(1);
    // The placeholder must not survive as an ordinary shape next to the restored diagram.
    expect(elements(drawing, 'sp')).toHaveLength(0);
    const [frame] = elements(drawing, 'graphicFrame');
    expect(frame.parentElement?.localName).toBe('twoCellAnchor');
    expect(elements(drawing, 'from')).toHaveLength(1);
    expect(elements(drawing, 'to')).toHaveLength(1);

    expect(diagramParts(files)).toEqual([
      'xl/diagrams/_rels/data1.xml.rels',
      'xl/diagrams/colors1.xml',
      'xl/diagrams/data1.xml',
      'xl/diagrams/drawing1.xml',
      'xl/diagrams/layout1.xml',
      'xl/diagrams/quickStyle1.xml',
    ]);
    const contentTypes = parse(xmlOf(files, '[Content_Types].xml'));
    const overrides = elements(contentTypes, 'Override').map((node) => ({
      part: node.getAttribute('PartName'),
      type: node.getAttribute('ContentType'),
    }));
    for (const [path, contentType] of Object.entries(DIAGRAM_CONTENT_TYPES)) {
      const partName = `/${path}`;
      // Exactly one override per part, declaring the diagram content type.
      expect(overrides.filter((override) => override.part === partName)).toEqual([
        { part: partName, type: contentType },
      ]);
    }

    const rels = parse(drawingRelationships(files));
    for (const role of Object.keys(DIAGRAM_RELATIONSHIPS) as Array<
      keyof typeof DIAGRAM_RELATIONSHIPS
    >) {
      expect(hasDiagramRelationship(drawingRelationships(files), role)).toBe(true);
    }
    const ids = elements(rels, 'Relationship').map((node) => node.getAttribute('Id'));
    expect(new Set(ids).size).toBe(ids.length);
    const targets = elements(rels, 'Relationship').map((node) => node.getAttribute('Target'));
    expect(targets).toEqual(
      expect.arrayContaining([
        '../diagrams/data1.xml',
        '../diagrams/layout1.xml',
        '../diagrams/quickStyle1.xml',
        '../diagrams/colors1.xml',
      ]),
    );
    // `dgm:relIds` points at the relationship ids of the exported drawing part.
    const relIds = elements(drawing, 'relIds')[0];
    const relationshipIds = ids.filter((id) => id !== null);
    for (const attribute of ['dm', 'lo', 'qs', 'cs']) {
      const value = relIds.getAttributeNS(R, attribute) || relIds.getAttribute(`r:${attribute}`);
      expect(relationshipIds).toContain(value);
    }
  });

  test('round trips twice without duplicating parts, relationships or overrides', async () => {
    const first = await robustExport(withSmartArt(await basePackage()));
    const second = await robustExport(first);

    for (const files of [unzipSync(first), unzipSync(second)]) {
      expect(diagramParts(files)).toHaveLength(6);
      const contentTypes = xmlOf(files, '[Content_Types].xml');
      for (const path of Object.keys(DIAGRAM_CONTENT_TYPES)) {
        expect(contentTypes.split(`PartName="/${path}"`)).toHaveLength(2);
      }
      const rels = drawingRelationships(files);
      for (const type of Object.values(DIAGRAM_RELATIONSHIPS)) {
        expect(rels.split(`Type="${type}"`)).toHaveLength(2);
      }
      const drawing = parse(xmlOf(files, drawingPath(files)));
      expect(elements(drawing, 'graphicFrame')).toHaveLength(1);
      expect(elements(drawing, 'sp')).toHaveLength(0);
    }
  });

  test('exports a workbook without SmartArt without diagram parts', async () => {
    const empty = initHeadlessController();
    empty.addSheet();
    for (const data of [await basePackage(), await convertToData(empty, 'xlsx')]) {
      const files = unzipSync(data);
      expect(diagramParts(files)).toHaveLength(0);
      expect(xmlOf(files, '[Content_Types].xml')).not.toContain('diagrams');
    }
  });
});

/** Imports a package, restores it into a controller and exports it again, like the menu bar. */
async function robustExport(data: Uint8Array): Promise<Uint8Array> {
  const controller: IController = initHeadlessController();
  controller.fromJSON(await importExcel(data));
  return convertToXLSXData(controller);
}

function partsOf(source: SmartArtSource, kind: SmartArtSource['parts'][number]['kind']) {
  return source.parts.filter((part) => part.kind === kind);
}
