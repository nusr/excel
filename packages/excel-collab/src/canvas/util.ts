import { splitToWords } from '../util';
import { getThemeColor } from '../theme';
import { npx, dpr } from '../util';
import { makeFont } from '../util';
import {
  DEFAULT_FONT_SIZE,
  MERGE_CELL_LINE_BREAK,
  DEFAULT_FORMAT_CODE,
  DEFAULT_LINE_WIDTH,
  BORDER_TYPE_MAP,
  anyError,
} from '../util';
import { isEmpty } from 'es-toolkit/compat';
import {
  CanvasOverlayPosition,
  Point,
  EUnderLine,
  IWindowSize,
  ModelCellType,
  Sparkline,
  StyleType,
  EHorizontalAlign,
  EVerticalAlign,
  BorderItem,
  ThemeType,
  BorderType,
} from '../types';
import { numberFormat, isDateFormat } from '../formula/numberFormat';
import type { ConditionalDecoration } from '../util/conditionalFormat';

// Keyed by text and font; bounded so long sessions with ever-changing content cannot grow it
// without limit.
const MEASURE_CACHE_LIMIT = 50000;
const measureTextMap = new Map<string, IWindowSize>();

export function measureText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  char: string,
): IWindowSize {
  const mapKey = `${char}__${ctx.font}`;
  const t = measureTextMap.get(mapKey);
  if (t) {
    return t;
  }
  const text = ctx.measureText(char);
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = text;
  const h = actualBoundingBoxAscent + actualBoundingBoxDescent;
  const w = text.width;
  const width = Math.ceil(w / dpr());
  const height = Math.ceil(h / dpr());
  const result = { width, height };
  if (measureTextMap.size >= MEASURE_CACHE_LIMIT) measureTextMap.clear();
  measureTextMap.set(mapKey, result);
  return result;
}

export function fillRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  ctx.fillRect(npx(x), npx(y), npx(width), npx(height));
}
/* jscpd:ignore-start */
export function strokeRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  ctx.strokeRect(npx(x), npx(y), npx(width), npx(height));
}

export function clearRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  ctx.clearRect(npx(x), npx(y), npx(width), npx(height));
}
/* jscpd:ignore-end */

export function fillText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
) {
  ctx.fillText(text, npx(x), npx(y));
}

export function drawLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pointList: Point[],
): void {
  if (pointList.length === 0) {
    return;
  }
  ctx.beginPath();
  for (let i = 0; i < pointList.length; i += 2) {
    const first = pointList[i];
    const second = pointList[i + 1];
    ctx.moveTo(npx(first[0]), npx(first[1]));
    ctx.lineTo(npx(second[0]), npx(second[1]));
  }
  ctx.stroke();
}

export function drawTriangle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  point1: Point,
  point2: Point,
  point3: Point,
) {
  ctx.beginPath();
  ctx.moveTo(npx(point1[0]), npx(point1[1]));
  ctx.lineTo(npx(point2[0]), npx(point2[1]));
  ctx.lineTo(npx(point3[0]), npx(point3[1]));
  ctx.fill();
}

export function getDoubleLine(
  pointList: Point[],
  position: 'top' | 'bottom' | 'left' | 'right',
  isShort: boolean,
) {
  const result = pointList.slice();
  const [start, end] = pointList;
  const t = DEFAULT_LINE_WIDTH * 2;
  const other = isShort ? t : 0;
  if (position === 'bottom') {
    result.push([start[0] + other, start[1] - t], [end[0] - other, end[1] - t]);
  } else if (position === 'top') {
    result.push([start[0] + other, start[1] + t], [end[0] - other, end[1] + t]);
  } else if (position === 'left') {
    result.push([start[0] + t, start[1] + other], [end[0] + t, end[1] - other]);
  } else if (position === 'right') {
    result.push([start[0] - t, start[1] + other], [end[0] - t, end[1] - other]);
  }
  return result;
}

