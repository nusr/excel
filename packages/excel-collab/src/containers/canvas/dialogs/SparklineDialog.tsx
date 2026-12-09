import { useState } from 'react';
import type { IRange, Sparkline, SparklineType } from '../../../types';
import { parseReference, convertToReference } from '../../../util';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { Checkbox } from '../../../component/Checkbox';
import { useExcel, useEditorStores } from '../../store';
import styles from './index.module.css';

const TYPES: SparklineType[] = ['line', 'column', 'winLoss'];

export function SparklineDialog({
  target,
  initial,
  onClose,
}: {
  target: IRange;
  initial?: Sparkline;
  onClose: () => void;
}) {
  const { controller } = useExcel();
  const { toast } = useEditorStores();
  const [sourceText, setSourceText] = useState(() =>
    initial
      ? convertToReference(
          initial.source,
          'relative',
          (id) => controller.getSheetInfo(id)?.name ?? '',
        )
      : '',
  );
  const [type, setType] = useState<SparklineType>(initial?.type ?? 'line');
  const [markers, setMarkers] = useState(initial?.markers ?? false);
  const sheetNames = new Map(
    controller.getSheetList().map((sheet) => [sheet.name.toLowerCase(), sheet.sheetId]),
  );

  return (
    <ConfirmDialog
      title={i18n.t(initial ? 'sparkline-edit' : 'sparkline-insert')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        const parsed = parseReference(
          sourceText.trim(),
          (name) => sheetNames.get(name.toLowerCase()) ?? '',
        );
        const source = parsed && {
          ...parsed,
          sheetId: parsed.sheetId || target.sheetId || controller.getCurrentSheetId(),
        };
        if (
          !source ||
          source.rowCount < 1 ||
          source.colCount < 1 ||
          !controller.model.validateRange(source)
        ) {
          toast.add({ title: i18n.t('sparkline-invalid-source') });
          return false;
        }
        controller.updateCellMeta(
          {
            sparkline: {
              source,
              type,
              color: initial?.color ?? '#4472C4',
              ...(type === 'line' && markers ? { markers: true } : {}),
            },
          },
          target,
        );
        return true;
      }}
    >
      <div className={styles.form} data-testid="sparkline-dialog">
        <TextField
          label={i18n.t('sparkline-source')}
          value={sourceText}
          onChange={setSourceText}
          placeholder="A1:A5"
          autoFocus
          inputProps={{ 'data-testid': 'sparkline-source' }}
        />
        <Select
          label={i18n.t('sparkline-type')}
          data-testid="sparkline-type"
          selectedKey={type}
          onSelectionChange={(key) => setType(key as SparklineType)}
        >
          {TYPES.map((item) => (
            <SelectItem key={item} id={item} aria-label={i18n.t(`sparkline-${item}`)}>
              {i18n.t(`sparkline-${item}`)}
            </SelectItem>
          ))}
        </Select>
        {type === 'line' && (
          <Checkbox isSelected={markers} onChange={setMarkers} data-testid="sparkline-markers">
            {i18n.t('sparkline-markers')}
          </Checkbox>
        )}
      </div>
    </ConfirmDialog>
  );
}
