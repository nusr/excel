import {
  KeyboardEventItem,
  IController,
  EUnderLine,
  EditorStatus,
  IRange,
  ScrollValue,
  StyleType,
  ResultType,
} from '../types';
import {
  isMac,
  SHEET_ITEM_TEST_ID_PREFIX,
  FORMULA_EDITOR_ROLE,
  MERGE_CELL_LINE_BREAK,
  LINE_BREAK,
  isMergeContent,
  isRow,
  isCol,
} from '../util';
import { getEditorStores } from '../containers/store';
import { ownsElement } from './editorScope';
import i18n from '../i18n';

export function handleTabClick(controller: IController) {
  controller.transaction(() => {
    checkActiveElement(controller);
    controller.setNextActiveCell('right');
    recalculateScroll(controller);
  });
}

export function handleEnterClick(controller: IController) {
  controller.transaction(() => {
    checkActiveElement(controller);
    controller.setNextActiveCell('down');
    recalculateScroll(controller);
  });
}

export function computeScrollRowAndCol(controller: IController, left: number, top: number) {
  const oldScroll = controller.getScroll();
  if (!controller.getSheetInfo(controller.getCurrentSheetId())) {
    return { row: 0, col: 0 };
  }
  const freeze = controller.getFreeze();
  // Scroll offsets are measured from the first unfrozen row/column.
  return {
    row:
      oldScroll.top === top
        ? oldScroll.row
        : Math.max(freeze.row, controller.getIndexAtOffset('row', top + freeze.height)),
    col:
      oldScroll.left === left
        ? oldScroll.col
        : Math.max(freeze.col, controller.getIndexAtOffset('col', left + freeze.width)),
  };
}

export function scrollSheetToView(sheetId: string) {
  const selector = `div[data-testid="${SHEET_ITEM_TEST_ID_PREFIX}${sheetId}"]`;
  const dom = document.querySelector(selector);
  if (dom && typeof dom.scrollIntoView === 'function') {
    dom.scrollIntoView();
  }
}

export function scrollToView(controller: IController, range: IRange) {
  controller.transaction(() => {
    const sheetId = range.sheetId || controller.getCurrentSheetId();
    if (sheetId !== controller.getCurrentSheetId()) {
      controller.setCurrentSheetId(sheetId);
    }
    const sheetInfo = controller.getSheetInfo(sheetId);
    if (!sheetInfo) {
      return true;
    }
    if (
      range.row < 0 ||
      range.col < 0 ||
      range.row >= sheetInfo.rowCount ||
      range.col >= sheetInfo.colCount
    ) {
      return true;
    }
    const scroll = controller.getScroll(sheetId);
    const old = controller.computeCellPosition({
      row: scroll.row,
      col: scroll.col,
      colCount: 1,
      rowCount: 1,
      sheetId: sheetId,
    });
    const size = controller.getCanvasSize();
    const headerSize = controller.getHeaderSize();
    const { top, left } = controller.computeCellPosition(range);
    const minTop = old.top;
    const minLeft = old.left;
    const maxTop = old.top + size.height - headerSize.height;
    const maxLeft = old.left + size.width - headerSize.width;
    if (top >= minTop && top < maxTop && left >= minLeft && left <= maxLeft) {
      controller.setActiveRange(range);
      return true;
    }
    const oldPosition = controller.computeCellPosition(controller.getActiveRange().range);

    scrollBar(controller, left - oldPosition.left, top - oldPosition.top);
    controller.setActiveRange(range);
    return true;
  });
}

export function computeScrollPosition(controller: IController) {
  const contentSize = 30;
  const BOTTOM_BUFF = 200;
  const sheetViewSize = controller.getSheetViewSize();
  const canvasRect = controller.getCanvasSize();
  const maxHeight = Math.max(0, sheetViewSize.height - canvasRect.height + BOTTOM_BUFF);
  const maxWidth = Math.max(0, sheetViewSize.width - canvasRect.width + BOTTOM_BUFF);
  const maxScrollHeight = Math.max(0, canvasRect.height - contentSize);
  const maxScrollWidth = Math.max(0, canvasRect.width - contentSize);

  return {
    maxHeight,
    maxWidth,
    maxScrollHeight,
    maxScrollWidth,
  };
}

