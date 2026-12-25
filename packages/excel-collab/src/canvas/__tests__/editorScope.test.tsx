import { vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  ExcelEditor,
  StateContext,
  createTestContextStore,
  getEditorStores,
} from '../../containers';
import { initHeadlessController } from '../../controller/headless';
import { registerGlobalEvent } from '../event';
import { EditorStatus, type IController } from '../../types';
import '../../__tests__/global.mock';

function mount(testId: string) {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  act(() => {
    render(
      <div data-testid={testId}>
        <StateContext.Provider value={createTestContextStore(controller)}>
          <ExcelEditor />
        </StateContext.Provider>
      </div>,
    );
  });
  controller.setCanvasSize({ top: 144, left: 0, width: 1300, height: 500 });
  return controller;
}

const status = (controller: IController) =>
  getEditorStores(controller).core.getState().editorStatus;
const activeRow = (controller: IController) => controller.getActiveRange().range.row;
const canvasOf = (testId: string) => screen.getByTestId(testId).querySelector('canvas')!;

describe('editor event scoping', () => {
  test('keys typed in host page controls never reach the sheet', () => {
    const controller = mount('editor');
    const host = document.createElement('div');
    host.innerHTML =
      '<button>host</button><div contenteditable="true"><span>rich</span></div><select></select>';
    document.body.append(host);
    try {
      for (const target of [
        host.querySelector('button')!,
        host.querySelector('span')!,
        host.querySelector('select')!,
      ]) {
        const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
        act(() => void target.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
        act(() => void fireEvent.keyDown(target, { key: 'ArrowDown' }));
      }
      expect(status(controller)).toBe(EditorStatus.NONE);
      expect(activeRow(controller)).toBe(0);
    } finally {
      host.remove();
    }
  });

  test('unfocused keys stop reaching the sheet after the user clicks elsewhere on the page', () => {
    const controller = mount('editor');
    const host = document.createElement('p');
    document.body.append(host);
    try {
      fireEvent.keyDown(document.body, { key: 'ArrowDown' });
      expect(activeRow(controller)).toBe(1);

      fireEvent.pointerDown(host);
      fireEvent.keyDown(document.body, { key: 'ArrowDown' });
      fireEvent.copy(document.body);
      expect(activeRow(controller)).toBe(1);
      expect(controller.getCopyRange()).toBeUndefined();

      fireEvent.pointerDown(canvasOf('editor'), { buttons: 1 });
      fireEvent.keyDown(document.body, { key: 'ArrowDown' });
      expect(activeRow(controller)).toBeGreaterThan(1);
    } finally {
      host.remove();
    }
  });

  test('two editors on one page keep separate state and only the one in use gets keys', () => {
    const first = mount('first');
    const second = mount('second');

    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect([activeRow(first), activeRow(second)]).toEqual([1, 0]);

    fireEvent.pointerDown(canvasOf('second'), { buttons: 1 });
    act(() => void fireEvent.keyDown(document.body, { key: 'x' }));
    expect([status(first), status(second)]).toEqual([EditorStatus.NONE, EditorStatus.EDIT_CELL]);
    expect(screen.getAllByTestId('formula-editor')).toHaveLength(1);
    expect(screen.getByTestId('second')).toContainElement(screen.getByTestId('formula-editor'));

    act(() => first.setCellValue('only first', first.getActiveRange().range));
    const triggers = screen.getAllByTestId('formula-editor-trigger');
    expect(triggers.map((item) => item.textContent)).toEqual(['only first', '']);
  });

  test('formula argument highlights track the caret and clear when editing ends', () => {
    const first = mount('first');
    const second = mount('second');
    fireEvent.click(screen.getAllByTestId('formula-editor-trigger')[0]);
    const input = screen.getByTestId('formula-editor') as HTMLTextAreaElement;
    const references = () => getEditorStores(first).core.getState().formulaReferences;
    fireEvent.change(input, { target: { value: '=SUM(A1,B2)' } });
    act(() => {
      input.setSelectionRange(6, 6);
      fireEvent.select(input);
    });
    expect(references().map(({ range, active }) => [range.row, range.col, active])).toEqual([
      [0, 0, true],
      [1, 1, false],
    ]);
    act(() => {
      input.setSelectionRange(10, 10);
      fireEvent.select(input);
    });
    expect(references().map(({ range, active }) => [range.row, range.col, active])).toEqual([
      [0, 0, false],
      [1, 1, true],
    ]);
    expect(getEditorStores(second).core.getState().formulaReferences).toEqual([]);
    act(() => getEditorStores(first).core.getState().setEditorStatus(EditorStatus.NONE));
    expect(references()).toEqual([]);
  });

  test('qualified references keep their sheet identity without highlighting unknown sheets', () => {
    const controller = mount('editor');
    const firstSheet = controller.getCurrentSheetId();
    act(() => controller.addSheet());
    const secondSheet = controller.getCurrentSheetId();
    fireEvent.click(screen.getByTestId('formula-editor-trigger'));
    fireEvent.change(screen.getByTestId('formula-editor'), {
      target: { value: '=SUM(A1,Sheet1!B2,Missing!C3)' },
    });
    const references = getEditorStores(controller).core.getState().formulaReferences;
    expect(references.map(({ range }) => range.sheetId)).toEqual([secondSheet, firstSheet]);
  });
});

describe('wheel scrolling', () => {
  test('deltas arriving within one frame are added up instead of dropped', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const controller = initHeadlessController();
    controller.addFirstSheet();
    controller.addRow(0, 400);
    controller.setCanvasSize({ top: 0, left: 0, width: 600, height: 400 });
    const canvas = document.createElement('canvas');
    const cleanup = registerGlobalEvent(controller, vi.fn(), canvas);
    try {
      const wheel = (deltaY: number) => {
        const event = new WheelEvent('wheel', { deltaY, cancelable: true });
        canvas.dispatchEvent(event);
        return event;
      };
      expect(wheel(30).defaultPrevented).toBe(true);
      expect(controller.getScroll().top).toBe(30);
      wheel(40);
      wheel(50);
      expect(controller.getScroll().top).toBe(30);
      frames.shift()!(0);
      expect(controller.getScroll().top).toBe(120);
    } finally {
      cleanup();
      controller.destroy();
      vi.restoreAllMocks();
    }
  });
});

