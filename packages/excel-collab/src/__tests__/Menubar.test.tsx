import { ExcelEditor, StateContext, createTestContextStore } from '../containers';
import { screen, render, fireEvent, act, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import './global.mock';
import { renderComponent } from './util';
import { initHeadlessController } from '../controller/headless';
import i18n from '../i18n';

type MatchMediaFun = (data: { matches: boolean }) => void;

describe('Menubar.test.ts', () => {
  beforeEach(async () => {
    await renderComponent();
  });
  describe('dark mode', () => {
    afterEach(() => {
      sessionStorage.clear();
    });
    test('toggle', () => {
      const before = document.documentElement.getAttribute('data-theme');
      fireEvent.click(screen.getByTestId('menubar-theme-toggle'));
      const after = document.documentElement.getAttribute('data-theme');
      expect(before).not.toEqual(after);
      expect(new Set([after, before])).toEqual(new Set(['light', 'dark']));
    });

    test('toggle twice', () => {
      const before = document.documentElement.getAttribute('data-theme');
      fireEvent.click(screen.getByTestId('menubar-theme-toggle'));
      const after = document.documentElement.getAttribute('data-theme');
      expect(before).not.toEqual(after);
      expect(new Set([after, before])).toEqual(new Set(['light', 'dark']));

      fireEvent.click(screen.getByTestId('menubar-theme-toggle'));
      const after2 = document.documentElement.getAttribute('data-theme');
      expect(after2).toEqual(before);
    });
  });
  describe('toolbar layout', () => {
    test('orders the file menu and ribbon tabs before the quick access controls', () => {
      const menubar = screen.getByTestId('menubar');
      const ids = Array.from(menubar.querySelectorAll<HTMLElement>('[data-testid]')).map(
        (element) => element.dataset.testid,
      );
      const fileMenu = ids.indexOf('menubar-excel-trigger');
      const homeTab = ids.indexOf('menubar-tab-home');
      const viewTab = ids.indexOf('menubar-tab-view');
      const undo = ids.indexOf('menubar-undo');

      expect(fileMenu).toBeGreaterThanOrEqual(0);
      expect(fileMenu).toBeLessThan(homeTab);
      expect(viewTab).toBeLessThan(undo);
    });
  });
  describe('i18n', () => {
    test('default', () => {
      expect(
        within(screen.getByTestId('menubar-i18n-select')).getByRole('button'),
      ).toHaveTextContent('en-US');
    });
  });
  describe('file menu', () => {
    test('new file handler runs without a provider', () => {
      fireEvent.click(screen.getByTestId('menubar-excel-trigger'));
      fireEvent.click(screen.getByTestId('menubar-new-excel'));
      expect(screen.getByTestId('menubar')).toBeInTheDocument();
    });
    test('rename file entry is clickable', () => {
      fireEvent.click(screen.getByTestId('menubar-excel-trigger'));
      fireEvent.click(screen.getByTestId('menubar-rename-excel'));
      expect(screen.getByTestId('menubar')).toBeInTheDocument();
    });
  });
});

test('change i18n', async () => {
  const user = userEvent.setup();
  const controller = initHeadlessController();
  controller.addFirstSheet();
  act(() => {
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <ExcelEditor />
      </StateContext.Provider>,
    );
  });
  act(() => controller.setCellValue('kept', controller.getActiveRange().range));
  expect(screen.getByTestId('menubar-excel-trigger')).toHaveTextContent('File');
  try {
    await user.click(within(screen.getByTestId('menubar-i18n-select')).getByRole('button'));
    await user.click(await screen.findByRole('option', { name: 'zh-CN' }));
    await waitFor(() =>
      expect(screen.getByTestId('menubar-excel-trigger')).toHaveTextContent('文件'),
    );
    expect(within(screen.getByTestId('menubar-i18n-select')).getByRole('button')).toHaveTextContent(
      'zh-CN',
    );
    expect(screen.getByTestId('formula-editor-trigger')).toHaveTextContent('kept');
  } finally {
    await act(() => i18n.changeLanguage('en-US'));
    localStorage.removeItem('excel-language');
  }
});

describe('change theme', () => {
  test('mock matchMedia light to dark', async () => {
    let func: MatchMediaFun;
    function addEventListener(_type: string, fn: (data: { matches: boolean }) => void) {
      func = fn;
    }
    Object.defineProperty(global, 'matchMedia', {
      writable: true,
      value: () => {
        return {
          matches: false,
          addEventListener,
        };
      },
    });
    await renderComponent();
    const before = document.documentElement.getAttribute('data-theme');
    expect(before).toEqual('light');
    act(() => {
      func?.({ matches: true });
    });
    const after = document.documentElement.getAttribute('data-theme');
    expect(after).toEqual('dark');
  });
  test('mock matchMedia dark to light', async () => {
    let func: MatchMediaFun;
    function addEventListener(_type: string, fn: (data: { matches: boolean }) => void) {
      func = fn;
    }
    Object.defineProperty(global, 'matchMedia', {
      writable: true,
      value: () => {
        return {
          matches: true,
          addEventListener,
        };
      },
    });

    await renderComponent();
    const before = document.documentElement.getAttribute('data-theme');
    expect(before).toEqual('dark');
    act(() => {
      func?.({ matches: false });
    });
    const after = document.documentElement.getAttribute('data-theme');
    expect(after).toEqual('light');
  });
});