export function scrollBar(controller: IController, scrollX: number, scrollY: number) {
  const oldScroll = controller.getScroll();

  const size = computeScrollPosition(controller);

  const { maxHeight, maxWidth, maxScrollHeight, maxScrollWidth } = size;
  let top = oldScroll.top + Math.ceil(scrollY);

  let left = oldScroll.left + Math.ceil(scrollX);

  if (top < 0) {
    top = 0;
  } else if (top > maxHeight) {
    top = maxHeight;
  }

  if (left < 0) {
    left = 0;
  } else if (left > maxWidth) {
    left = maxWidth;
  }
  const scrollTop = maxHeight > 0 ? Math.floor((top * maxScrollHeight) / maxHeight) : 0;
  const scrollLeft = maxWidth > 0 ? Math.floor((left * maxScrollWidth) / maxWidth) : 0;

  const { row, col } = computeScrollRowAndCol(controller, left, top);

  const newValue: ScrollValue = {
    left,
    top,
    scrollLeft,
    scrollTop,
    row,
    col,
  };
  controller.setScroll(newValue);
}

export function recalculateScroll(controller: IController) {
  const activeCell = controller.getActiveRange().range;
  const temp = {
    row: activeCell.row,
    col: activeCell.col,
    colCount: 1,
    rowCount: 1,
    sheetId: '',
  };
  const position = controller.computeCellPosition(temp);
  const cellSize = controller.getCellSize(temp);
  const domRect = controller.getCanvasSize();
  const oldScroll = controller.getScroll();
  const sheetInfo = controller.getSheetInfo(controller.getCurrentSheetId());
  if (!sheetInfo) {
    return;
  }
  const headerSize = controller.getHeaderSize();
  const freeze = controller.getFreeze();
  const buff = 5;
  const size = computeScrollPosition(controller);
  const { maxHeight, maxWidth, maxScrollHeight, maxScrollWidth } = size;
  if (position.left + cellSize.width + buff > domRect.width) {
    if (oldScroll.col <= sheetInfo.colCount - 2) {
      const left = oldScroll.left + controller.getColWidth(oldScroll.col);
      const scrollLeft = maxWidth > 0 ? Math.floor((left * maxScrollWidth) / maxWidth) : 0;
      controller.setScroll({
        ...oldScroll,
        col: oldScroll.col + 1,
        left,
        scrollLeft,
      });
    }
  }

  if (
    activeCell.col >= freeze.col &&
    position.left - headerSize.width - freeze.width < domRect.left + buff
  ) {
    if (oldScroll.col >= freeze.col + 1) {
      const left = oldScroll.left - controller.getColWidth(oldScroll.col);
      const scrollLeft = maxWidth > 0 ? Math.floor((left * maxScrollWidth) / maxWidth) : 0;
      controller.setScroll({
        ...oldScroll,
        col: oldScroll.col - 1,
        left,
        scrollLeft,
      });
    }
  }
  if (position.top + cellSize.height + buff > domRect.height) {
    if (oldScroll.row <= sheetInfo.rowCount - 2) {
      const top = oldScroll.top + controller.getRowHeight(oldScroll.row);
      const scrollTop = maxHeight > 0 ? Math.floor((top * maxScrollHeight) / maxHeight) : 0;
      controller.setScroll({
        ...oldScroll,
        row: oldScroll.row + 1,
        top,
        scrollTop,
      });
    }
  }

  if (
    activeCell.row >= freeze.row &&
    position.top - headerSize.height - freeze.height < domRect.top + buff
  ) {
    if (oldScroll.row >= freeze.row + 1) {
      const top = oldScroll.top - controller.getRowHeight(oldScroll.row);
      const scrollTop = maxHeight > 0 ? Math.floor((top * maxScrollHeight) / maxHeight) : 0;
      controller.setScroll({
        ...oldScroll,
        row: oldScroll.row - 1,
        top,
        scrollTop,
      });
    }
  }
}

