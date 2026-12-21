import { useState } from 'react';
import { v4 } from 'uuid';
import type { ConditionalFormatRule, IRange, ValidationOperator } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { Select, SelectItem } from '../../../component/Select';
import { TextField } from '../../../component/TextField';
import { Checkbox } from '../../../component/Checkbox';
import { Button } from '../../../component/Button';
import { ColorPicker } from '../../../component/ColorPicker';
import { useExcel } from '../../store';
import { convertToReference } from '../../../util';
import { VALIDATION_OPERATORS, operatorKey } from './ValidationDialog';
import styles from './index.module.css';

type Kind = ConditionalFormatRule['type'];
const KINDS: Kind[] = [
  'cellValue',
  'colorScale',
  'dataBar',
  'top10',
  'aboveAverage',
  'duplicateValues',
  'expression',
  'iconSet',
];
const ICON_SETS: Extract<ConditionalFormatRule, { type: 'iconSet' }>['iconSet'][] = [
  '3Arrows',
  '3TrafficLights1',
  '3Symbols',
  '4Arrows',
  '5Arrows',
];

interface Props {
  range: IRange;
  onClose: () => void;
}

function describe(rule: ConditionalFormatRule, sheetName: (id: string) => string) {
  const ref = convertToReference(rule.range, 'relative', sheetName);
  if (rule.type === 'cellValue') {
    return `${ref}: ${i18n.t(operatorKey(rule.operator))} ${rule.value1}${rule.value2 ? ` – ${rule.value2}` : ''}`;
  }
  return `${ref}: ${i18n.t(`conditional-${rule.type}`)}`;
}

