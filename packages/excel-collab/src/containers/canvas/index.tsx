import React, { useRef, useEffect, Fragment, useState, memo, useCallback } from 'react';
import type { IController, EventData, ModalValue } from '../../types';
import { getHitInfo, commentText } from '../../util';
import styles from './index.module.css';
import { useCoreStore, useEditorStores, useExcel } from '../../containers/store';
import { useEditorRoot } from '../hooks';
import { ScrollBar } from './ScrollBar';
import { ContextMenu } from './ContextMenu';
import { initCanvas } from './util';
import { BottomBar } from './BottomBar';
import FloatElementContainer from '../FloatElement';
import { createHandlers } from './event';
import Modal from './modal';
import { Collaboration } from './Collaboration';
import { MyToastRegion } from '../../component/Toast';
import { MenuTrigger, Pressable } from 'react-aria-components/Menu';
import { Popover } from '../../component/Popover';

function getEventData(
  event: React.PointerEvent<HTMLCanvasElement>,
  controller: IController,
): EventData {
  // The cached canvas size is only refreshed on render, so page scrolls or layout shifts would
  // leave its offsets stale; prefer the live container position when it has been laid out.
  const live = event.currentTarget?.parentElement?.getBoundingClientRect();
  const rect = live && (live.width > 0 || live.height > 0) ? live : controller.getCanvasSize();
  const { clientX = 0, clientY = 0 } = event;
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  const position = getHitInfo(controller, x, y);
  const result: EventData = {
    position,
    x,
    y,
    controller,
  };

  return result;
}

export const CanvasContainer = memo(() => {
  const { controller } = useExcel();
  const { toast } = useEditorStores();
  const rootRef = useEditorRoot<HTMLDivElement>();
  const [handlerList] = useState(createHandlers);
  const [modalState, setModalState] = useState<ModalValue | null>(null);
  const [tooltip, setTooltip] = useState<{ text: string; top: number; left: number } | null>(null);
  const activeUuid = useCoreStore((s) => s.activeUuid);
  const floatElementList = useCoreStore((s) => s.drawings);
  const ref = useRef<HTMLCanvasElement>(null);
  const contextMenuPointer = useRef<{
    clientX: number;
    clientY: number;
    x: number;
    y: number;
  } | null>(null);
  const [contextMenuPosition, setContextMenuPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  useEffect(() => {
    if (!ref.current) {
      return;
    }
    return initCanvas(controller, ref.current);
  }, [controller]);
  // Stable identity: the filter modal subscribes to the controller in an effect that depends on it.
  const hideModal = useCallback(() => setModalState(null), []);
  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      /* jscpd:ignore-start */
      if (event.buttons <= 0) {
        const hover = getEventData(event, controller);
        let cursor = '';
        for (const handler of handlerList) {
          cursor = handler.getCursor?.(hover) ?? '';
          if (cursor) break;
        }
        event.currentTarget.style.cursor = cursor;
        const cell = hover.position
          ? controller.getCell({ ...hover.position, rowCount: 1, colCount: 1, sheetId: '' })
          : undefined;
        const text = commentText(cell?.comment) || cell?.hyperlink || '';
        setTooltip((old) => {
          if (!text) return old ? null : old;
          if (old && old.text === text) return old;
          return { text, top: event.clientY + 16, left: event.clientX + 12 };
        });
        return;
      }
      setTooltip(null);
      const data = getEventData(event, controller);
      for (const handler of handlerList) {
        const r = handler.pointerMove(data, event);
        if (r) {
          if (typeof r !== 'boolean') {
            setModalState(r);
          }
          break;
        }
      }
      /* jscpd:ignore-end */
    },
    [controller, handlerList],
  );
  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const data = getEventData(event, controller);
      for (const handler of handlerList) {
        if (handler.pointerUp?.(data, event)) break;
      }
    },
    [controller, handlerList],
  );
  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (event.buttons <= 0) {
        return;
      }
      setModalState(null);
      const data = getEventData(event, controller);
      contextMenuPointer.current =
        event.button === 2 || (event.button === 0 && event.ctrlKey)
          ? { clientX: event.clientX, clientY: event.clientY, x: data.x, y: data.y }
          : null;
      if (event.pointerType === 'touch') {
        setContextMenuPosition({ x: data.x, y: data.y });
      }
      for (const handler of handlerList) {
        const r = handler.pointerDown(data, event);
        if (r) {
          if (typeof r !== 'boolean') {
            setModalState(r);
          }
          break;
        }
      }
    },
    [controller, handlerList],
  );
  // Some engines (e.g. WebKit on Linux) do not fire `contextmenu` for Shift+F10.
  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLCanvasElement>) => {
    contextMenuPointer.current = null;
    if (event.key !== 'F10' || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    );
  }, []);
  return (
    <Fragment>
      <MyToastRegion queue={toast} />
      <div className={styles['canvas-container']} data-testid="canvas-container" ref={rootRef}>
        <MenuTrigger trigger="contextMenu">
          <Pressable>
            <canvas
              className={styles['canvas-content']}
              role="application"
              aria-label="Spreadsheet"
              onPointerMove={handlePointerMove}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => setTooltip(null)}
              onContextMenuCapture={(event) => {
                const pointer = contextMenuPointer.current;
                const rect = event.currentTarget.parentElement?.getBoundingClientRect();
                const samePointer =
                  pointer &&
                  Math.abs(pointer.clientX - event.clientX) < 1 &&
                  Math.abs(pointer.clientY - event.clientY) < 1;
                const origin =
                  rect && (rect.width > 0 || rect.height > 0) ? rect : controller.getCanvasSize();
                setContextMenuPosition(
                  samePointer
                    ? { x: pointer.x, y: pointer.y }
                    : { x: event.clientX - origin.left, y: event.clientY - origin.top },
                );
              }}
              onKeyDown={handleKeyDown}
              ref={ref}
              data-testid="canvas-main"
            />
          </Pressable>
          <Popover hideArrow shouldSkipAnimation restoreFocus={ref}>
            <ContextMenu position={contextMenuPosition} />
          </Popover>
        </MenuTrigger>
        <ScrollBar />
        <BottomBar />
        {floatElementList.length > 0 && (
          <FloatElementContainer floatElementList={floatElementList} activeUuid={activeUuid} />
        )}
        <Collaboration />
      </div>
      {tooltip && (
        <div
          className={styles['cell-tooltip']}
          data-testid="cell-tooltip"
          style={{ top: tooltip.top, left: tooltip.left }}
        >
          {tooltip.text}
        </div>
      )}
      {modalState && <Modal {...modalState} hide={hideModal} />}
    </Fragment>
  );
});
CanvasContainer.displayName = 'CanvasContainer';

export default CanvasContainer;
