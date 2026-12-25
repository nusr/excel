import React, { memo, useMemo, useCallback, Fragment, useState } from 'react';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import {
  saveAs,
  convertToReference,
  parseReference,
  isSameRange,
  MAX_NAME_LENGTH,
  extractImageType,
  CHART_COLORS,
  CHART_TYPE_LIST,
  SHAPE_TYPE_LIST,
} from '../../util';
import { useExcel, type FloatElementItem, useEditorStores } from '../../containers/store';
import type { ChartDisplayOptions, ChartType, IWindowSize, ShapeType } from '../../types';
import i18n, { type TranslationKeys } from '../../i18n';
import { Menu, MenuItem } from '../../component/Menu';
import { MenuTrigger, Pressable } from 'react-aria-components/Menu';
import { Popover } from '../../component/Popover';
import { Select, SelectItem } from '../../component/Select';
import { TextField } from '../../component/TextField';
import { NumberField } from '../../component/NumberField';
import { ColorPicker } from '../../component/ColorPicker';
import { Checkbox } from '../../component/Checkbox';
import { Button } from '../../component/Button';

type ModalType =
  | 'selectData'
  | 'changeChartTitle'
  | 'changeChartType'
  | 'chartSettings'
  | 'shapeSettings';

type ShapeDraft = {
  shapeType: ShapeType;
  shapeText: string;
  shapeFillColor: string;
  shapeLineColor: string;
  shapeTextColor: string;
  shapeFontSize: number;
  shapeTextRuns?: Array<{ text: string; color?: string }>;
};

type Props = FloatElementItem & {
  children: React.ComponentProps<typeof Pressable>['children'];
  resetResize: (size: IWindowSize) => void;
};

