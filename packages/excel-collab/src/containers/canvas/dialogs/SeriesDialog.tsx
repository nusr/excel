import { useState } from 'react';
import type { IRange, SeriesDateUnit, SeriesDirection, SeriesType } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { Checkbox } from '../../../component/Checkbox';
import { useExcel, useEditorStores } from '../../store';
import styles from './index.module.css';

const DIRECTIONS: SeriesDirection[] = ['rows', 'columns'];
const TYPES: SeriesType[] = ['linear', 'growth', 'date'];
const UNITS: SeriesDateUnit[] = ['day', 'weekday', 'month', 'year'];

/** Excel's Fill → Series: fills the selection from its first row / column. */
export function SeriesDialog({ range, onClose }: { range: IRange; onClose: () => void }) {
  const { controller } = useExcel();
  const { toast } = useEditorStores();
  const [direction, setDirection] = useState<SeriesDirection>(
    range.rowCount > 1 && range.colCount === 1 ? 'columns' : 'rows',
  );
  const [type, setType] = useState<SeriesType>('linear');
  const [unit, setUnit] = useState<SeriesDateUnit>('day');
  const [step, setStep] = useState('1');
  const [stop, setStop] = useState('');
  const [trend, setTrend] = useState(false);
  const trendActive = trend && type !== 'date';
  return (
    <ConfirmDialog
      title={i18n.t('series')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        const stepValue = trendActive ? 1 : Number(step);
        const stopValue = trendActive || stop.trim() === '' ? undefined : Number(stop);
        if (
          !Number.isFinite(stepValue) ||
          (stopValue !== undefined && !Number.isFinite(stopValue))
        ) {
          toast.add({ title: i18n.t('series-invalid-number') });
          return false;
        }
        controller.fillSeries(range, direction, {
          type,
          step: stepValue,
          stop: stopValue,
          dateUnit: unit,
          trend: trendActive,
        });
        return true;
      }}
    >
      <div className={styles.form} data-testid="series-dialog">
        <div className={styles.row}>
          <Select
            label={i18n.t('series-in')}
            data-testid="series-direction"
            selectedKey={direction}
            onSelectionChange={(key) => setDirection(key as SeriesDirection)}
          >
            {DIRECTIONS.map((item) => (
              <SelectItem key={item} id={item} aria-label={i18n.t(`series-${item}`)}>
                {i18n.t(`series-${item}`)}
              </SelectItem>
            ))}
          </Select>
          <Select
            label={i18n.t('series-type')}
            data-testid="series-type"
            selectedKey={type}
            onSelectionChange={(key) => setType(key as SeriesType)}
          >
            {TYPES.map((item) => (
              <SelectItem key={item} id={item} aria-label={i18n.t(`series-${item}`)}>
                {i18n.t(`series-${item}`)}
              </SelectItem>
            ))}
          </Select>
        </div>
        {type === 'date' && (
          <Select
            label={i18n.t('series-date-unit')}
            data-testid="series-date-unit"
            selectedKey={unit}
            onSelectionChange={(key) => setUnit(key as SeriesDateUnit)}
          >
            {UNITS.map((item) => (
              <SelectItem key={item} id={item} aria-label={i18n.t(`series-${item}`)}>
                {i18n.t(`series-${item}`)}
              </SelectItem>
            ))}
          </Select>
        )}
        {type !== 'date' && (
          <Checkbox isSelected={trend} onChange={setTrend} data-testid="series-trend">
            {i18n.t('series-trend')}
          </Checkbox>
        )}
        <div className={styles.row}>
          <TextField
            label={i18n.t('series-step')}
            value={step}
            onChange={setStep}
            isDisabled={trendActive}
            inputProps={{ 'data-testid': 'series-step', inputMode: 'decimal' }}
          />
          <TextField
            label={i18n.t('series-stop')}
            value={stop}
            onChange={setStop}
            isDisabled={trendActive}
            inputProps={{ 'data-testid': 'series-stop', inputMode: 'decimal' }}
          />
        </div>
      </div>
    </ConfirmDialog>
  );
}
