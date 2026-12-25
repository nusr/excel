import type {
  ChartDisplayOptions,
  ChartType,
  DrawingElement,
  IRange,
  ModelJSON,
} from '../../types';
import { CHART_COLORS, getWorksheetKey, parseNumber, widthOrHeightKeyToData } from '../../util';

/** One plotted series, already reduced to numbers (non-numeric cells stay `null`). */
export type PdfChartSeries = { label: string; values: Array<number | null>; type?: ChartType };

export type PdfChartData = { categories: string[]; series: PdfChartSeries[] };

/** Pixel box of a drawing on one printed page, as returned by `drawingPlacement`. */
type Box = { left: number; top: number; width: number; height: number };

const TEXT_COLOR = '#404040';
const AXIS_LABEL_COLOR = '#595959';
const GRID_COLOR = '#E6E6E6';
const AXIS_COLOR = '#BFBFBF';
const GRID_LINES = 4;

const PIE_TYPES: ReadonlySet<ChartType> = new Set(['pie', 'doughnut', 'polarArea']);
const STACKED_TYPES: ReadonlySet<ChartType> = new Set(['stackedBar', 'stackedArea']);

/**
 * Reads the numbers behind a chart the same way the canvas layer does: one series per source row,
 * categories are 1…n so the printed page matches the editor. Hidden rows and non-numeric cells
 * become gaps instead of failing the export.
 */
export function chartDataFromModel(model: ModelJSON, range: IRange): PdfChartData {
  const hiddenRows = new Set<number>();
  for (const [key, item] of Object.entries(model.customHeight ?? {})) {
    const position = widthOrHeightKeyToData(key);
    if (position.sheetId === range.sheetId && item?.isHide) hiddenRows.add(position.rowOrCol);
  }
  const series: PdfChartSeries[] = [];
  for (let offset = 0; offset < range.rowCount; offset++) {
    const row = range.row + offset;
    if (hiddenRows.has(row)) continue;
    const values: Array<number | null> = [];
    for (let col = range.col; col < range.col + range.colCount; col++) {
      const cell = model.worksheets[getWorksheetKey(range.sheetId, row, col)];
      const [isNumber, value] = parseNumber(cell?.value);
      values.push(isNumber && Number.isFinite(value) ? value : null);
    }
    series.push({ label: `Series${offset + 1}`, values });
  }
  const length = series.reduce((max, item) => Math.max(max, item.values.length), 0);
  return { categories: Array.from({ length }, (_, index) => String(index + 1)), series };
}

function seriesColor(options: ChartDisplayOptions | undefined, index: number): string {
  return options?.seriesColors?.[index] || CHART_COLORS[index % CHART_COLORS.length];
}

type Axis = { min: number; max: number; ticks: number[] };

function numericExtent(data: PdfChartData, stacked: boolean) {
  let min = 0;
  let max = 0;
  if (stacked) {
    for (let index = 0; index < data.categories.length; index++) {
      let positive = 0;
      let negative = 0;
      for (const item of data.series) {
        const value = item.values[index];
        if (value === null || value === undefined) continue;
        if (value >= 0) positive += value;
        else negative += value;
      }
      max = Math.max(max, positive);
      min = Math.min(min, negative);
    }
    return { min, max };
  }
  for (const item of data.series) {
    for (const value of item.values) {
      if (value === null) continue;
      max = Math.max(max, value);
      min = Math.min(min, value);
    }
  }
  return { min, max };
}

function buildAxis(
  extent: { min: number; max: number },
  options: ChartDisplayOptions | undefined,
): Axis {
  const min = options?.yAxisMin ?? Math.min(0, extent.min);
  const max = options?.yAxisMax ?? Math.max(extent.max, min + 1);
  const step = options?.yAxisMajorUnit || (max - min) / GRID_LINES || 1;
  const ticks: number[] = [];
  for (let value = min; value <= max + step / 2; value += step) {
    if (value > max) break;
    ticks.push(value);
  }
  return { min, max, ticks };
}

function formatTick(value: number): string {
  if (!Number.isFinite(value)) return '';
  return String(Math.round(value * 100) / 100);
}

/**
 * Draws a chart inside its placement. Supported: column, stacked column, line, area, stacked area,
 * scatter / bubble (points), radar (polar grid) and pie / doughnut / polar area (slices).
 */
