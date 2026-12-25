import type { DrawingElement, ModelJSON, ShapeType } from '../../types';
import { drawChart, type PdfChartData } from './pdfCharts';

/**
 * A printed page slice: the sheet area it shows plus the pixel metrics used to lay it out.
 * `rowIndices` / `colIndices` hold bounds-relative indexes, matching `rowHeights` / `colWidths`.
 */
export type DrawingPageGeometry = {
  bounds: { top: number; left: number };
  rowIndices: number[];
  colIndices: number[];
  rowHeights: number[];
  colWidths: number[];
  scale: number;
};

/** Pixel box of a drawing inside one printed page. */
export type DrawingPlacement = { left: number; top: number; width: number; height: number };

/** Units of the shape presets; they follow the SVG viewBox used by the editor. */
const SHAPE_VIEWBOX = 100;

const POLYGONS: Partial<Record<ShapeType, ReadonlyArray<readonly [number, number]>>> = {
  triangle: [
    [50, 2],
    [98, 98],
    [2, 98],
  ],
  diamond: [
    [50, 2],
    [98, 50],
    [50, 98],
    [2, 50],
  ],
  rightArrow: [
    [2, 30],
    [58, 30],
    [58, 8],
    [98, 50],
    [58, 92],
    [58, 70],
    [2, 70],
  ],
  leftArrow: [
    [98, 30],
    [42, 30],
    [42, 8],
    [2, 50],
    [42, 92],
    [42, 70],
    [98, 70],
  ],
  upArrow: [
    [30, 98],
    [30, 42],
    [8, 42],
    [50, 2],
    [92, 42],
    [70, 42],
    [70, 98],
  ],
  downArrow: [
    [30, 2],
    [30, 58],
    [8, 58],
    [50, 98],
    [92, 58],
    [70, 58],
    [70, 2],
  ],
  pentagon: [
    [50, 2],
    [98, 38],
    [80, 98],
    [20, 98],
    [2, 38],
  ],
  hexagon: [
    [25, 2],
    [75, 2],
    [98, 50],
    [75, 98],
    [25, 98],
    [2, 50],
  ],
  chevron: [
    [2, 2],
    [72, 2],
    [98, 50],
    [72, 98],
    [2, 98],
    [28, 50],
  ],
};

/** Cubic segments of the cloud and heart presets, in viewBox units. */
const CURVES: Partial<Record<ShapeType, { start: [number, number]; segments: number[][] }>> = {
  cloud: {
    start: [25, 72],
    segments: [
      [10, 72, 4, 56, 17, 47],
      [10, 33, 26, 24, 37, 31],
      [42, 15, 66, 15, 70, 33],
      [85, 27, 97, 39, 92, 52],
      [104, 58, 98, 74, 84, 74],
    ],
  },
  heart: {
    start: [50, 92],
    segments: [
      [8, 62, 6, 30, 27, 19],
      [40, 12, 48, 21, 50, 31],
      [52, 21, 60, 12, 73, 19],
      [94, 30, 92, 62, 50, 92],
    ],
  },
};

function starPoints(): Array<readonly [number, number]> {
  const points: Array<readonly [number, number]> = [];
  for (let index = 0; index < 10; index++) {
    const radius = index % 2 === 0 ? 48 : 20;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    points.push([50 + radius * Math.cos(angle), 50 + radius * Math.sin(angle)]);
  }
  return points;
}

/** Where one drawing lands on a printed page, or `undefined` when the page does not show its anchor. */
export function drawingPlacement(
  drawing: DrawingElement,
  page: DrawingPageGeometry,
): DrawingPlacement | undefined {
  const rowIndex = page.rowIndices.indexOf(drawing.fromRow - page.bounds.top);
  const colIndex = page.colIndices.indexOf(drawing.fromCol - page.bounds.left);
  if (rowIndex < 0 || colIndex < 0) return undefined;
  let left = page.colIndices
    .slice(0, colIndex)
    .reduce((sum, index) => sum + page.colWidths[index], 0);
  let top = page.rowIndices
    .slice(0, rowIndex)
    .reduce((sum, index) => sum + page.rowHeights[index], 0);
  left += drawing.marginX || 0;
  top += drawing.marginY || 0;
  return {
    left: left * page.scale,
    top: top * page.scale,
    width: Math.max(0, drawing.width) * page.scale,
    height: Math.max(0, drawing.height) * page.scale,
  };
}