export const FloatElementContextMenu: React.FunctionComponent<Props> = memo((props) => {
  const {
    children,
    uuid,
    type,
    chartType,
    chartOptions,
    datasets,
    title,
    resetResize,
    originHeight,
    originWidth,
    width,
    height,
    shapeType,
    shapeText,
    shapeFillColor,
    shapeLineColor,
    shapeTextColor,
    shapeFontSize,
    shapeTextRuns,
  } = props;
  const { controller } = useExcel();
  const { toast: queue } = useEditorStores();
  const [dataSource, setDataSource] = useState('');
  const [isOpen, onOpenChange] = useState(false);
  const [modalType, setModalType] = useState<ModalType>('selectData');
  const [chartOptionsDraft, setChartOptionsDraft] = useState<ChartDisplayOptions>({});
  const [shapeDraft, setShapeDraft] = useState<ShapeDraft>({
    shapeType: 'rect',
    shapeText: '',
    shapeFillColor: '',
    shapeLineColor: '',
    shapeTextColor: '',
    shapeFontSize: 12,
  });

  const selectData = useCallback(() => {
    const value = convertToReference(props.chartRange!, 'absolute', (sheetId: string) => {
      return controller.getSheetInfo(sheetId)?.name || '';
    });

    setDataSource(value);
    setModalType('selectData');
    onOpenChange(true);
  }, [controller, props.chartRange]);
  const changeChartTitle = useCallback(() => {
    setDataSource(title.trim());
    setModalType('changeChartTitle');
    onOpenChange(true);
  }, [title]);
  const changeChartType = useCallback(() => {
    setDataSource(chartType ?? CHART_TYPE_LIST[0].value);
    setModalType('changeChartType');
    onOpenChange(true);
  }, [chartType]);
  const changeChartSettings = useCallback(() => {
    setChartOptionsDraft(chartOptions ?? {});
    setModalType('chartSettings');
    onOpenChange(true);
  }, [chartOptions]);
  const changeShapeSettings = useCallback(() => {
    setShapeDraft({
      shapeType: shapeType ?? 'rect',
      shapeText: shapeText ?? '',
      shapeFillColor: shapeFillColor ?? '',
      shapeLineColor: shapeLineColor ?? '',
      shapeTextColor: shapeTextColor ?? '',
      shapeFontSize: shapeFontSize ?? 12,
      shapeTextRuns: shapeTextRuns?.length ? shapeTextRuns : undefined,
    });
    setModalType('shapeSettings');
    onOpenChange(true);
  }, [
    shapeType,
    shapeText,
    shapeFillColor,
    shapeLineColor,
    shapeTextColor,
    shapeFontSize,
    shapeTextRuns,
  ]);
  const addTextRun = useCallback(() => {
    setShapeDraft((draft) => {
      const base = draft.shapeTextRuns?.length
        ? draft.shapeTextRuns
        : [{ text: draft.shapeText, color: draft.shapeTextColor || undefined }];
      return {
        ...draft,
        shapeTextRuns: [...base, { text: '', color: draft.shapeTextColor || undefined }],
      };
    });
  }, []);
  const removeTextRun = useCallback((index: number) => {
    setShapeDraft((draft) => {
      const runs = draft.shapeTextRuns?.filter((_, position) => position !== index) ?? [];
      return { ...draft, shapeTextRuns: runs.length ? runs : undefined };
    });
  }, []);
  const setSeriesColor = useCallback((index: number, color: string) => {
    setChartOptionsDraft((options) => {
      const colors = [...(options.seriesColors ?? [])];
      while (colors.length <= index) colors.push('');
      colors[index] = color;
      return { ...options, seriesColors: colors };
    });
  }, []);
  const setAxisValue = useCallback(
    (key: 'yAxisMin' | 'yAxisMax' | 'yAxisMajorUnit', value: number) => {
      setChartOptionsDraft((options) => ({
        ...options,
        [key]: Number.isFinite(value) ? value : undefined,
      }));
    },
    [],
  );
  const saveAsPicture = useCallback(() => {
    const list = controller.getDrawingList(controller.getCurrentSheetId());
    const item = list.find((v) => v.uuid === uuid);
    if (!item) {
      return;
    }
    if (type === 'floating-picture' && item.imageSrc) {
      const result = extractImageType(item.imageSrc);
      saveAs(item.imageSrc, item.title + result.ext);
    }
    if (type === 'chart') {
      const dom = document.querySelector<HTMLCanvasElement>(`canvas[data-uuid="${uuid}"]`);
      if (!dom) {
        return;
      }
      const chartData = dom.toDataURL();
      saveAs(chartData, item.title + '.png');
    }
  }, [controller, uuid, type]);

  const actionList = useMemo(() => {
    const actions: {
      type: TranslationKeys;
      action: () => void;
      disabled?: boolean;
    }[] = [
      {
        type: 'copy',
        action: () => {
          controller.setFloatElementUuid(uuid);
          controller.copy();
        },
      },
      {
        type: 'cut',
        action: () => {
          controller.setFloatElementUuid(uuid);
          controller.cut();
        },
      },
      {
        type: 'paste',
        action: () => {
          controller.paste();
        },
      },
      {
        type: 'duplicate',
        action: () => {
          controller.setFloatElementUuid(uuid);
          controller.copy();
          controller.paste();
          controller.setFloatElementUuid('');
        },
      },
    ];

    if (type === 'chart') {
      actions.push(
        {
          type: 'select-data',
          action: selectData,
        },
        {
          type: 'change-chart-title',
          action: changeChartTitle,
        },
        {
          type: 'change-chart-type',
          action: changeChartType,
        },
        {
          type: 'chart-settings',
          action: changeChartSettings,
        },
      );
    }

    if (type === 'shape') {
      actions.push({
        type: 'shape-settings',
        action: changeShapeSettings,
      });
    }

    if (type !== 'shape') {
      actions.push({
        type: 'save-as-picture',
        action: saveAsPicture,
      });
    }

    actions.push(
      {
        type: 'reset-size',
        disabled: width === originWidth && height === originHeight,
        action: () => {
          controller.updateDrawing(uuid, {
            height: originHeight,
            width: originWidth,
          });
          resetResize({ width: originWidth, height: originHeight });
        },
      },
      {
        type: 'delete',
        action: () => {
          controller.deleteDrawing(uuid);
        },
      },
    );

    return actions;
  }, [
    controller,
    uuid,
    type,
    selectData,
    changeChartTitle,
    changeChartType,
    changeChartSettings,
    changeShapeSettings,
    saveAsPicture,
    originHeight,
    originWidth,
    width,
    height,
    resetResize,
  ]);

  const modalTitle: Record<ModalType, string> = {
    changeChartTitle: i18n.t('change-chart-title'),
    selectData: i18n.t('select-data'),
    changeChartType: i18n.t('change-chart-type'),
    chartSettings: i18n.t('chart-settings'),
    shapeSettings: i18n.t('shape-settings'),
  };

  return (
    <Fragment>
      <MenuTrigger trigger="contextMenu">
        <Pressable>{children}</Pressable>
        <Popover hideArrow shouldSkipAnimation>
          <Menu aria-label="Float Element Context Menu" data-testid="float-element-context-menu">
            {actionList.map((item) => (
              <MenuItem
                data-testid={`float-element-context-menu-${item.type}`}
                onAction={item.action}
                id={item.type}
                isDisabled={item.disabled}
                key={item.type}
                textValue={i18n.t(item.type)}
              >
                {i18n.t(item.type)}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      </MenuTrigger>
      <ConfirmDialog
        title={modalTitle[modalType]}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        onOk={() => {
          if (modalType === 'changeChartType') {
            controller.updateDrawing(uuid, {
              chartType: dataSource as ChartType,
            });
            return;
          }
          if (modalType === 'chartSettings') {
            controller.updateDrawing(uuid, {
              chartOptions: chartOptionsDraft,
            });
            return true;
          }
          if (modalType === 'shapeSettings') {
            const hasRuns = !!shapeDraft.shapeTextRuns?.length;
            const runs = (shapeDraft.shapeTextRuns ?? [])
              .map((run) => ({ text: run.text, ...(run.color ? { color: run.color } : {}) }))
              .filter((run) => run.text !== '');
            const nextText = hasRuns ? runs.map((run) => run.text).join('') : shapeDraft.shapeText;
            const nextRuns = hasRuns && runs.length > 1 ? runs : undefined;
            controller.updateDrawing(uuid, {
              shapeType: shapeDraft.shapeType,
              shapeFillColor: shapeDraft.shapeFillColor,
              shapeLineColor: shapeDraft.shapeLineColor,
              shapeTextColor: shapeDraft.shapeTextColor,
              shapeFontSize: Number.isFinite(shapeDraft.shapeFontSize)
                ? Math.max(1, shapeDraft.shapeFontSize)
                : 12,
              shapeText: nextText,
              shapeTextRuns: nextRuns,
            });
            return true;
          }
          if (modalType === 'changeChartTitle') {
            if (!dataSource) {
              queue.add({ title: i18n.t('the-value-cannot-be-empty') });
              return;
            }
            controller.updateDrawing(uuid, { title: dataSource });
            return true;
          }

          if (!dataSource) {
            queue.add({
              title: i18n.t('reference-is-empty'),
            });
            return;
          }
          const sheetList = controller.getSheetList();
          const range = parseReference(dataSource, (sheetName: string) => {
            return sheetList.find((v) => v.name === sheetName)?.sheetId || '';
          });
          if (
            !range ||
            !controller.validateRange(range) ||
            (props.chartRange && isSameRange(range, props.chartRange))
          ) {
            queue.add({
              title: i18n.t('reference-is-not-valid'),
            });

            return;
          }
          range.sheetId = range.sheetId || controller.getCurrentSheetId();
          controller.updateDrawing(uuid, { chartRange: range });

          return true;
        }}
      >
        {modalType === 'selectData' && (
          <TextField
            value={dataSource}
            onChange={(v) => {
              setDataSource(String(v));
            }}
            maxLength={MAX_NAME_LENGTH * 2}
            data-testid="dialog-select-data-input"
            aria-label="Select Data Input"
            spellCheck="true"
          />
        )}
        {modalType === 'changeChartTitle' && (
          <TextField
            value={dataSource}
            onChange={(v) => {
              setDataSource(String(v));
            }}
            maxLength={MAX_NAME_LENGTH}
            data-testid="dialog-change-chart-title-input"
            aria-label="Change Chart Title Input"
            spellCheck="true"
          />
        )}
        {modalType === 'changeChartType' && (
          <Select
            data-testid="dialog-change-chart-type-select"
            value={dataSource}
            onChange={(value) => {
              setDataSource(String(value));
            }}
            aria-label="Select chart type"
          >
            {CHART_TYPE_LIST.map((item) => (
              <SelectItem key={item.value} id={item.value} aria-label={item.label}>
                {item.label}
              </SelectItem>
            ))}
          </Select>
        )}
        {modalType === 'chartSettings' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <Checkbox
              isSelected={chartOptionsDraft.showLegend ?? true}
              onChange={(showLegend) =>
                setChartOptionsDraft((options) => ({
                  ...options,
                  showLegend,
                }))
              }
            >
              {i18n.t('chart-show-legend')}
            </Checkbox>
            <Select
              label={i18n.t('chart-legend-position')}
              value={chartOptionsDraft.legendPosition ?? 'bottom'}
              onChange={(value) =>
                setChartOptionsDraft((options) => ({
                  ...options,
                  legendPosition: value as NonNullable<ChartDisplayOptions['legendPosition']>,
                }))
              }
              aria-label={i18n.t('chart-legend-position')}
              data-testid="dialog-chart-legend-position"
            >
              {(['top', 'bottom', 'left', 'right'] as const).map((position) => (
                <SelectItem
                  key={position}
                  id={position}
                  textValue={i18n.t(`chart-legend-${position}`)}
                >
                  {i18n.t(`chart-legend-${position}`)}
                </SelectItem>
              ))}
            </Select>
            <Checkbox
              isSelected={chartOptionsDraft.showXAxis ?? true}
              onChange={(showXAxis) =>
                setChartOptionsDraft((options) => ({ ...options, showXAxis }))
              }
            >
              {i18n.t('chart-show-x-axis')}
            </Checkbox>
            <TextField
              label={i18n.t('chart-x-axis-title')}
              value={chartOptionsDraft.xAxisTitle ?? ''}
              onChange={(value) =>
                setChartOptionsDraft((options) => ({
                  ...options,
                  xAxisTitle: String(value),
                }))
              }
              aria-label={i18n.t('chart-x-axis-title')}
            />
            <Checkbox
              isSelected={chartOptionsDraft.showYAxis ?? true}
              onChange={(showYAxis) =>
                setChartOptionsDraft((options) => ({ ...options, showYAxis }))
              }
            >
              {i18n.t('chart-show-y-axis')}
            </Checkbox>
            <TextField
              label={i18n.t('chart-y-axis-title')}
              value={chartOptionsDraft.yAxisTitle ?? ''}
              onChange={(value) =>
                setChartOptionsDraft((options) => ({
                  ...options,
                  yAxisTitle: String(value),
                }))
              }
              aria-label={i18n.t('chart-y-axis-title')}
            />
            <Checkbox
              isSelected={chartOptionsDraft.showDataLabels ?? false}
              onChange={(showDataLabels) =>
                setChartOptionsDraft((options) => ({
                  ...options,
                  showDataLabels,
                }))
              }
            >
              {i18n.t('chart-show-data-labels')}
            </Checkbox>
            <div style={{ display: 'grid', gap: 8 }}>
              <span>{i18n.t('chart-series-colors')}</span>
              {datasets.map((dataset, index) => (
                <ColorPicker
                  key={`${dataset.label}-${index}`}
                  label={`${i18n.t('chart-series')} ${index + 1}`}
                  value={
                    chartOptionsDraft.seriesColors?.[index] ||
                    CHART_COLORS[index % CHART_COLORS.length]
                  }
                  onChange={(color) => setSeriesColor(index, color.toString('hex'))}
                  data-testid={`dialog-chart-series-color-${index}`}
                />
              ))}
            </div>
            <NumberField
              label={i18n.t('chart-y-axis-min')}
              value={chartOptionsDraft.yAxisMin}
              onChange={(value) => setAxisValue('yAxisMin', value)}
            />
            <NumberField
              label={i18n.t('chart-y-axis-max')}
              value={chartOptionsDraft.yAxisMax}
              onChange={(value) => setAxisValue('yAxisMax', value)}
            />
            <NumberField
              label={i18n.t('chart-y-axis-major-unit')}
              value={chartOptionsDraft.yAxisMajorUnit}
              onChange={(value) => setAxisValue('yAxisMajorUnit', value)}
            />
          </div>
        )}
        {modalType === 'shapeSettings' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <Select
              label={i18n.t('shape')}
              value={shapeDraft.shapeType}
              onChange={(value) =>
                setShapeDraft((draft) => ({ ...draft, shapeType: value as ShapeType }))
              }
              aria-label={i18n.t('shape')}
              data-testid="dialog-shape-type"
            >
              {SHAPE_TYPE_LIST.map((item) => (
                <SelectItem
                  key={item.value}
                  id={item.value}
                  textValue={i18n.t(item.label as TranslationKeys)}
                >
                  {i18n.t(item.label as TranslationKeys)}
                </SelectItem>
              ))}
            </Select>
            {!shapeDraft.shapeTextRuns?.length ? (
              <TextField
                label={i18n.t('shape-text')}
                value={shapeDraft.shapeText}
                onChange={(value) =>
                  setShapeDraft((draft) => ({ ...draft, shapeText: String(value) }))
                }
                aria-label={i18n.t('shape-text')}
                data-testid="dialog-shape-text"
              />
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {shapeDraft.shapeTextRuns.map((run, index) => (
                  <div key={index} style={{ display: 'grid', gap: 8 }}>
                    <TextField
                      label={i18n.t('shape-text')}
                      value={run.text}
                      onChange={(value) =>
                        setShapeDraft((draft) => {
                          const runs = [...(draft.shapeTextRuns ?? [])];
                          runs[index] = { ...runs[index], text: String(value) };
                          return { ...draft, shapeTextRuns: runs };
                        })
                      }
                      aria-label={`${i18n.t('shape-text')} ${index + 1}`}
                      data-testid={`dialog-shape-run-text-${index}`}
                    />
                    <ColorPicker
                      label={i18n.t('shape-text-color')}
                      value={run.color || shapeDraft.shapeTextColor || '#FFFFFF'}
                      onChange={(color) =>
                        setShapeDraft((draft) => {
                          const runs = [...(draft.shapeTextRuns ?? [])];
                          runs[index] = { ...runs[index], color: color.toString('hex') };
                          return { ...draft, shapeTextRuns: runs };
                        })
                      }
                      data-testid={`dialog-shape-run-color-${index}`}
                    />
                    <Button onPress={() => removeTextRun(index)} aria-label={i18n.t('delete')}>
                      {i18n.t('delete')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <Button
              onPress={addTextRun}
              aria-label={i18n.t('add-text-run')}
              data-testid="dialog-shape-add-run"
            >
              {i18n.t('add-text-run')}
            </Button>
            <ColorPicker
              label={i18n.t('shape-fill-color')}
              value={shapeDraft.shapeFillColor || '#5B9BD5'}
              onChange={(color) =>
                setShapeDraft((draft) => ({ ...draft, shapeFillColor: color.toString('hex') }))
              }
              data-testid="dialog-shape-fill-color"
            />
            <ColorPicker
              label={i18n.t('shape-line-color')}
              value={shapeDraft.shapeLineColor || '#41719C'}
              onChange={(color) =>
                setShapeDraft((draft) => ({ ...draft, shapeLineColor: color.toString('hex') }))
              }
              data-testid="dialog-shape-line-color"
            />
            <ColorPicker
              label={i18n.t('shape-text-color')}
              value={shapeDraft.shapeTextColor || '#FFFFFF'}
              onChange={(color) =>
                setShapeDraft((draft) => ({ ...draft, shapeTextColor: color.toString('hex') }))
              }
              data-testid="dialog-shape-text-color"
            />
            <NumberField
              label={i18n.t('shape-font-size')}
              value={shapeDraft.shapeFontSize}
              onChange={(value) =>
                setShapeDraft((draft) => ({
                  ...draft,
                  shapeFontSize: Number.isFinite(value) ? value : 12,
                }))
              }
            />
          </div>
        )}
      </ConfirmDialog>
    </Fragment>
  );
});
FloatElementContextMenu.displayName = 'FloatElementContextMenu';
