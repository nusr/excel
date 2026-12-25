import { unzipSync, zipSync } from 'fflate';
import { convertToData } from '../exportExcel';
import { importExcel } from '../importExcel';
import { initHeadlessController } from '../../../controller/headless';
import type { IController } from '../../../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const VBA_PROJECT_PART = 'xl/vbaProject.bin';
const VBA_PROJECT_CONTENT_TYPE = 'application/vnd.ms-office.vbaProject';
const VBA_PROJECT_RELATIONSHIP =
  'http://schemas.microsoft.com/office/2006/relationships/vbaProject';
const WORKBOOK_CONTENT_TYPE = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml';

/** Opaque bytes; the exporter must copy them through without looking at them. */
const VBA_BYTES = Uint8Array.from({ length: 512 }, (_, index) => (index * 7) % 251);

function makeController(): IController {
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
  return controller;
}

/** Turns the macro-free package Excelize writes into the macro-enabled one a user would open. */
function addVbaParts(data: Uint8Array): Uint8Array {
  const files = unzipSync(data);
  files[VBA_PROJECT_PART] = VBA_BYTES.slice();
  const contentTypes = decoder.decode(files['[Content_Types].xml']);
  const closing = contentTypes.lastIndexOf('</Types>');
  files['[Content_Types].xml'] = encoder.encode(
    `${contentTypes.slice(0, closing)}<Override PartName="/${VBA_PROJECT_PART}" ContentType="${VBA_PROJECT_CONTENT_TYPE}"/>${contentTypes.slice(closing)}`,
  );
  const relationships = decoder.decode(files['xl/_rels/workbook.xml.rels']);
  const relsClosing = relationships.lastIndexOf('</Relationships>');
  files['xl/_rels/workbook.xml.rels'] = encoder.encode(
    `${relationships.slice(0, relsClosing)}<Relationship Id="rId900" Type="${VBA_PROJECT_RELATIONSHIP}" Target="vbaProject.bin"/>${relationships.slice(relsClosing)}`,
  );
  return zipSync(files);
}

function workbookRelationships(files: Record<string, Uint8Array>): string {
  return decoder.decode(files['xl/_rels/workbook.xml.rels']);
}

function relationshipIds(xml: string): string[] {
  return Array.from(xml.matchAll(/\bId="([^"]+)"/g), (match) => match[1]);
}

describe('VBA project preservation', () => {
  test('keeps the vbaProject part, override and relationship across an import and export', async () => {
    const source = addVbaParts(await convertToData(makeController(), 'xlsm'));
    const model = await importExcel(source);
    expect(model.vbaProject?.project).toEqual(VBA_BYTES);

    const controller = initHeadlessController();
    controller.fromJSON(model);
    // The payload is runtime-only: it must not leak into the serialized model.
    expect(controller.toJSON().vbaProject).toBeUndefined();

    const files = unzipSync(await convertToData(controller, 'xlsm'));
    expect(files[VBA_PROJECT_PART]).toEqual(VBA_BYTES);

    const contentTypes = decoder.decode(files['[Content_Types].xml']);
    expect(contentTypes.match(/PartName="\/xl\/vbaProject\.bin"/g)).toHaveLength(1);
    expect(contentTypes).toContain(`ContentType="${VBA_PROJECT_CONTENT_TYPE}"`);
    // The workbook part still matches the .xlsm extension.
    expect(contentTypes).toContain(`ContentType="${WORKBOOK_CONTENT_TYPE}"`);

    const relationships = workbookRelationships(files);
    expect(relationships.split(`Type="${VBA_PROJECT_RELATIONSHIP}"`)).toHaveLength(2);
    expect(relationships).toContain('Target="vbaProject.bin"');
    expect(new Set(relationshipIds(relationships)).size).toBe(
      relationshipIds(relationships).length,
    );
  });

  test('never adds VBA parts to a macro-free workbook', async () => {
    const controller = makeController();
    for (const format of ['xlsx', 'xlsm'] as const) {
      const files = unzipSync(await convertToData(controller, format));
      expect(files[VBA_PROJECT_PART]).toBeUndefined();
      expect(decoder.decode(files['[Content_Types].xml'])).not.toContain('vbaProject');
      expect(workbookRelationships(files)).not.toContain('vbaProject');
    }
  });

  test('exporting twice does not duplicate the parts, relationships or overrides', async () => {
    const model = await importExcel(addVbaParts(await convertToData(makeController(), 'xlsm')));
    const controller = initHeadlessController();
    controller.fromJSON(model);

    for (let run = 0; run < 2; run++) {
      const files = unzipSync(await convertToData(controller, 'xlsm'));
      expect(files[VBA_PROJECT_PART]).toEqual(VBA_BYTES);
      expect(
        decoder.decode(files['[Content_Types].xml']).match(/PartName="\/xl\/vbaProject\.bin"/g),
      ).toHaveLength(1);
      const relationships = workbookRelationships(files);
      expect(relationships.split(`Type="${VBA_PROJECT_RELATIONSHIP}"`)).toHaveLength(2);
    }
  });

  test('keeps a plain .xlsx export free of the parts even when macros were captured', async () => {
    const model = await importExcel(addVbaParts(await convertToData(makeController(), 'xlsm')));
    const controller = initHeadlessController();
    controller.fromJSON(model);

    const files = unzipSync(await convertToData(controller, 'xlsx'));
    expect(files[VBA_PROJECT_PART]).toBeUndefined();
    expect(workbookRelationships(files)).not.toContain('vbaProject');
  });
});
