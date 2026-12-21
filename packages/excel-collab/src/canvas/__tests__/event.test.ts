import { vi } from 'vitest';
import { registerGlobalEvent } from '../event';
import { getEditorStores } from '../../containers/store';
import { initHeadlessController } from '../../controller/headless';
import { EditorStatus, type IController } from '../../types';

describe('global keyboard editor activation', () => {
  let controller: IController;
  let cleanup: () => void;
  let core: ReturnType<typeof getEditorStores>['core'];

  beforeEach(() => {
    controller = initHeadlessController();
    controller.addFirstSheet();
    core = getEditorStores(controller).core;
    cleanup = registerGlobalEvent(controller, vi.fn());
  });

  afterEach(() => {
    cleanup();
    controller.destroy();
  });

  test.each(['Shift', 'Control', 'Alt', 'Escape', 'F1'])('%s does not start editing', (key) => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    expect(core.getState().editorStatus).toBe(EditorStatus.NONE);
  });

  test('a printable character starts editing', () => {
    const event = new KeyboardEvent('keydown', {
      key: 'a',
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    expect(core.getState().editorStatus).toBe(EditorStatus.EDIT_CELL);
    expect(core.getState().editorInitialValue).toBe('a');
    expect(event.defaultPrevented).toBe(true);
    core.getState().setEditorStatus(EditorStatus.NONE);
    expect(core.getState().editorInitialValue).toBeUndefined();
  });

  test('detached listeners no longer start editing', () => {
    cleanup();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(core.getState().editorStatus).toBe(EditorStatus.NONE);
  });
});