describe('clipboard sync on window focus', () => {
  const range = { row: 2, col: 2, rowCount: 1, colCount: 1, sheetId: '' };
  async function focusWith(state: PermissionState | undefined) {
    const read = vi.spyOn(navigator.clipboard, 'read');
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: state
        ? { query: vi.fn().mockResolvedValue({ state }) }
        : { query: vi.fn().mockRejectedValue(new TypeError('unsupported')) },
    });
    const controller = initHeadlessController();
    controller.addFirstSheet();
    controller.setCopyRange({ ...range, sheetId: controller.getCurrentSheetId() });
    const cleanup = registerGlobalEvent(controller, vi.fn());
    try {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { read, copyRange: controller.getCopyRange() };
    } finally {
      cleanup();
      controller.destroy();
    }
  }
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'permissions');
  });

  test.each([['prompt'], [undefined]] as const)(
    'the clipboard is left alone when reading it could prompt (%s)',
    async (state) => {
      const { read, copyRange } = await focusWith(state);
      expect(read).not.toHaveBeenCalled();
      expect(copyRange).toMatchObject({ row: range.row, col: range.col });
    },
  );

  test('a granted permission still clears a copy outline that is no longer on the clipboard', async () => {
    const { read, copyRange } = await focusWith('granted');
    expect(read).toHaveBeenCalled();
    expect(copyRange).toBeUndefined();
  });
});
