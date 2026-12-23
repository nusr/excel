import { createHash } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { initHeadlessController } from '../headless';
import type { IController, IRange } from '../../types';
import {
  buildTrendValues,
  verifyProtectionPassword,
  encodeModernProtectionHash,
  isUnsupportedProtectionHash,
  modernPasswordHash,
  findMentions,
  splitMentions,
  collectMentionNotices,
} from '../../util';
import { importExcel } from '../../containers/Excel/importExcel';
import { convertToXLSXData } from '../../containers/Excel/exportExcel';
import { loadExcelize } from '../../containers/Excel/excelize';

function cell(controller: IController, row: number, col: number): IRange {
  return { sheetId: controller.getCurrentSheetId(), row, col, rowCount: 1, colCount: 1 };
}

describe('replace by format', () => {
  test('restyles format matches and merges the style into text replacements', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell(
      [['a', 'b', 'a']],
      [[{ fontColor: '#ff0000' }, { fontColor: '#ff0000' }, {}]],
      { ...cell(controller, 0, 0), colCount: 3 },
    );
    const count = controller.replaceCells({
      query: '',
      replacement: '',
      style: { fontColor: '#ff0000' },
      replacementStyle: { isBold: true },
    });
    expect(count).toBe(2);
    expect(controller.getCell(cell(controller, 0, 1))).toMatchObject({ value: 'b', isBold: true });
    expect(controller.getCell(cell(controller, 0, 2))?.isBold).toBeUndefined();
    // With a query, matched cells get both the new text and the style.
    expect(
      controller.replaceCells({
        query: 'a',
        replacement: 'z',
        replacementStyle: { isItalic: true },
      }),
    ).toBe(2);
    expect(controller.getCell(cell(controller, 0, 2))).toMatchObject({
      value: 'z',
      isItalic: true,
    });
    // A format-only replacement without a format to search for does nothing.
    expect(
      controller.replaceCells({ query: '', replacement: '', replacementStyle: { isBold: true } }),
    ).toBe(0);
  });
});

describe('paste special combinations', () => {
  async function pasteInto(mode: Parameters<IController['pasteSpecial']>[0]) {
    const controller = initHeadlessController();
    controller.addSheet();
    const border = { type: 'thin' as const, color: '#000000' };
    controller.setCell(
      [[3]],
      [[{ numberFormat: '0.00', isBold: true, borderTop: border }]],
      cell(controller, 0, 0),
    );
    controller.setCellValue('=A1*2', cell(controller, 0, 1));
    controller.updateCellStyle(
      { fillColor: '#ffff00', borderLeft: border },
      cell(controller, 2, 2),
    );
    controller.updateCellStyle({ fillColor: '#ffff00' }, cell(controller, 2, 3));
    controller.setActiveRange({ ...cell(controller, 0, 0), colCount: 2 });
    await controller.copy();
    controller.setActiveRange(cell(controller, 2, 2));
    await controller.pasteSpecial(mode);
    return {
      first: controller.getCell(cell(controller, 2, 2)),
      second: controller.getCell(cell(controller, 2, 3)),
    };
  }

  test('formulas keep the target format', async () => {
    const { first, second } = await pasteInto('formulas');
    expect(first).toMatchObject({ value: 3, fillColor: '#ffff00' });
    expect(first?.numberFormat).toBeUndefined();
    expect(first?.isBold).toBeUndefined();
    expect(second?.formula).toBe('=A1*2');
  });

  test('values and number formats drop formulas but bring the number format', async () => {
    const { first, second } = await pasteInto('valuesAndNumberFormats');
    expect(first).toMatchObject({ value: 3, numberFormat: '0.00', fillColor: '#ffff00' });
    expect(first?.isBold).toBeUndefined();
    expect(second?.formula).toBeUndefined();
  });

  test('formulas and number formats keep formulas and bring the number format', async () => {
    const { first, second } = await pasteInto('formulasAndNumberFormats');
    expect(first).toMatchObject({ value: 3, numberFormat: '0.00' });
    expect(second?.formula).toBe('=A1*2');
  });

  test('all except borders keeps the target borders', async () => {
    const { first } = await pasteInto('allExceptBorders');
    expect(first).toMatchObject({ value: 3, numberFormat: '0.00', isBold: true });
    expect(first?.borderTop).toBeUndefined();
    expect(first?.borderLeft).toEqual({ type: 'thin', color: '#000000' });
    expect(first?.fillColor).toBeUndefined();
  });
});

