import { vi } from 'vitest';
import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import { chooseSelectOption, type, renderComponent, activateRibbonTab } from './util';
import { EHorizontalAlign, IController } from '../types';
import './global.mock';
import userEvent from '@testing-library/user-event';
import { getEditorStores } from '../containers/store';
import { initFontFamilyList } from '../containers/canvas/isSupportFontFamily';

vi.mock('../containers/canvas/isSupportFontFamily', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../containers/canvas/isSupportFontFamily')>();
  return {
    ...actual,
    isSupportFontFamily: () => true,
    initFontFamilyList: () => actual.initFontFamilyList(() => true),
  };
});

describe('Toolbar.test.ts', () => {
  let controller: IController;
  beforeEach(async () => {
    const r = await renderComponent();
    controller = r.controller;
  });
  describe('ribbon tabs', () => {
    test('menubar shows the Office web tabs with home active by default', () => {
      expect(screen.getByTestId('menubar-tab-home')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('menubar-tab-insert')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('menubar-tab-data')).toBeInTheDocument();
      expect(screen.getByTestId('menubar-tab-review')).toBeInTheDocument();
      expect(screen.getByTestId('menubar-tab-view')).toBeInTheDocument();
    });

    test('switching tabs swaps the toolbar groups', () => {
      expect(screen.getByTestId('toolbar')).toContainElement(screen.getByTestId('toolbar-paste'));
      activateRibbonTab(controller, 'insert');
      expect(screen.queryByTestId('toolbar-paste')).not.toBeInTheDocument();
      expect(screen.getByTestId('toolbar')).toContainElement(
        screen.getByTestId('toolbar-format-as-table'),
      );
      expect(screen.getByTestId('toolbar')).toContainElement(screen.getByTestId('toolbar-chart'));
      activateRibbonTab(controller, 'data');
      expect(screen.queryByTestId('toolbar-chart')).not.toBeInTheDocument();
      expect(screen.getByTestId('toolbar')).toContainElement(
        screen.getByTestId('toolbar-sort-ascending'),
      );
      activateRibbonTab(controller, 'review');
      expect(screen.getByTestId('toolbar')).toContainElement(screen.getByTestId('toolbar-comment'));
      expect(screen.getByTestId('toolbar')).toContainElement(
        screen.getByTestId('toolbar-lock-cells'),
      );
      activateRibbonTab(controller, 'view');
      expect(screen.getByTestId('toolbar')).toContainElement(screen.getByTestId('toolbar-zoom'));
    });

    test('follows Office ribbon groups from clipboard through editing controls', () => {
      const toolbar = screen.getByTestId('toolbar');
      const expectedOrder = [
        'toolbar-paste',
        'toolbar-paste-select-trigger',
        'toolbar-cut',
        'toolbar-copy',
        'toolbar-format-painter',
        'toolbar-font-family',
        'toolbar-font-size',
        'toolbar-bold',
        'toolbar-italic',
        'toolbar-underline',
        'toolbar-strike',
        'toolbar-border-trigger',
        'toolbar-fill-color-trigger',
        'toolbar-font-color-trigger',
        'toolbar-vertical-top',
        'toolbar-horizontal-left',
        'toolbar-more-alignment-trigger',
        'toolbar-text-rotation',
        'toolbar-wrap-text',
        'toolbar-decrease-indent',
        'toolbar-increase-indent',
        'toolbar-merge-cell',
        'toolbar-number-format-value',
        'toolbar-conditional-format',
        'toolbar-cell-styles-trigger',
        'toolbar-workbook-theme-trigger',
        'toolbar-insert-cells-trigger',
        'toolbar-delete-cells-trigger',
        'toolbar-sort-filter-trigger',
        'toolbar-find-replace',
      ];
      const elements = Array.from(toolbar.querySelectorAll<HTMLElement>('[data-testid]'));
      const positions = expectedOrder.map((testId) =>
        elements.findIndex((element) => element.dataset.testid === testId),
      );

      expect(expectedOrder.filter((_, index) => positions[index] < 0)).toEqual([]);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    });

    test('groups rarely used alignments behind the more alignment menu', async () => {
      const user = userEvent.setup();
      expect(screen.queryByTestId('toolbar-horizontal-justify')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('toolbar-more-alignment-trigger'));
      await user.click(await screen.findByTestId('toolbar-horizontal-justify'));

      expect(controller.getCell(controller.getActiveRange().range)?.horizontalAlign).toEqual(
        EHorizontalAlign.JUSTIFY,
      );
    });

    test('inserts rows from the Home cells group', async () => {
      const user = userEvent.setup();
      const range = controller.getActiveRange().range;
      act(() => controller.setCell([['first']], [], range));

      await user.click(screen.getByTestId('toolbar-insert-cells-trigger'));
      await user.click(await screen.findByTestId('toolbar-insert-row-above'));

      expect(controller.getCell(range)?.value).toBeUndefined();
      expect(controller.getCell({ ...range, row: range.row + 1 })?.value).toBe('first');
    });

    test('toggles freeze and split panes from the View tab', () => {
      activateRibbonTab(controller, 'view');
      act(() => controller.setFreeze(1, 1));
      expect(screen.getByTestId('toolbar-freeze-panes')).toHaveTextContent('Unfreeze Panes');

      fireEvent.click(screen.getByTestId('toolbar-freeze-panes'));
      expect(controller.getFreeze()).toMatchObject({ row: 0, col: 0 });
      expect(screen.getByTestId('toolbar-freeze-panes')).toHaveTextContent('Freeze Panes');

      act(() => controller.setSplit(1, 1));
      expect(screen.getByTestId('toolbar-split-panes')).toHaveTextContent('Remove Split');

      fireEvent.click(screen.getByTestId('toolbar-split-panes'));
      expect(controller.getSplit()).toMatchObject({ row: 0, col: 0 });
      expect(screen.getByTestId('toolbar-split-panes')).toHaveTextContent('Split Panes');
    });
  });
  describe('fontSize', () => {
    test('normal', async () => {
      await chooseSelectOption('toolbar-font-size', '72');
      expect(await screen.findByTestId('formula-editor-trigger')).toHaveStyle({
        fontSize: 72,
      });
    });
  });
  describe('fontFamily', () => {
    test('query all', async () => {
      localStorage.setItem('LOCAL_FONT_KEY', JSON.stringify(['simsun', 'QUERY_ALL_LOCAL_FONT']));
      Object.defineProperty(window, 'queryLocalFonts', {
        writable: true,
        value: async () => {
          return [
            {
              fullName: 'serif',
              family: 'serif',
              postscriptName: 'serif',
              style: '',
            },
            {
              fullName: 'Times New Roman',
              family: 'Times New Roman',
              postscriptName: 'Times New Roman',
              style: '',
            },
          ];
        },
      });
      act(() => getEditorStores(controller).core.getState().setFontFamilies(initFontFamilyList()));

      await chooseSelectOption('toolbar-font-family', 'Get all the fonts installed locally');

      expect(await screen.findByTestId('toolbar-font-family')).not.toHaveTextContent(
        'Get all the fonts installed locally',
      );
    });
    test('query all empty', async () => {
      localStorage.setItem('LOCAL_FONT_KEY', JSON.stringify(['simsun', 'QUERY_ALL_LOCAL_FONT']));
      Object.defineProperty(window, 'queryLocalFonts', {
        writable: true,
        value: async () => {
          return [];
        },
      });
      act(() => getEditorStores(controller).core.getState().setFontFamilies(initFontFamilyList()));

      await chooseSelectOption('toolbar-font-family', 'Get all the fonts installed locally');

      expect(await screen.findByTestId('toolbar-font-family')).not.toHaveTextContent(
        'Get all the fonts installed locally',
      );
      // Only the query entry goes away; the fonts that were already listed stay available.
      await waitFor(() =>
        expect(
          getEditorStores(controller)
            .core.getState()
            .fontFamilies.map((item) => item.value),
        ).toEqual(['simsun']),
      );
    });
  });
  describe('undo', () => {
    test('normal', () => {
      expect(screen.getByTestId('menubar-undo')).toBeDisabled();
    });
    test('able', async () => {
      await type('test');
      expect(screen.getByTestId('menubar-undo')).not.toBeDisabled();

      fireEvent.click(screen.getByTestId('menubar-undo'));
      expect(screen.getByTestId('menubar-redo')).not.toBeDisabled();
    });
  });

  describe('redo', () => {
    test('normal', () => {
      expect(screen.getByTestId('menubar-redo')).toBeDisabled();
    });
    test('able', async () => {
      expect(screen.getByTestId('menubar-redo')).toBeDisabled();
      await type('test');
      fireEvent.click(screen.getByTestId('menubar-undo'));
      expect(screen.getByTestId('menubar-redo')).not.toBeDisabled();
      fireEvent.click(screen.getByTestId('menubar-redo'));
      expect(screen.getByTestId('menubar-redo')).toBeDisabled();

      expect(screen.getByTestId('menubar-undo')).not.toBeDisabled();
    });
  });
  describe('copy', () => {
    test('toolbar', async () => {
      const user = userEvent.setup();
      type('=SUM(1,2)');
      await user.click(screen.getByTestId('toolbar-copy'));
      fireEvent.keyDown(document.body, { key: 'Enter' });
      await user.click(screen.getByTestId('toolbar-paste'));

      expect(await screen.findByTestId('formula-bar-name-input')).toHaveValue('A2');
      expect(await screen.findByTestId('formula-editor-trigger')).toHaveTextContent('=SUM(1,2)');
    });
    test.each(['copy', 'cut'] as const)(
      '%s returns keyboard navigation to the worksheet',
      async (command) => {
        const user = userEvent.setup();
        type('hello');
        const button = screen.getByTestId(`toolbar-${command}`);
        await user.click(button);
        expect(button).not.toHaveFocus();
        await user.keyboard('{Enter}');
        expect(screen.getByTestId('formula-bar-name-input')).toHaveValue('A2');
        const pasteButton = screen.getByTestId('toolbar-paste');
        await user.click(pasteButton);
        expect(pasteButton).not.toHaveFocus();
        await waitFor(() => {
          expect(controller.getCell(controller.getActiveRange().range)?.value).toBe('hello');
        });
        await user.keyboard('{Enter}');
        expect(screen.getByTestId('formula-bar-name-input')).toHaveValue('A3');
      },
    );
  });
  describe('cell actions', () => {
    test('updates link and sparkline actions when metadata changes without changing the selection', async () => {
      activateRibbonTab(controller, 'insert');
      const user = userEvent.setup();
      const range = controller.getActiveRange().range;
      act(() => controller.setCell([['value']], [], range));
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Insert Link');
      expect(screen.queryByTestId('toolbar-remove-sparkline')).not.toBeInTheDocument();

      act(() =>
        controller.updateCellMeta(
          {
            hyperlink: 'https://example.com',
            sparkline: { source: range, type: 'line' },
          },
          range,
        ),
      );
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Edit Link');
      expect(screen.getByTestId('toolbar-sparkline')).toHaveAccessibleName('Edit Sparkline');
      expect(screen.getByTestId('toolbar-open-link')).toBeInTheDocument();
      expect(screen.getByTestId('toolbar-remove-sparkline')).toBeInTheDocument();

      await user.click(screen.getByTestId('toolbar-hyperlink'));
      expect(screen.getByTestId('toolbar-hyperlink-input')).toHaveValue('https://example.com');
      await user.click(screen.getByTestId('dialog-cancel-button'));

      act(() => controller.setActiveRange({ ...range, col: range.col + 1 }));
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Insert Link');
      expect(screen.queryByTestId('toolbar-remove-sparkline')).not.toBeInTheDocument();
      act(() => controller.setActiveRange(range));
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Edit Link');

      act(() => controller.updateCellMeta({ hyperlink: undefined, sparkline: undefined }, range));
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Insert Link');
      expect(screen.queryByTestId('toolbar-open-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('toolbar-remove-sparkline')).not.toBeInTheDocument();
    });

    test('updates comment actions when metadata changes without changing the selection', () => {
      activateRibbonTab(controller, 'review');
      const range = controller.getActiveRange().range;
      act(() => controller.setCell([['value']], [], range));
      expect(screen.getByTestId('toolbar-comment')).toHaveAccessibleName('Insert Comment');

      act(() => controller.updateCellMeta({ comment: 'Note' }, range));
      expect(screen.getByTestId('toolbar-comment')).toHaveAccessibleName('Edit Comment');

      act(() => controller.updateCellMeta({ comment: undefined }, range));
      expect(screen.getByTestId('toolbar-comment')).toHaveAccessibleName('Insert Comment');
    });

    test('updates cell actions when switching sheets at the same position', () => {
      activateRibbonTab(controller, 'insert');
      const firstSheet = controller.getCurrentSheetId();
      act(() => {
        controller.updateCellMeta(
          { hyperlink: 'https://example.com' },
          controller.getActiveRange().range,
        );
      });
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Edit Link');
      act(() => {
        controller.addSheet();
      });
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Insert Link');
      act(() => controller.setCurrentSheetId(firstSheet));
      expect(screen.getByTestId('toolbar-hyperlink')).toHaveAccessibleName('Edit Link');
    });

    test('renders standalone controls and opens the custom sort dialog', async () => {
      activateRibbonTab(controller, 'data');
      const user = userEvent.setup();
      const toolbar = screen.getByTestId('toolbar');

      expect(toolbar).toContainElement(screen.getByTestId('toolbar-sort-ascending'));
      expect(toolbar).toContainElement(screen.getByTestId('toolbar-validation'));
      expect(screen.queryByTestId('toolbar-cell-actions-trigger')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('toolbar-custom-sort'));
      expect(await screen.findByTestId('sort-dialog')).toBeInTheDocument();
    });

    test('creates a table for the active selection', async () => {
      activateRibbonTab(controller, 'insert');
      const user = userEvent.setup();
      const activeRange = controller.getActiveRange().range;
      const tableRange = {
        ...activeRange,
        row: activeRange.row + 5,
        col: activeRange.col + 5,
        rowCount: 2,
        colCount: 1,
      };
      controller.setCell([['Name'], ['Ada']], [], tableRange);
      const table = controller.createTable(tableRange);
      if (!table) throw new Error('Expected the test table to be created');
      const createTable = vi.spyOn(controller, 'createTable').mockReturnValue(table);

      await user.click(screen.getByTestId('toolbar-format-as-table'));

      expect(createTable).toHaveBeenCalledWith(activeRange);
      createTable.mockRestore();
    });
  });
  describe('cut', () => {
    test('toolbar', async () => {
      const user = userEvent.setup();
      type('=SUM(1,2)');
      await user.click(screen.getByTestId('toolbar-cut'));
      fireEvent.keyDown(document.body, { key: 'Enter' });
      await user.click(screen.getByTestId('toolbar-paste'));

      expect(await screen.findByTestId('formula-bar-name-input')).toHaveValue('A2');
      expect(await screen.findByTestId('formula-editor-trigger')).toHaveTextContent('=SUM(1,2)');

      fireEvent.keyDown(document.body, { key: 'ArrowUp' });
      expect(screen.getByTestId('formula-bar-name-input')).toHaveValue('A1');
    });
  });
  describe('bold', () => {
    test('normal', () => {
      fireEvent.click(screen.getByTestId('toolbar-bold'));
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        fontWeight: '700',
      });
    });
  });
  describe('italic', () => {
    test('normal', () => {
      fireEvent.click(screen.getByTestId('toolbar-italic'));
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        fontStyle: 'italic',
      });
    });
  });
  describe('strike', () => {
    test('normal', () => {
      fireEvent.click(screen.getByTestId('toolbar-strike'));
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'line-through',
      });
    });
  });
  describe('underline', () => {
    test('single underline', async () => {
      await chooseSelectOption('toolbar-underline', /single/i);
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'underline',
      });
    });
    test('double underline', async () => {
      await chooseSelectOption('toolbar-underline', /double/i);
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'underline',
      });
    });
    test('strike', async () => {
      await chooseSelectOption('toolbar-underline', /single/i);
      fireEvent.click(screen.getByTestId('toolbar-strike'));
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'underline line-through',
      });
    });
  });
  describe('wrap text', () => {
    test('normal', () => {
      type('This is a very long text that needs to be wrapped');
      fireEvent.click(screen.getByTestId('toolbar-wrap-text'));
      expect(controller.getCell(controller.getActiveRange().range)?.isWrapText).toEqual(true);
    });
    test('single underline', async () => {
      type('This is a very long text that needs to be wrapped');
      fireEvent.click(screen.getByTestId('toolbar-wrap-text'));

      await chooseSelectOption('toolbar-underline', /single/i);
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'underline',
      });
    });
    test('double underline', async () => {
      type('This is a very long text that needs to be wrapped');
      fireEvent.click(screen.getByTestId('toolbar-wrap-text'));

      await chooseSelectOption('toolbar-underline', /double/i);
      expect(screen.getByTestId('formula-editor-trigger')).toHaveStyle({
        textDecorationLine: 'underline',
      });
    });
  });
  describe('fill color', () => {
    test('normal', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-fill-color-trigger'));
      for (const channel of ['red', 'green', 'blue']) {
        const field = screen.getByLabelText(channel);
        await user.clear(field);
        await user.type(field, '178');
      }
      expect(controller.getCell(controller.getActiveRange().range)?.fillColor).toBeTruthy();
    });
    test('saturation', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-fill-color-trigger'));
      await chooseSelectOption('toolbar-fill-color-space', 'HSB');
      const saturation = screen.getByLabelText('saturation');
      await user.clear(saturation);
      await user.type(saturation, '50');
      const brightness = screen.getByLabelText('brightness');
      await user.clear(brightness);
      await user.type(brightness, '80');

      expect(controller.getCell(controller.getActiveRange().range)?.fillColor).toBeTruthy();
    });
  });
  describe('font color', () => {
    test('normal', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-font-color-trigger'));
      for (const channel of ['red', 'green', 'blue']) {
        const field = screen.getByLabelText(channel);
        await user.clear(field);
        await user.type(field, '178');
      }
      expect(controller.getCell(controller.getActiveRange().range)?.fontColor).toBeTruthy();
    });
    test('saturation', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-font-color-trigger'));
      await chooseSelectOption('toolbar-font-color-space', 'HSB');
      const saturation = screen.getByLabelText('saturation');
      await user.clear(saturation);
      await user.type(saturation, '50');
      const brightness = screen.getByLabelText('brightness');
      await user.clear(brightness);
      await user.type(brightness, '80');

      expect(controller.getCell(controller.getActiveRange().range)?.fontColor).toBeTruthy();
    });

    test('hue', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-font-color-trigger'));
      await chooseSelectOption('toolbar-font-color-space', 'HSB');
      const hue = screen.getByLabelText('hue');
      await user.clear(hue);
      await user.type(hue, '120');
      const saturation = screen.getByLabelText('saturation');
      await user.clear(saturation);
      await user.type(saturation, '80');
      const brightness = screen.getByLabelText('brightness');
      await user.clear(brightness);
      await user.type(brightness, '80');

      expect(controller.getCell(controller.getActiveRange().range)?.fontColor).toBeTruthy();
    });
    test('reset', async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('toolbar-font-color-trigger'));
      for (const channel of ['red', 'green', 'blue']) {
        const field = screen.getByLabelText(channel);
        await user.clear(field);
        await user.type(field, '178');
      }
      expect(controller.getCell(controller.getActiveRange().range)?.fontColor).toBeTruthy();
      await user.click(screen.getByTestId('toolbar-font-color-reset'));
      expect(controller.getCell(controller.getActiveRange().range)?.fontColor).toEqual('');
    });
  });
});

test('queryLocalFonts', async () => {
  Object.defineProperty(window, 'queryLocalFonts', {
    writable: true,
    value: async () => {
      return [];
    },
  });
  localStorage.setItem('LOCAL_FONT_KEY', JSON.stringify(['serif']));
  await renderComponent();

  await chooseSelectOption('toolbar-font-family', 'serif');
  expect(await screen.findByTestId('formula-editor-trigger')).toHaveStyle({
    fontFamily: 'serif',
  });
});
