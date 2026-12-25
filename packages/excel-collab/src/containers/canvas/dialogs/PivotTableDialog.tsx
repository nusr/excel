import { useMemo, useState } from 'react';
import type {
  IRange,
  PivotAggregate,
  PivotCalculatedField,
  PivotFieldGrouping,
  PivotGroupField,
  PivotLayout,
  PivotValueField,
} from '../../../types';
import {
  convertToReference,
  getCurrentRegion,
  intToColumnName,
  parseReference,
} from '../../../util';
import i18n from '../../../i18n';
import { Button } from '../../../component/Button';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Checkbox } from '../../../component/Checkbox';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { useExcel, useEditorStores } from '../../store';
import styles from './index.module.css';

const AGGREGATES: PivotAggregate[] = ['sum', 'count', 'counta', 'average', 'max', 'min'];
const LAYOUTS: PivotLayout[] = ['tabular', 'outline', 'compact'];
/** `none`, the four date buckets, or fixed-width numeric intervals. */
const GROUPINGS = ['none', 'year', 'quarter', 'month', 'day', 'number'] as const;
type GroupingChoice = (typeof GROUPINGS)[number];

/** Excel's Insert → PivotTable: summarizes a source range into a target cell. */
export function PivotTableDialog({ onClose }: { onClose: () => void }) {
  const { controller } = useExcel();
  const { toast } = useEditorStores();
  const sheetId = controller.getCurrentSheetId();
  const active = controller.getActiveRange().range;
  const sheetNames = useMemo(
    () =>
      new Map(controller.getSheetList().map((sheet) => [sheet.name.toLowerCase(), sheet.sheetId])),
    [controller],
  );
  const sheetName = (id: string) => controller.getSheetInfo(id)?.name ?? '';
  const resolveSheet = (name: string) => sheetNames.get(name.toLowerCase()) ?? '';
  const [sourceText, setSourceText] = useState(() => {
    const info = controller.getSheetInfo(sheetId);
    const getCell = (row: number, col: number) =>
      controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 });
    const region = info ? getCurrentRegion(getCell, active, info) : active;
    return convertToReference({ ...region, sheetId }, 'relative', sheetName);
  });
  const [targetText, setTargetText] = useState(() =>
    convertToReference({ ...active, sheetId, rowCount: 1, colCount: 1 }, 'relative', sheetName),
  );
  const [rowFields, setRowFields] = useState<number[]>([]);
  const [colFields, setColFields] = useState<number[]>([]);
  const [valueFields, setValueFields] = useState<PivotValueField[]>([]);
  const [grandTotals, setGrandTotals] = useState(false);
  // `none`, or `v|l:<field index>:<asc|desc>` — sort by a value field or a row label.
  const [sortKey, setSortKey] = useState('none');
  const [layout, setLayout] = useState<PivotLayout>('tabular');
  const [calculated, setCalculated] = useState<PivotCalculatedField[]>([]);
  // Keyed by source column: `none` keeps the raw labels.
  const [groupings, setGroupings] = useState<Record<number, GroupingChoice>>({});
  const [interval, setInterval] = useState(100);

  const parseSource = (): IRange | undefined => {
    const parsed = parseReference(sourceText.trim(), resolveSheet);
    if (!parsed || parsed.rowCount < 2 || parsed.colCount < 1) return undefined;
    const range: IRange = { ...parsed, sheetId: parsed.sheetId || sheetId };
    return controller.validateRange(range) ? range : undefined;
  };
  const parseTarget = (): IRange | undefined => {
    const parsed = parseReference(targetText.trim(), resolveSheet);
    if (!parsed) return undefined;
    const cell: IRange = {
      ...parsed,
      rowCount: 1,
      colCount: 1,
      sheetId: parsed.sheetId || sheetId,
    };
    return controller.validateRange(cell) ? cell : undefined;
  };
  const source = parseSource();
  const target = parseTarget();
  const sourceColumns = source ? source.colCount : 0;
  // Calculated fields are virtual columns placed right after the source columns, so they can be
  // picked as row, column or value fields exactly like a real one.
  const offsets = Array.from({ length: sourceColumns + calculated.length }, (_, i) => i);
  const calculatedFieldAt = (offset: number) =>
    offset >= sourceColumns ? calculated[offset - sourceColumns] : undefined;
  const updateCalculated = (index: number, patch: Partial<PivotCalculatedField>) =>
    setCalculated((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const dropCalculated = (index: number) => {
    setCalculated((list) => list.filter((_, i) => i !== index));
    // Every field after the removed column shifts down by one.
    const shift = (col: number) => (col > sourceColumns + index ? col - 1 : col);
    setRowFields((list) => list.filter((col) => col !== sourceColumns + index).map(shift));
    setColFields((list) => list.filter((col) => col !== sourceColumns + index).map(shift));
    setValueFields((list) =>
      list
        .filter((item) => item.col !== sourceColumns + index)
        .map((item) => ({
          ...item,
          col: shift(item.col),
        })),
    );
  };
  const headerName = (offset: number) => {
    const field = calculatedFieldAt(offset);
    if (field) return field.name;
    if (!source) return '';
    const value = controller.getCell({
      sheetId: source.sheetId,
      row: source.row,
      col: source.col + offset,
      rowCount: 1,
      colCount: 1,
    })?.value;
    return value === undefined || value === null ? '' : String(value);
  };
  const fieldLabel = (offset: number) => {
    const name = headerName(offset);
    if (offset >= sourceColumns) return name || i18n.t('pivot-calculated-field');
    const ref = intToColumnName((source?.col ?? 0) + offset);
    return name ? `${ref} (${name})` : ref;
  };
  const toggle = (
    setter: (update: (list: number[]) => number[]) => void,
    col: number,
    on: boolean,
  ) =>
    setter((list) => (on ? [...list, col].sort((a, b) => a - b) : list.filter((c) => c !== col)));
  const toggleValueField = (col: number, on: boolean) =>
    setValueFields((list) =>
      on
        ? [...list, { col, agg: 'sum' as PivotAggregate }]
        : list.filter((item) => item.col !== col),
    );
  const setAggregate = (col: number, agg: PivotAggregate) =>
    setValueFields((list) => list.map((item) => (item.col === col ? { ...item, agg } : item)));
  const groupingOf = (col: number): PivotFieldGrouping | undefined => {
    const choice = groupings[col] ?? 'none';
    if (choice === 'none') return undefined;
    if (choice === 'number')
      return { type: 'number', size: Math.max(1, Math.round(interval) || 100) };
    return { type: 'date', unit: choice };
  };
  const axisFields = (cols: number[]): PivotGroupField[] =>
    cols.map((col) => {
      const grouping = groupingOf(col);
      return grouping ? { col, grouping } : { col };
    });
  const validValues = valueFields
    .filter((item) => item.col < sourceColumns || Boolean(calculated[item.col - sourceColumns]))
    .sort((a, b) => a.col - b.col);
  const sortBy = (():
    | { field: number; order: 'asc' | 'desc'; by?: 'value' | 'label' }
    | undefined => {
    const [kind, index, order] = sortKey.split(':');
    if (order !== 'asc' && order !== 'desc') return undefined;
    const field = Number(index);
    if (!Number.isInteger(field) || field < 0) return undefined;
    if (kind === 'v' && field < validValues.length) return { field, order };
    if (kind === 'l' && field < rowFields.length) return { field, order, by: 'label' };
    return undefined;
  })();

  return (
    <ConfirmDialog
      title={i18n.t('pivot-table')}
      isOpen={true}
      isOkDisabled={!source || !target || validValues.length === 0}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        if (!source || !target || validValues.length === 0) return false;
        const created = controller.createPivotTable(source, target, {
          name: 'PivotTable',
          headerRow: true,
          rowFields: axisFields(
            rowFields.filter(
              (col) => col < sourceColumns || Boolean(calculated[col - sourceColumns]),
            ),
          ),
          colFields: axisFields(
            colFields.filter(
              (col) => col < sourceColumns || Boolean(calculated[col - sourceColumns]),
            ),
          ),
          valueFields: validValues,
          showGrandTotals: grandTotals,
          ...(calculated.length ? { calculatedFields: calculated } : {}),
          ...(sortBy ? { sortBy } : {}),
          layout,
        });
        if (!created) {
          toast.add({ title: i18n.t('pivot-create-error') });
          return false;
        }
        return true;
      }}
    >
      <div className={styles.form} data-testid="pivot-table-dialog">
        <TextField
          label={i18n.t('pivot-source')}
          value={sourceText}
          onChange={setSourceText}
          description={i18n.t('pivot-source-hint')}
          inputProps={{ 'data-testid': 'pivot-source' }}
        />
        <TextField
          label={i18n.t('pivot-target')}
          value={targetText}
          onChange={setTargetText}
          description={i18n.t('pivot-target-hint')}
          inputProps={{ 'data-testid': 'pivot-target' }}
        />
        <div className={styles.fieldLabel}>{i18n.t('pivot-calculated-fields')}</div>
        <div className={styles.ruleList} data-testid="pivot-calculated-fields">
          {calculated.map((field, index) => (
            <div key={index} className={styles.ruleItem}>
              <TextField
                label={i18n.t('pivot-calculated-name')}
                value={field.name}
                onChange={(name) => updateCalculated(index, { name })}
                inputProps={{ 'data-testid': 'pivot-calculated-name' }}
              />
              <TextField
                label={i18n.t('pivot-calculated-formula')}
                value={field.formula}
                onChange={(formula) => updateCalculated(index, { formula })}
                description={i18n.t('pivot-calculated-formula-hint')}
                inputProps={{ 'data-testid': 'pivot-calculated-formula' }}
              />
              <Button
                variant="secondary"
                aria-label={i18n.t('pivot-calculated-remove')}
                data-testid="pivot-calculated-remove"
                onPress={() => dropCalculated(index)}
              >
                {i18n.t('pivot-calculated-remove')}
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            aria-label={i18n.t('pivot-calculated-add')}
            data-testid="pivot-calculated-add"
            onPress={() => {
              const name = i18n.t('pivot-calculated-field');
              setCalculated((list) => [
                ...list,
                { name: `${name}${list.length + 1}`, formula: '' },
              ]);
            }}
          >
            {i18n.t('pivot-calculated-add')}
          </Button>
        </div>
        <div className={styles.fieldLabel}>{i18n.t('pivot-row-fields')}</div>
        <div className={styles.ruleList} data-testid="pivot-row-fields">
          {offsets.map((offset) => (
            <div key={offset} className={styles.ruleItem}>
              <Checkbox
                isSelected={rowFields.includes(offset)}
                onChange={(on) => toggle(setRowFields, offset, on)}
                data-testid="pivot-row-field"
              >
                {fieldLabel(offset)}
              </Checkbox>
              {rowFields.includes(offset) && (
                <Select
                  aria-label={i18n.t('pivot-grouping')}
                  data-testid={`pivot-grouping-${offset}`}
                  value={groupings[offset] ?? 'none'}
                  onChange={(key) =>
                    setGroupings((list) => ({
                      ...list,
                      [offset]: (key ?? 'none') as GroupingChoice,
                    }))
                  }
                >
                  {GROUPINGS.map((choice) => (
                    <SelectItem key={choice} id={choice}>
                      {i18n.t(`pivot-grouping-${choice}`)}
                    </SelectItem>
                  ))}
                </Select>
              )}
            </div>
          ))}
        </div>
        <div className={styles.fieldLabel}>{i18n.t('pivot-column-fields')}</div>
        <div className={styles.ruleList} data-testid="pivot-column-fields">
          {offsets.map((offset) => (
            <div key={offset} className={styles.ruleItem}>
              <Checkbox
                isSelected={colFields.includes(offset)}
                onChange={(on) => toggle(setColFields, offset, on)}
                data-testid="pivot-column-field"
              >
                {fieldLabel(offset)}
              </Checkbox>
              {colFields.includes(offset) && (
                <Select
                  aria-label={i18n.t('pivot-grouping')}
                  data-testid={`pivot-grouping-${offset}`}
                  value={groupings[offset] ?? 'none'}
                  onChange={(key) =>
                    setGroupings((list) => ({
                      ...list,
                      [offset]: (key ?? 'none') as GroupingChoice,
                    }))
                  }
                >
                  {GROUPINGS.map((choice) => (
                    <SelectItem key={choice} id={choice}>
                      {i18n.t(`pivot-grouping-${choice}`)}
                    </SelectItem>
                  ))}
                </Select>
              )}
            </div>
          ))}
        </div>
        {Object.values(groupings).includes('number') && (
          <TextField
            label={i18n.t('pivot-grouping-interval')}
            value={String(interval)}
            onChange={(text) => setInterval(Number(text) || 0)}
            inputProps={{ 'data-testid': 'pivot-grouping-interval' }}
          />
        )}
        <div className={styles.fieldLabel}>{i18n.t('pivot-value-fields')}</div>
        <div className={styles.ruleList} data-testid="pivot-value-fields">
          {offsets.map((offset) => {
            const value = valueFields.find((item) => item.col === offset);
            return (
              <div key={offset} className={styles.ruleItem}>
                <Checkbox
                  isSelected={Boolean(value)}
                  onChange={(on) => toggleValueField(offset, on)}
                  data-testid="pivot-value-field"
                >
                  {fieldLabel(offset)}
                </Checkbox>
                {value && (
                  <Select
                    aria-label={i18n.t('pivot-aggregate')}
                    data-testid={`pivot-value-agg-${offset}`}
                    value={value.agg}
                    onChange={(key) => setAggregate(offset, key as PivotAggregate)}
                  >
                    {AGGREGATES.map((agg) => (
                      <SelectItem key={agg} id={agg} aria-label={i18n.t(`pivot-${agg}`)}>
                        {i18n.t(`pivot-${agg}`)}
                      </SelectItem>
                    ))}
                  </Select>
                )}
              </div>
            );
          })}
        </div>
        {rowFields.length > 0 && (
          <>
            <div className={styles.fieldLabel}>{i18n.t('pivot-layout')}</div>
            <Select
              aria-label={i18n.t('pivot-layout')}
              data-testid="pivot-layout"
              value={layout}
              onChange={(key) => setLayout((key as PivotLayout) ?? 'tabular')}
            >
              {LAYOUTS.map((item) => (
                <SelectItem key={item} id={item}>
                  {i18n.t(`pivot-layout-${item}`)}
                </SelectItem>
              ))}
            </Select>
          </>
        )}
        {validValues.length > 0 && rowFields.length > 0 && (
          <>
            <div className={styles.fieldLabel}>{i18n.t('sort-by')}</div>
            <Select
              aria-label={i18n.t('sort-by')}
              data-testid="pivot-sort-by"
              value={sortKey}
              onChange={(key) => setSortKey(key === null ? 'none' : String(key))}
            >
              <SelectItem id="none">{i18n.t('none')}</SelectItem>
              {validValues.flatMap((field, index) =>
                (['asc', 'desc'] as const).map((order) => (
                  <SelectItem key={`v:${index}:${order}`} id={`v:${index}:${order}`}>
                    {`${i18n.t(order === 'asc' ? 'sort-ascending' : 'sort-descending')} (${headerName(field.col)})`}
                  </SelectItem>
                )),
              )}
              {rowFields.flatMap((col, index) =>
                (['asc', 'desc'] as const).map((order) => (
                  <SelectItem key={`l:${index}:${order}`} id={`l:${index}:${order}`}>
                    {`${i18n.t(order === 'asc' ? 'sort-ascending' : 'sort-descending')} (${i18n.t('pivot-sort-by-label')}: ${headerName(col)})`}
                  </SelectItem>
                )),
              )}
            </Select>
          </>
        )}
        <Checkbox
          isSelected={grandTotals}
          onChange={setGrandTotals}
          data-testid="pivot-grand-totals"
        >
          {i18n.t('pivot-grand-totals')}
        </Checkbox>
      </div>
    </ConfirmDialog>
  );
}
