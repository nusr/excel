import { vi } from 'vitest';
import { act, screen, fireEvent, waitFor } from '@testing-library/react';
import { checkExcelize, loadExcelize } from '../containers/Excel/excelize';
import './global.mock';
import { renderComponent, activateRibbonTab } from './util';
import type { IController } from '../types';

describe('Import.test.tsx', () => {
  let controller: IController;
  beforeEach(async () => {
    const r = await renderComponent();
    controller = r.controller;
    activateRibbonTab(controller, 'insert');
  });
  describe('upload image', () => {
    test('ok', async () => {
      const file = new File(['test content'], 'test.png', {
        type: 'image/png',
      });

      fireEvent.change(screen.getByTestId('toolbar-floating-picture-input'), {
        target: { files: [file] },
      });

      expect(await screen.findAllByTestId('float-element')).toHaveLength(1);
    });
    test('empty files', () => {
      fireEvent.change(screen.getByTestId('toolbar-floating-picture-input'), {
        target: { files: [] },
      });

      expect(() => screen.getByTestId('float-element')).toThrow();
    });
    test('empty file', async () => {
      fireEvent.click(screen.getByTestId('menubar-excel-trigger'));
      const file = new File([''], 'test.png', {
        type: 'image/png',
      });

      await act(async () => {
        fireEvent.change(screen.getByTestId('menubar-import-input'), {
          target: { files: [file] },
        });
        await vi.waitFor(() => screen.getByText(/Import failed:/));
      });

      expect(() => screen.getByTestId('float-element')).toThrow();
    });
  });
  describe('upload csv', () => {
    test('ok', async () => {
      fireEvent.click(await screen.findByTestId('menubar-excel-trigger'));
      const file = new File(['test,1\n2,3'], 'test.csv', {
        type: 'text/csv',
      });
      fireEvent.change(await screen.findByTestId('menubar-import-input'), {
        target: { files: [file] },
      });
      await waitFor(() => {
        expect(screen.getByTestId('formula-editor-trigger')).toHaveTextContent('test');
      });
    });
    test('empty', async () => {
      fireEvent.click(screen.getByTestId('menubar-excel-trigger'));
      const file = new File([''], 'test.csv', {
        type: 'text/csv',
      });

      fireEvent.change(screen.getByTestId('menubar-import-input'), {
        target: { files: [file] },
      });

      expect(await screen.findByTestId('formula-editor-trigger')).toHaveTextContent('');
    });
  });
  describe('upload xlsx', () => {
    test('ok', async () => {
      fireEvent.click(await screen.findByTestId('menubar-excel-trigger'));
      const api = await loadExcelize();
      const file = api.NewFile();
      for (const name of ['Sheet2', 'Sheet3', 'Sheet4', 'Sheet5']) {
        checkExcelize(file.NewSheet(name));
      }
      const { buffer, error } = file.WriteToBuffer();
      expect(error).toBeNull();
      const input = await screen.findByTestId('menubar-import-input');
      await act(async () => {
        fireEvent.change(input, { target: { files: [new Uint8Array(buffer as ArrayBuffer)] } });
        await vi.waitFor(
          () => {
            expect(screen.getByTestId('sheet-bar-list').childNodes.length).toBeGreaterThanOrEqual(
              5,
            );
          },
          { timeout: 5000 },
        );
      });
    }, 10000);
    test('empty', async () => {
      fireEvent.click(screen.getByTestId('menubar-excel-trigger'));

      fireEvent.change(screen.getByTestId('menubar-import-input'), {
        target: { files: [] },
      });

      expect(await screen.findByTestId('formula-editor-trigger')).toHaveTextContent('');
    });
  });
});
