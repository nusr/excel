import { useState } from 'react';
import type { PasteMode, PasteOperation } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { Checkbox } from '../../../component/Checkbox';
import { useExcel } from '../../store';
import styles from './index.module.css';

type ContentMode = Exclude<PasteMode, 'transpose' | 'skipBlanks' | PasteOperation>;

const CONTENTS: ContentMode[] = [
  'all',
  'formulas',
  'values',
  'formats',
  'comments',
  'validation',
  'allExceptBorders',
  'columnWidths',
  'formulasAndNumberFormats',
  'valuesAndNumberFormats',
  'allMergingConditionalFormats',
  'link',
];

// Contents that carry a value an operation can combine with the target cell.
const VALUE_CONTENTS = new Set<ContentMode>([
  'all',
  'formulas',
  'values',
  'allExceptBorders',
  'formulasAndNumberFormats',
  'valuesAndNumberFormats',
  'allMergingConditionalFormats',
]);

const OPERATIONS: Array<PasteOperation | 'none'> = [
  'none',
  'add',
  'subtract',
  'multiply',
  'divide',
];

/** Excel's Paste Special: what to paste, an optional operation, skip blanks and transpose. */
export function PasteSpecialDialog({ onClose }: { onClose: () => void }) {
  const { controller } = useExcel();
  const [content, setContent] = useState<ContentMode>('all');
  const [operation, setOperation] = useState<PasteOperation | 'none'>('none');
  const [skipBlanks, setSkipBlanks] = useState(false);
  const [transpose, setTranspose] = useState(false);
  const canOperate = VALUE_CONTENTS.has(content);
  // Column widths and links ignore the switches; the others combine freely.
  const canSwitch = content !== 'columnWidths' && content !== 'link';
  return (
    <ConfirmDialog
      title={i18n.t('paste-special')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        void controller.pasteSpecial(content, {
          operation: canOperate && operation !== 'none' ? operation : undefined,
          skipBlanks: canSwitch && skipBlanks,
          transpose: canSwitch && transpose,
        });
        return true;
      }}
    >
      <div className={styles.form} data-testid="paste-special-dialog">
        <Select
          label={i18n.t('paste-content')}
          data-testid="paste-special-mode"
          selectedKey={content}
          onSelectionChange={(key) => setContent(key as ContentMode)}
        >
          {CONTENTS.map((item) => (
            <SelectItem key={item} id={item} aria-label={i18n.t(`paste-${item}`)}>
              {i18n.t(`paste-${item}`)}
            </SelectItem>
          ))}
        </Select>
        <Select
          label={i18n.t('paste-operation')}
          data-testid="paste-special-operation"
          selectedKey={operation}
          isDisabled={!canOperate}
          onSelectionChange={(key) => setOperation(key as PasteOperation | 'none')}
        >
          {OPERATIONS.map((item) => (
            <SelectItem key={item} id={item} aria-label={i18n.t(`paste-${item}`)}>
              {i18n.t(`paste-${item}`)}
            </SelectItem>
          ))}
        </Select>
        <div className={styles.row}>
          <Checkbox
            isSelected={skipBlanks}
            isDisabled={!canSwitch}
            onChange={setSkipBlanks}
            data-testid="paste-special-skip-blanks"
          >
            {i18n.t('paste-skipBlanks')}
          </Checkbox>
          <Checkbox
            isSelected={transpose}
            isDisabled={!canSwitch}
            onChange={setTranspose}
            data-testid="paste-special-transpose"
          >
            {i18n.t('paste-transpose')}
          </Checkbox>
        </div>
      </div>
    </ConfirmDialog>
  );
}