/** Whether the cell editor of this editor instance currently has focus. */
export function checkFocus(controller: IController) {
  const dom = document.activeElement;
  if (!dom || dom.getAttribute('data-role') !== FORMULA_EDITOR_ROLE) {
    return false;
  }
  return ownsElement(controller, dom);
}

/**
 * Whether a manually entered value passes the cell's validation. Shows a toast when it does
 * not. List rules resolve synchronously; the other kinds (which may evaluate formulas in the
 * worker) return a promise. Programmatic writes are never restricted.
 */
export function isAllowedByValidation(
  controller: IController,
  range: IRange,
  value: string,
): boolean | Promise<boolean> {
  const validation = controller.getCell(range)?.validation;
  if (!validation || value === '') return true;
  const reject = (key: 'validation-not-allowed' | 'validation-rejected') => {
    controller.emit('toastMessage', { type: 'error', message: i18n.t(key, { value }) });
    return false;
  };
  if (validation.type === 'list') {
    const allowed = controller.getValidationOptions(range);
    return !allowed || allowed.includes(value) ? true : reject('validation-not-allowed');
  }
  return controller
    .validateCellInput(range, value)
    .then((ok) => ok || reject('validation-rejected'));
}

/** Runs `commit` once the entry passes validation; synchronously when the rule allows it. */
export function commitIfAllowed(
  controller: IController,
  range: IRange,
  value: string,
  commit: () => void,
) {
  const allowed = isAllowedByValidation(controller, range, value);
  if (allowed === true) {
    commit();
  } else if (allowed !== false) {
    allowed.then((ok) => {
      if (ok) commit();
    });
  }
}

export function setActiveCellValue(controller: IController) {
  const inputDom = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
  const { range, isMerged } = controller.getActiveRange();
  const cellData = controller.getCell(range);
  let value = inputDom.value;
  if (typeof cellData?.value === 'string' && isMergeContent(isMerged, cellData?.value)) {
    value = value.replaceAll(LINE_BREAK, MERGE_CELL_LINE_BREAK);
  }
  commitIfAllowed(controller, range, value, () => controller.setCellValue(value, range));
  inputDom.value = '';
  inputDom.blur();
  getEditorStores(controller).core.getState().setEditorStatus(EditorStatus.NONE);
}

function checkActiveElement(controller: IController) {
  if (!checkFocus(controller)) {
    return;
  }
  setActiveCellValue(controller);
}

// The cell a Shift+Arrow selection grows from. Kept per editor; reset when the selection no
// longer contains it (e.g. after a click elsewhere).
const selectionAnchors = new WeakMap<IController, { row: number; col: number }>();

export function extendSelection(
  controller: IController,
  direction: 'left' | 'right' | 'up' | 'down',
) {
  const range = controller.getActiveRange().range;
  const sheetInfo = controller.getSheetInfo(range.sheetId);
  if (!sheetInfo || isRow(range) || isCol(range)) return;
  const endRow = range.row + range.rowCount - 1;
  const endCol = range.col + range.colCount - 1;
  let anchor = selectionAnchors.get(controller);
  if (
    !anchor ||
    anchor.row < range.row ||
    anchor.row > endRow ||
    anchor.col < range.col ||
    anchor.col > endCol
  ) {
    anchor = { row: range.row, col: range.col };
  }
  const focus = {
    row: anchor.row === range.row ? endRow : range.row,
    col: anchor.col === range.col ? endCol : range.col,
  };
  if (direction === 'up') focus.row = Math.max(0, focus.row - 1);
  if (direction === 'down') focus.row = Math.min(sheetInfo.rowCount - 1, focus.row + 1);
  if (direction === 'left') focus.col = Math.max(0, focus.col - 1);
  if (direction === 'right') focus.col = Math.min(sheetInfo.colCount - 1, focus.col + 1);
  selectionAnchors.set(controller, anchor);
  controller.setActiveRange({
    sheetId: range.sheetId,
    row: Math.min(anchor.row, focus.row),
    col: Math.min(anchor.col, focus.col),
    rowCount: Math.abs(anchor.row - focus.row) + 1,
    colCount: Math.abs(anchor.col - focus.col) + 1,
  });
}

