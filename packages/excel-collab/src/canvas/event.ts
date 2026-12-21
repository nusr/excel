import { IController, KeyboardEventItem, EditorStatus, IRange } from '../types';
import { CUSTOM_FORMAT, paste } from '../util';
import { isEqual as deepEqual } from 'es-toolkit';
import debug from 'debug';
import type { SplitPane } from '../types';
import { isEditableTarget, ownsEvent } from './editorScope';
import { keyboardEventList, scrollBar } from './shortcut';
import { getEditorStores } from '../containers/store';
import { flushSync } from 'react-dom';

const reactLog = debug('react');

function isInputEvent(event: Event): boolean {
  return isEditableTarget(event.target);
}

async function canReadClipboardSilently(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({
      name: 'clipboard-read' as PermissionName,
    });
    return status?.state === 'granted';
  } catch {
    // Browsers without the clipboard-read permission prompt on every read.
    return false;
  }
}

export function registerGlobalEvent(
  controller: IController,
  resizeWindow: () => void,
  canvas?: HTMLCanvasElement,
) {
  let disposed = false;
  function handleKeydown(event: KeyboardEvent) {
    if (isInputEvent(event) || !ownsEvent(controller, event)) {
      return;
    }
    reactLog('keydown:', event);
    const list = keyboardEventList.filter((v) => v.key === event.key);
    list.sort((a, b) => b.modifierKey.length - a.modifierKey.length);
    let temp: KeyboardEventItem | undefined = undefined;
    for (const item of list) {
      if (item.modifierKey.length > 0) {
        if (item.modifierKey.some((v) => event[`${v}Key`])) {
          temp = item;
          break;
        }
      } else {
        temp = item;
        break;
      }
    }
    if (temp) {
      event.preventDefault();
      temp.handler(controller);
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      return;
    }
    if (event.key.length === 1 && !event.altKey && !event.isComposing) {
      event.preventDefault();
      flushSync(() => {
        getEditorStores(controller)
          .core.getState()
          .setEditorStatus(EditorStatus.EDIT_CELL, event.key);
      });
    }
  }

  // Deltas are summed per frame: the first event scrolls right away, later ones in the same
  // frame are applied together instead of being dropped.
  let wheelX = 0;
  let wheelY = 0;
  let wheelPane: SplitPane | undefined;
  let wheelFrame: number | undefined;
  const flushWheel = () => {
    wheelFrame = undefined;
    if (wheelX === 0 && wheelY === 0) return;
    const x = wheelX;
    const y = wheelY;
    const pane = wheelPane;
    wheelX = 0;
    wheelY = 0;
    wheelPane = undefined;
    const split = controller.getSplit();
    if ((split.row || split.col) && pane) controller.scrollPane(pane, x, y);
    else scrollBar(controller, x, y);
    wheelFrame = requestAnimationFrame(flushWheel);
  };
  function handleWheel(event: WheelEvent) {
    // The sheet scrolls instead of the page while the pointer is over it.
    event.preventDefault();
    const split = controller.getSplit();
    if (split.row || split.col) {
      const header = controller.getHeaderSize();
      wheelPane = `${
        !split.row || event.offsetY < header.height + split.height ? 'top' : 'bottom'
      }${!split.col || event.offsetX < header.width + split.width ? 'Left' : 'Right'}` as SplitPane;
    }
    wheelX += event.deltaX;
    wheelY += event.deltaY;
    if (wheelFrame === undefined) flushWheel();
  }

  function handlePaste(event: ClipboardEvent) {
    if (isInputEvent(event) || !ownsEvent(controller, event)) {
      return;
    }
    event.preventDefault();
    controller.paste(event);
  }

  function handleCopy(event: ClipboardEvent) {
    if (isInputEvent(event) || !ownsEvent(controller, event)) {
      return;
    }

    event.preventDefault();
    controller.copy(event);
  }

  function handleCut(event: ClipboardEvent) {
    if (isInputEvent(event) || !ownsEvent(controller, event)) {
      return;
    }
    event.preventDefault();
    controller.cut(event);
  }

  // Keeps the copy outline in sync with what other tabs or apps put on the clipboard, but only
  // when reading it cannot trigger a permission prompt.
  async function handleFocus() {
    if (!(await canReadClipboardSilently()) || disposed) return;
    const result = await paste();
    if (disposed) return;
    const oldRange = controller.getCopyRange();
    let newRange: IRange | undefined = undefined;
    if (result[CUSTOM_FORMAT]) {
      const data = result[CUSTOM_FORMAT];
      newRange = !data.floatElementUuid && data.range ? data.range : undefined;
      controller.setFloatElementUuid(data.floatElementUuid);
    } else {
      controller.setFloatElementUuid('');
    }
    if (!deepEqual(newRange, oldRange)) {
      controller.setCopyRange(newRange);
      controller.emit('renderChange', {
        changeSet: new Set(['cellStyle']),
      });
    }
  }

  window.addEventListener('resize', resizeWindow);
  document.body.addEventListener('keydown', handleKeydown);
  canvas?.addEventListener('wheel', handleWheel, { passive: false });
  document.body.addEventListener('paste', handlePaste);
  document.body.addEventListener('copy', handleCopy);
  document.body.addEventListener('cut', handleCut);
  window.addEventListener('focus', handleFocus);

  return () => {
    window.removeEventListener('resize', resizeWindow);
    document.body.removeEventListener('keydown', handleKeydown);
    disposed = true;
    canvas?.removeEventListener('wheel', handleWheel);
    if (wheelFrame !== undefined) cancelAnimationFrame(wheelFrame);
    document.body.removeEventListener('paste', handlePaste);
    document.body.removeEventListener('copy', handleCopy);
    document.body.removeEventListener('cut', handleCut);
    window.removeEventListener('focus', handleFocus);
  };
}