/** Lists the sheet's rules and adds one for the selection. */
export function ConditionalFormatDialog({ range, onClose }: Props) {
  const { controller } = useExcel();
  const sheetId = controller.getCurrentSheetId();
  const [rules, setRules] = useState(() => controller.getConditionalFormats(sheetId));
  const [kind, setKind] = useState<Kind>('cellValue');
  const [operator, setOperator] = useState<ValidationOperator>('greaterThan');
  const [value1, setValue1] = useState('');
  const [value2, setValue2] = useState('');
  const [fillColor, setFillColor] = useState('#FFC7CE');
  const [fontColor, setFontColor] = useState('#9C0006');
  const [bold, setBold] = useState(false);
  const [minColor, setMinColor] = useState('#F8696B');
  const [maxColor, setMaxColor] = useState('#63BE7B');
  const [barColor, setBarColor] = useState('#638EC6');
  const [rank, setRank] = useState('10');
  const [percent, setPercent] = useState(false);
  const [bottom, setBottom] = useState(false);
  const [below, setBelow] = useState(false);
  const [equal, setEqual] = useState(false);
  const [stdDev, setStdDev] = useState('0');
  const [unique, setUnique] = useState(false);
  const [formula, setFormula] = useState('');
  const [iconSet, setIconSet] =
    useState<Extract<ConditionalFormatRule, { type: 'iconSet' }>['iconSet']>('3Arrows');
  const [reverseIcons, setReverseIcons] = useState(false);
  const [showValue, setShowValue] = useState(true);
  const sheetName = (id: string) => controller.getSheetInfo(id)?.name ?? '';
  const twoValues = operator === 'between' || operator === 'notBetween';
  return (
    <ConfirmDialog
      title={i18n.t('conditional-formatting')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        const base = { id: v4(), range: { ...range, sheetId } };
        let rule: ConditionalFormatRule | undefined;
        if (kind === 'cellValue') {
          if (!value1.trim()) return true;
          rule = {
            ...base,
            type: 'cellValue',
            operator,
            value1: value1.trim(),
            ...(twoValues ? { value2: value2.trim() } : {}),
            style: { fillColor, fontColor, ...(bold ? { isBold: true } : {}) },
          };
        } else if (kind === 'colorScale') {
          rule = { ...base, type: 'colorScale', minColor, maxColor };
        } else if (kind === 'dataBar') {
          rule = { ...base, type: 'dataBar', color: barColor };
        } else if (kind === 'top10') {
          const parsed = Number(rank);
          if (!Number.isInteger(parsed) || parsed < 1) return false;
          rule = {
            ...base,
            type: 'top10',
            rank: parsed,
            ...(percent ? { percent: true } : {}),
            ...(bottom ? { bottom: true } : {}),
            style: { fillColor, fontColor, ...(bold ? { isBold: true } : {}) },
          };
        } else if (kind === 'aboveAverage') {
          const parsed = Number(stdDev);
          if (!Number.isInteger(parsed) || parsed < 0 || parsed > 3) return false;
          rule = {
            ...base,
            type: 'aboveAverage',
            ...(below ? { below: true } : {}),
            ...(equal ? { equal: true } : {}),
            ...(parsed ? { stdDev: parsed } : {}),
            style: { fillColor, fontColor, ...(bold ? { isBold: true } : {}) },
          };
        } else if (kind === 'duplicateValues') {
          rule = {
            ...base,
            type: 'duplicateValues',
            ...(unique ? { unique: true } : {}),
            style: { fillColor, fontColor, ...(bold ? { isBold: true } : {}) },
          };
        } else if (kind === 'expression') {
          if (!formula.trim()) return false;
          rule = {
            ...base,
            type: 'expression',
            formula: formula.trim(),
            style: { fillColor, fontColor, ...(bold ? { isBold: true } : {}) },
          };
        } else {
          rule = {
            ...base,
            type: 'iconSet',
            iconSet,
            ...(reverseIcons ? { reverse: true } : {}),
            ...(showValue ? {} : { showValue: false }),
          };
        }
        controller.setConditionalFormat(rule);
        return true;
      }}
    >
      <div className={styles.form} data-testid="conditional-format-dialog">
        {rules.length > 0 && (
          <div className={styles.ruleList} data-testid="conditional-format-rules">
            {rules.map((rule) => (
              <div className={styles.ruleItem} key={rule.id}>
                <span>
                  {rule.type === 'cellValue' && (
                    <span className={styles.swatch} style={{ background: rule.style.fillColor }} />
                  )}
                  {describe(rule, sheetName)}
                </span>
                <Button
                  variant="quiet"
                  aria-label={i18n.t('delete')}
                  data-testid="conditional-format-delete"
                  onPress={() => {
                    controller.deleteConditionalFormat(rule.id);
                    setRules((list) => list.filter((item) => item.id !== rule.id));
                  }}
                >
                  {i18n.t('delete')}
                </Button>
              </div>
            ))}
          </div>
        )}
        <Select
          label={i18n.t('conditional-rule-type')}
          data-testid="conditional-format-kind"
          value={kind}
          onChange={(key) => setKind(key as Kind)}
        >
          {KINDS.map((item) => (
            <SelectItem key={item} id={item} aria-label={i18n.t(`conditional-${item}`)}>
              {i18n.t(`conditional-${item}`)}
            </SelectItem>
          ))}
        </Select>
        {kind === 'cellValue' && (
          <>
            <div className={styles.row}>
              <Select
                label={i18n.t('filter-operator')}
                data-testid="conditional-format-operator"
                value={operator}
                onChange={(key) => setOperator(key as ValidationOperator)}
                style={{ marginBottom: 8 }}
              >
                {VALIDATION_OPERATORS.map((item) => (
                  <SelectItem key={item} id={item} aria-label={i18n.t(operatorKey(item))}>
                    {i18n.t(operatorKey(item))}
                  </SelectItem>
                ))}
              </Select>
              <TextField
                label={twoValues ? i18n.t('validation-minimum') : i18n.t('filter-condition-value')}
                value={value1}
                onChange={setValue1}
                inputProps={{ 'data-testid': 'conditional-format-value1' }}
              />
              {twoValues && (
                <TextField
                  label={i18n.t('validation-maximum')}
                  value={value2}
                  onChange={setValue2}
                  inputProps={{ 'data-testid': 'conditional-format-value2' }}
                />
              )}
            </div>
            <div className={styles.row}>
              <ColorPicker
                label={i18n.t('filter-fill-color')}
                value={fillColor}
                onChange={(color) => setFillColor(color.toString('hex'))}
                data-testid="conditional-format-fill"
                addTriggerColor
              />
              <ColorPicker
                label={i18n.t('filter-font-color')}
                value={fontColor}
                onChange={(color) => setFontColor(color.toString('hex'))}
                data-testid="conditional-format-font"
                addTriggerColor
              />
              <Checkbox isSelected={bold} onChange={setBold}>
                B
              </Checkbox>
            </div>
          </>
        )}
        {kind === 'top10' && (
          <div className={styles.row}>
            <TextField
              label={i18n.t('conditional-rank')}
              value={rank}
              onChange={setRank}
              inputProps={{
                'data-testid': 'conditional-format-rank',
                inputMode: 'numeric',
              }}
            />
            <Checkbox isSelected={percent} onChange={setPercent}>
              {i18n.t('conditional-percent')}
            </Checkbox>
            <Checkbox isSelected={bottom} onChange={setBottom}>
              {i18n.t('conditional-bottom')}
            </Checkbox>
          </div>
        )}
        {kind === 'aboveAverage' && (
          <div className={styles.row}>
            <Checkbox isSelected={below} onChange={setBelow}>
              {i18n.t('conditional-below-average')}
            </Checkbox>
            <Checkbox isSelected={equal} onChange={setEqual}>
              {i18n.t('conditional-include-average')}
            </Checkbox>
            <TextField
              label={i18n.t('conditional-standard-deviations')}
              value={stdDev}
              onChange={setStdDev}
              inputProps={{
                'data-testid': 'conditional-format-stddev',
                inputMode: 'numeric',
              }}
            />
          </div>
        )}
        {kind === 'duplicateValues' && (
          <Checkbox
            isSelected={unique}
            onChange={setUnique}
            data-testid="conditional-format-unique"
          >
            {i18n.t('conditional-unique')}
          </Checkbox>
        )}
        {kind === 'expression' && (
          <TextField
            label={i18n.t('conditional-formula')}
            value={formula}
            onChange={setFormula}
            placeholder="=A1>10"
            inputProps={{ 'data-testid': 'conditional-format-formula' }}
          />
        )}
        {['top10', 'aboveAverage', 'duplicateValues', 'expression'].includes(kind) && (
          <div className={styles.row}>
            <ColorPicker
              label={i18n.t('filter-fill-color')}
              value={fillColor}
              onChange={(color) => setFillColor(color.toString('hex'))}
              addTriggerColor
            />
            <ColorPicker
              label={i18n.t('filter-font-color')}
              value={fontColor}
              onChange={(color) => setFontColor(color.toString('hex'))}
              addTriggerColor
            />
            <Checkbox isSelected={bold} onChange={setBold}>
              B
            </Checkbox>
          </div>
        )}
        {kind === 'iconSet' && (
          <>
            <Select
              label={i18n.t('conditional-icon-set')}
              data-testid="conditional-format-icon-set"
              value={iconSet}
              onChange={(key) =>
                setIconSet(key as Extract<ConditionalFormatRule, { type: 'iconSet' }>['iconSet'])
              }
            >
              {ICON_SETS.map((item) => (
                <SelectItem key={item} id={item}>
                  {item}
                </SelectItem>
              ))}
            </Select>
            <div className={styles.row}>
              <Checkbox isSelected={reverseIcons} onChange={setReverseIcons}>
                {i18n.t('conditional-reverse-icons')}
              </Checkbox>
              <Checkbox isSelected={showValue} onChange={setShowValue}>
                {i18n.t('conditional-show-value')}
              </Checkbox>
            </div>
          </>
        )}
        {kind === 'colorScale' && (
          <div className={styles.row}>
            <ColorPicker
              label={i18n.t('validation-minimum')}
              value={minColor}
              onChange={(color) => setMinColor(color.toString('hex'))}
              data-testid="conditional-format-min"
              addTriggerColor
            />
            <ColorPicker
              label={i18n.t('validation-maximum')}
              value={maxColor}
              onChange={(color) => setMaxColor(color.toString('hex'))}
              data-testid="conditional-format-max"
              addTriggerColor
            />
          </div>
        )}
        {kind === 'dataBar' && (
          <ColorPicker
            label={i18n.t('filter-fill-color')}
            value={barColor}
            onChange={(color) => setBarColor(color.toString('hex'))}
            data-testid="conditional-format-bar"
            addTriggerColor
          />
        )}
      </div>
    </ConfirmDialog>
  );
}