/** Ctrl+D / Ctrl+R: copies the first row (or column) of the selection into the rest of it. */
export function fillSelection(controller: IController, direction: 'down' | 'right') {
  const { range } = controller.getActiveRange();
  const sheetInfo = controller.getSheetInfo(range.sheetId);
  if (!sheetInfo) return;
  const rowCount = range.rowCount || sheetInfo.rowCount - range.row;
  const colCount = range.colCount || sheetInfo.colCount - range.col;
  let { row, col } = range;
  let rows = rowCount;
  let cols = colCount;
  // A single cell is filled from its upper (or left) neighbour, like Excel.
  if (direction === 'down' && rowCount === 1) {
    if (row === 0) return;
    row--;
    rows = 2;
  } else if (direction === 'right' && colCount === 1) {
    if (col === 0) return;
    col--;
    cols = 2;
  }
  const sourceCount = direction === 'down' ? cols : rows;
  const values: ResultType[][] = [];
  const styles: Array<Array<Partial<StyleType>>> = [];
  for (let r = 0; r < rows; r++) {
    values.push([]);
    styles.push([]);
    for (let c = 0; c < cols; c++) {
      const sourceIndex = direction === 'down' ? c : r;
      if (sourceIndex >= sourceCount) continue;
      const cell = controller.getCell({
        sheetId: range.sheetId,
        row: direction === 'down' ? row : row + r,
        col: direction === 'down' ? col + c : col,
        rowCount: 1,
        colCount: 1,
      });
      const { value = '', formula, ...style } = cell ?? { value: '' };
      values[r].push(formula || value);
      styles[r].push(style);
    }
  }
  controller.setCell(values, styles, {
    sheetId: range.sheetId,
    row,
    col,
    rowCount: rows,
    colCount: cols,
  });
}

function lastUsedCell(controller: IController): IRange {
  const sheetId = controller.getCurrentSheetId();
  let row = 0;
  let col = 0;
  for (const cell of controller.getWorksheet(sheetId)) {
    if (cell.value === '' && !cell.formula) continue;
    row = Math.max(row, cell.row);
    col = Math.max(col, cell.col);
  }
  return { sheetId, row, col, rowCount: 1, colCount: 1 };
}

