import { useState } from 'react';
import type { DataValidationItem, IRange, ValidationOperator } from '../../../types';
import i18n, { type TranslationKeys } from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { useExcel } from '../../store';
import styles from './index.module.css';

type Kind = DataValidationItem['type'] | 'none';
const KINDS: Kind[] = ['none', 'list', 'whole', 'decimal', 'date', 'textLength', 'custom'];
export const VALIDATION_OPERATORS: ValidationOperator[] = [
  'between',
  'notBetween',
  'equal',
  'notEqual',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
];
export const operatorKey = (operator: ValidationOperator): TranslationKeys =>
  `filter-${operator}` as TranslationKeys;
const needsSecond = (operator: ValidationOperator) =>
  operator === 'between' || operator === 'notBetween';

interface Props {
  range: IRange;
  initial?: DataValidationItem;
  onClose: () => void;
}

export function ValidationDialog({ range, initial, onClose }: Props) {
  const { controller } = useExcel();
  const [kind, setKind] = useState<Kind>(initial?.type ?? 'none');
  const [operator, setOperator] = useState<ValidationOperator>(
    initial && 'operator' in initial ? initial.operator : 'between',
  );
  const [value1, setValue1] = useState(
    initial?.type === 'list'
      ? initial.source
      : initial?.type === 'custom'
        ? initial.formula
        : initial && 'value1' in initial
          ? initial.value1
          : '',
  );
  const [value2, setValue2] = useState(
    initial && 'value2' in initial ? (initial.value2 ?? '') : '',
  );
  const numeric =
    kind === 'whole' || kind === 'decimal' || kind === 'date' || kind === 'textLength';
  return (
    <ConfirmDialog
      title={i18n.t('data-validation')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        let validation: DataValidationItem | undefined;
        const first = value1.trim();
        if (kind === 'list' && first) validation = { type: 'list', source: first };
        else if (kind === 'custom' && first) validation = { type: 'custom', formula: first };
        else if (numeric && first) {
          validation = {
            type: kind,
            operator,
            value1: first,
            ...(needsSecond(operator) ? { value2: value2.trim() } : {}),
          };
        }
        controller.updateCellMeta({ validation }, range);
        return true;
      }}
    >
      <div className={styles.form} data-testid="validation-dialog">
        <Select
          label={i18n.t('validation-allow')}
          data-testid="validation-kind"
          selectedKey={kind}
          onSelectionChange={(key) => setKind(key as Kind)}
        >
          {KINDS.map((item) => (
            <SelectItem key={item} id={item} aria-label={i18n.t(`validation-${item}`)}>
              {i18n.t(`validation-${item}`)}
            </SelectItem>
          ))}
        </Select>
        {numeric && (
          <Select
            label={i18n.t('filter-operator')}
            data-testid="validation-operator"
            selectedKey={operator}
            onSelectionChange={(key) => setOperator(key as ValidationOperator)}
          >
            {VALIDATION_OPERATORS.map((item) => (
              <SelectItem key={item} id={item} aria-label={i18n.t(operatorKey(item))}>
                {i18n.t(operatorKey(item))}
              </SelectItem>
            ))}
          </Select>
        )}
        {kind !== 'none' && (
          <div className={styles.row}>
            <TextField
              label={
                kind === 'list'
                  ? i18n.t('validation-source')
                  : kind === 'custom'
                    ? i18n.t('validation-formula')
                    : needsSecond(operator)
                      ? i18n.t('validation-minimum')
                      : i18n.t('filter-condition-value')
              }
              value={value1}
              onChange={setValue1}
              description={
                kind === 'list'
                  ? i18n.t('validation-source-hint')
                  : kind === 'custom'
                    ? i18n.t('validation-formula-hint')
                    : undefined
              }
              placeholder={kind === 'list' ? 'A, B, C' : kind === 'custom' ? '=A1>0' : ''}
              inputProps={{ 'data-testid': 'validation-value1' }}
            />
            {numeric && needsSecond(operator) && (
              <TextField
                label={i18n.t('validation-maximum')}
                value={value2}
                onChange={setValue2}
                inputProps={{ 'data-testid': 'validation-value2' }}
              />
            )}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