describe('series trend', () => {
  test('least-squares linear and exponential fits', () => {
    expect(buildTrendValues([1, 3, 4], 5, 'linear')).toEqual([
      1.16666666666667, 2.66666666666667, 4.16666666666667, 5.66666666666667, 7.16666666666667,
    ]);
    expect(buildTrendValues([2, 4, 8], 4, 'growth')).toEqual([2, 4, 8, 16]);
    expect(buildTrendValues([1], 3, 'linear')).toBeUndefined();
    expect(buildTrendValues([1, -1], 3, 'growth')).toBeUndefined();
  });

  test('fillSeries with trend replaces the leading values with the fit', () => {
    const controller = initHeadlessController();
    controller.addSheet();
    controller.setCell([[2, 4, 6]], [], { ...cell(controller, 0, 0), colCount: 3 });
    controller.fillSeries({ ...cell(controller, 0, 0), colCount: 5 }, 'rows', {
      type: 'linear',
      step: 100,
      stop: 5,
      trend: true,
    });
    expect(
      [0, 1, 2, 3, 4].map((col) => controller.getCell(cell(controller, 0, col))?.value),
    ).toEqual([2, 4, 6, 8, 10]);
  });
});

describe('modern protection hashes', () => {
  // Independent synchronous implementation of the ECMA-376 password hash.
  function referenceHash(alg: string, password: string, salt: string, spin: number) {
    const name = alg.replace('-', '').toLowerCase();
    let hash = createHash(name)
      .update(Buffer.concat([Buffer.from(salt, 'base64'), Buffer.from(password, 'utf16le')]))
      .digest();
    const counter = Buffer.alloc(4);
    for (let i = 0; i < spin; i++) {
      counter.writeUInt32LE(i);
      hash = createHash(name)
        .update(Buffer.concat([hash, counter]))
        .digest();
    }
    return hash.toString('base64');
  }

  test('the reference matches the 100000-spin hashes excelize writes', () => {
    // excelize `ProtectSheet({ Password: 'abc', AlgorithmName })`
    expect(referenceHash('SHA-512', 'abc', 'IRlLUNWJlq3fBUlveH3bHw==', 100000)).toBe(
      'sq5jXkdiqgH4SUFe/xid80+P0PHzsVES3mGDUxHcLME5E0vlZ/pIb/s991x2TDpR8VHoSSI1h1G5XOmRHj9nbQ==',
    );
    expect(referenceHash('SHA-1', 'abc', 'WRgkhNx7QOl9KCb55hI6tA==', 100000)).toBe(
      'VQjOINKoK4NydYL7N5txr71DRy0=',
    );
  });

  test('verifyProtectionPassword agrees with the reference and the legacy hash', async () => {
    const salt = 'IRlLUNWJlq3fBUlveH3bHw==';
    for (const algorithmName of ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const) {
      const stored = encodeModernProtectionHash({
        algorithmName,
        spinCount: 50,
        saltValue: salt,
        hashValue: referenceHash(algorithmName, 'pässwörd', salt, 50),
      });
      expect(await verifyProtectionPassword(stored, 'pässwörd')).toBe(true);
      expect(await verifyProtectionPassword(stored, 'password')).toBe(false);
    }
    expect(await verifyProtectionPassword('CC1A', 'abc')).toBe(true);
  });

  test('imported SHA protection survives export and needs the password to lift', async () => {
    const api = await loadExcelize();
    const file = api.NewFile();
    file.SetCellValue('Sheet1', 'A1', 'x');
    file.ProtectSheet('Sheet1', { Password: 'abc', AlgorithmName: 'SHA-256' } as never);
    const buffer = file.WriteToBuffer();
    // Re-hash with a small spin count to keep the test fast.
    const files = unzipSync(new Uint8Array(buffer.buffer as ArrayBuffer));
    const path = 'xl/worksheets/sheet1.xml';
    const source = new TextDecoder().decode(files[path]);
    const salt = /saltValue="([^"]+)"/.exec(source)![1];
    files[path] = new TextEncoder().encode(
      source
        .replace(/hashValue="[^"]+"/, `hashValue="${referenceHash('SHA-256', 'abc', salt, 10)}"`)
        .replace(/spinCount="\d+"/, 'spinCount="10"'),
    );
    const model = await importExcel(zipSync(files));
    const id = Object.keys(model.workbook)[0];
    expect(model.workbook[id].protectionHash).toMatch(/^SHA-256\$10\$/);

    const controller = initHeadlessController();
    controller.fromJSON(model);
    controller.setCurrentSheetId(id);
    const xml = new TextDecoder().decode(
      unzipSync(await convertToXLSXData(controller))['xl/worksheets/sheet2.xml'],
    );
    expect(xml).toContain(`algorithmName="SHA-256" hashValue="`);
    expect(xml).toContain('spinCount="10"');
    expect(xml).not.toContain(' password="');

    expect(controller.protectSheet(false)).toBe(false);
    expect(await controller.unprotectSheet('wrong')).toBe(false);
    expect(controller.isSheetProtected()).toBe(true);
    expect(await controller.unprotectSheet('abc')).toBe(true);
    expect(controller.isSheetProtected()).toBe(false);
  });

  test('MD2, MD4 and WHIRLPOOL protection hashes are verified after import', async () => {
    const api = await loadExcelize();
    const file = api.NewFile();
    file.ProtectSheet('Sheet1', { Password: 'abc', AlgorithmName: 'SHA-256' } as never);
    const buffer = file.WriteToBuffer();
    const files = unzipSync(new Uint8Array(buffer.buffer as ArrayBuffer));
    const sheetPath = 'xl/worksheets/sheet1.xml';
    const source = new TextDecoder().decode(files[sheetPath]);
    const salt = /saltValue="([^"]+)"/.exec(source)![1];
    for (const algorithm of ['MD2', 'MD4', 'WHIRLPOOL'] as const) {
      const hashValue = await modernPasswordHash('abc', algorithm, salt, 10);
      const patched = source
        .replace(/algorithmName="[^"]+"/, `algorithmName="${algorithm}"`)
        .replace(/hashValue="[^"]+"/, `hashValue="${hashValue}"`)
        .replace(/spinCount="\d+"/, 'spinCount="10"');
      const model = await importExcel(
        zipSync({ ...files, [sheetPath]: new TextEncoder().encode(patched) }),
      );
      const id = Object.keys(model.workbook)[0];
      expect(model.workbook[id].protectionHash).toBe(`${algorithm}$10$${salt}$${hashValue}`);

      const controller = initHeadlessController();
      try {
        controller.fromJSON(model);
        controller.setCurrentSheetId(id);
        expect(controller.isSheetProtected(id)).toBe(true);
        expect(await controller.unprotectSheet('wrong', id)).toBe(false);
        const exported = unzipSync(await convertToXLSXData(controller));
        const exportedSheetXml = Object.entries(exported)
          .filter(([path]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
          .map(([, bytes]) => new TextDecoder().decode(bytes))
          .find((xml) => xml.includes(`algorithmName="${algorithm}"`));
        expect(exportedSheetXml).toContain(`algorithmName="${algorithm}"`);
        expect(await controller.unprotectSheet('abc', id)).toBe(true);
        expect(controller.isSheetProtected(id)).toBe(false);
      } finally {
        controller.destroy();
        controller.getHooks().doc.destroy();
      }
    }
  });

  test('unsupported protection hashes stay locked and survive XLSX export', async () => {
    const api = await loadExcelize();
    const file = api.NewFile();
    file.ProtectSheet('Sheet1', { Password: 'abc', AlgorithmName: 'SHA-256' } as never);
    const buffer = file.WriteToBuffer();
    const files = unzipSync(new Uint8Array(buffer.buffer as ArrayBuffer));
    const sheetPath = 'xl/worksheets/sheet1.xml';
    const sheetXml = new TextDecoder()
      .decode(files[sheetPath])
      .replace(/algorithmName="[^"]+"/, 'algorithmName="SHA3-512"');
    files[sheetPath] = new TextEncoder().encode(sheetXml);
    const workbookXml = new TextDecoder().decode(files['xl/workbook.xml']);
    files['xl/workbook.xml'] = new TextEncoder().encode(
      workbookXml.replace(
        '<sheets>',
        '<workbookProtection lockStructure="1" algorithmName="SHA3-512" hashValue="aGFzaA==" saltValue="c2FsdA==" spinCount="10"/><sheets>',
      ),
    );

    const model = await importExcel(zipSync(files));
    const id = Object.keys(model.workbook)[0];
    expect(isUnsupportedProtectionHash(model.workbook[id].protectionHash!)).toBe(true);
    expect(isUnsupportedProtectionHash(model.workbookProtection!.protectionHash!)).toBe(true);

    const controller = initHeadlessController();
    try {
      controller.fromJSON(model);
      expect(controller.protectSheet(false, 'abc', id)).toBe(false);
      expect(await controller.unprotectSheet('abc', id)).toBe(false);
      expect(controller.protectWorkbook(false, 'anything')).toBe(false);
      expect(await controller.unprotectWorkbook('anything')).toBe(false);
      expect(controller.isSheetProtected(id)).toBe(true);
      expect(controller.isWorkbookStructureProtected()).toBe(true);

      const exported = unzipSync(await convertToXLSXData(controller));
      const exportedWorkbookXml = new TextDecoder().decode(exported['xl/workbook.xml']);
      expect(exportedWorkbookXml).toContain(
        'lockStructure="1" algorithmName="SHA3-512" hashValue="aGFzaA==" saltValue="c2FsdA==" spinCount="10"',
      );
      const exportedSheetXml = Object.entries(exported)
        .filter(([path]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
        .map(([, bytes]) => new TextDecoder().decode(bytes))
        .find((xml) => xml.includes('algorithmName="SHA3-512"'));
      expect(exportedSheetXml).toContain('algorithmName="SHA3-512"');
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});

describe('comment mentions', () => {
  const people = [
    { clientId: 1, name: 'User 1' },
    { clientId: 12, name: 'User 12' },
  ];

  test('matches the longest collaborator names', () => {
    expect(findMentions('hi @User 12 please', people)).toEqual([people[1]]);
    expect(findMentions('@User 1 and @User 12', people).map((p) => p.clientId)).toEqual([12, 1]);
    expect(splitMentions('hey @User 12!', ['User 12'])).toEqual([
      { text: 'hey ', mention: false },
      { text: '@User 12', mention: true },
      { text: '!', mention: false },
    ]);
  });

  test('notices are delivered once, only to the mentioned client', () => {
    const states = new Map<number, Record<string, unknown>>([
      [5, { mention: { id: 'n1', to: [7], from: 'User 5', cell: 'Sheet1!A1', text: '@User 7' } }],
      [6, { mention: { id: 'n2', to: [8], from: 'User 6', cell: 'Sheet1!B1', text: 'x' } }],
      [7, { mention: { id: 'n3', to: [7], from: 'me', cell: 'Sheet1!C1', text: 'self' } }],
    ]);
    const seen = new Set<string>();
    expect(collectMentionNotices(states, 7, seen).map((notice) => notice.id)).toEqual(['n1']);
    expect(collectMentionNotices(states, 7, seen)).toEqual([]);
  });
});
