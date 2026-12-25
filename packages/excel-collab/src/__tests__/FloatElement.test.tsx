import { screen, fireEvent, waitFor } from '@testing-library/react';
import {
  type,
  extractDataFromTransform,
  renderComponent,
  chooseSelectOption,
  activateRibbonTab,
} from './util';
import './global.mock';
import { IController } from '../types';
import { CHART_TYPE_LIST } from '../util';
import i18n from '../i18n';
import { Chart as ChartJS } from 'chart.js';

describe('FloatElement.test.ts', () => {
  let controller: IController;
  beforeEach(async () => {
    const r = await renderComponent();
    controller = r.controller;
    activateRibbonTab(controller, 'insert');
  });
  describe('float element', () => {
    test('add chart', async () => {
      type('1');

      fireEvent.click(screen.getByTestId('toolbar-chart'));

      expect(await screen.findAllByTestId('float-element')).toHaveLength(1);
    });
    test('add shape from the shapes menu', async () => {
      type('1');

      fireEvent.click(screen.getByTestId('toolbar-shape'));
      fireEvent.click(await screen.findByTestId('toolbar-shape-rect'));

      expect(await screen.findByTestId('float-element')).toHaveAttribute(
        'data-drawing-type',
        'shape',
      );
      expect(screen.getByTestId('float-element-shape')).toHaveAttribute('data-shape-type', 'rect');
    });
    test('add text box', async () => {
      type('1');

      fireEvent.click(screen.getByTestId('toolbar-text-box'));

      expect(await screen.findByTestId('float-element')).toHaveAttribute(
        'data-drawing-type',
        'shape',
      );
      expect(await screen.findByTestId('float-element-shape-text')).toHaveTextContent(
        i18n.t('text-box'),
      );
    });
    test('a shape keeps its character spacing on screen', async () => {
      const sheetId = controller.getCurrentSheetId();
      controller.addDrawing({
        uuid: 'spaced-shape',
        title: 'Spaced',
        type: 'shape',
        shapeType: 'rect',
        shapeText: 'Wide',
        shapeTextSpacing: 1.5,
        sheetId,
        fromRow: 0,
        fromCol: 0,
        marginX: 0,
        marginY: 0,
        width: 120,
        height: 60,
        originWidth: 120,
        originHeight: 60,
      });

      // Points become CSS pixels the same way the font size does, so 1.5pt renders as 2px.
      expect(await screen.findByTestId('float-element-shape-text')).toHaveStyle({
        letterSpacing: '2px',
      });
    });
    test('a shape paints each rich-text run with its own color', async () => {
      const sheetId = controller.getCurrentSheetId();
      controller.addDrawing({
        uuid: 'rich-shape',
        title: 'Rich',
        type: 'shape',
        shapeType: 'rect',
        shapeText: 'Red Green',
        shapeTextColor: '#FF0000',
        shapeTextRuns: [
          { text: 'Red ', color: '#FF0000' },
          { text: 'Green', color: '#00FF00' },
        ],
        sheetId,
        fromRow: 0,
        fromCol: 0,
        marginX: 0,
        marginY: 0,
        width: 120,
        height: 60,
        originWidth: 120,
        originHeight: 60,
      });

      const text = await screen.findByTestId('float-element-shape-text');
      expect(text).toHaveTextContent('Red Green');
      const runs = text.querySelectorAll('span');
      expect(runs).toHaveLength(2);
      expect(runs[0]).toHaveStyle({ color: '#FF0000' });
      expect(runs[1]).toHaveStyle({ color: '#00FF00' });
    });
    test('shape settings split the text into coloured runs', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-text-box'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-shape-settings'));
      fireEvent.change(screen.getByTestId('dialog-shape-text').querySelector('input')!, {
        target: { value: 'Hi' },
      });
      fireEvent.click(screen.getByTestId('dialog-shape-add-run'));
      fireEvent.change(screen.getByTestId('dialog-shape-run-text-1').querySelector('input')!, {
        target: { value: 'World' },
      });
      fireEvent.click(screen.getByTestId('dialog-confirm-button'));

      const text = await screen.findByTestId('float-element-shape-text');
      expect(text).toHaveTextContent('HiWorld');
      expect(text.querySelectorAll('span')).toHaveLength(2);
    });
    test('shape settings edit the runs of an imported rich-text shape', async () => {
      const sheetId = controller.getCurrentSheetId();
      controller.addDrawing({
        uuid: 'rich-edit',
        title: 'Rich',
        type: 'shape',
        shapeType: 'rect',
        shapeText: 'Red Green',
        shapeTextColor: '#FF0000',
        shapeTextRuns: [
          { text: 'Red ', color: '#FF0000' },
          { text: 'Green', color: '#00FF00' },
        ],
        sheetId,
        fromRow: 0,
        fromCol: 0,
        marginX: 0,
        marginY: 0,
        width: 120,
        height: 60,
        originWidth: 120,
        originHeight: 60,
      });
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-shape-settings'));
      expect(screen.getByTestId('dialog-shape-run-text-0').querySelector('input')!.value).toBe(
        'Red ',
      );
      expect(screen.getByTestId('dialog-shape-run-text-1').querySelector('input')!.value).toBe(
        'Green',
      );
      fireEvent.change(screen.getByTestId('dialog-shape-run-text-1').querySelector('input')!, {
        target: { value: 'Blue' },
      });
      fireEvent.click(screen.getByTestId('dialog-confirm-button'));

      expect(await screen.findByTestId('float-element-shape-text')).toHaveTextContent('Red Blue');
    });
    test('shape settings update the text', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-text-box'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-shape-settings'));
      fireEvent.change(screen.getByTestId('dialog-shape-text').querySelector('input')!, {
        target: { value: 'Hello' },
      });
      fireEvent.click(screen.getByTestId('dialog-confirm-button'));

      expect(await screen.findByTestId('float-element-shape-text')).toHaveTextContent('Hello');
    });
    test('active chart', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      expect(await screen.findByTestId('float-element')).not.toHaveClass('active');
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
      });
      expect(await screen.findByTestId('float-element')).toHaveClass('active');
    });
    test('toggle mask', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      expect(screen.getByTestId('float-element-mask')).not.toHaveClass('active');
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      expect(screen.getByTestId('float-element-mask')).toHaveClass('active');
      fireEvent.pointerDown(screen.getByTestId('float-element-mask'));
      expect(screen.getByTestId('float-element-mask')).not.toHaveClass('active');
    });
    test('not active float element', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 0,
      });
      expect(screen.getByTestId('float-element-mask')).not.toHaveClass('active');
    });
  });
  describe('context menu', () => {
    test('show', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });

      expect(screen.getAllByRole('menuitem')).toHaveLength(11);
    });
    test('copy', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      expect(await screen.findAllByTestId('float-element')).toHaveLength(1);
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });

      fireEvent.click(screen.getByTestId('float-element-context-menu-copy'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-paste'));
      await waitFor(() => expect(screen.getAllByTestId('float-element')).toHaveLength(2));
    });
    test('cut', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-cut'));

      fireEvent.keyDown(document.body, { key: 'ArrowDown' });
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-paste'));
      expect(await screen.findAllByTestId('float-element')).toHaveLength(1);
    });
    test('duplicate', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-duplicate'));
      await waitFor(() => expect(screen.getAllByTestId('float-element')).toHaveLength(2));
    });
    test('delete', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-duplicate'));
      await waitFor(() => expect(screen.getAllByTestId('float-element')).toHaveLength(2));

      fireEvent.contextMenu(screen.getAllByTestId('float-element')[1], {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-delete'));

      expect(screen.getAllByTestId('float-element')).toHaveLength(1);
    });

    test('reset size disabled', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      expect(screen.getByTestId('float-element-context-menu-reset-size')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });
    test('reset size', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldHeight = window.getComputedStyle(await screen.findByTestId('float-element')).height;
      const dom = screen.getByTestId('float-element-resize-top');
      dom.setAttribute('data-position', 'top');
      fireEvent.pointerDown(dom, {
        clientX: 0,
        clientY: 0,
      });
      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 0,
        clientY: 20,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      expect(
        parseInt(window.getComputedStyle(await screen.findByTestId('float-element')).height, 10),
      ).toEqual(parseInt(oldHeight, 10) - 20);

      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-reset-size'));
      expect(window.getComputedStyle(await screen.findByTestId('float-element')).height).toEqual(
        oldHeight,
      );
    });
  });

  describe('select data', () => {
    test('ok', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-select-data'));
      fireEvent.change(screen.getByTestId('dialog-select-data-input').querySelector('input')!, {
        target: { value: 'C3' },
      });

      fireEvent.click(screen.getByTestId('dialog-confirm-button'));
      expect(controller.getDrawingList()[0].chartRange!).toEqual({
        row: 2,
        col: 2,
        rowCount: 1,
        colCount: 1,
        sheetId: controller.getCurrentSheetId(),
      });
    });
    test('empty', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-select-data'));
      fireEvent.change(screen.getByTestId('dialog-select-data-input').querySelector('input')!, {
        target: { value: '' },
      });

      fireEvent.click(screen.getByTestId('dialog-confirm-button'));
      expect(await screen.findByText(i18n.t('reference-is-empty'))).not.toHaveTextContent('');
    });

    test('invalid', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-select-data'));
      fireEvent.change(screen.getByTestId('dialog-select-data-input').querySelector('input')!, {
        target: { value: '_.fe3435' },
      });

      fireEvent.click(screen.getByTestId('dialog-confirm-button'));
      expect(await screen.findByText(i18n.t('reference-is-not-valid'))).not.toHaveTextContent('');
    });
    test('cancel dialog', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      const oldChartRange = controller.getDrawingList()[0].chartRange!;
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-select-data'));
      fireEvent.change(screen.getByTestId('dialog-select-data-input').querySelector('input')!, {
        target: { value: '_.fe3435' },
      });

      fireEvent.click(screen.getByTestId('dialog-cancel-button'));
      expect(controller.getDrawingList()[0].chartRange!).toEqual(oldChartRange);
    });
  });
  describe('chart title', () => {
    test('ok', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-change-chart-title'));
      fireEvent.change(
        screen.getByTestId('dialog-change-chart-title-input').querySelector('input')!,
        {
          target: { value: 'new_chart_title' },
        },
      );

      fireEvent.click(screen.getByTestId('dialog-confirm-button'));
      expect(controller.getDrawingList()[0].title).toEqual('new_chart_title');
    });
    test('empty value', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-change-chart-title'));
      fireEvent.change(
        screen.getByTestId('dialog-change-chart-title-input').querySelector('input')!,
        {
          target: { value: '' },
        },
      );

      fireEvent.click(screen.getByTestId('dialog-confirm-button'));
      expect(await screen.findByText(i18n.t('the-value-cannot-be-empty'))).not.toHaveTextContent(
        '',
      );
    });
    test('cancel dialog', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      const oldData = controller.getDrawingList()[0].title;
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-change-chart-title'));

      fireEvent.click(screen.getByTestId('dialog-cancel-button'));
      expect(controller.getDrawingList()[0].title).toEqual(oldData);
    });
  });
  describe('chart type', () => {
    for (const item of [
      'line',
      'bar',
      'stackedBar',
      'area',
      'stackedArea',
      'pie',
      'scatter',
      'radar',
      'polarArea',
    ]) {
      test(`change chart type to: ${item}`, async () => {
        type('1');
        fireEvent.click(screen.getByTestId('toolbar-chart'));
        fireEvent.contextMenu(await screen.findByTestId('float-element'), {
          clientY: 20,
          clientX: 20,
        });
        fireEvent.click(screen.getByTestId('float-element-context-menu-change-chart-type'));
        await chooseSelectOption(
          'dialog-change-chart-type-select',
          CHART_TYPE_LIST.find((v) => v.value === item)!.label,
        );

        fireEvent.click(screen.getByTestId('dialog-confirm-button'));
        expect(controller.getDrawingList()[0].chartType!).toEqual(item);
        const canvas = await screen.findByTestId<HTMLCanvasElement>('float-element-chart');
        await waitFor(() => {
          const dataset = ChartJS.getChart(canvas)?.data.datasets[0];
          expect(dataset).toBeDefined();
          const chart = ChartJS.getChart(canvas)!;
          if (item === 'pie' || item === 'polarArea') {
            expect(dataset?.backgroundColor).toEqual(['#4E79A7']);
          } else if (item === 'radar') {
            expect(dataset?.backgroundColor).toBe('#4E79A733');
            expect(dataset?.borderColor).toBe('#4E79A7');
          } else {
            expect(dataset?.backgroundColor).toBe('#4E79A7');
            if (item === 'line') expect(dataset?.borderColor).toBe('#4E79A7');
          }
          if (item === 'area' || item === 'stackedArea') {
            expect(dataset && 'fill' in dataset && dataset.fill).toBe(true);
          }
          if (item === 'stackedBar' || item === 'stackedArea') {
            expect(dataset && 'stack' in dataset && dataset.stack).toBe('stacked');
            const xScale = chart.options.scales?.x;
            const yScale = chart.options.scales?.y;
            expect(xScale && 'stacked' in xScale && xScale.stacked).toBe(true);
            expect(yScale && 'stacked' in yScale && yScale.stacked).toBe(true);
          }
        });
      });
    }
    test('edit axis, legend, and data-label settings', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-chart-settings'));

      fireEvent.click(screen.getByRole('checkbox', { name: 'Show X axis' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Show data labels' }));
      await chooseSelectOption('dialog-chart-legend-position', 'Right');
      fireEvent.change(screen.getByLabelText('X-axis title'), {
        target: { value: 'Quarter' },
      });
      fireEvent.click(screen.getByTestId('dialog-confirm-button'));

      expect(controller.getDrawingList()[0].chartOptions).toMatchObject({
        showXAxis: false,
        xAxisTitle: 'Quarter',
        showDataLabels: true,
        legendPosition: 'right',
      });
      const canvas = await screen.findByTestId<HTMLCanvasElement>('float-element-chart');
      await waitFor(() => {
        const chart = ChartJS.getChart(canvas);
        expect(chart?.options.scales?.x?.display).toBe(false);
        expect(chart?.options.plugins?.legend?.display).toBe(true);
        expect(chart?.options.plugins?.legend?.position).toBe('right');
      });
    });
    test('renders custom series colors and y-axis bounds', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      const uuid = controller.getDrawingList()[0].uuid;
      controller.updateDrawing(uuid, {
        chartOptions: { seriesColors: ['#123456'], yAxisMin: 1, yAxisMax: 9, yAxisMajorUnit: 2 },
      });

      const canvas = await screen.findByTestId<HTMLCanvasElement>('float-element-chart');
      await waitFor(() => {
        const chart = ChartJS.getChart(canvas);
        expect(chart?.data.datasets[0].backgroundColor).toBe('#123456');
        expect(chart?.options.scales?.y?.min).toBe(1);
        expect(chart?.options.scales?.y?.max).toBe(9);
      });
    });
    test('chart settings expose series color and y-axis controls', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-chart-settings'));

      expect(screen.getByText('Series colors')).toBeTruthy();
      for (const label of ['Y-axis minimum', 'Y-axis maximum', 'Y-axis major unit']) {
        const inputs = screen.getAllByLabelText(label).filter((item) => item.tagName === 'INPUT');
        expect(inputs).toHaveLength(1);
      }
    });
    test('cancel dialog', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      const oldData = controller.getDrawingList()[0].chartType!;
      fireEvent.contextMenu(await screen.findByTestId('float-element'), {
        clientY: 20,
        clientX: 20,
      });
      fireEvent.click(screen.getByTestId('float-element-context-menu-change-chart-type'));

      fireEvent.click(screen.getByTestId('dialog-cancel-button'));
      expect(controller.getDrawingList()[0].chartType!).toEqual(oldData);
    });
  });
  describe('resize float element', () => {
    test('commits the latest resize position to the selected drawing', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      const drawing = controller.getDrawingList()[0];
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      fireEvent.pointerDown(screen.getByTestId('float-element-resize-right'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      fireEvent.pointerMove(document, { buttons: 1, clientX: 10, clientY: 0 });
      fireEvent.pointerMove(document, { buttons: 1, clientX: 25, clientY: 0 });
      fireEvent.pointerUp(document, { buttons: 0, clientX: 25, clientY: 0 });
      expect(controller.getDrawingList()[0]).toMatchObject({
        uuid: drawing.uuid,
        width: drawing.width + 25,
      });
    });

    for (const item of ['top', 'top-right', 'top-left']) {
      test(item, async () => {
        type('1');
        fireEvent.click(screen.getByTestId('toolbar-chart'));
        fireEvent.pointerDown(await screen.findByTestId('float-element'), {
          buttons: 1,
          clientX: 0,
          clientY: 0,
        });
        const oldStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
        const oldHeight = oldStyle.height;
        const oldTop = extractDataFromTransform(oldStyle.transform, 'translateY');
        const dom = screen.getByTestId('float-element-resize-top');
        dom.setAttribute('data-position', item);
        fireEvent.pointerDown(dom, {
          clientX: 0,
          clientY: 0,
          buttons: 1,
        });
        fireEvent.pointerMove(document, {
          buttons: 1,
          clientX: 0,
          clientY: 20,
        });
        fireEvent.pointerUp(document, {
          buttons: 1,
        });
        const newStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
        const newTop = extractDataFromTransform(newStyle.transform, 'translateY');
        expect(parseInt(newStyle.height, 10)).toEqual(parseInt(oldHeight, 10) - 20);
        expect(newTop).toEqual(oldTop + 20);
      });
    }
    for (const item of ['bottom', 'bottom-right', 'bottom-left']) {
      test(item, async () => {
        type('1');
        fireEvent.click(screen.getByTestId('toolbar-chart'));
        fireEvent.pointerDown(await screen.findByTestId('float-element'), {
          buttons: 1,
          clientX: 0,
          clientY: 0,
        });
        const oldHeight = window.getComputedStyle(
          await screen.findByTestId('float-element'),
        ).height;
        const dom = screen.getByTestId('float-element-resize-top');
        dom.setAttribute('data-position', item);
        fireEvent.pointerDown(dom, {
          clientX: 0,
          clientY: 0,
          buttons: 1,
        });
        fireEvent.pointerMove(document, {
          buttons: 1,
          clientX: 0,
          clientY: 20,
        });
        fireEvent.pointerUp(document, {
          buttons: 1,
        });
        expect(
          parseInt(window.getComputedStyle(await screen.findByTestId('float-element')).height, 10),
        ).toEqual(parseInt(oldHeight, 10) + 20);
      });
    }
    for (const item of ['top-left', 'bottom-left', 'left']) {
      test(item, async () => {
        type('1');
        fireEvent.click(screen.getByTestId('toolbar-chart'));
        fireEvent.pointerDown(await screen.findByTestId('float-element'), {
          buttons: 1,
          clientX: 0,
          clientY: 0,
        });
        const oldStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
        const oldWidth = oldStyle.width;
        const oldLeft = extractDataFromTransform(oldStyle.transform, 'translateX');
        const dom = screen.getByTestId('float-element-resize-top');
        dom.setAttribute('data-position', item);
        fireEvent.pointerDown(dom, {
          clientX: 0,
          clientY: 0,
        });
        fireEvent.pointerMove(document, {
          buttons: 1,
          clientX: 20,
          clientY: 0,
        });
        fireEvent.pointerUp(document, {
          buttons: 1,
        });
        const newStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
        const newLeft = extractDataFromTransform(newStyle.transform, 'translateX');
        expect(parseInt(newStyle.width, 10)).toEqual(parseInt(oldWidth, 10) - 20);
        expect(newLeft).toEqual(oldLeft + 20);
      });
    }
    for (const item of ['top-right', 'bottom-right', 'right']) {
      test(item, async () => {
        type('1');
        fireEvent.click(screen.getByTestId('toolbar-chart'));
        fireEvent.pointerDown(await screen.findByTestId('float-element'), {
          buttons: 1,
          clientX: 0,
          clientY: 0,
        });
        const oldWidth = window.getComputedStyle(await screen.findByTestId('float-element')).width;
        const dom = screen.getByTestId('float-element-resize-top');
        dom.setAttribute('data-position', item);
        fireEvent.pointerDown(dom, {
          clientX: 0,
          clientY: 0,
          buttons: 1,
        });
        fireEvent.pointerMove(document, {
          buttons: 1,
          clientX: 20,
          clientY: 0,
        });
        fireEvent.pointerUp(document, {
          buttons: 1,
        });
        expect(
          parseInt(window.getComputedStyle(await screen.findByTestId('float-element')).width, 10),
        ).toEqual(parseInt(oldWidth, 10) + 20);
      });
    }
    test('no buttons', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldWidth = window.getComputedStyle(await screen.findByTestId('float-element')).width;
      const dom = screen.getByTestId('float-element-resize-top');
      dom.setAttribute('data-position', 'top');
      fireEvent.pointerDown(dom, {
        clientX: 0,
        clientY: 0,
        buttons: 0,
      });
      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 20,
        clientY: 0,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      expect(
        parseInt(window.getComputedStyle(await screen.findByTestId('float-element')).width, 10),
      ).toEqual(parseInt(oldWidth, 10));
    });
    test('no data-position', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldWidth = window.getComputedStyle(await screen.findByTestId('float-element')).width;
      const dom = screen.getByTestId('float-element-resize-top');
      fireEvent.pointerDown(dom, {
        clientX: 0,
        clientY: 0,
        buttons: 1,
      });
      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 20,
        clientY: 0,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      expect(
        parseInt(window.getComputedStyle(await screen.findByTestId('float-element')).width, 10),
      ).toEqual(parseInt(oldWidth, 10));
    });
  });
  describe('move float element', () => {
    test('move right', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const oldLeft = extractDataFromTransform(oldStyle.transform, 'translateX');

      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 20,
        clientY: 0,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      const newStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const newLeft = extractDataFromTransform(newStyle.transform, 'translateX');
      expect(newLeft).toEqual(oldLeft + 20);
    });
    test('move down', async () => {
      type('1');
      fireEvent.click(screen.getByTestId('toolbar-chart'));
      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const oldTop = extractDataFromTransform(oldStyle.transform, 'translateY');

      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 0,
        clientY: 20,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      const newStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const newTop = extractDataFromTransform(newStyle.transform, 'translateY');
      expect(newTop).toEqual(oldTop + 20);
    });
  });
  describe('rotate floating picture', () => {
    test('ok', async () => {
      const file = new File(['test content'], 'test.png', {
        type: 'image/png',
      });
      fireEvent.change(screen.getByTestId('toolbar-floating-picture-input'), {
        target: { files: [file] },
      });

      expect(await screen.findAllByTestId('float-element')).toHaveLength(1);

      fireEvent.pointerDown(await screen.findByTestId('float-element'), {
        buttons: 1,
        clientX: 0,
        clientY: 0,
      });
      const oldStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const oldValue = extractDataFromTransform(oldStyle.transform, 'rotate');
      const dom = screen.getByTestId('float-element-resize-top');
      dom.setAttribute('data-position', 'rotate');
      fireEvent.pointerDown(dom, {
        clientX: 0,
        clientY: 0,
      });
      fireEvent.pointerMove(document, {
        buttons: 1,
        clientX: 20,
        clientY: 20,
      });
      fireEvent.pointerUp(document, {
        buttons: 1,
      });
      const newStyle = window.getComputedStyle(await screen.findByTestId('float-element'));
      const newValue = extractDataFromTransform(newStyle.transform, 'rotate');
      expect(newValue).toEqual(oldValue + 45);
    });
  });
});
