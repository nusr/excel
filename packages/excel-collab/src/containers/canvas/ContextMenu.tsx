import React, { Fragment, memo, useLayoutEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import styles from './index.module.css';
import { useClickOutside } from '../hooks';
import { useActiveCell, useExcel, useEditorStores } from '../../containers/store';
import i18n from '../../i18n';
import { IController } from '../../types';
import { Menu, MenuItem } from '../../component/Menu';
import { NumberField } from '../../component/NumberField';
import { TextField } from '../../component/TextField';
import { openHyperlink } from './event/hyperlink';
import { ValidationDialog } from './dialogs/ValidationDialog';
import { SortDialog } from './dialogs/SortDialog';
import { PasteSpecialDialog } from './dialogs/PasteSpecialDialog';
import { SeriesDialog } from './dialogs/SeriesDialog';
import { RemoveDuplicatesDialog } from './dialogs/RemoveDuplicatesDialog';
import { ConditionalFormatDialog } from './dialogs/ConditionalFormatDialog';
import { CommentDialog } from './dialogs/CommentDialog';
import { TextToColumnsDialog } from './dialogs/TextToColumnsDialog';

interface Props {
  top: number;
  left: number;
  hideContextMenu: () => void;
}

enum ClickPosition {
  COLUMN_HEADER,
  ROW_HEADER,
  TRIANGLE,
  CONTENT,
}
const MENU_WIDTH = 160;
const ITEM_HEIGHT = 32;

function computeMenuStyle(top: number, left: number, controller: IController) {
  const rect = controller.getCanvasSize();
  const headerSize = controller.getHeaderSize();
  let clickPosition = ClickPosition.CONTENT;
  let menuHeight = ITEM_HEIGHT * 18;
  const y = top - rect.top;
  const x = left - rect.left;
  if (y < headerSize.height && x < headerSize.width) {
    clickPosition = ClickPosition.TRIANGLE;
    menuHeight = ITEM_HEIGHT * 8;
  } else if (y < headerSize.height) {
    clickPosition = ClickPosition.COLUMN_HEADER;
    menuHeight = ITEM_HEIGHT * 16;
  } else if (x < headerSize.width) {
    clickPosition = ClickPosition.ROW_HEADER;
    menuHeight = ITEM_HEIGHT * 13;
  }

  // Keep the menu inside the window; it scrolls when even that is not enough.
  const gap = 8;
  const viewportHeight =
    typeof window === 'undefined' ? rect.height + rect.top : window.innerHeight;
  const viewportWidth = typeof window === 'undefined' ? rect.width + rect.left : window.innerWidth;
  const realTop = Math.max(gap, Math.min(top, viewportHeight - menuHeight - gap));
  const realLeft = Math.max(gap, Math.min(left, viewportWidth - MENU_WIDTH - gap));

  return {
    style: {
      top: realTop,
      left: realLeft,
    },
    position: clickPosition,
  };
}

const threshold = 10000;

export const ContextMenu: React.FunctionComponent<Props> = memo((props) => {
  const { controller } = useExcel();
  const { toast: queue } = useEditorStores();
  const { top, left, hideContextMenu } = props;
  const [isRow, setIsRow] = useState(false);
  const [value, setValue] = useState(0);
  const row = useActiveCell((state) => state.row);
  const col = useActiveCell((state) => state.col);
  const colCount = useActiveCell((state) => state.colCount);
  const rowCount = useActiveCell((state) => state.rowCount);
  const [isOpen, onOpenChange] = useState(false);
  type MetaDialog =
    | 'hyperlink'
    | 'comment'
    | 'validation'
    | 'sort'
    | 'pasteSpecial'
    | 'series'
    | 'removeDuplicates'
    | 'conditionalFormat'
    | 'textToColumns';
  const [metaDialog, setMetaDialog] = useState<MetaDialog | null>(null);
  const [metaValue, setMetaValue] = useState('');
  const ref = useClickOutside(!isOpen && !metaDialog, hideContextMenu);
  const activeCell = {
    row,
    col,
    rowCount: 1,
    colCount: 1,
    sheetId: controller.getCurrentSheetId(),
  };
  const activeRange = controller.getActiveRange().range;
  const cell = controller.getCell(activeCell);
  const freeze = controller.getFreeze();
  const openMetaDialog = (type: MetaDialog) => {
    if (type === 'hyperlink') setMetaValue(cell?.hyperlink ?? '');
    setMetaDialog(type);
  };
  const closeDialog = () => {
    setMetaDialog(null);
    hideContextMenu();
  };
  const metaTitle = {
    hyperlink: i18n.t(cell?.hyperlink ? 'edit-link' : 'insert-link'),
    comment: i18n.t(cell?.comment ? 'edit-comment' : 'insert-comment'),
    validation: i18n.t('data-validation'),
  };
  const { style: baseStyle, position } = useMemo(() => {
    const temp = computeMenuStyle(top, left, controller);
    return temp;
  }, [top, left, controller]);
  const [style, setStyle] = useState<React.CSSProperties>(baseStyle);
  // Item heights vary with locale (labels may wrap), so re-clamp with the rendered height.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined' || typeof ResizeObserver === 'undefined') {
      setStyle(baseStyle);
      return;
    }
    const clamp = () => {
      const gap = 8;
      const maxTop = Math.max(gap, window.innerHeight - el.scrollHeight - gap);
      setStyle({ ...baseStyle, top: Math.min(Number(baseStyle.top), maxTop) });
    };
    clamp();
    const observer = new ResizeObserver(clamp);
    observer.observe(el);
    return () => observer.disconnect();
  }, [baseStyle, ref]);
  const handleDialog = (isRow: boolean) => {
    setIsRow(isRow);
    setValue(isRow ? controller.getRow(row).len : controller.getCol(col).len);
    onOpenChange(true);
  };
  return (
    <Fragment>
      <div className={styles['context-menu']} data-testid="context-menu" style={style} ref={ref}>
        <Menu aria-label="Canvas Context Menu">
          <MenuItem
            onPress={() => {
              hideContextMenu();
              controller.setFloatElementUuid('');
              controller.copy();
            }}
            data-testid="context-menu-copy"
            textValue={i18n.t('copy')}
          >
            {i18n.t('copy')}
          </MenuItem>
          <MenuItem
            onPress={() => {
              hideContextMenu();
              controller.setFloatElementUuid('');
              controller.cut();
            }}
            data-testid="context-menu-cut"
            textValue={i18n.t('cut')}
          >
            {i18n.t('cut')}
          </MenuItem>
          <MenuItem
            data-testid="context-menu-paste"
            textValue={i18n.t('paste')}
            onPress={() => {
              hideContextMenu();
              controller.paste();
            }}
          >
            {i18n.t('paste')}
          </MenuItem>
          <MenuItem
            data-testid="context-menu-paste-values"
            textValue={i18n.t('paste-values')}
            onPress={() => {
              hideContextMenu();
              controller.pasteSpecial('values');
            }}
          >
            {i18n.t('paste-values')}
          </MenuItem>
          <MenuItem
            data-testid="context-menu-paste-formats"
            textValue={i18n.t('paste-formats')}
            onPress={() => {
              hideContextMenu();
              controller.pasteSpecial('formats');
            }}
          >
            {i18n.t('paste-formats')}
          </MenuItem>
          <MenuItem
            data-testid="context-menu-paste-special"
            textValue={i18n.t('paste-special')}
            onAction={() => openMetaDialog('pasteSpecial')}
          >
            {i18n.t('paste-special')}…
          </MenuItem>
          {position === ClickPosition.CONTENT && (
            <MenuItem
              data-testid="context-menu-series"
              textValue={i18n.t('series')}
              onAction={() => openMetaDialog('series')}
            >
              {i18n.t('series')}…
            </MenuItem>
          )}
          {(position === ClickPosition.COLUMN_HEADER || position === ClickPosition.CONTENT) && (
            <Fragment>
              <MenuItem
                data-testid="context-menu-sort-ascending"
                onPress={() => {
                  hideContextMenu();
                  controller.sortColumn(col, 'ascending');
                }}
                textValue={i18n.t('sort-ascending')}
              >
                {i18n.t('sort-ascending')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-sort-descending"
                onPress={() => {
                  hideContextMenu();
                  controller.sortColumn(col, 'descending');
                }}
                textValue={i18n.t('sort-descending')}
              >
                {i18n.t('sort-descending')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-custom-sort"
                onAction={() => openMetaDialog('sort')}
                textValue={i18n.t('custom-sort')}
              >
                {i18n.t('custom-sort')}…
              </MenuItem>
              <MenuItem
                data-testid="context-menu-remove-duplicates"
                onAction={() => openMetaDialog('removeDuplicates')}
                textValue={i18n.t('remove-duplicates')}
              >
                {i18n.t('remove-duplicates')}…
              </MenuItem>
            </Fragment>
          )}
          {(position === ClickPosition.ROW_HEADER || position === ClickPosition.CONTENT) && (
            <Fragment>
              <MenuItem
                data-testid="context-menu-insert-row-above"
                onClick={() => {
                  hideContextMenu();
                  controller.addRow(row, rowCount, true);
                }}
                textValue={i18n.t('insert-row-above')}
              >
                {i18n.t('insert-row-above')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-insert-row-below"
                onAction={() => {
                  hideContextMenu();
                  controller.addRow(row, rowCount);
                }}
                textValue={i18n.t('insert-row-below')}
              >
                {i18n.t('insert-row-below')}
              </MenuItem>
            </Fragment>
          )}
          {(position === ClickPosition.COLUMN_HEADER || position === ClickPosition.CONTENT) && (
            <Fragment>
              <MenuItem
                data-testid="context-menu-insert-column-left"
                onPress={() => {
                  hideContextMenu();
                  controller.addCol(col, colCount);
                }}
                textValue={i18n.t('insert-column-left')}
              >
                {i18n.t('insert-column-left')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-insert-column-right"
                onPress={() => {
                  hideContextMenu();
                  controller.addCol(col, colCount, true);
                }}
                textValue={i18n.t('insert-column-right')}
              >
                {i18n.t('insert-column-right')}
              </MenuItem>
            </Fragment>
          )}
          {position === ClickPosition.TRIANGLE && (
            <MenuItem
              data-testid="context-menu-delete"
              onClick={() => {
                hideContextMenu();
                controller.deleteAll(controller.getCurrentSheetId());
              }}
              textValue={i18n.t('delete')}
            >
              {i18n.t('delete')}
            </MenuItem>
          )}
          {position === ClickPosition.COLUMN_HEADER && (
            <Fragment>
              <MenuItem
                data-testid="context-menu-delete-column"
                onPress={() => {
                  hideContextMenu();
                  controller.deleteCol(col, colCount);
                }}
                textValue={i18n.t('delete-columns')}
              >
                {i18n.t('delete-columns')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-hide-column"
                onPress={() => {
                  hideContextMenu();
                  controller.hideCol(col, colCount);
                }}
                textValue={i18n.t('hide-columns')}
              >
                {i18n.t('hide-columns')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-unhide-column"
                onPress={() => {
                  hideContextMenu();
                  controller.unhideCol(col, colCount);
                }}
                textValue={i18n.t('unhide-columns')}
              >
                {i18n.t('unhide-columns')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-column-width"
                onAction={() => {
                  handleDialog(false);
                }}
                textValue={i18n.t('column-width')}
              >
                {i18n.t('column-width')}
              </MenuItem>
            </Fragment>
          )}
          {position === ClickPosition.ROW_HEADER && (
            <Fragment>
              <MenuItem
                data-testid="context-menu-delete-row"
                onPress={() => {
                  hideContextMenu();
                  controller.deleteRow(row, rowCount);
                }}
                textValue={i18n.t('delete-rows')}
              >
                {i18n.t('delete-rows')}
              </MenuItem>
              <MenuItem
                textValue={i18n.t('hide-rows')}
                onPress={() => {
                  hideContextMenu();
                  controller.hideRow(row, rowCount);
                }}
                data-testid="context-menu-hide-row"
              >
                {i18n.t('hide-rows')}
              </MenuItem>
              <MenuItem
                textValue={i18n.t('unhide-rows')}
                data-testid="context-menu-unhide-row"
                onPress={() => {
                  hideContextMenu();
                  controller.unhideRow(row, rowCount);
                }}
              >
                {i18n.t('unhide-rows')}
              </MenuItem>
              <MenuItem
                textValue={i18n.t('row-height')}
                data-testid="context-menu-row-height"
                onAction={() => {
                  handleDialog(true);
                }}
              >
                {i18n.t('row-height')}
              </MenuItem>
            </Fragment>
          )}
          {freeze.row || freeze.col ? (
            <MenuItem
              data-testid="context-menu-unfreeze"
              textValue={i18n.t('unfreeze-panes')}
              onPress={() => {
                hideContextMenu();
                controller.setFreeze(0, 0);
              }}
            >
              {i18n.t('unfreeze-panes')}
            </MenuItem>
          ) : (
            <MenuItem
              data-testid="context-menu-freeze"
              textValue={i18n.t('freeze-panes')}
              onPress={() => {
                hideContextMenu();
                controller.setFreeze(
                  position === ClickPosition.COLUMN_HEADER ? 0 : row,
                  position === ClickPosition.ROW_HEADER ? 0 : col,
                );
              }}
            >
              {i18n.t('freeze-panes')}
            </MenuItem>
          )}
          {position === ClickPosition.CONTENT && (
            <Fragment>
              {activeRange.colCount === 1 && (
                <MenuItem
                  data-testid="context-menu-text-to-columns"
                  textValue={i18n.t('text-to-columns')}
                  onAction={() => openMetaDialog('textToColumns')}
                >
                  {i18n.t('text-to-columns')}…
                </MenuItem>
              )}
              <MenuItem
                data-testid="context-menu-unlock-cells"
                textValue={i18n.t('unlock-cells')}
                onPress={() => {
                  hideContextMenu();
                  controller.updateCellStyle({ locked: false }, activeRange);
                }}
              >
                {i18n.t('unlock-cells')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-lock-cells"
                textValue={i18n.t('lock-cells')}
                onPress={() => {
                  hideContextMenu();
                  controller.updateCellStyle({ locked: true }, activeRange);
                }}
              >
                {i18n.t('lock-cells')}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-hyperlink"
                textValue={metaTitle.hyperlink}
                onAction={() => openMetaDialog('hyperlink')}
              >
                {metaTitle.hyperlink}
              </MenuItem>
              {cell?.hyperlink && (
                <MenuItem
                  data-testid="context-menu-open-link"
                  textValue={i18n.t('open-link')}
                  onPress={() => {
                    hideContextMenu();
                    openHyperlink(cell.hyperlink!, controller);
                  }}
                >
                  {i18n.t('open-link')}
                </MenuItem>
              )}
              <MenuItem
                data-testid="context-menu-comment"
                textValue={metaTitle.comment}
                onAction={() => openMetaDialog('comment')}
              >
                {metaTitle.comment}
              </MenuItem>
              <MenuItem
                data-testid="context-menu-validation"
                textValue={metaTitle.validation}
                onAction={() => openMetaDialog('validation')}
              >
                {metaTitle.validation}…
              </MenuItem>
              <MenuItem
                data-testid="context-menu-conditional-format"
                textValue={i18n.t('conditional-formatting')}
                onAction={() => openMetaDialog('conditionalFormat')}
              >
                {i18n.t('conditional-formatting')}…
              </MenuItem>
            </Fragment>
          )}
        </Menu>
      </div>
      <ConfirmDialog
        title={isRow ? i18n.t('row-height') : i18n.t('column-width')}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        onOk={() => {
          if (value < 0) {
            queue.add({ title: i18n.t('greater-than-zero') });
            return false;
          }
          if (isRow) {
            controller.transaction(() => {
              for (let i = 0; i < rowCount; i++) {
                controller.setRowHeight(row + i, value);
              }
            });
          } else {
            controller.transaction(() => {
              for (let i = 0; i < colCount; i++) {
                controller.setColWidth(col + i, value);
              }
            });
          }
          return true;
        }}
      >
        <NumberField
          value={value}
          minValue={0}
          data-testid="context-menu-width-height-dialog-input"
          maxValue={threshold}
          onChange={setValue}
          formatOptions={{ style: 'decimal' }}
          aria-label={isRow ? i18n.t('row-height') : i18n.t('column-width')}
        />
      </ConfirmDialog>
      {metaDialog === 'hyperlink' && (
        <ConfirmDialog
          title={metaTitle.hyperlink}
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) closeDialog();
          }}
          onOk={() => {
            controller.updateCellMeta({ hyperlink: metaValue.trim() || undefined }, activeRange);
            return true;
          }}
        >
          <TextField
            aria-label={metaTitle.hyperlink}
            value={metaValue}
            onChange={setMetaValue}
            autoFocus
            description={i18n.t('link-hint')}
            placeholder="https://"
            inputProps={{ 'data-testid': 'context-menu-meta-input' }}
          />
        </ConfirmDialog>
      )}
      {metaDialog === 'comment' && <CommentDialog range={activeCell} onClose={closeDialog} />}
      {metaDialog === 'validation' && (
        <ValidationDialog range={activeRange} initial={cell?.validation} onClose={closeDialog} />
      )}
      {metaDialog === 'sort' && <SortDialog onClose={closeDialog} />}
      {metaDialog === 'pasteSpecial' && <PasteSpecialDialog onClose={closeDialog} />}
      {metaDialog === 'series' && <SeriesDialog range={activeRange} onClose={closeDialog} />}
      {metaDialog === 'removeDuplicates' && <RemoveDuplicatesDialog onClose={closeDialog} />}
      {metaDialog === 'conditionalFormat' && (
        <ConditionalFormatDialog range={activeRange} onClose={closeDialog} />
      )}
      {metaDialog === 'textToColumns' && (
        <TextToColumnsDialog range={activeRange} onClose={closeDialog} />
      )}
    </Fragment>
  );
});
ContextMenu.displayName = 'CanvasContextMenu';
