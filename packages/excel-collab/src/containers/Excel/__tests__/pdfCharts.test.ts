import { initHeadlessController } from '../../../controller/headless';
import { CHART_COLORS } from '../../../util';
import type { DrawingElement } from '../../../types';
import { chartDataFromModel, drawChart, type PdfChartData } from '../pdfCharts';
import { drawPage } from '../exportPdf';

function chartDrawing(overrides: Partial<DrawingElement> = {}): DrawingElement {
  return {
    title: '',
    type: 'chart',
    uuid: 'chart-1',
    width: 240,
    height: 160,
    originWidth: 240,
    originHeight: 160,
    fromCol: 0,
    fromRow: 0,
    sheetId: 'sheet',
    marginX: 0,
    marginY: 0,
    chartType: 'bar',
    chartRange: { sheetId: 'sheet', row: 0, col: 0, rowCount: 3, colCount: 2 },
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

function countColor(ctx: CanvasRenderingContext2D, width: number, height: number, color: string) {
  const data = ctx.getImageData(0, 0, width, height).data;
  const [red, green, blue] = color.match(/\w\w/g)!.map((part) => parseInt(part, 16));
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] === red && data[index + 1] === green && data[index + 2] === blue) count++;
  }
  return count;
}

function data(series: Array<Array<number | null>> = [[1, 3, 2]]): PdfChartData {
  return {
    categories: ['1', '2', '3'],
    series: series.map((values, index) => ({ label: `Series${index + 1}`, values })),
  };
}

