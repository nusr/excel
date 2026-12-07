import { SYNC_FLAG, IController, IRange } from '../types';
import { controllerLog } from '../util';
import i18n from '../i18n';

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
  'fromJSON',
  'setCopyRange',
  'setFreeze',
  'setRowHeight',
  'setColWidth',
]);

function mutationRanges(key: string, args: any[], controller: IController): IRange[] | undefined {
  const isRange = (value: unknown): value is IRange =>
    Boolean(value && typeof value === 'object' && 'row' in value && 'col' in value);
  switch (key) {
    case 'setCell':
      return isRange(args[2]) ? [args[2]] : undefined;
    case 'deleteCell':
    case 'fillSeries':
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
      const doc = self.getHooks().doc;
      return doc.transact(() => originalMethod.apply(self, args), origin);
    };

    return descriptor;
  };
}