function splitWords(text: string, isWrapText?: boolean, isMergeContent?: boolean): string[] {
  if (isMergeContent) {
    if (isWrapText) {
      return text
        .split(MERGE_CELL_LINE_BREAK)
        .flatMap((line, index) => [...(index > 0 ? ['\n'] : []), ...splitByLineBreak(line)]);
    }
    text = text.replaceAll(MERGE_CELL_LINE_BREAK, '');
  }
  return splitByLineBreak(text);
}

function splitByLineBreak(text: string): string[] {
  return text
    .split(/(\r\n|\r|\n)/)
    .flatMap((part) => (/^(\r\n|\r|\n)$/.test(part) ? ['\n'] : splitToWords(part)));
}

export function drawAntLine(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  ctx.setLineDash([npx(8), npx(6)]);
  const offset = DEFAULT_LINE_WIDTH;
  strokeRect(ctx, x + offset, y + offset, width - offset * 2, height - offset * 2);
  ctx.setLineDash([]);
}

function getLineDash(type?: BorderType) {
  let dash: number[] = [];
  if (type === 'hair') {
    dash = [DEFAULT_LINE_WIDTH, DEFAULT_LINE_WIDTH];
  } else if (type === 'dotted' || type === 'mediumDashed') {
    dash = [DEFAULT_LINE_WIDTH * 2, DEFAULT_LINE_WIDTH * 2];
  } else if (type === 'dashed') {
    dash = [DEFAULT_LINE_WIDTH * 4, DEFAULT_LINE_WIDTH * 4];
  } else if (type === 'dashDot' || type === 'mediumDashDot') {
    dash = [
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 8,
      DEFAULT_LINE_WIDTH * 4,
    ];
  } else if (type === 'slantDashDot') {
    dash = [
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 8,
      DEFAULT_LINE_WIDTH * 4,
    ];
  } else if (type === 'dashDotDot' || type === 'mediumDashDotDot') {
    dash = [
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 8,
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 4,
      DEFAULT_LINE_WIDTH * 4,
    ];
  }
  return dash;
}

export function renderBorderItem(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cellInfo: CanvasOverlayPosition,
  borderItem: BorderItem | undefined,
  position: 'top' | 'bottom' | 'left' | 'right' | 'diagonalUp' | 'diagonalDown',
  theme?: ThemeType,
) {
  if (!borderItem) {
    return;
  }
  const { top, left, width, height } = cellInfo;

  let list: Point[] = [];
  if (position === 'top') {
    list = [
      [left, top],
      [left + width, top],
    ];
  } else if (position === 'bottom') {
    list = [
      [left, top + height],
      [left + width, top + height],
    ];
  } else if (position === 'left') {
    list = [
      [left, top],
      [left, top + height],
    ];
  } else if (position === 'right') {
    list = [
      [left + width, top],
      [left + width, top + height],
    ];
  } else if (position === 'diagonalUp') {
    list = [
      [left, top + height],
      [left + width, top],
    ];
  } else {
    list = [
      [left, top],
      [left + width, top + height],
    ];
  }
  const { type, color } = borderItem;
  ctx.lineWidth = BORDER_TYPE_MAP[type];
  ctx.strokeStyle = color || getThemeColor('black', theme);
  const lineDash = getLineDash(type);
  if (type === 'double' && position !== 'diagonalUp' && position !== 'diagonalDown') {
    list = getDoubleLine(list, position, true);
  }
  if (lineDash.length > 0) {
    ctx.setLineDash(lineDash.map((v) => npx(v)));
  }
  drawLines(ctx, list);
  if (lineDash.length > 0) {
    ctx.setLineDash([]);
  }
}