/**
 * Traces a shape preset into the context. Returns `false` for presets without geometry
 * (`textBox`), so the caller only paints a fill or an outline when there is an actual path.
 */
export function traceShape(
  ctx: CanvasRenderingContext2D,
  shapeType: ShapeType,
  placement: DrawingPlacement,
): boolean {
  const { left, top, width, height } = placement;
  const x = (unit: number) => left + (unit / SHAPE_VIEWBOX) * width;
  const y = (unit: number) => top + (unit / SHAPE_VIEWBOX) * height;
  if (shapeType === 'textBox') return false;
  ctx.beginPath();
  const polygon = POLYGONS[shapeType] ?? (shapeType === 'star5' ? starPoints() : undefined);
  if (polygon) {
    polygon.forEach(([unitX, unitY], index) => {
      if (index === 0) ctx.moveTo(x(unitX), y(unitY));
      else ctx.lineTo(x(unitX), y(unitY));
    });
    ctx.closePath();
    return true;
  }
  const curve = CURVES[shapeType];
  if (curve) {
    ctx.moveTo(x(curve.start[0]), y(curve.start[1]));
    for (const [cx1, cy1, cx2, cy2, endX, endY] of curve.segments) {
      ctx.bezierCurveTo(x(cx1), y(cy1), x(cx2), y(cy2), x(endX), y(endY));
    }
    ctx.closePath();
    return true;
  }
  if (shapeType === 'ellipse') {
    ctx.ellipse(
      x(50),
      y(50),
      (width * 49) / SHAPE_VIEWBOX,
      (height * 49) / SHAPE_VIEWBOX,
      0,
      0,
      Math.PI * 2,
    );
    return true;
  }
  if (shapeType === 'roundRect') {
    const radiusX = (width * 12) / SHAPE_VIEWBOX;
    const radiusY = (height * 12) / SHAPE_VIEWBOX;
    const right = x(99);
    const bottom = y(99);
    ctx.moveTo(x(1) + radiusX, y(1));
    ctx.lineTo(right - radiusX, y(1));
    ctx.quadraticCurveTo(right, y(1), right, y(1) + radiusY);
    ctx.lineTo(right, bottom - radiusY);
    ctx.quadraticCurveTo(right, bottom, right - radiusX, bottom);
    ctx.lineTo(x(1) + radiusX, bottom);
    ctx.quadraticCurveTo(x(1), bottom, x(1), bottom - radiusY);
    ctx.lineTo(x(1), y(1) + radiusY);
    ctx.quadraticCurveTo(x(1), y(1), x(1) + radiusX, y(1));
    ctx.closePath();
    return true;
  }
  ctx.rect(x(1), y(1), (width * 98) / SHAPE_VIEWBOX, (height * 98) / SHAPE_VIEWBOX);
  return true;
}

/** Scripts without spaces (CJK, fullwidth forms) break per character instead of per word. */
/** Line height used for shape text, and the shrink-to-fit limits (Excel stops shrinking at 50%). */
const SHAPE_TEXT_LINE_HEIGHT = 1.2;
const SHAPE_TEXT_MIN_SCALE = 0.5;
const SHAPE_TEXT_SHRINK_STEP = 0.9;

const BREAKABLE_CHAR = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

function splitTextUnits(paragraph: string): string[] {
  const units: string[] = [];
  let word = '';
  for (const character of paragraph) {
    if (/\s/.test(character)) {
      if (word) {
        units.push(word);
        word = '';
      }
      units.push(' ');
      continue;
    }
    if (BREAKABLE_CHAR.test(character)) {
      if (word) {
        units.push(word);
        word = '';
      }
      units.push(character);
      continue;
    }
    word += character;
  }
  if (word) units.push(word);
  return units;
}

/**
 * Breaks shape text into lines that fit `maxWidth`. Latin text wraps between words and only
 * splits inside a word when it cannot fit alone; explicit newlines are kept; CJK breaks per
 * character. Blank lines survive so paragraph spacing matches the editor.
 */
/**
 * Width of `text` in the current font, with `letterSpacing` pixels inserted between characters —
 * the same spacing `drawShapeText` paints, so wrapping and drawing agree.
 */
function textWidth(ctx: CanvasRenderingContext2D, text: string, letterSpacing: number): number {
  const width = ctx.measureText(text).width;
  if (!letterSpacing || !text) return width;
  return width + letterSpacing * (Array.from(text).length - 1);
}

