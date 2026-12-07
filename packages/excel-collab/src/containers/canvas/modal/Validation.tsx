import { useMemo } from 'react';
import type { ModalProps } from '../../../types';
import i18n from '../../../i18n';
import styles from './index.module.css';
import { Button } from '../../../component/Button';
import { useExcel } from '../../../containers/store';

export const ValidationModal = ({ row, col, hide }: ModalProps) => {
  const { controller } = useExcel();
  const range = useMemo(
    () => ({ row, col, rowCount: 1, colCount: 1, sheetId: controller.getCurrentSheetId() }),
    [controller, row, col],
  );
  const options = useMemo(() => controller.getValidationOptions(range) ?? [], [controller, range]);
  return (
    <div
      data-testid="validation-modal"
      role="listbox"
      aria-label={i18n.t('data-validation')}
      className={styles.validationList}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          hide();
        }
      }}
    >
      {options.length === 0 && <span>{i18n.t('filter-no-results')}</span>}
      {options.map((option) => (
        <Button
          key={option}
          variant="quiet"
          data-testid="validation-option"
          aria-label={option}
          onPress={() => {
            controller.setCellValue(option, range);
            hide();
          }}
        >
          {option}
        </Button>
      ))}
    </div>
  );
};
