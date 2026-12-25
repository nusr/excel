import { initHeadlessController } from '../../../controller/headless';
import type { DrawingElement, ModelJSON } from '../../../types';
import { drawPage, convertToPDFData } from '../exportPdf';
import {
  drawDrawing,
  drawingPlacement,
  fitShapeText,
  loadDrawingImages,
  traceShape,
  wrapShapeText,
  wrapShapeTextRuns,
} from '../pdfDrawings';

function shape(overrides: Partial<DrawingElement> = {}): DrawingElement {
  return {
    title: 'rect 1',
    type: 'shape',
    uuid: 'shape-1',
    width: 40,
    height: 40,
    originWidth: 40,
    originHeight: 40,
    fromCol: 0,
    fromRow: 0,
    sheetId: 'sheet',
    marginX: 0,
    marginY: 0,
    shapeType: 'rect',
    shapeFillColor: '#FF0000',
    shapeLineWidth: 1,
    shapeFontSize: 12,
    ...overrides,
  };
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

function pixel(canvas: HTMLCanvasElement, x: number, y: number): [number, number, number] {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable');
  const [red, green, blue] = ctx.getImageData(x, y, 1, 1).data;
  return [red, green, blue];
}

function filledPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
): number {
  const data = ctx.getImageData(0, 0, width, height).data;
  const [red, green, blue] = color.match(/\w\w/g)!.map((part) => parseInt(part, 16));
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] === red && data[index + 1] === green && data[index + 2] === blue) count++;
  }
  return count;
}

function pngDataUrl(): string {
  const { canvas } = canvasOf(2, 2);
  return canvas.toDataURL('image/png');
}

function workbookModel(): { model: ModelJSON; sheetId: string; cleanup: () => void } {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  const model = controller.toJSON();
  return {
    model,
    sheetId,
    cleanup: () => {
      controller.destroy();
      controller.getHooks().doc.destroy();
    },
  };
}

describe('PDF drawing placement', () => {
  test('maps an anchored drawing into page pixels using the page offsets and print scale', () => {
    const placement = drawingPlacement(
      shape({ fromRow: 3, fromCol: 4, marginX: 5, marginY: 7, width: 40, height: 30 }),
      {
        bounds: { top: 2, left: 3 },
        rowIndices: [0, 1, 2],
        colIndices: [0, 1, 2],
        rowHeights: [20, 30, 40],
        colWidths: [50, 60, 70],
        scale: 2,
      },
    );
    expect(placement).toEqual({ left: 110, top: 54, width: 80, height: 60 });
  });

  test('skips a drawing whose anchor cell is not on the printed page', () => {
    const placement = drawingPlacement(shape({ fromRow: 9, fromCol: 0 }), {
      bounds: { top: 0, left: 0 },
      rowIndices: [0, 1],
      colIndices: [0],
      rowHeights: [20, 20],
      colWidths: [100],
      scale: 1,
    });
    expect(placement).toBeUndefined();
  });
});