export function wrapShapeText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  letterSpacing = 0,
): string[] {
  const paragraphs = text.split('\n');
  if (maxWidth <= 0) return paragraphs;
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const unit of splitTextUnits(paragraph)) {
      if (unit === ' ') {
        if (line) line += ' ';
        continue;
      }
      const fits = textWidth(ctx, line + unit, letterSpacing) <= maxWidth;
      if (fits) {
        line += unit;
        continue;
      }
      if (line) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (textWidth(ctx, unit, letterSpacing) <= maxWidth) {
        line = unit;
        continue;
      }
      let chunk = '';
      for (const character of unit) {
        if (chunk && textWidth(ctx, chunk + character, letterSpacing) > maxWidth) {
          lines.push(chunk);
          chunk = character;
        } else {
          chunk += character;
        }
      }
      line = chunk;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function shapeFont(drawing: DrawingElement, fontSize: number): string {
  return `${drawing.shapeFontItalic ? 'italic ' : ''}${
    drawing.shapeFontBold ? '700' : '400'
  } ${fontSize}px sans-serif`;
}

/**
 * Wraps the shape text at the largest font size whose lines still fit `boxHeight` — Excel's
 * "shrink text on overflow" — and never goes below half the requested size, where clipping wins.
 */
export function fitShapeText(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingElement,
  text: string,
  maxWidth: number,
  boxHeight: number,
  baseSize: number,
  letterSpacing = 0,
): { fontSize: number; lines: string[] } {
  let fontSize = baseSize;
  const minSize = Math.max(1, baseSize * SHAPE_TEXT_MIN_SCALE);
  for (;;) {
    ctx.font = shapeFont(drawing, fontSize);
    const lines = wrapShapeText(ctx, text, maxWidth, letterSpacing);
    const fits = lines.length * fontSize * SHAPE_TEXT_LINE_HEIGHT <= boxHeight;
    if (fits || fontSize <= minSize) return { fontSize, lines };
    fontSize = Math.max(minSize, Math.floor(fontSize * SHAPE_TEXT_SHRINK_STEP));
  }
}

/**
 * Paints one line with `letterSpacing` pixels between characters. Canvas-level letter spacing is
 * not available everywhere, so each character is placed by hand; without spacing this is a plain
 * `fillText` so the text is still squeezed into `maxWidth`.
 */
type ColoredRun = { text: string; color?: string };

function appendRun(line: ColoredRun[], text: string, color?: string) {
  if (!text) return;
  const last = line[line.length - 1];
  if (last && last.color === color) {
    last.text += text;
  } else {
    line.push({ text, ...(color ? { color } : {}) });
  }
}

function trimLineEnd(line: ColoredRun[]): ColoredRun[] {
  while (line.length) {
    const last = line[line.length - 1];
    const trimmed = last.text.replace(/\s+$/, '');
    if (trimmed) {
      last.text = trimmed;
      break;
    }
    line.pop();
  }
  return line;
}

/**
 * Like `wrapShapeText`, but keeps each line as per-run pieces so the colours survive. Rich-text
 * shapes are a single paragraph, so explicit newlines do not appear here.
 */
export function wrapShapeTextRuns(
  ctx: CanvasRenderingContext2D,
  runs: ColoredRun[],
  maxWidth: number,
  letterSpacing = 0,
): ColoredRun[][] {
  if (maxWidth <= 0) return [runs];
  const lines: ColoredRun[][] = [];
  let line: ColoredRun[] = [];
  for (const run of runs) {
    for (const unit of splitTextUnits(run.text)) {
      if (unit === ' ') {
        if (line.length) appendRun(line, ' ', run.color);
        continue;
      }
      const current = line.map((part) => part.text).join('');
      if (textWidth(ctx, current + unit, letterSpacing) <= maxWidth) {
        appendRun(line, unit, run.color);
        continue;
      }
      if (line.length) {
        lines.push(trimLineEnd(line));
        line = [];
      }
      if (textWidth(ctx, unit, letterSpacing) <= maxWidth) {
        appendRun(line, unit, run.color);
        continue;
      }
      let chunk = '';
      for (const character of unit) {
        if (chunk && textWidth(ctx, chunk + character, letterSpacing) > maxWidth) {
          lines.push([{ text: chunk, ...(run.color ? { color: run.color } : {}) }]);
          chunk = character;
        } else {
          chunk += character;
        }
      }
      appendRun(line, chunk, run.color);
    }
  }
  if (line.length) lines.push(trimLineEnd(line));
  return lines;
}

/** Rich-text counterpart of `fitShapeText`: same shrink-on-overflow, per-run lines. */
export function fitShapeTextRuns(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingElement,
  runs: ColoredRun[],
  maxWidth: number,
  boxHeight: number,
  baseSize: number,
  letterSpacing = 0,
): { fontSize: number; lines: ColoredRun[][] } {
  let fontSize = baseSize;
  const minSize = Math.max(1, baseSize * SHAPE_TEXT_MIN_SCALE);
  for (;;) {
    ctx.font = shapeFont(drawing, fontSize);
    const lines = wrapShapeTextRuns(ctx, runs, maxWidth, letterSpacing);
    const fits = lines.length * fontSize * SHAPE_TEXT_LINE_HEIGHT <= boxHeight;
    if (fits || fontSize <= minSize) return { fontSize, lines };
    fontSize = Math.max(minSize, Math.floor(fontSize * SHAPE_TEXT_SHRINK_STEP));
  }
}

/**
 * Paints one line as per-run pieces, each with its own colour (falling back to the whole-shape
 * colour), while still honouring `letterSpacing`.
 */
function drawColoredLine(
  ctx: CanvasRenderingContext2D,
  runs: ColoredRun[],
  x: number,
  y: number,
  letterSpacing: number,
  align: 'left' | 'center',
  defaultColor: string,
) {
  const previousAlign = ctx.textAlign;
  const previousFill = ctx.fillStyle;
  let cursor =
    align === 'center'
      ? x - textWidth(ctx, runs.map((run) => run.text).join(''), letterSpacing) / 2
      : x;
  ctx.textAlign = 'left';
  for (const run of runs) {
    ctx.fillStyle = run.color || defaultColor;
    if (letterSpacing) {
      for (const character of run.text) {
        ctx.fillText(character, cursor, y);
        cursor += ctx.measureText(character).width + letterSpacing;
      }
    } else {
      ctx.fillText(run.text, cursor, y);
      cursor += ctx.measureText(run.text).width;
    }
  }
  ctx.textAlign = previousAlign;
  ctx.fillStyle = previousFill;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  maxWidth: number,
  letterSpacing: number,
  align: 'left' | 'center',
) {
  if (!letterSpacing) {
    ctx.textAlign = align;
    ctx.fillText(line, x, y, maxWidth);
    return;
  }
  let cursor = align === 'center' ? x - textWidth(ctx, line, letterSpacing) / 2 : x;
  const previousAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const character of line) {
    ctx.fillText(character, cursor, y);
    cursor += ctx.measureText(character).width + letterSpacing;
  }
  ctx.textAlign = previousAlign;
}

