import { SYNC_FLAG, IController, IRange } from '../types';
import { convertWorksheetKey } from '../util';
import debug from 'debug';
import i18n from '../i18n';

const controllerLog = debug('controller');

// Operations that a protected sheet still allows: view state, sheet management and sizing
// (the renderer auto-fits rows on protected sheets too).
const PROTECTION_EXEMPT = new Set([
  'addSheet',
  'addFirstSheet',
  'duplicateSheet',
  'moveSheet',
  'renameSheet',
  'hideSheet',
  'unhideSheet',
  'protectSheet',
  'setSheetProtection',
  'protectWorkbook',
  'unprotectWorkbook',
  'setWorkbookProtection',
  'fromJSON',
  'setCopyRange',
  'setFreeze',
  'setRowHeight',
  'setColWidth',
]);
const WORKBOOK_STRUCTURE_METHODS = new Set([
  'addSheet',
  'addFirstSheet',
  'duplicateSheet',
  'deleteSheet',
  'moveSheet',
  'renameSheet',
  'hideSheet',
  'unhideSheet',
]);
// Workbook window protection locks the window layout, so freezing and splitting
// panes stay unavailable while it is enabled (mirroring Excel for the web).
const WORKBOOK_WINDOW_METHODS = new Set(['setFreeze', 'setSplit']);
const SPILL_MUTATION_METHODS = new Set([
  'autoFill',
  'createTable',
  'deleteCell',
  'fillSeries',
  'flashFill',
  'moveRange',
  'paste',
  'pasteSpecial',
  'removeDuplicates',
  'replaceCells',
  'setCell',
  'setCellValue',
  'sortRangeBy',
  'textToColumns',
]);

function mutationRanges(key: string, args: any[], controller: IController): IRange[] | undefined {
  const isRange = (value: unknown): value is IRange =>
    Boolean(value && typeof value === 'object' && 'row' in value && 'col' in value);
  switch (key) {
    case 'setCell':
      return isRange(args[2]) ? [args[2]] : undefined;
    case 'createTable':
      return isRange(args[0]) ? [args[0]] : undefined;
    case 'deleteCell':
    case 'fillSeries':
    case 'flashFill':
    case 'removeDuplicates':
    case 'sortRangeBy':
    case 'textToColumns':
      return isRange(args[0]) ? [args[0]] : undefined;
    case 'setCellValue':
      return isRange(args[1]) ? [args[1]] : undefined;
    case 'autoFill':
      return isRange(args[1]) ? [args[1]] : undefined;
    case 'updateCellMeta':
    case 'updateCellStyle':
      return isRange(args[1]) ? [args[1]] : undefined;
    case 'replaceCells': {
      const ranges = args[1] ?? controller.findCells(args[0]);
      return Array.isArray(ranges) && ranges.every(isRange) ? ranges : undefined;
    }
    case 'moveRange':
      return isRange(args[0]) && isRange(args[1]) ? [args[0], args[1]] : undefined;
    case 'paste':
    case 'pasteSpecial':
      return [controller.getActiveRange().range];
    default:
      return undefined;
  }
}

export function containsSpillCell(ranges: IRange[], controller: IController): boolean {
  return ranges.some((range) => {
    const sheetId = range.sheetId || controller.getCurrentSheetId();
    const area = range.rowCount * range.colCount;
    if (Number.isFinite(area) && area > 0 && area <= 1000) {
      for (let row = range.row; row < range.row + range.rowCount; row++) {
        for (let col = range.col; col < range.col + range.colCount; col++) {
          if (controller.getCell({ ...range, row, col, sheetId })?.spillAnchor) return true;
        }
      }
      return false;
    }
    const worksheets = controller.toJSON().worksheets;
    const rowEnd = range.rowCount ? range.row + range.rowCount : Infinity;
    const colEnd = range.colCount ? range.col + range.colCount : Infinity;
    return Object.entries(worksheets).some(([key, cell]) => {
      if (!cell.spillAnchor) return false;
      const position = convertWorksheetKey(key);
      return (
        position?.sheetId === sheetId &&
        position.row >= range.row &&
        position.row < rowEnd &&
        position.col >= range.col &&
        position.col < colEnd
      );
    });
  });
}

export function transaction(origin: SYNC_FLAG = SYNC_FLAG.MODEL) {
  return function (_target: any, key: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value;

    descriptor.value = function (...args: any[]) {
      const self = this as IController;
      if (self.getReadOnly()) {
        controllerLog('no auth method:', key);
        return self.emit('toastMessage', {
          type: 'error',
          message: i18n.t('no-login-editing'),
        });
      }
      const updatesSheetStructure =
        key === 'updateSheetInfo' &&
        args[0] &&
        ['name', 'sort', 'isHide'].some((field) => field in args[0]);
      if (
        (WORKBOOK_STRUCTURE_METHODS.has(key) || updatesSheetStructure) &&
        self.isWorkbookStructureProtected()
      ) {
        controllerLog('protected workbook structure method:', key);
        return self.emit('toastMessage', {
          type: 'error',
          message: i18n.t('workbook-is-protected'),
        });
      }
      if (WORKBOOK_WINDOW_METHODS.has(key) && self.isWorkbookWindowsProtected?.()) {
        controllerLog('protected workbook window method:', key);
        return self.emit('toastMessage', {
          type: 'error',
          message: i18n.t('workbook-windows-protected'),
        });
      }
      if (!PROTECTION_EXEMPT.has(key) && self.isSheetProtected?.()) {
        const ranges = mutationRanges(key, args, self);
        if (!ranges || ranges.some((range) => !self.isRangeEditable(range))) {
          controllerLog('protected sheet method:', key);
          return self.emit('toastMessage', {
            type: 'error',
            message: i18n.t('sheet-is-protected'),
          });
        }
      }
      if (SPILL_MUTATION_METHODS.has(key)) {
        const ranges = mutationRanges(key, args, self);
        if (ranges && containsSpillCell(ranges, self)) {
          controllerLog('spilled array cell is read-only:', key);
          return self.emit('toastMessage', {
            type: 'error',
            message: i18n.t('spill-cell-read-only'),
          });
        }
      }
      const doc = self.getHooks().doc;
      return doc.transact(() => originalMethod.apply(self, args), origin);
    };

    return descriptor;
  };
}