const modifierKey: KeyboardEventItem['modifierKey'] = [isMac() ? 'meta' : 'ctrl'];
const shiftKey: KeyboardEventItem['modifierKey'] = ['shift'];
const arrowDirections = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
} as const;
const shiftArrowShortcuts: KeyboardEventItem[] = Object.entries(arrowDirections).map(
  ([key, direction]) => ({
    key,
    modifierKey: shiftKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.transaction(() => {
        extendSelection(controller, direction);
        return true;
      });
    },
  }),
);
/* jscpd:ignore-start */
export const keyboardEventList: KeyboardEventItem[] = [
  {
    key: 'Enter',
    modifierKey: [],
    handler: handleEnterClick,
  },
  ...shiftArrowShortcuts,
  {
    key: 'a',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.setActiveRange({ row: 0, col: 0, rowCount: 0, colCount: 0, sheetId: '' });
    },
  },
  {
    key: 'Home',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      scrollToView(controller, { row: 0, col: 0, rowCount: 1, colCount: 1, sheetId: '' });
    },
  },
  {
    key: 'End',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      scrollToView(controller, lastUsedCell(controller));
    },
  },
  {
    key: 'Home',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) return;
      const { range } = controller.getActiveRange();
      scrollToView(controller, { ...range, col: 0, rowCount: 1, colCount: 1 });
    },
  },
  {
    key: 'd',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      fillSelection(controller, 'down');
    },
  },
  {
    key: 'r',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      fillSelection(controller, 'right');
    },
  },
  {
    key: 'e',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.flashFill(controller.getActiveRange().range);
    },
  },
  {
    key: 'f',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      getEditorStores(controller).core.getState().setFindReplace('find');
    },
  },
  {
    key: 'h',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      getEditorStores(controller).core.getState().setFindReplace('replace');
    },
  },
  {
    key: '=',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.setZoom(controller.getZoom() + 0.1);
    },
  },
  {
    key: '-',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.setZoom(controller.getZoom() - 0.1);
    },
  },
  {
    key: '0',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) return;
      controller.setZoom(1);
    },
  },
  {
    key: 'F2',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) return;
      getEditorStores(controller).core.getState().setEditorStatus(EditorStatus.EDIT_CELL);
    },
  },
  {
    key: 'Escape',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) return;
      const core = getEditorStores(controller).core.getState();
      if (core.formatPainterStyle) core.setFormatPainterStyle(undefined);
      if (core.findReplace) core.setFindReplace(undefined);
    },
  },
  {
    key: 'Tab',
    modifierKey: [],
    handler: handleTabClick,
  },
  {
    key: 'ArrowDown',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        const viewSize = controller.getSheetViewSize();
        scrollBar(controller, 0, viewSize.height);
        return true;
      });
    },
  },
  {
    key: 'ArrowUp',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        const viewSize = controller.getSheetViewSize();
        scrollBar(controller, 0, -viewSize.height);
        return true;
      });
    },
  },
  {
    key: 'ArrowRight',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        const viewSize = controller.getSheetViewSize();
        scrollBar(controller, viewSize.width, 0);
        return true;
      });
    },
  },
  {
    key: 'ArrowLeft',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        const viewSize = controller.getSheetViewSize();
        scrollBar(controller, -viewSize.width, 0);
        return true;
      });
    },
  },
  {
    key: 'ArrowDown',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      handleEnterClick(controller);
    },
  },
  {
    key: 'ArrowUp',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        controller.setNextActiveCell('up');
        recalculateScroll(controller);
        return true;
      });
    },
  },
  {
    key: 'ArrowRight',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      handleTabClick(controller);
    },
  },
  {
    key: 'ArrowLeft',
    modifierKey: [],
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      controller.transaction(() => {
        checkActiveElement(controller);
        controller.setNextActiveCell('left');
        recalculateScroll(controller);
        return true;
      });
    },
  },
  {
    key: 'b',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      const cellData = controller.getCell(controller.getActiveRange().range);
      controller.updateCellStyle({ isBold: !cellData?.isBold }, controller.getActiveRange().range);
    },
  },
  {
    key: 'i',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }

      const cellData = controller.getCell(controller.getActiveRange().range);
      controller.updateCellStyle(
        { isItalic: !cellData?.isItalic },
        controller.getActiveRange().range,
      );
    },
  },
  {
    key: '5',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      const cellData = controller.getCell(controller.getActiveRange().range);
      controller.updateCellStyle(
        { isStrike: !cellData?.isStrike },
        controller.getActiveRange().range,
      );
    },
  },
  {
    key: 'u',
    modifierKey,
    handler: (controller) => {
      if (checkFocus(controller)) {
        return;
      }
      const cellData = controller.getCell(controller.getActiveRange().range);
      const underline = cellData?.underline;
      let newUnderline = EUnderLine.NONE;
      if (underline === undefined || underline === EUnderLine.NONE) {
        newUnderline = EUnderLine.SINGLE;
      } else {
        newUnderline = EUnderLine.NONE;
      }
      controller.updateCellStyle({ underline: newUnderline }, controller.getActiveRange().range);
    },
  },
  {
    key: 'z',
    modifierKey,
    handler: (controller) => {
      controller.undo();
    },
  },
  {
    key: 'y',
    modifierKey,
    handler: (controller) => {
      controller.redo();
    },
  },
  {
    key: 'Backspace',
    modifierKey: [],
    handler: (controller) => {
      controller.deleteCell(controller.getActiveRange().range);
    },
  },
  {
    key: 'Delete',
    modifierKey: [],
    handler: (controller) => {
      controller.deleteCell(controller.getActiveRange().range);
    },
  },
];
/* jscpd:ignore-end */
