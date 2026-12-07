import { useMemo, useState } from 'react';
import type { IRange, SortKey, SortOrder } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { Checkbox } from '../../../component/Checkbox';
import { Button } from '../../../component/Button';
import { useExcel } from '../../store';
import { intToColumnName, getCurrentRegion, hasHeaderRow, isCol, isRow } from '../../../util';
import styles from './index.module.css';

interface Props {
  onClose: () => void;
}

/** Up to three sort keys over the selection (or the data region around the active cell). */
export function SortDialog({ onClose }: Props) {
  const { controller } = useExcel();
  const sheetId = controller.getCurrentSheetId();
  const region = useMemo<IRange>(() => {
    const active = controller.getActiveRange().range;
    const info = controller.getSheetInfo(sheetId)!;
    if (!isRow(active) && !isCol(active) && (active.rowCount > 1 || active.colCount > 1)) {
      return { ...active, sheetId };
    }
    const getCell = (row: number, col: number) =>
      controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    return { ...getCurrentRegion(getCell, active, info), sheetId };
  }, [controller, sheetId]);
  const columns = useMemo(
    () => Array.from({ length: region.colCount }, (_, i) => region.col + i),
    [region],
  );
  const getCell = (row: number, col: number) =>
    controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
  const [header, setHeader] = useState(() => hasHeaderRow(getCell, region, region.col));
  const [keys, setKeys] = useState<SortKey[]>([{ col: region.col, order: 'ascending' }]);
  const label = (col: number) => {
    const text = header ? getCell(region.row, col)?.value : undefined;
    const name = intToColumnName(col);
    return text !== undefined && text !== '' ? `${name} (${String(text)})` : name;
  };
  const update = (index: number, patch: Partial<SortKey>) =>
    setKeys((list) => list.map((key, i) => (i === index ? { ...key, ...patch } : key)));
  return (
    <ConfirmDialog
      title={i18n.t('custom-sort')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        const range = header
          ? { ...region, row: region.row + 1, rowCount: region.rowCount - 1 }
          : region;
        controller.sortRangeBy(range, keys);
        return true;
      }}
    >
      <div className={styles.form} data-testid="sort-dialog">
        <Checkbox isSelected={header} onChange={setHeader} data-testid="sort-has-header">
          {i18n.t('sort-has-header')}
        </Checkbox>
        {keys.map((key, index) => (
          <div className={styles.row} key={index}>
            <Select
              label={index === 0 ? i18n.t('sort-by') : i18n.t('sort-then-by')}
              data-testid={`sort-key-col-${index}`}
              selectedKey={String(key.col)}
              onSelectionChange={(value) => update(index, { col: Number(value) })}
            >
              {columns.map((col) => (
                <SelectItem key={col} id={String(col)} aria-label={label(col)}>
                  {label(col)}
                </SelectItem>
              ))}
            </Select>
            <Select
              label={i18n.t('sort-order')}
              data-testid={`sort-key-order-${index}`}
              selectedKey={key.order}
              onSelectionChange={(value) => update(index, { order: value as SortOrder })}
            >
              <SelectItem id="ascending" aria-label={i18n.t('sort-ascending')}>
                {i18n.t('sort-ascending')}
              </SelectItem>
              <SelectItem id="descending" aria-label={i18n.t('sort-descending')}>
                {i18n.t('sort-descending')}
              </SelectItem>
            </Select>
            {index > 0 && (
              <Button
                variant="quiet"
                aria-label={i18n.t('delete')}
                onPress={() => setKeys((list) => list.filter((_, i) => i !== index))}
              >
                {i18n.t('delete')}
              </Button>
            )}
          </div>
        ))}
        {keys.length < 3 && (
          <Button
            variant="secondary"
            data-testid="sort-add-level"
            aria-label={i18n.t('sort-add-level')}
            onPress={() => setKeys((list) => [...list, { col: region.col, order: 'ascending' }])}
          >
            {i18n.t('sort-add-level')}
          </Button>
        )}
      </div>
    </ConfirmDialog>
  );
}