describe('PDF shape rendering', () => {
  test('fills a rectangle preset inside its placement only', () => {
    const { canvas, ctx } = canvasOf(100, 100);
    drawDrawing(ctx, shape(), { left: 10, top: 10, width: 40, height: 40 }, undefined, 1);
    expect(pixel(canvas, 30, 30)).toEqual([255, 0, 0]);
    expect(pixel(canvas, 5, 5)).toEqual([255, 255, 255]);
    expect(pixel(canvas, 60, 60)).toEqual([255, 255, 255]);
  });

  test('draws an ellipse preset without covering the placement corners', () => {
    const { canvas, ctx } = canvasOf(100, 100);
    drawDrawing(
      ctx,
      shape({ shapeType: 'ellipse' }),
      { left: 0, top: 0, width: 100, height: 100 },
      undefined,
      1,
    );
    expect(pixel(canvas, 50, 50)).toEqual([255, 0, 0]);
    expect(pixel(canvas, 1, 1)).toEqual([255, 255, 255]);
  });

  test.each([
    'roundRect',
    'triangle',
    'diamond',
    'rightArrow',
    'leftArrow',
    'upArrow',
    'downArrow',
    'pentagon',
    'hexagon',
    'chevron',
    'star5',
    'cloud',
    'heart',
  ] as const)('renders the %s preset with visible fill', (shapeType) => {
    const { canvas, ctx } = canvasOf(100, 100);
    drawDrawing(
      ctx,
      shape({ shapeType }),
      { left: 0, top: 0, width: 100, height: 100 },
      undefined,
      1,
    );
    expect(filledPixels(ctx, 100, 100, '#FF0000')).toBeGreaterThan(100);
    expect(pixel(canvas, 0, 0)).toEqual([255, 255, 255]);
  });

  test('leaves a text box unpainted apart from its text', () => {
    const { canvas, ctx } = canvasOf(100, 100);
    drawDrawing(
      ctx,
      shape({ shapeType: 'textBox', shapeText: 'A', shapeTextColor: '#0000FF' }),
      { left: 0, top: 0, width: 100, height: 100 },
      undefined,
      1,
    );
    expect(filledPixels(ctx, 100, 100, '#FF0000')).toBe(0);
    expect(filledPixels(ctx, 100, 100, '#0000FF')).toBeGreaterThan(0);
    expect(pixel(canvas, 95, 95)).toEqual([255, 255, 255]);
  });

  test('paints shapes with outline only and keeps the fill transparent', () => {
    const { ctx } = canvasOf(100, 100);
    drawDrawing(
      ctx,
      shape({ shapeFillColor: undefined, shapeLineColor: '#00FF00', shapeLineWidth: 2 }),
      { left: 10, top: 10, width: 80, height: 80 },
      undefined,
      1,
    );
    expect(filledPixels(ctx, 100, 100, '#00FF00')).toBeGreaterThan(0);
    expect(filledPixels(ctx, 100, 100, '#FF0000')).toBe(0);
  });

  test('blits a picture inside its placement', () => {
    const { canvas, ctx } = canvasOf(100, 100);
    const source = canvasOf(2, 2);
    source.ctx.fillStyle = '#0000FF';
    source.ctx.fillRect(0, 0, 2, 2);
    drawDrawing(
      ctx,
      shape({ type: 'floating-picture', imageSrc: 'picture-1' }),
      { left: 20, top: 20, width: 40, height: 40 },
      source.canvas,
      1,
    );
    expect(pixel(canvas, 40, 40)).toEqual([0, 0, 255]);
    expect(pixel(canvas, 5, 5)).toEqual([255, 255, 255]);
  });

  test('skips a chart that has no series data', () => {
    const { ctx } = canvasOf(100, 100);
    drawDrawing(
      ctx,
      shape({ type: 'chart', chartType: 'bar' }),
      { left: 0, top: 0, width: 100, height: 100 },
      undefined,
      1,
    );
    expect(filledPixels(ctx, 100, 100, '#FF0000')).toBe(0);
  });

  test('returns false for presets without geometry', () => {
    const { ctx } = canvasOf(10, 10);
    expect(traceShape(ctx, 'textBox', { left: 0, top: 0, width: 10, height: 10 })).toBe(false);
    expect(traceShape(ctx, 'rect', { left: 0, top: 0, width: 10, height: 10 })).toBe(true);
  });
});