type TextItem = { str: string; width: number; height: number };
let graphemeSegmenter: Intl.Segmenter | null | undefined;
function getGraphemeSegmenter() {
  if (graphemeSegmenter === undefined) {
    graphemeSegmenter =
      typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter([], { granularity: 'grapheme' })
        : null;
  }
  return graphemeSegmenter;
}
function splitLongWords(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  textList: TextItem[],
  maxWidth: number,
  fontSize: number,
): TextItem[] {
  return textList.flatMap((item) => {
    if (item.str === '\n' || item.width <= maxWidth) return [item];
    const segmenter = getGraphemeSegmenter();
    const graphemes = segmenter
      ? [...segmenter.segment(item.str)].map(({ segment }) => segment)
      : [...item.str];
    return graphemes.map((grapheme) => {
      const size = measureText(ctx, grapheme);
      return {
        str: grapheme,
        width: size.width,
        height: size.height === 0 ? fontSize : size.height,
      };
    });
  });
}

export const INDENT_SIZE = 8;

function isJustified(align?: EHorizontalAlign) {
  return align === EHorizontalAlign.JUSTIFY || align === EHorizontalAlign.DISTRIBUTED;
}

function clampRotation(value?: number): number {
  if (!value || !Number.isFinite(value)) return 0;
  return Math.max(-90, Math.min(90, value));
}

type TextLine = { x: number; y: number; width: number; height: number; text: string };

function drawTextLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  lines: TextLine[],
  style: Partial<StyleType>,
  fontSize: number,
  strokeStyle: string,
) {
  const lineGap = Math.ceil((fontSize * (1.5 - 1)) / 2);
  let list: Point[] = [];
  for (const item of lines) {
    fillText(ctx, item.text, item.x, item.y);
    if (style.underline) {
      const t = item.y + item.height + lineGap / 2;
      const point: Point[] = [
        [item.x, t],
        [item.x + item.width, t],
      ];
      if (style.underline === EUnderLine.DOUBLE) {
        list = list.concat(getDoubleLine(point, 'bottom', false));
      } else {
        list = list.concat(point);
      }
    }
    if (style.isStrike) {
      const t = item.y + item.height / 2 + lineGap / 2;
      list = list.concat([
        [item.x, t],
        [item.x + item.width, t],
      ]);
    }
  }
  if (list.length > 0) {
    ctx.strokeStyle = strokeStyle;
    drawLines(ctx, list);
  }
}

function renderRotatedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  position: CanvasOverlayPosition,
  texts: TextItem[],
  style: Partial<StyleType>,
  rotation: number,
  strokeStyle: string,
): IWindowSize {
  const fontSize = style.fontSize || DEFAULT_FONT_SIZE;
  const lineGap = Math.ceil((fontSize * (1.5 - 1)) / 2);
  const text = texts.map((item) => item.str).join('');
  const textWidth = texts.reduce((sum, item) => sum + item.width, 0);
  const lineHeight = Math.max(fontSize, ...texts.map((item) => item.height));
  const boxWidth = textWidth + lineGap;
  const boxHeight = Math.max(lineHeight, fontSize * 1.5) + lineGap;
  const angle = (-rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const width = Math.ceil(boxWidth * cos + boxHeight * sin);
  const height = Math.ceil(boxWidth * sin + boxHeight * cos);
  if (width > position.width || height > position.height) {
    return { width, height };
  }
  let centerX = position.left + position.width / 2;
  if (style.horizontalAlign === EHorizontalAlign.LEFT) {
    centerX = position.left + lineGap + width / 2;
  } else if (style.horizontalAlign === EHorizontalAlign.RIGHT) {
    centerX = position.left + position.width - lineGap - width / 2;
  }
  let centerY = position.top + position.height / 2;
  if (style.verticalAlign === EVerticalAlign.TOP) {
    centerY = position.top + lineGap + height / 2;
  } else if (style.verticalAlign === EVerticalAlign.BOTTOM) {
    centerY = position.top + position.height - lineGap - height / 2;
  }
  ctx.save();
  ctx.translate(npx(centerX), npx(centerY));
  ctx.rotate(angle);
  drawTextLines(
    ctx,
    [{ text, x: -textWidth / 2, y: -lineHeight / 2, width: textWidth, height: lineHeight }],
    style,
    fontSize,
    strokeStyle,
  );
  ctx.restore();
  return { width, height };
}

function renderStackedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  position: CanvasOverlayPosition,
  text: string,
  style: Partial<StyleType>,
  strokeStyle: string,
  indentSize: number,
): IWindowSize {
  const fontSize = style.fontSize || DEFAULT_FONT_SIZE;
  const characters = Array.from(text);
  const items = characters.flatMap((char) => {
    if (char === '\n') return [{ str: '\n', width: 0, height: fontSize }];
    const size = measureText(ctx, char);
    return [
      { str: char, width: size.width, height: size.height || fontSize },
      { str: '\n', width: 0, height: fontSize },
    ];
  });
  if (items.at(-1)?.str === '\n' && characters.at(-1) !== '\n') items.pop();
  const { width, height, resultList } = computeCell(
    items,
    position,
    { ...style, isWrapText: false },
    indentSize,
  );
  if (width > 0 && height > 0) drawTextLines(ctx, resultList, style, fontSize, strokeStyle);
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

export function renderCell(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  position: CanvasOverlayPosition,
  source: ModelCellType,
  isMergeCell?: boolean,
  theme?: ThemeType,
  zoom = 1,
): IWindowSize {
  // Zoom scales the text; cell boxes are already scaled by the caller.
  const cellInfo: ModelCellType =
    zoom === 1 ? source : { ...source, fontSize: (source.fontSize || DEFAULT_FONT_SIZE) * zoom };
  const { value, formula: _formula, ...style } = cellInfo;
  const result: IWindowSize = { height: 0, width: 0 };
  if (value === '' && isEmpty(style)) {
    return result;
  }

  const format = cellInfo?.numberFormat || DEFAULT_FORMAT_CODE;
  const isRight = format === DEFAULT_FORMAT_CODE && typeof value === 'number';
  const text = numberFormat(value, format);
  const fontSize = cellInfo?.fontSize ? cellInfo.fontSize : DEFAULT_FONT_SIZE;
  const font = makeFont(
    cellInfo?.isItalic ? 'italic' : 'normal',
    cellInfo?.isBold ? 'bold' : '500',
    npx(fontSize),
    cellInfo?.fontFamily,
  );

  // draw background color
  if (cellInfo?.fillColor) {
    ctx.fillStyle = cellInfo?.fillColor;
    fillRect(ctx, position.left, position.top, position.width, position.height);
  }
  // error text
  let fillStyle =
    cellInfo?.fontColor ||
    getThemeColor(cellInfo?.hyperlink ? 'hyperlinkColor' : 'contentColor', theme);
  if (anyError(text)) {
    fillStyle = getThemeColor('errorFormulaColor', theme);
  }

  ctx.font = font;
  ctx.fillStyle = fillStyle;

  const realStyle = { ...cellInfo };
  if (cellInfo?.hyperlink && realStyle.underline === undefined) {
    realStyle.underline = EUnderLine.SINGLE;
  }
  let align = realStyle?.horizontalAlign;
  if (realStyle?.horizontalAlign === undefined && isRight) {
    align = EHorizontalAlign.RIGHT;
  }
  // The worker widens the box for the span; inside it the text is simply centered.
  if (align === EHorizontalAlign.CENTER_CONTINUOUS) align = EHorizontalAlign.CENTER;
  realStyle.horizontalAlign = align;
  // Justified text always wraps, as in Excel.
  if (isJustified(align)) realStyle.isWrapText = true;
  if (realStyle.textRotation === 255 && text) {
    return renderStackedText(ctx, position, text, realStyle, fillStyle, INDENT_SIZE * zoom);
  }
  const rotation = clampRotation(realStyle.textRotation);

  // show all date text
  const isDate = !realStyle?.isWrapText && isDateFormat(format);
  const texts = isDate || rotation ? [text] : splitWords(text, realStyle?.isWrapText, isMergeCell);
  const measuredTexts: TextItem[] = texts.map((item) => {
    const size = measureText(ctx, item);
    return {
      str: item,
      width: size.width,
      height: size.height === 0 ? fontSize : size.height,
    };
  });
  if (rotation && text) {
    const size = renderRotatedText(ctx, position, measuredTexts, realStyle, rotation, fillStyle);
    result.height = Math.ceil(size.height);
    result.width = Math.ceil(size.width);
    return result;
  }
  const textList = realStyle?.isWrapText
    ? splitLongWords(
        ctx,
        measuredTexts,
        Math.max(0, position.width - Math.ceil(fontSize / 4)),
        fontSize,
      )
    : measuredTexts;

  // fill text
  const { width, height, resultList } = computeCell(
    textList,
    position,
    realStyle,
    INDENT_SIZE * zoom,
  );
  if (width > 0 && height > 0) {
    drawTextLines(ctx, resultList, realStyle, fontSize, fillStyle);
  }

  result.height = Math.ceil(height);
  result.width = Math.ceil(width);

  return result;
}

export function drawSparkline(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  position: CanvasOverlayPosition,
  sparkline: Sparkline,
  values: number[],
): void {
  const data = values.filter(Number.isFinite);
  if (!data.length) return;
  const inset = Math.min(3, position.width / 4, position.height / 4);
  const width = Math.max(0, position.width - inset * 2);
  const height = Math.max(0, position.height - inset * 2);
  if (!width || !height) return;

  const left = position.left + inset;
  const top = position.top + inset;
  const color = sparkline.color || '#4472C4';
  ctx.save();
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = npx(1.5);

  if (sparkline.type === 'winLoss') {
    const gap = Math.min(2, width / Math.max(data.length * 3, 1));
    const barWidth = Math.max(1, (width - gap * (data.length - 1)) / data.length);
    const middle = top + height / 2;
    for (let index = 0; index < data.length; index++) {
      if (data[index] === 0) continue;
      const barHeight = height / 2;
      const x = left + index * (barWidth + gap);
      ctx.fillRect(npx(x), npx(data[index] > 0 ? top : middle), npx(barWidth), npx(barHeight));
    }
  } else if (sparkline.type === 'column') {
    const min = Math.min(0, ...data);
    const max = Math.max(0, ...data);
    const span = max - min || 1;
    const zero = top + (max / span) * height;
    const gap = Math.min(2, width / Math.max(data.length * 3, 1));
    const barWidth = Math.max(1, (width - gap * (data.length - 1)) / data.length);
    for (let index = 0; index < data.length; index++) {
      const valueY = top + ((max - data[index]) / span) * height;
      const y = Math.min(zero, valueY);
      ctx.fillRect(
        npx(left + index * (barWidth + gap)),
        npx(y),
        npx(barWidth),
        npx(Math.max(1, Math.abs(zero - valueY))),
      );
    }
  } else {
    const min = Math.min(...data);
    const max = Math.max(...data);
    const span = max - min || 1;
    const point = (index: number) => ({
      x: left + (data.length === 1 ? width / 2 : (index / (data.length - 1)) * width),
      y: top + ((max - data[index]) / span) * height,
    });
    const first = point(0);
    ctx.moveTo(npx(first.x), npx(first.y));
    for (let index = 1; index < data.length; index++) {
      const next = point(index);
      ctx.lineTo(npx(next.x), npx(next.y));
    }
    ctx.stroke();
    if (sparkline.markers) {
      for (let index = 0; index < data.length; index++) {
        const next = point(index);
        ctx.beginPath();
        ctx.arc(npx(next.x), npx(next.y), npx(2), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

export function drawConditionalIcon(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  position: CanvasOverlayPosition,
  icon: NonNullable<ConditionalDecoration['icon']>,
): void {
  const palettes: Record<string, string[]> = {
    '3TrafficLights1': ['#F8696B', '#FFEB84', '#63BE7B'],
    '3Symbols': ['#F8696B', '#FFEB84', '#63BE7B'],
    '3Arrows': ['#F8696B', '#FFEB84', '#63BE7B'],
    '4Arrows': ['#F8696B', '#F4B183', '#A9D08E', '#63BE7B'],
    '5Arrows': ['#F8696B', '#F4B183', '#FFEB84', '#A9D08E', '#63BE7B'],
  };
  const palette = palettes[icon.iconSet] ?? palettes['3Arrows'];
  const index = Math.max(0, Math.min(palette.length - 1, icon.index));
  const arrows =
    palette.length === 3
      ? ['↓', '→', '↑']
      : palette.length === 4
        ? ['↓', '↘', '↗', '↑']
        : ['↓', '↘', '→', '↗', '↑'];
  const symbols = ['×', '!', '✓'];
  const glyph = icon.iconSet.includes('Arrows')
    ? arrows[index]
    : icon.iconSet.includes('Symbols')
      ? symbols[Math.min(symbols.length - 1, index)]
      : '●';
  ctx.save();
  ctx.fillStyle = palette[index];
  ctx.font = `${Math.max(8, Math.min(position.height - 2, 14))}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, npx(position.left + 8), npx(position.top + position.height / 2));
  ctx.restore();
}

type ComputedLine = { text: string; width: number; height: number; items: TextItem[] };

/** Positions the items of one line so it fills `targetWidth`, widening spaces first. */
function justifyLine(line: ComputedLine, x: number, y: number, targetWidth: number): TextLine[] {
  const items = line.items.filter((item) => item.str !== '');
  // Spaces at the ends of a wrapped line do not take part in the distribution.
  while (items.length && items[0].str.trim() === '') items.shift();
  while (items.length && items[items.length - 1].str.trim() === '') items.pop();
  if (items.length === 0) return [];
  const lineWidth = items.reduce((sum, item) => sum + item.width, 0);
  const extra = targetWidth - lineWidth;
  const text = items.map((item) => item.str).join('');
  if (extra <= 0) {
    return [{ text, x, y, width: lineWidth, height: line.height }];
  }
  if (items.length === 1) {
    return [{ text, x: x + extra / 2, y, width: lineWidth, height: line.height }];
  }
  const spaces = items.filter((item) => item.str.trim() === '').length;
  const perSpace = spaces > 0 ? extra / spaces : 0;
  const perGap = spaces > 0 ? 0 : extra / (items.length - 1);
  const result: TextLine[] = [];
  let cursor = x;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const isSpace = item.str.trim() === '';
    const width = item.width + (isSpace ? perSpace : 0);
    result.push({ text: item.str, x: cursor, y, width, height: item.height });
    cursor += width + (index < items.length - 1 ? perGap : 0);
  }
  return result;
}

function computeCell(
  texts: TextItem[],
  cellInfo: CanvasOverlayPosition,
  style?: Partial<StyleType>,
  indentSize = INDENT_SIZE,
) {
  const fontSize = style?.fontSize ? style.fontSize : DEFAULT_FONT_SIZE;
  const lineGap = Math.ceil((fontSize * (1.5 - 1)) / 2);
  const verticalAlign = style?.verticalAlign ?? EVerticalAlign.MIDDLE;
  const align = style?.horizontalAlign;
  const indent =
    align === EHorizontalAlign.LEFT || align === undefined || align === EHorizontalAlign.RIGHT
      ? Math.max(0, style?.indent ?? 0) * indentSize
      : 0;
  const { left, top, height } = cellInfo;
  const width = style?.isWrapText
    ? cellInfo.width
    : Math.max(cellInfo.width, ...texts.map((v) => v.width));
  const lines: ComputedLine[] = [];
  // Index of the last line of each paragraph; justified text leaves those ragged.
  const paragraphEnds = new Set<number>();
  const sourceLines: TextItem[][] = [[]];
  for (const item of texts) {
    if (item.str === '\n') sourceLines.push([]);
    else sourceLines[sourceLines.length - 1].push(item);
  }

  for (const sourceLine of sourceLines) {
    if (style?.isWrapText) {
      const maxLineWidth = Math.max(0, width - lineGap - indent);
      let line = '';
      let lineWidth = 0;
      let lineHeight = 0;
      let items: TextItem[] = [];
      const addLine = () => {
        lines.push({
          text: line,
          width: lineWidth,
          height: lineHeight || fontSize,
          items,
        });
        line = '';
        lineWidth = 0;
        lineHeight = 0;
        items = [];
      };
      for (const item of sourceLine) {
        if (line && lineWidth + item.width > maxLineWidth) addLine();
        line += item.str;
        lineWidth += item.width;
        lineHeight = Math.max(lineHeight, item.height);
        items.push(item);
      }
      addLine();
    } else {
      let line = '';
      let lineWidth = 0;
      let lineHeight = 0;
      let remainingWidth = width;
      const items: TextItem[] = [];
      for (const item of sourceLine) {
        if (remainingWidth < item.width) break;
        line += item.str;
        lineWidth += item.width;
        lineHeight = Math.max(lineHeight, item.height);
        remainingWidth -= item.width;
        items.push(item);
      }
      lines.push({
        text: line,
        width: lineWidth,
        height: lineHeight || fontSize,
        items,
      });
    }
    paragraphEnds.add(lines.length - 1);
  }

  const textWidth = Math.max(0, ...lines.map((line) => line.width)) + lineGap + indent;
  const contentHeight = lines.reduce(
    (total, line, index) =>
      total + line.height + (style?.isWrapText || index > 0 ? lineGap * 2 : 0),
    0,
  );
  const textHeight = Math.max(contentHeight, fontSize * 1.5) + lineGap;
  if (textWidth > width || textHeight > height) {
    return { width: textWidth, height: textHeight, resultList: [] as TextLine[] };
  }

  let x = left + lineGap + indent;
  let y = top + (height - textHeight) / 2 + lineGap;
  if (verticalAlign === EVerticalAlign.TOP) {
    y = top + lineGap;
  } else if (verticalAlign === EVerticalAlign.BOTTOM) {
    y = top + (height - textHeight) + lineGap;
  }
  if (align === EHorizontalAlign.CENTER) {
    x = left + (width - textWidth) / 2;
  } else if (align === EHorizontalAlign.RIGHT) {
    x = left + (width - textWidth) - lineGap - indent;
  }
  const innerWidth = width - lineGap * 2;
  let lineTop = y;
  const resultList: TextLine[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.text) {
      const lineX =
        x +
        (align === EHorizontalAlign.CENTER
          ? (textWidth - lineGap - line.width) / 2
          : align === EHorizontalAlign.RIGHT
            ? textWidth - lineGap - line.width
            : 0);
      if (align === EHorizontalAlign.FILL) {
        // Repeat the text until the cell is full.
        let cursor = left + lineGap;
        do {
          resultList.push({ text: line.text, x: cursor, y: lineTop, ...sizeOf(line) });
          cursor += line.width;
        } while (line.width > 0 && cursor + line.width <= left + lineGap + innerWidth);
      } else if (
        align === EHorizontalAlign.DISTRIBUTED ||
        (align === EHorizontalAlign.JUSTIFY && !paragraphEnds.has(index))
      ) {
        resultList.push(...justifyLine(line, left + lineGap, lineTop, innerWidth));
      } else {
        resultList.push({ text: line.text, x: lineX, y: lineTop, ...sizeOf(line) });
      }
    }
    lineTop += line.height + (style?.isWrapText || index < lines.length - 1 ? lineGap * 2 : 0);
  }
  return {
    width: textWidth,
    height: textHeight,
    resultList,
  };
}

function sizeOf(line: ComputedLine) {
  return { width: line.width, height: line.height };
}
