import { useState } from 'react';
import type { IRange, TextToColumnsOptions } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { Checkbox } from '../../../component/Checkbox';
import { useExcel } from '../../store';
import styles from './index.module.css';

type SplitType = 'delimited' | 'fixedWidth';

export function TextToColumnsDialog({ range, onClose }: { range: IRange; onClose: () => void }) {
  const { controller } = useExcel();
  const [type, setType] = useState<SplitType>('delimited');
  const [delimiters, setDelimiters] = useState(',');
  const [breaks, setBreaks] = useState('');
  const [consecutive, setConsecutive] = useState(false);

  return (
    <ConfirmDialog
      title={i18n.t('text-to-columns')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        let options: TextToColumnsOptions;
        if (type === 'fixedWidth') {
          const positions = breaks
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
            .map(Number);
          if (positions.some((item) => !Number.isInteger(item) || item <= 0)) return false;
          options = { type, breaks: positions };
        } else {
          options = {
            type,
            delimiters: Array.from(delimiters),
            consecutive,
          };
        }
        return controller.textToColumns(range, options);
      }}
    >
      <div className={styles.form} data-testid="text-to-columns-dialog">
        <Select
          label={i18n.t('text-to-columns')}
          data-testid="text-to-columns-type"
          selectedKey={type}
          onSelectionChange={(key) => setType(key as SplitType)}
        >
          <SelectItem id="delimited" aria-label={i18n.t('text-to-columns-delimited')}>
            {i18n.t('text-to-columns-delimited')}
          </SelectItem>
          <SelectItem id="fixedWidth" aria-label={i18n.t('text-to-columns-fixed-width')}>
            {i18n.t('text-to-columns-fixed-width')}
          </SelectItem>
        </Select>
        {type === 'delimited' ? (
          <>
            <TextField
              label={i18n.t('text-to-columns-delimiters')}
              value={delimiters}
              onChange={setDelimiters}
              inputProps={{ 'data-testid': 'text-to-columns-delimiters' }}
            />
            <Checkbox
              isSelected={consecutive}
              onChange={setConsecutive}
              data-testid="text-to-columns-consecutive"
            >
              {i18n.t('text-to-columns-consecutive')}
            </Checkbox>
          </>
        ) : (
          <TextField
            label={i18n.t('text-to-columns-breaks')}
            value={breaks}
            onChange={setBreaks}
            description={i18n.t('text-to-columns-breaks-hint')}
            inputProps={{ 'data-testid': 'text-to-columns-breaks' }}
          />
        )}
      </div>
    </ConfirmDialog>
  );
}