describe('PDF shape text layout', () => {
  function textContext() {
    const { ctx } = canvasOf(200, 200);
    ctx.font = '12px sans-serif';
    return ctx;
  }

  test('wraps between words instead of inside them', () => {
    const ctx = textContext();
    const lines = wrapShapeText(ctx, 'alpha beta gamma', 48);
    expect(lines).toEqual(['alpha', 'beta', 'gamma']);
  });

  test('keeps a word together when it fits on the next line', () => {
    const ctx = textContext();
    const lines = wrapShapeText(ctx, 'aa bbbbbb', 50);
    expect(lines).toEqual(['aa', 'bbbbbb']);
  });

  test('splits a word that is wider than one line', () => {
    const ctx = textContext();
    const lines = wrapShapeText(ctx, 'abcdefghijklmnopqrstuvwxyz', 30);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(30);
    }
    expect(lines.join('')).toBe('abcdefghijklmnopqrstuvwxyz');
  });

  test('breaks Chinese text per character and keeps every character', () => {
    const ctx = textContext();
    const lines = wrapShapeText(ctx, '中文测试内容换行', 30);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe('中文测试内容换行');
    for (const line of lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(30);
    }
  });

  test('letter spacing counts towards the wrapped width', () => {
    const ctx = textContext();
    const text = 'aa bbbbbb';
    const maxWidth = ctx.measureText(text).width;
    expect(wrapShapeText(ctx, text, maxWidth)).toEqual([text]);
    const spaced = wrapShapeText(ctx, text, maxWidth, 6);
    expect(spaced.length).toBeGreaterThan(1);
    for (const line of spaced) {
      expect(ctx.measureText(line).width + 6 * (line.length - 1)).toBeLessThanOrEqual(maxWidth);
    }
    // An over-long word is split across lines, so only the characters have to survive.
    expect(spaced.join('').replace(/\s/g, '')).toBe('aabbbbbb');
  });

  test('preserves explicit newlines and blank paragraphs', () => {
    const ctx = textContext();
    expect(wrapShapeText(ctx, 'top\n\nbottom', 200)).toEqual(['top', '', 'bottom']);
  });

  test('returns the paragraphs untouched when there is no room to measure', () => {
    const ctx = textContext();
    expect(wrapShapeText(ctx, 'a b\nc', 0)).toEqual(['a b', 'c']);
  });

  test('keeps per-run colours while wrapping rich text', () => {
    const ctx = textContext();
    const lines = wrapShapeTextRuns(
      ctx,
      [
        { text: 'red word ', color: '#FF0000' },
        { text: 'green', color: '#00FF00' },
      ],
      200,
    );
    expect(lines.map((line) => line.map((run) => run.text).join('')).join('')).toBe(
      'red word green',
    );
    expect(lines.flat().some((run) => run.color === '#FF0000')).toBe(true);
    expect(lines.flat().some((run) => run.color === '#00FF00')).toBe(true);
  });

  test('paints each rich-text run in its own colour', () => {
    const { ctx } = canvasOf(160, 80);
    drawDrawing(
      ctx,
      shape({
        shapeType: 'rect',
        shapeFillColor: '#FFFFFF',
        shapeText: 'red green',
        shapeTextColor: '#FF0000',
        shapeTextRuns: [
          { text: 'red ', color: '#FF0000' },
          { text: 'green', color: '#00FF00' },
        ],
      }),
      { left: 0, top: 0, width: 160, height: 80 },
      undefined,
      1,
    );
    expect(filledPixels(ctx, 160, 80, '#FF0000')).toBeGreaterThan(0);
    expect(filledPixels(ctx, 160, 80, '#00FF00')).toBeGreaterThan(0);
  });

  test('draws multi-line shape text centred and inside the shape', () => {
    const { canvas, ctx } = canvasOf(120, 120);
    drawDrawing(
      ctx,
      shape({
        shapeType: 'rect',
        shapeText: 'alpha beta gamma delta',
        shapeTextColor: '#0000FF',
        shapeFontBold: true,
      }),
      { left: 0, top: 0, width: 120, height: 120 },
      undefined,
      1,
    );
    const colored = filledPixels(ctx, 120, 120, '#0000FF');
    expect(colored).toBeGreaterThan(20);
    // Nothing may spill outside the shape box, even though the text wraps to several lines.
    expect(pixel(canvas, 0, 0)).not.toEqual([0, 0, 255]);
    expect(pixel(canvas, 119, 119)).not.toEqual([0, 0, 255]);
  });

  test('clips text that cannot fit the shape instead of painting outside it', () => {
    const { canvas, ctx } = canvasOf(120, 80);
    drawDrawing(
      ctx,
      shape({
        shapeType: 'textBox',
        shapeText: 'one two three four five six seven eight nine ten',
        shapeTextColor: '#0000FF',
      }),
      { left: 0, top: 0, width: 60, height: 30 },
      undefined,
      1,
    );
    for (let y = 31; y < 80; y++) {
      for (let x = 0; x < 120; x++) {
        expect(pixel(canvas, x, y)).not.toEqual([0, 0, 255]);
      }
    }
    expect(filledPixels(ctx, 120, 80, '#0000FF')).toBeGreaterThan(5);
  });
});