function drawShapeText(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingElement,
  placement: DrawingPlacement,
  scale: number,
) {
  const text = drawing.shapeText;
  if (!text) return;
  const runs =
    drawing.shapeTextRuns && drawing.shapeTextRuns.length > 1 ? drawing.shapeTextRuns : undefined;
  const textBox = drawing.shapeType === 'textBox';
  const baseSize = Math.max(1, drawing.shapeFontSize ?? 12) * (4 / 3) * scale;
  const padding = 4 * scale;
  ctx.save();
  ctx.textBaseline = 'top';
  const defaultColor = drawing.shapeTextColor || (drawing.shapeFillColor ? '#FFFFFF' : '#000000');
  ctx.fillStyle = defaultColor;
  const letterSpacing = (drawing.shapeTextSpacing ?? 0) * (4 / 3) * scale;
  const maxWidth = Math.max(0, placement.width - padding * 2);
  // Text boxes grow with their text in the editor, so they keep the requested size and clip.
  if (runs) {
    const { fontSize, lines } = textBox
      ? (() => {
          ctx.font = shapeFont(drawing, baseSize);
          return {
            fontSize: baseSize,
            lines: wrapShapeTextRuns(ctx, runs, maxWidth, letterSpacing),
          };
        })()
      : fitShapeTextRuns(
          ctx,
          drawing,
          runs,
          maxWidth,
          Math.max(0, placement.height - padding * 2),
          baseSize,
          letterSpacing,
        );
    const lineHeight = fontSize * SHAPE_TEXT_LINE_HEIGHT;
    const blockHeight = lines.length * lineHeight;
    const top = textBox
      ? placement.top + padding
      : Math.max(placement.top + padding, placement.top + (placement.height - blockHeight) / 2);
    ctx.beginPath();
    ctx.rect(placement.left, placement.top, placement.width, placement.height);
    ctx.clip();
    lines.forEach((line, index) => {
      const baseY = top + index * lineHeight;
      const align = textBox ? 'left' : 'center';
      const anchorX = textBox ? placement.left + padding : placement.left + placement.width / 2;
      drawColoredLine(ctx, line, anchorX, baseY, letterSpacing, align, defaultColor);
    });
  } else {
    const { fontSize, lines } = textBox
      ? (() => {
          ctx.font = shapeFont(drawing, baseSize);
          return { fontSize: baseSize, lines: wrapShapeText(ctx, text, maxWidth, letterSpacing) };
        })()
      : fitShapeText(
          ctx,
          drawing,
          text,
          maxWidth,
          Math.max(0, placement.height - padding * 2),
          baseSize,
          letterSpacing,
        );
    const lineHeight = fontSize * SHAPE_TEXT_LINE_HEIGHT;
    const blockHeight = lines.length * lineHeight;
    const top = textBox
      ? placement.top + padding
      : Math.max(placement.top + padding, placement.top + (placement.height - blockHeight) / 2);
    // Overflow stays clipped, the same way the editor hides text that does not fit its shape.
    ctx.beginPath();
    ctx.rect(placement.left, placement.top, placement.width, placement.height);
    ctx.clip();
    lines.forEach((line, index) => {
      const baseY = top + index * lineHeight;
      const align = textBox ? 'left' : 'center';
      const anchorX = textBox ? placement.left + padding : placement.left + placement.width / 2;
      drawSpacedText(ctx, line, anchorX, baseY, maxWidth, letterSpacing, align);
    });
  }
  ctx.restore();
}