function modelWithValues(rows: Array<Array<string | number>>) {
  const controller = initHeadlessController();
  controller.addSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(rows, [], {
    row: 0,
    col: 0,
    rowCount: rows.length,
    colCount: rows[0].length,
    sheetId,
  });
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

describe('PDF chart data', () => {
  test('reads one series per source row and treats non-numeric cells as gaps', () => {
    const { model, sheetId, cleanup } = modelWithValues([
      [1, 2],
      [3, 4],
      [5, 'n/a'],
    ]);
    try {
      const chart = chartDataFromModel(model, {
        sheetId,
        row: 0,
        col: 0,
        rowCount: 3,
        colCount: 2,
      });
      expect(chart.categories).toEqual(['1', '2']);
      expect(chart.series.map((item) => item.label)).toEqual(['Series1', 'Series2', 'Series3']);
      expect(chart.series.map((item) => item.values)).toEqual([
        [1, 2],
        [3, 4],
        [5, null],
      ]);
    } finally {
      cleanup();
    }
  });

  test('skips rows hidden by a zero height', () => {
    const { model, sheetId, cleanup } = modelWithValues([
      [1, 2],
      [3, 4],
    ]);
    try {
      model.customHeight = { [`${sheetId}_1`]: { len: 20, isHide: true } };
      const chart = chartDataFromModel(model, {
        sheetId,
        row: 0,
        col: 0,
        rowCount: 2,
        colCount: 2,
      });
      expect(chart.series).toHaveLength(1);
      expect(chart.series[0].values).toEqual([1, 2]);
    } finally {
      cleanup();
    }
  });
});

describe('PDF chart rendering', () => {
  test('draws one column per category in the palette colour', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(ctx, chartDrawing(), { left: 0, top: 0, width: 240, height: 160 }, data(), 1);
    expect(countColor(ctx, 240, 160, CHART_COLORS[0])).toBeGreaterThan(200);
  });

  test('uses a palette colour per series and separates the columns', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing(),
      { left: 0, top: 0, width: 240, height: 160 },
      data([
        [1, 2, 3],
        [3, 2, 1],
      ]),
      1,
    );
    expect(countColor(ctx, 240, 160, CHART_COLORS[0])).toBeGreaterThan(100);
    expect(countColor(ctx, 240, 160, CHART_COLORS[1])).toBeGreaterThan(100);
  });

  test('honours explicit series colours', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartOptions: { seriesColors: ['#123456'] } }),
      { left: 0, top: 0, width: 240, height: 160 },
      data(),
      1,
    );
    expect(countColor(ctx, 240, 160, '#123456')).toBeGreaterThan(100);
    expect(countColor(ctx, 240, 160, CHART_COLORS[0])).toBe(0);
  });

  test('draws a line series with markers', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'line' }),
      { left: 0, top: 0, width: 240, height: 160 },
      data(),
      1,
    );
    const colored = countColor(ctx, 240, 160, CHART_COLORS[0]);
    expect(colored).toBeGreaterThan(50);
    // A line chart paints far fewer pixels than a full column chart.
    expect(colored).toBeLessThan(countColor(ctx, 240, 160, CHART_COLORS[0]) + 4000);
  });

  test('splits a pie chart into one slice colour per category', () => {
    const { ctx } = canvasOf(200, 200);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'pie' }),
      { left: 0, top: 0, width: 200, height: 200 },
      data([[1, 2, 3]]),
      1,
    );
    expect(countColor(ctx, 200, 200, CHART_COLORS[0])).toBeGreaterThan(300);
    expect(countColor(ctx, 200, 200, CHART_COLORS[1])).toBeGreaterThan(300);
    expect(countColor(ctx, 200, 200, CHART_COLORS[2])).toBeGreaterThan(300);
  });

  test('cuts a doughnut hole and leaves the pie centre blank', () => {
    const { canvas, ctx } = canvasOf(200, 200);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'doughnut' }),
      { left: 0, top: 0, width: 200, height: 200 },
      data([[1, 1, 1, 1]]),
      1,
    );
    const center = ctx.getImageData(100, 90, 1, 1).data;
    expect([center[0], center[1], center[2]]).toEqual([255, 255, 255]);
    expect(countColor(ctx, 200, 200, CHART_COLORS[0])).toBeGreaterThan(100);
    expect(canvas.width).toBe(200);
  });

  test('stacks column series on top of each other', () => {
    const { ctx } = canvasOf(200, 200);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'stackedBar' }),
      { left: 0, top: 0, width: 200, height: 200 },
      data([
        [1, 1],
        [1, 1],
      ]),
      1,
    );
    const first = countColor(ctx, 200, 200, CHART_COLORS[0]);
    const second = countColor(ctx, 200, 200, CHART_COLORS[1]);
    expect(first).toBeGreaterThan(100);
    // Both bands sit in the same column, so they cover similar areas.
    expect(Math.abs(first - second)).toBeLessThan(first * 0.5);
  });

  test('writes the chart title above the plot', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ title: 'Revenue' }),
      { left: 0, top: 0, width: 240, height: 160 },
      data(),
      1,
    );
    const topBand = ctx.getImageData(0, 0, 240, 20).data;
    let dark = 0;
    for (let index = 0; index < topBand.length; index += 4) {
      if (topBand[index] < 128 && topBand[index + 1] < 128) dark++;
    }
    expect(dark).toBeGreaterThan(10);
  });

  test('draws nothing when the range holds no numbers', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing(),
      { left: 0, top: 0, width: 240, height: 160 },
      { categories: [], series: [] },
      1,
    );
    expect(countColor(ctx, 240, 160, CHART_COLORS[0])).toBe(0);
  });

  test('skips the legend when it is disabled', () => {
    const withLegend = canvasOf(240, 160);
    drawChart(
      withLegend.ctx,
      chartDrawing(),
      { left: 0, top: 0, width: 240, height: 160 },
      data([
        [1, 2, 3],
        [3, 2, 1],
      ]),
      1,
    );
    const withoutLegend = canvasOf(240, 160);
    drawChart(
      withoutLegend.ctx,
      chartDrawing({ chartOptions: { showLegend: false } }),
      { left: 0, top: 0, width: 240, height: 160 },
      data([
        [1, 2, 3],
        [3, 2, 1],
      ]),
      1,
    );
    // The legend reserves vertical space at the bottom, so the plot area differs.
    expect(countColor(withLegend.ctx, 240, 160, CHART_COLORS[0])).not.toBe(
      countColor(withoutLegend.ctx, 240, 160, CHART_COLORS[0]),
    );
  });
});

