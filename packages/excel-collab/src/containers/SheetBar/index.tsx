import React, { useState, useMemo, memo, useCallback } from 'react';
import {
  classnames,
  DEFAULT_POSITION,
  MAX_NAME_LENGTH,
  SHEET_ITEM_TEST_ID_PREFIX,
} from '../../util';
import { SheetBarContextMenu } from './SheetBarContextMenu';
import styles from './index.module.css';
import { useCoreStore, useExcel } from '../../containers/store';
import { useEditorRoot } from '../hooks';
import { Button } from '../../component/Button';
import { Menu as MenuIcon, Plus } from 'lucide-react';
import { MenuTrigger, Menu, MenuItem } from '../../component/Menu';
import { TextField } from '../../component/TextField';

export const SheetBarContainer: React.FunctionComponent<React.PropsWithChildren> = memo(
  ({ children }) => {
    const { controller } = useExcel();
    const rootRef = useEditorRoot<HTMLDivElement>();
    const sheetList = useCoreStore((s) => s.sheetList);
    const realSheetList = useMemo(() => {
      return sheetList.filter((v) => !v.isHide);
    }, [sheetList]);
    const popupList = useMemo(() => {
      return sheetList.filter((v) => !v.isHide).map((v) => ({ value: v.sheetId, label: v.name }));
    }, [sheetList]);

    const currentSheetId = useCoreStore((s) => s.currentSheetId);
    const [menuPosition, setMenuPosition] = useState(DEFAULT_POSITION);
    const [editing, setEditing] = useState(false);
    const renameInputRef = React.useRef<HTMLInputElement>(null);

    const handleContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const pos = event.clientX - 30;
      setMenuPosition(pos);
      return false;
    }, []);
    const handleKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter') {
          const t = renameInputRef.current?.value ?? '';
          setEditing(false);
          if (!t) {
            return;
          }
          controller.renameSheet(t);
        }
      },
      [controller],
    );
    const addSheet = useCallback(() => {
      controller.addSheet();
    }, [controller]);
    const hideMenu = useCallback(() => {
      setMenuPosition(DEFAULT_POSITION);
    }, []);
    const editSheetName = useCallback(() => {
      setEditing(true);
    }, []);
    const dragSheetId = React.useRef('');
    const handleDrop = useCallback(
      (targetSheetId: string) => {
        const sourceId = dragSheetId.current;
        dragSheetId.current = '';
        if (!sourceId || sourceId === targetSheetId) return;
        const from = realSheetList.findIndex((v) => v.sheetId === sourceId);
        const to = realSheetList.findIndex((v) => v.sheetId === targetSheetId);
        if (from < 0 || to < 0) return;
        // Dragging to the right drops after the target, to the left drops before it.
        const before = from < to ? realSheetList[to + 1]?.sheetId : targetSheetId;
        controller.moveSheet(sourceId, before);
      },
      [controller, realSheetList],
    );

    return (
      <div className={styles['sheet-bar-wrapper']} data-testid="sheet-bar" ref={rootRef}>
        <MenuTrigger>
          <Button
            className={styles['menu-button']}
            data-testid="sheet-bar-select-sheet"
            aria-label="Select sheet"
          >
            <MenuIcon />
          </Button>
          <Menu
            aria-label="Select sheet"
            data-testid="sheet-bar-select-sheet"
            selectionMode="single"
            selectedKeys={[currentSheetId]}
            onSelectionChange={(v) => {
              const selectedKey = typeof v === 'string' ? v : Array.from(v)[0];
              if (!selectedKey || String(selectedKey) === currentSheetId) {
                return;
              }
              controller.setCurrentSheetId(String(selectedKey));
            }}
          >
            {popupList.map((item) => (
              <MenuItem id={item.value} key={item.value} textValue={item.value}>
                {item.label}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
        <div className={styles['sheet-bar-list']} data-testid="sheet-bar-list">
          {realSheetList.map((item) => {
            const isActive = currentSheetId === item.sheetId;
            const showInput = isActive && editing;
            const tabColor = item.tabColor || '';
            const cls = classnames(styles['sheet-bar-item'], {
              [styles['active']]: isActive,
            });
            let style = undefined;
            if (!isActive && tabColor) {
              style = { backgroundColor: tabColor };
            }
            const testId = isActive ? 'sheet-bar-active-item' : undefined;
            return (
              <div
                data-testid={`${SHEET_ITEM_TEST_ID_PREFIX}${item.sheetId}`}
                key={item.sheetId}
                className={cls}
                style={style}
                draggable={!showInput}
                onDragStart={(event) => {
                  dragSheetId.current = item.sheetId;
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', item.name);
                }}
                onDragOver={(event) => {
                  if (dragSheetId.current) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  handleDrop(item.sheetId);
                }}
                onDragEnd={() => {
                  dragSheetId.current = '';
                }}
                onContextMenu={(event) => {
                  setEditing(false);
                  controller.setCurrentSheetId(item.sheetId);
                  handleContextMenu(event);
                }}
                onClick={() => {
                  if (currentSheetId === item.sheetId) {
                    return;
                  }
                  setEditing(false);
                  controller.setCurrentSheetId(item.sheetId);
                }}
              >
                {showInput ? (
                  <TextField
                    className={styles['sheet-bar-input']}
                    defaultValue={item.name}
                    onKeyDown={handleKeyDown}
                    type="text"
                    spellCheck="true"
                    maxLength={MAX_NAME_LENGTH}
                    data-testid="sheet-bar-rename-input"
                    aria-label="Rename sheet"
                    inputRef={renameInputRef}
                  />
                ) : (
                  <React.Fragment>
                    {isActive && tabColor && (
                      <span
                        className={styles['sheet-bar-item-color']}
                        style={{ backgroundColor: tabColor }}
                        data-testid="sheet-bar-tab-color-item"
                      />
                    )}
                    <span className={styles['sheet-bar-item-text']} data-testid={testId}>
                      {item.name}
                    </span>
                  </React.Fragment>
                )}
              </div>
            );
          })}
        </div>
        <Button
          onClick={addSheet}
          style={{ marginLeft: 8 }}
          data-testid="sheet-bar-add-sheet"
          aria-label="Add sheet"
        >
          <Plus />
        </Button>
        {menuPosition >= 0 && (
          <SheetBarContextMenu
            position={menuPosition}
            sheetList={sheetList}
            currentSheetId={currentSheetId}
            hideMenu={hideMenu}
            editSheetName={editSheetName}
          />
        )}
        {children}
      </div>
    );
  },
);
SheetBarContainer.displayName = 'SheetBarContainer';

export default SheetBarContainer;