/**
 * Paints one drawing onto a page canvas. Pictures, shapes, text boxes and charts are supported;
 * a chart needs its series pre-read via `chartDataFromModel`.
 */
export function drawDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingElement,
  placement: DrawingPlacement,
  image: CanvasImageSource | undefined,
  scale: number,
  chart?: PdfChartData,
): void {
  if (drawing.type === 'chart' && !chart) return;
  ctx.save();
  const angle = ((drawing.imageAngle ?? 0) * Math.PI) / 180;
  if (angle) {
    const centerX = placement.left + placement.width / 2;
    const centerY = placement.top + placement.height / 2;
    ctx.translate(centerX, centerY);
    ctx.rotate(angle);
    ctx.translate(-centerX, -centerY);
  }
  if (drawing.type === 'floating-picture') {
    if (image)
      ctx.drawImage(image, placement.left, placement.top, placement.width, placement.height);
    ctx.restore();
    return;
  }
  if (drawing.type === 'chart') {
    if (chart) drawChart(ctx, drawing, placement, chart, scale);
    ctx.restore();
    return;
  }
  const shapeType = drawing.shapeType ?? 'rect';
  const hasPath = traceShape(ctx, shapeType, placement);
  if (hasPath && drawing.shapeFillColor) {
    ctx.fillStyle = drawing.shapeFillColor;
    ctx.fill();
  }
  if (hasPath && drawing.shapeLineColor) {
    ctx.strokeStyle = drawing.shapeLineColor;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0, drawing.shapeLineWidth ?? 1) * (4 / 3) * scale;
    ctx.stroke();
  }
  drawShapeText(ctx, drawing, placement, scale);
  ctx.restore();
}

/**
 * Loads every picture referenced by the workbook so a page render can blit it.
 * Failures are dropped instead of failing the export: a missing picture must not lose the PDF.
 */
export async function loadDrawingImages(
  model: ModelJSON,
  resolveSource?: (source: string) => Promise<string | undefined>,
): Promise<Map<string, CanvasImageSource>> {
  const sources = new Set<string>();
  for (const drawing of Object.values(model.drawings ?? {})) {
    if (drawing.type === 'floating-picture' && drawing.imageSrc) sources.add(drawing.imageSrc);
  }
  const images = new Map<string, CanvasImageSource>();
  await Promise.all(
    [...sources].map(async (source) => {
      try {
        const resolved = resolveSource ? await resolveSource(source) : source;
        if (!resolved) return;
        const image = await loadImage(resolved);
        if (image) images.set(source, image);
      } catch {
        // Ignore unreadable pictures.
      }
    }),
  );
  return images;
}

const IMAGE_LOAD_TIMEOUT = 5000;

function loadImage(source: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (value?: HTMLImageElement) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(), IMAGE_LOAD_TIMEOUT);
    image.crossOrigin = 'anonymous';
    image.onload = () => finish(image);
    image.onerror = () => finish();
    image.src = source;
  });
}