describe('PDF page raster with drawings', () => {
  test('paints drawings on top of the cell grid at the device pixel ratio', () => {
    const { model, sheetId, cleanup } = workbookModel();
    try {
      model.drawings = { 'shape-1': shape({ sheetId, width: 60, height: 20 }) };
      const canvas = drawPage(
        model,
        sheetId,
        { top: 0, left: 0, bottom: 0, right: 0 },
        [20],
        [60],
        [0],
        [0],
        1,
        Object.values(model.drawings),
      );
      expect(canvas.width).toBe(120);
      expect(canvas.height).toBe(40);
      expect(pixel(canvas, 10, 10)).toEqual([255, 0, 0]);
      // The shape covers the whole cell, so the far corner of the 2x raster is filled too.
      expect(pixel(canvas, 117, 37)).toEqual([255, 0, 0]);
      expect(pixel(canvas, 119, 39)).toEqual([255, 255, 255]);
    } finally {
      cleanup();
    }
  });

  test('ignores drawings that belong to another worksheet', () => {
    const { model, sheetId, cleanup } = workbookModel();
    try {
      model.drawings = { 'shape-1': shape({ sheetId: 'missing-sheet' }) };
      const canvas = drawPage(
        model,
        sheetId,
        { top: 0, left: 0, bottom: 0, right: 0 },
        [20],
        [60],
        [0],
        [0],
        1,
        Object.values(model.drawings),
      );
      expect(pixel(canvas, 10, 10)).toEqual([255, 255, 255]);
    } finally {
      cleanup();
    }
  });
});

describe('PDF picture loading', () => {
  test('resolves file keys through the provider and drops pictures that cannot load', async () => {
    const requested: string[] = [];
    const images = await loadDrawingImages(
      {
        drawings: {
          'picture-1': shape({ type: 'floating-picture', imageSrc: 'file-key-1' }),
          'picture-2': shape({
            uuid: 'picture-2',
            type: 'floating-picture',
            imageSrc: 'file-key-2',
          }),
        },
      } as unknown as ModelJSON,
      async (source) => {
        requested.push(source);
        return pngDataUrl();
      },
    );
    expect(requested.sort()).toEqual(['file-key-1', 'file-key-2']);
    expect(images.size).toBe(2);
  });

  test('drops pictures instead of failing the export when the provider rejects', async () => {
    const images = await loadDrawingImages(
      {
        drawings: { 'picture-1': shape({ type: 'floating-picture', imageSrc: 'file-key-1' }) },
      } as unknown as ModelJSON,
      async () => {
        throw new Error('network down');
      },
    );
    expect(images.size).toBe(0);
  });
});

describe('PDF export with drawings', () => {
  test('exports a workbook that contains shapes without failing', async () => {
    const controller = initHeadlessController();
    try {
      controller.addSheet();
      const sheetId = controller.getCurrentSheetId();
      controller.setCell([['total']], [], { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId });
      controller.addDrawing(shape({ sheetId, shapeType: 'star5', shapeText: 'new' }));
      const pdf = await convertToPDFData(controller);
      expect(pdf.byteLength).toBeGreaterThan(0);
    } finally {
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  });
});

describe('shape text shrink to fit', () => {
  function textContext() {
    const { ctx } = canvasOf(200, 200);
    ctx.font = '12px sans-serif';
    return ctx;
  }

  const LONG = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';

  test('keeps the requested size when the text already fits', () => {
    const ctx = textContext();
    const fit = fitShapeText(ctx, shape(), 'short', 120, 200, 16);
    expect(fit.fontSize).toBe(16);
    expect(fit.lines).toEqual(['short']);
  });

  test('shrinks the font until the lines fit the box height', () => {
    const ctx = textContext();
    const wide = fitShapeText(ctx, shape(), LONG, 120, 400, 16);
    const narrow = fitShapeText(ctx, shape(), LONG, 120, 40, 16);
    expect(narrow.fontSize).toBeLessThan(wide.fontSize);
    expect(narrow.lines.length * narrow.fontSize * 1.2).toBeLessThanOrEqual(40);
  });

  test('never shrinks below half the requested size', () => {
    const ctx = textContext();
    const fit = fitShapeText(ctx, shape(), LONG.repeat(6), 60, 8, 20);
    expect(fit.fontSize).toBe(10);
    // The text still overflows, so the caller clips it.
    expect(fit.lines.length * fit.fontSize * 1.2).toBeGreaterThan(8);
  });

  test('wraps again at the smaller size, so fewer lines than at the base size', () => {
    const ctx = textContext();
    ctx.font = '16px sans-serif';
    const baseLines = wrapShapeText(ctx, LONG, 120);
    const fit = fitShapeText(ctx, shape(), LONG, 120, 60, 16);
    expect(fit.lines.length).toBeLessThan(baseLines.length);
  });
});