export function drawChart(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingElement,
  placement: Box,
  data: PdfChartData,
  scale: number,
): void {
  const options = drawing.chartOptions;
  const baseType = drawing.chartType ?? 'bar';
  const types = data.series.map(
    (item, index) => options?.seriesTypes?.[index] || item.type || baseType,
  );
  const padding = 8 * scale;
  const fontSize = 8 * scale;
  const titleSize = 10 * scale;
  ctx.save();
  ctx.textBaseline = 'middle';
  const { left, top, width, height } = placement;
  let contentTop = top + padding;
  if (drawing.title) {
    ctx.fillStyle = TEXT_COLOR;
    ctx.font = `700 ${titleSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(drawing.title, left + width / 2, contentTop + titleSize / 2, width - padding * 2);
    contentTop += titleSize * 1.8;
  }
  const contentBottom = top + height - padding;
  if (contentBottom - contentTop <= fontSize * 2) {
    ctx.restore();
    return;
  }
  if (PIE_TYPES.has(baseType) && data.series.length > 0) {
    drawPie(ctx, data, options, baseType, {
      left: left + padding,
      top: contentTop,
      width: width - padding * 2,
      height: contentBottom - contentTop,
      scale,
      fontSize,
    });
    ctx.restore();
    return;
  }
  if (baseType === 'radar' && data.series.length > 0) {
    drawRadar(ctx, data, options, {
      left: left + padding,
      top: contentTop,
      width: width - padding * 2,
      height: contentBottom - contentTop,
      scale,
      fontSize,
    });
    ctx.restore();
    return;
  }
  const stacked = STACKED_TYPES.has(baseType) || types.some((type) => STACKED_TYPES.has(type));
  const axis = buildAxis(numericExtent(data, stacked), options);
  const showXAxis = options?.showXAxis !== false;
  const showYAxis = options?.showYAxis !== false;
  const axisTitleSpace = fontSize * 1.8;
  const yTitleSpace = options?.yAxisTitle ? axisTitleSpace : 0;
  const labelHeight = showXAxis ? fontSize * 1.6 + (options?.xAxisTitle ? axisTitleSpace : 0) : 0;
  ctx.font = `${fontSize}px sans-serif`;
  const yLabelWidth = showYAxis
    ? Math.max(...axis.ticks.map((tick) => ctx.measureText(formatTick(tick)).width), fontSize) +
      fontSize
    : 0;
  const plot = {
    left: left + padding + yLabelWidth,
    top: contentTop + yTitleSpace,
    width: width - padding * 2 - yLabelWidth,
    height: contentBottom - contentTop - labelHeight - yTitleSpace,
  };
  if (plot.width <= 0 || plot.height <= 0) {
    ctx.restore();
    return;
  }
  const span = axis.max - axis.min || 1;
  const yOf = (value: number) => plot.top + plot.height - ((value - axis.min) / span) * plot.height;
  const baseline = yOf(Math.min(Math.max(0, axis.min), axis.max));
  ctx.font = `${fontSize}px sans-serif`;
  if (options?.yAxisTitle) {
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.textAlign = 'center';
    ctx.fillText(options.yAxisTitle, plot.left + plot.width / 2, contentTop + fontSize);
  }
  for (const tick of axis.ticks) {
    const y = yOf(tick);
    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = Math.max(1, scale * 0.5);
    ctx.beginPath();
    ctx.moveTo(plot.left, y);
    ctx.lineTo(plot.left + plot.width, y);
    ctx.stroke();
    if (showYAxis) {
      ctx.fillStyle = AXIS_LABEL_COLOR;
      ctx.textAlign = 'right';
      ctx.fillText(formatTick(tick), plot.left - fontSize * 0.5, y);
    }
  }
  ctx.strokeStyle = AXIS_COLOR;
  ctx.lineWidth = Math.max(1, scale * 0.5);
  ctx.beginPath();
  ctx.moveTo(plot.left, plot.top);
  ctx.lineTo(plot.left, plot.top + plot.height);
  ctx.lineTo(plot.left + plot.width, plot.top + plot.height);
  ctx.stroke();
  const count = Math.max(1, data.categories.length);
  const bandWidth = plot.width / count;
  const xOf = (index: number) => plot.left + bandWidth * (index + 0.5);
  if (showXAxis) {
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.textAlign = 'center';
    const stride = Math.max(1, Math.ceil((count * fontSize * 2.2) / Math.max(1, plot.width)));
    data.categories.forEach((label, index) => {
      if (index % stride !== 0) return;
      ctx.fillText(label, xOf(index), plot.top + plot.height + fontSize);
    });
  }
  if (options?.xAxisTitle) {
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.textAlign = 'center';
    ctx.fillText(
      options.xAxisTitle,
      plot.left + plot.width / 2,
      plot.top + plot.height + fontSize * 2.4,
    );
  }
  const seriesCount = Math.max(1, data.series.length);
  const barBand = bandWidth * 0.72;
  const barWidth = barBand / seriesCount;
  const stackedTotals = Array.from<number>({ length: count }).fill(0);
  data.series.forEach((item, index) => {
    const color = seriesColor(options, index);
    const type = types[index] ?? baseType;
    if (type === 'line' || type === 'radar') {
      drawLineSeries(ctx, item.values, color, xOf, yOf, scale);
      return;
    }
    if (type === 'area' || type === 'stackedArea') {
      drawLineSeries(ctx, item.values, color, xOf, yOf, scale, {
        fillTo: baseline,
        clip: plot,
      });
      return;
    }
    if (type === 'scatter' || type === 'bubble') {
      ctx.fillStyle = color;
      item.values.forEach((value, position) => {
        if (value === null) return;
        ctx.beginPath();
        ctx.arc(xOf(position), yOf(value), Math.max(1.5, 3 * scale), 0, Math.PI * 2);
        ctx.fill();
      });
      return;
    }
    if (type === 'stackedBar') {
      item.values.forEach((value, position) => {
        if (value === null) return;
        const start = yOf(stackedTotals[position]);
        stackedTotals[position] += value;
        const end = yOf(stackedTotals[position]);
        ctx.fillStyle = color;
        ctx.fillRect(
          plot.left + bandWidth * position + (bandWidth - barBand) / 2,
          Math.min(start, end),
          Math.max(1, barBand),
          Math.max(1, Math.abs(end - start)),
        );
      });
      return;
    }
    item.values.forEach((value, position) => {
      if (value === null) return;
      const end = yOf(value);
      ctx.fillStyle = color;
      ctx.fillRect(
        plot.left + bandWidth * position + (bandWidth - barBand) / 2 + barWidth * index,
        Math.min(baseline, end),
        Math.max(1, barWidth * 0.9),
        Math.max(1, Math.abs(baseline - end)),
      );
    });
  });
  drawLegend(ctx, data, options, { left, top, width, height, scale, fontSize }, false);
  ctx.restore();
}

function drawLineSeries(
  ctx: CanvasRenderingContext2D,
  values: Array<number | null>,
  color: string,
  xOf: (index: number) => number,
  yOf: (value: number) => number,
  scale: number,
  area?: { fillTo: number; clip: Box },
) {
  const points: Array<{ x: number; y: number }> = [];
  values.forEach((value, index) => {
    if (value === null) return;
    points.push({ x: xOf(index), y: yOf(value) });
  });
  if (!points.length) return;
  if (area) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.clip.left, area.clip.top, area.clip.width, area.clip.height);
    ctx.clip();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(points[0].x, area.fillTo);
    for (const point of points) ctx.lineTo(point.x, point.y);
    ctx.lineTo(points.at(-1)!.x, area.fillTo);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();
  ctx.fillStyle = color;
  for (const point of points) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(1, 2.5 * scale), 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Radar chart: one spoke per category, concentric rings for the value scale, one closed polygon
 * per series. The value range follows the axis options the same way the cartesian charts do.
 */
function drawRadar(
  ctx: CanvasRenderingContext2D,
  data: PdfChartData,
  options: ChartDisplayOptions | undefined,
  box: Box & { scale: number; fontSize: number },
) {
  const count = data.categories.length;
  if (count < 3) return;
  const { min, max } = buildAxis(numericExtent(data, false), options);
  const labelSpace = box.fontSize * 3;
  const radius = Math.max(
    0,
    Math.min(box.width, box.height - box.fontSize * 2) / 2 -
      (options?.showLegend === false ? 0 : labelSpace),
  );
  if (radius <= 0 || max <= min) return;
  const centerX = box.left + box.width / 2;
  const centerY = box.top + (box.height - box.fontSize * 1.5) / 2;
  const angleOf = (index: number) => -Math.PI / 2 + (index * Math.PI * 2) / count;
  const pointAt = (index: number, ratio: number) => ({
    x: centerX + Math.cos(angleOf(index)) * radius * ratio,
    y: centerY + Math.sin(angleOf(index)) * radius * ratio,
  });

  // Rings and spokes.
  for (let ring = 1; ring <= GRID_LINES; ring++) {
    const ratio = ring / GRID_LINES;
    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let index = 0; index < count; index++) {
      const point = pointAt(index, ratio);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.strokeStyle = AXIS_COLOR;
  for (let index = 0; index < count; index++) {
    const point = pointAt(index, 1);
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  }

  // Category labels outside the outer ring.
  ctx.fillStyle = AXIS_LABEL_COLOR;
  ctx.font = `${box.fontSize}px sans-serif`;
  data.categories.forEach((label, index) => {
    if (options?.showXAxis === false) return;
    const angle = angleOf(index);
    const x = centerX + Math.cos(angle) * (radius + box.fontSize);
    const y = centerY + Math.sin(angle) * (radius + box.fontSize * 0.8);
    ctx.textAlign =
      Math.abs(Math.cos(angle)) < 0.2 ? 'center' : Math.cos(angle) > 0 ? 'left' : 'right';
    ctx.fillText(label, x, y);
  });
  ctx.textAlign = 'left';

  // Value axis labels along the upward spoke, plus the optional axis title above the chart.
  ctx.font = `${box.fontSize}px sans-serif`;
  if (options?.showYAxis !== false) {
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.textAlign = 'right';
    for (let ring = 1; ring <= GRID_LINES; ring++) {
      const ratio = ring / GRID_LINES;
      const point = pointAt(0, ratio);
      ctx.fillText(
        formatTick(min + (max - min) * ratio),
        centerX - box.fontSize * 0.3,
        point.y + box.fontSize * 0.35,
      );
    }
  }
  if (options?.yAxisTitle) {
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.textAlign = 'center';
    ctx.fillText(options.yAxisTitle, centerX, box.top + box.fontSize * 0.8);
  }
  ctx.textAlign = 'left';

  // Series polygons.
  data.series.forEach((series, seriesIndex) => {
    const color = seriesColor(options, seriesIndex);
    ctx.beginPath();
    let started = false;
    series.values.forEach((value, index) => {
      if (index >= count || value === null) return;
      const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
      const point = pointAt(index, ratio);
      if (!started) {
        ctx.moveTo(point.x, point.y);
        started = true;
      } else {
        ctx.lineTo(point.x, point.y);
      }
    });
    if (!started) return;
    ctx.closePath();
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, box.scale);
    ctx.stroke();
  });

  drawLegend(ctx, data, options, box, false);
}

function drawPie(
  ctx: CanvasRenderingContext2D,
  data: PdfChartData,
  options: ChartDisplayOptions | undefined,
  type: ChartType,
  box: Box & { scale: number; fontSize: number },
) {
  const series = data.series[0];
  if (!series) return;
  const values = series.values.map((value) => (value === null ? 0 : Math.abs(value)));
  const total = values.reduce((sum, value) => sum + value, 0);
  const radius = Math.max(0, Math.min(box.width, box.height * 0.82) / 2);
  if (radius <= 0 || total <= 0) return;
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height * 0.45;
  let angle = -Math.PI / 2;
  values.forEach((value, index) => {
    if (value <= 0) return;
    const sweep = (value / total) * Math.PI * 2;
    ctx.fillStyle = seriesColor(options, index);
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, radius, angle, angle + sweep);
    ctx.closePath();
    ctx.fill();
    angle += sweep;
  });
  if (type === 'doughnut') {
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  drawLegend(ctx, data, options, box, true);
}

function drawLegend(
  ctx: CanvasRenderingContext2D,
  data: PdfChartData,
  options: ChartDisplayOptions | undefined,
  box: Box & { scale: number; fontSize: number },
  pie: boolean,
) {
  if (options?.showLegend === false) return;
  const entries = pie ? data.categories : data.series.map((item) => item.label);
  if (!entries.length) return;
  if (!pie && entries.length <= 1) return;
  const swatch = Math.max(4, box.fontSize * 0.9);
  const gap = box.fontSize;
  ctx.font = `${box.fontSize}px sans-serif`;
  ctx.textAlign = 'left';
  const widths = entries.map((entry) => swatch + gap * 0.4 + ctx.measureText(entry).width);
  const totalWidth = widths.reduce((sum, value) => sum + value, 0) + gap * (entries.length - 1);
  let x = box.left + Math.max(0, (box.width - totalWidth) / 2);
  const y = box.top + box.height - box.fontSize * 0.6;
  entries.forEach((entry, index) => {
    ctx.fillStyle = seriesColor(options, index);
    ctx.fillRect(x, y - swatch / 2, swatch, swatch);
    x += swatch + gap * 0.4;
    ctx.fillStyle = AXIS_LABEL_COLOR;
    ctx.fillText(entry, x, y);
    x += widths[index] - swatch - gap * 0.4 + gap;
  });
}