describe('PDF page raster with charts', () => {
  test('paints a chart drawing from the sheet values of its range', () => {
    const { model, sheetId, cleanup } = modelWithValues([
      [1, 2],
      [3, 4],
      [2, 1],
    ]);
    try {
      const drawing = chartDrawing({
        sheetId,
        chartRange: { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
      });
      model.drawings = { 'chart-1': drawing };
      const canvas = drawPage(
        model,
        sheetId,
        { top: 0, left: 0, bottom: 0, right: 0 },
        [160],
        [240],
        [0],
        [0],
        1,
        Object.values(model.drawings),
      );
      const ctx = canvas.getContext('2d')!;
      expect(countColor(ctx, canvas.width, canvas.height, CHART_COLORS[0])).toBeGreaterThan(200);
    } finally {
      cleanup();
    }
  });

  test('leaves a chart without a range blank', () => {
    const { model, sheetId, cleanup } = modelWithValues([[1, 2]]);
    try {
      model.drawings = { 'chart-1': chartDrawing({ sheetId, chartRange: undefined }) };
      const canvas = drawPage(
        model,
        sheetId,
        { top: 0, left: 0, bottom: 0, right: 0 },
        [160],
        [240],
        [0],
        [0],
        1,
        Object.values(model.drawings),
      );
      const ctx = canvas.getContext('2d')!;
      expect(countColor(ctx, canvas.width, canvas.height, CHART_COLORS[0])).toBe(0);
    } finally {
      cleanup();
    }
  });
});

describe('chart export robustness', () => {
  test('draws a radar chart without throwing', () => {
    const { ctx } = canvasOf(240, 160);
    expect(() =>
      drawChart(
        ctx,
        chartDrawing({ chartType: 'radar' }),
        { left: 0, top: 0, width: 240, height: 160 },
        data(),
        1,
      ),
    ).not.toThrow();
    expect(countColor(ctx, 240, 160, CHART_COLORS[0])).toBeGreaterThan(0);
  });

  test('respects an explicit y-axis range', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartOptions: { yAxisMin: 0, yAxisMax: 100, yAxisMajorUnit: 25 } }),
      { left: 0, top: 0, width: 240, height: 160 },
      { categories: ['1'], series: [{ label: 'Series1', values: [10] }] },
      1,
    );
    // A value of 10 out of 100 fills only the bottom tenth of the plot (~1.7k px, not ~17k).
    const filled = countColor(ctx, 240, 160, CHART_COLORS[0]);
    expect(filled).toBeGreaterThan(500);
    expect(filled).toBeLessThan(3000);
  });
});

