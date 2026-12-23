import React, { useRef, useEffect, memo } from 'react';
import {
  Chart as ChartJS,
  BarController,
  LineController,
  PieController,
  Filler,
  ScatterController,
  RadarController,
  PolarAreaController,
  CategoryScale,
  LinearScale,
  RadialLinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import type { ChartType as ChartJsType, DefaultDataPoint, ChartComponentLike } from 'chart.js';
import { CHART_COLORS, parseNumber } from '../../util';
import { isEqual as deepEqual } from 'es-toolkit';
import { getThemeColor } from '../../theme';
import type { FloatElementItem } from '../../containers/store';
import styles from './chart.module.css';
import type { ChartData, ChartOptions, Plugin, UpdateMode } from 'chart.js';
import type { ChartType } from '../../types';

export interface ChartProps<
  TType extends ChartJsType = ChartJsType,
  TData = DefaultDataPoint<TType>,
  TLabel = unknown,
> {
  width: number;
  height: number;
  uuid?: string;
  type: ChartJsType;
  data: ChartData<TType, TData, TLabel>;
  options?: ChartOptions<TType>;
  plugins?: Plugin<TType>[];
  redraw?: boolean;
  updateMode?: UpdateMode;
}

ChartJS.register(
  CategoryScale,
  LinearScale,
  RadialLinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
);

function ChartComponent<
  TType extends ChartJsType = ChartJsType,
  TData = DefaultDataPoint<TType>,
  TLabel = unknown,
>(props: ChartProps<TType, TData, TLabel>) {
  const {
    height = 400,
    width = 200,
    type,
    options,
    plugins,
    data,
    redraw,
    updateMode,
    uuid,
  } = props as ChartProps;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<ChartJS | null>(null);

  useEffect(() => {
    if (!chartRef.current) {
      return;
    }

    if (redraw) {
      destroyChart();
      setTimeout(renderChart);
    } else {
      if (!deepEqual(chartRef.current.data, data)) {
        chartRef.current.data = data;
      }
      if (options && !deepEqual(chartRef.current.options, options)) {
        chartRef.current.options = options;
      }
      chartRef.current.update(updateMode);
    }
    // renderChart is recreated on every render; a redraw uses the one from this render.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [redraw, updateMode, data, options]);

  useEffect(() => {
    renderChart();
    return () => destroyChart();
    // The chart is created once; later prop changes are applied by the effect above.
    // oxlint-disable-next-line react/exhaustive-deps
  }, []);

  const renderChart = () => {
    if (!canvasRef.current) {
      return;
    }
    chartRef.current = new ChartJS(canvasRef.current, {
      type,
      data,
      options,
      plugins,
    });
  };
  const destroyChart = () => {
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }
  };
  return (
    <canvas
      ref={canvasRef}
      role="img"
      height={height}
      width={width}
      data-uuid={uuid}
      className={styles['chart']}
      data-testid="float-element-chart"
    />
  );
}

function createTypedChart<T extends ChartJsType>(type: T, controller: ChartComponentLike) {
  ChartJS.register(controller);

  return memo((props: Omit<ChartProps<T>, 'type'>) => <ChartComponent {...props} type={type} />);
}

const Line = createTypedChart('line', LineController);
const Bar = createTypedChart('bar', BarController);
const Pie = createTypedChart('pie', PieController);
const Scatter = createTypedChart('scatter', ScatterController);
const Radar = createTypedChart('radar', RadarController);
const PolarArea = createTypedChart('polarArea', PolarAreaController);

const radarOptions = {
  elements: {
    line: {
      borderWidth: 3,
    },
  },
};
const radarPlugins = [Filler];
const dataLabelPlugin: Plugin<ChartJsType> = {
  id: 'excel-data-labels',
  afterDatasetsDraw(chart) {
    const context = chart.ctx;
    context.save();
    context.fillStyle = '#333333';
    context.font = '12px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'bottom';
    chart.data.datasets.forEach((dataset, datasetIndex) => {
      chart.getDatasetMeta(datasetIndex).data.forEach((element, index) => {
        const raw = dataset.data[index];
        const value = raw && typeof raw === 'object' && 'y' in raw ? raw.y : raw;
        if (value === null || value === undefined) return;
        const position = element.tooltipPosition(true);
        if (typeof position.x !== 'number' || typeof position.y !== 'number') return;
        context.fillText(String(value), position.x, position.y - 6);
      });
    });
    context.restore();
  },
};

function getColor(index: number): string {
  const count = CHART_COLORS.length;
  return CHART_COLORS[((Math.floor(index) % count) + count) % count];
}

const Chart: React.FunctionComponent<FloatElementItem> = memo((props) => {
  const {
    chartType = 'line' as ChartType,
    width,
    height,
    labels,
    datasets,
    uuid,
    title,
    chartOptions = {},
  } = props;
  const isStacked = chartType === 'stackedBar' || chartType === 'stackedArea';
  const seriesColors = chartOptions.seriesColors ?? [];
  const seriesTypes = chartOptions.seriesTypes ?? [];
  const colorAt = (index: number) => seriesColors[index] || getColor(index);
  const typeAt = (index: number): ChartType => seriesTypes[index] ?? chartType;
  const hasMixedTypes = seriesTypes.some((t) => t && t !== chartType);

  const commonData = {
    labels,
    datasets: datasets.map((v, i) => {
      const datasetType = typeAt(i);
      const isThisArea = datasetType === 'area' || datasetType === 'stackedArea';
      const isThisStacked = datasetType === 'stackedBar' || datasetType === 'stackedArea';
      const color = colorAt(i);
      return {
        ...v,
        // Chart.js mixed-chart support: `type` on individual datasets overrides the root type.
        ...(hasMixedTypes ? ({ type: datasetType } as any) : {}),
        backgroundColor: color,
        borderColor: color,
        ...(isThisArea ? { fill: true } : {}),
        ...(isThisStacked ? { stack: 'stacked' } : {}),
      };
    }),
  };
  const plugins = [
    ...(chartType === 'radar' ? radarPlugins : []),
    ...(chartOptions.showDataLabels ? [dataLabelPlugin] : []),
  ];
  // Root chart type for Chart.js: use the first dataset's type when mixing so it defaults
  // to a valid controller (BarController / LineController), which is what subsequent datasets
  // then override on a per-dataset basis.
  const rootType: ChartType = (hasMixedTypes ? seriesTypes[0] : undefined) ?? chartType;
  const isCartesian =
    rootType === 'line' ||
    rootType === 'bar' ||
    rootType === 'scatter' ||
    rootType === 'area' ||
    rootType === 'stackedBar' ||
    rootType === 'stackedArea';
  const extra = {
    width,
    height,
    redraw: false,
    uuid,
    type: rootType,
    plugins,
    options: {
      plugins: {
        title: {
          display: true,
          text: title,
          padding: {
            top: 16,
            bottom: 16,
          },
          font: {
            size: 14,
            weight: 'normal' as const,
          },
        },
        legend: {
          display: chartOptions.showLegend !== false,
          position: chartOptions.legendPosition ?? ('bottom' as const),
        },
      },
      ...(isCartesian
        ? {
            scales: {
              x: {
                display: chartOptions.showXAxis !== false,
                stacked: isStacked,
                title: {
                  display: Boolean(chartOptions.xAxisTitle),
                  text: chartOptions.xAxisTitle,
                },
              },
              y: {
                display: chartOptions.showYAxis !== false,
                stacked: isStacked,
                ...(chartOptions.yAxisMin !== undefined ? { min: chartOptions.yAxisMin } : {}),
                ...(chartOptions.yAxisMax !== undefined ? { max: chartOptions.yAxisMax } : {}),
                ...(chartOptions.yAxisMajorUnit !== undefined
                  ? { ticks: { stepSize: chartOptions.yAxisMajorUnit } }
                  : {}),
                title: {
                  display: Boolean(chartOptions.yAxisTitle),
                  text: chartOptions.yAxisTitle,
                },
              },
            },
          }
        : {}),
    },
  };
  let node: React.ReactNode = undefined;
  // Dispatch by the root / primary chart type. Mixed sub-types are resolved per-dataset above.
  if (rootType === 'line' || rootType === 'area' || rootType === 'stackedArea') {
    node = <Line {...extra} data={commonData} />;
  } else if (rootType === 'bar' || rootType === 'stackedBar') {
    node = <Bar {...extra} data={commonData} />;
  } else if (rootType === 'pie') {
    const data = {
      labels,
      datasets: datasets.map((dataset) => ({
        ...dataset,
        backgroundColor: dataset.data.map((_, index) => colorAt(index)),
      })),
    };
    node = <Pie {...extra} data={data} />;
  } else if (rootType === 'radar') {
    const data = {
      labels,
      datasets: datasets.map((v, i) => {
        const color = colorAt(i);
        return {
          ...v,
          fill: true,
          borderColor: color,
          pointBackgroundColor: color,
          pointBorderColor: getThemeColor('white'),
          pointHoverBackgroundColor: getThemeColor('white'),
          pointHoverBorderColor: color,
          backgroundColor: `${color}33`,
        };
      }),
    };
    node = <Radar {...extra} options={{ ...extra.options, ...radarOptions }} data={data} />;
  } else if (rootType === 'scatter') {
    const data = {
      datasets: datasets.map((v, i) => {
        return {
          label: v.label,
          data: v.data.map((t, i) => ({ y: t, x: parseNumber(labels[i])[1] })),
          backgroundColor: colorAt(i),
        };
      }),
    };
    node = <Scatter {...extra} data={data} />;
  } else if (rootType === 'polarArea') {
    const data = {
      labels,
      datasets: datasets.map((v) => {
        const list = v.data.map((_, index) => colorAt(index));
        return {
          ...v,
          backgroundColor: list,
        };
      }),
    };
    node = <PolarArea {...extra} data={data} />;
  } else {
    console.error('not support chart type', chartType);
  }
  return node;
});

Chart.displayName = 'Chart';

export default Chart;
