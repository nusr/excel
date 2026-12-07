import { useMemo, useState, type ReactNode } from 'react';
import type { IRange } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Checkbox } from '../../../component/Checkbox';
import { Button } from '../../../component/Button';
import { Select, SelectItem } from '../../../component/Select';
import { useExcel } from '../../store';
import {
  intToColumnName,
  getCurrentRegion,
  getExpansionRegion,
  hasHeaderRow,
  isCol,
  isRow,
} from '../../../util';
import styles from './index.module.css';

type Scope = 'expand' | 'selection';

/** Excel's Data → Remove Duplicates over the selection (or the data region around it). */
export function RemoveDuplicatesDialog({ onClose }: { onClose: () => void }) {
  const { controller } = useExcel();
  const sheetId = controller.getCurrentSheetId();
  const { selection, expansion } = useMemo(() => {
    const active = controller.getActiveRange().range;
    const info = controller.getSheetInfo(sheetId)!;
    const getCell = (row: number, col: number) =>
      controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    if (!isRow(active) && !isCol(active) && (active.rowCount > 1 || active.colCount > 1)) {
      const expanded = getExpansionRegion(getCell, active, info);
      return {
        selection: { ...active, sheetId },
        expansion: expanded ? { ...expanded, sheetId } : undefined,
      };
    }
    return {
      selection: { ...getCurrentRegion(getCell, active, info), sheetId },
      expansion: undefined,
    };
  }, [controller, sheetId]);
  // Like Excel, widening to the surrounding data is the suggested choice.
  const [scope, setScope] = useState<Scope>('expand');
  const region = expansion && scope === 'expand' ? expansion : selection;
  const scopePicker = expansion ? (
    <Select
      label={i18n.t('remove-duplicates-scope')}
      description={i18n.t('remove-duplicates-scope-hint')}
      data-testid="remove-duplicates-scope"
      selectedKey={scope}
      onSelectionChange={(key) => setScope(key as Scope)}
    >
      <SelectItem id="expand" aria-label={i18n.t('remove-duplicates-expand')}>
        {i18n.t('remove-duplicates-expand')}
      </SelectItem>
      <SelectItem id="selection" aria-label={i18n.t('remove-duplicates-current')}>
        {i18n.t('remove-duplicates-current')}
      </SelectItem>
    </Select>
  ) : null;
  return (
    <ColumnsForm
      key={`${region.row}:${region.col}:${region.rowCount}:${region.colCount}`}
      region={region}
      scopePicker={scopePicker}
      onClose={onClose}
    />
  );
}

function ColumnsForm({
  region,
  scopePicker,
  onClose,
}: {
  region: IRange;
  scopePicker: ReactNode;
  onClose: () => void;
}) {
  const { controller } = useExcel();
  const sheetId = region.sheetId;
  const columns = useMemo(
    () => Array.from({ length: region.colCount }, (_, i) => region.col + i),
    [region],
  );
  const getCell = (row: number, col: number) =>
    controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
  const [header, setHeader] = useState(() => hasHeaderRow(getCell, region, region.col));
  const [selected, setSelected] = useState<number[]>(columns);
  const label = (col: number) => {
    const text = header ? getCell(region.row, col)?.value : undefined;
    const name = intToColumnName(col);
    return text !== undefined && text !== '' ? `${name} (${String(text)})` : name;
  };
  const toggle = (col: number, on: boolean) =>
    setSelected((list) =>
      on ? [...list, col].sort((a, b) => a - b) : list.filter((c) => c !== col),
    );
  return (
    <ConfirmDialog
      title={i18n.t('remove-duplicates')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        if (selected.length === 0) return false;
        const range = header
          ? { ...region, row: region.row + 1, rowCount: region.rowCount - 1 }
          : region;
        controller.removeDuplicates(range, selected);
        return true;
      }}
    >
      <div className={styles.form} data-testid="remove-duplicates-dialog">
        {scopePicker}
        <Checkbox isSelected={header} onChange={setHeader} data-testid="remove-duplicates-header">
          {i18n.t('sort-has-header')}
        </Checkbox>
        <div className={styles.actions}>
          <Button
            variant="quiet"
            data-testid="remove-duplicates-select-all"
            aria-label={i18n.t('select-all')}
            onPress={() => setSelected(columns)}
          >
            {i18n.t('select-all')}
          </Button>
          <Button
            variant="quiet"
            data-testid="remove-duplicates-unselect-all"
            aria-label={i18n.t('unselect-all')}
            onPress={() => setSelected([])}
          >
            {i18n.t('unselect-all')}
          </Button>
        </div>
        <div className={styles.ruleList}>
          {columns.map((col) => (
            <Checkbox
              key={col}
              isSelected={selected.includes(col)}
              onChange={(on) => toggle(col, on)}
              data-testid="remove-duplicates-column"
            >
              {label(col)}
            </Checkbox>
          ))}
        </div>
      </div>
    </ConfirmDialog>
  );
}