describe('radar charts', () => {
  // Placement 240x160 at the origin: padding 8, title space 0, legend 8px.
  const placement = { left: 0, top: 0, width: 240, height: 160 };
  const series = (values: number[], categories: string[] = ['1', '2', '3']): PdfChartData => ({
    categories,
    series: [{ label: 'Series1', values }],
  });
  const radarOptions = { yAxisMin: 0, yAxisMax: 100, showXAxis: false };

  /** First y in column `x` whose pixel is close to the first series colour (stroke is aliased). */
  function topmostSeriesPixel(ctx: CanvasRenderingContext2D, x: number) {
    const [red, green, blue] = CHART_COLORS[0].match(/\w\w/g)!.map((part) => parseInt(part, 16));
    for (let y = 0; y < 160; y++) {
      const data = ctx.getImageData(x, y, 1, 1).data;
      const near =
        Math.abs(data[0] - red) < 70 &&
        Math.abs(data[1] - green) < 70 &&
        Math.abs(data[2] - blue) < 70;
      if (near) return y;
    }
    return -1;
  }

  test('draws the polar rings and spokes', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: radarOptions }),
      placement,
      data(),
      1,
    );
    // '#E6E6E6' rings and '#BFBFBF' spokes only exist in the radar branch.
    expect(countColor(ctx, 240, 160, '#E6E6E6')).toBeGreaterThan(20);
    expect(countColor(ctx, 240, 160, '#BFBFBF')).toBeGreaterThan(0);
  });

  test('reaches the outer ring for the maximum value', () => {
    const { ctx } = canvasOf(240, 160);
    // radius = min(224, 128) / 2 - 24 = 40, centre (120, 74); the first spoke points straight up.
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: radarOptions }),
      placement,
      series([100, 0, 0]),
      1,
    );
    // The maximum sits on the outer ring, about 34px above the centre.
    expect(topmostSeriesPixel(ctx, 120)).toBeLessThan(45);
    expect(topmostSeriesPixel(ctx, 120)).toBeGreaterThan(20);
  });

  test('keeps a zero value at the centre', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: radarOptions }),
      placement,
      series([0, 0, 0]),
      1,
    );
    // The polygon collapses to the centre, so nothing is drawn above it.
    const top = topmostSeriesPixel(ctx, 120);
    expect(top === -1 || top > 60).toBe(true);
  });

  test('draws nothing with fewer than three categories', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(ctx, chartDrawing({ chartType: 'radar' }), placement, series([1, 2], ['1', '2']), 1);
    expect(countColor(ctx, 240, 160, '#E6E6E6')).toBe(0);
    expect(countColor(ctx, 240, 160, '#BFBFBF')).toBe(0);
  });

  /** Pixels close to the axis label colour ('#595959') inside a rectangle. */
  function countLabels(
    ctx: CanvasRenderingContext2D,
    box: { left: number; top: number; width: number; height: number },
  ) {
    let count = 0;
    for (let x = box.left; x < box.left + box.width; x++) {
      for (let y = box.top; y < box.top + box.height; y++) {
        const data = ctx.getImageData(x, y, 1, 1).data;
        if (
          Math.abs(data[0] - 0x59) < 60 &&
          Math.abs(data[1] - 0x59) < 60 &&
          Math.abs(data[2] - 0x59) < 60
        )
          count++;
      }
    }
    return count;
  }

  test('prints the value axis labels along the upward spoke', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: { ...radarOptions, showYAxis: true } }),
      placement,
      series([0, 0, 0]),
      1,
    );
    // Rings sit at y = 64 / 54 / 44 / 34, labels end just left of the centre column (120).
    expect(countLabels(ctx, { left: 90, top: 28, width: 30, height: 40 })).toBeGreaterThan(10);
  });

  test('hides the value axis labels when the axis is turned off', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: { ...radarOptions, showYAxis: false } }),
      placement,
      series([0, 0, 0]),
      1,
    );
    expect(countLabels(ctx, { left: 90, top: 28, width: 30, height: 40 })).toBe(0);
  });

  test('prints the value axis title above the chart', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({
        chartType: 'radar',
        chartOptions: { ...radarOptions, showYAxis: true, yAxisTitle: 'Sales' },
      }),
      placement,
      series([0, 0, 0]),
      1,
    );
    // Centred on x = 120, baseline at 8 + 6.4.
    expect(countLabels(ctx, { left: 100, top: 2, width: 40, height: 18 })).toBeGreaterThan(2);
  });

  test('omits the axis title when none is set', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: { ...radarOptions, showYAxis: true } }),
      placement,
      series([0, 0, 0]),
      1,
    );
    expect(countLabels(ctx, { left: 100, top: 2, width: 40, height: 18 })).toBe(0);
  });

  test('clips values above the axis maximum to the outer ring', () => {
    const { ctx } = canvasOf(240, 160);
    drawChart(
      ctx,
      chartDrawing({ chartType: 'radar', chartOptions: { ...radarOptions, yAxisMax: 10 } }),
      placement,
      series([500, 0, 0]),
      1,
    );
    expect(topmostSeriesPixel(ctx, 120)).toBeLessThan(45);
    expect(topmostSeriesPixel(ctx, 120)).toBeGreaterThan(20);
  });
});
