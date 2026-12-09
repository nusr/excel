import { useEffect, useState } from 'react';
import type { IController, PageSetup } from '../../types';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import { Select, SelectItem } from '../../component/Select';
import { TextField } from '../../component/TextField';
import i18n from '../../i18n';
import { intToColumnName, parseReference, XLSX_MAX_ROW_COUNT } from '../../util';

const PAPER_SIZES = [
  { id: 1, label: 'Letter' },
  { id: 3, label: 'Tabloid' },
  { id: 5, label: 'Legal' },
  { id: 8, label: 'A3' },
  { id: 9, label: 'A4' },
  { id: 11, label: 'A5' },
];
const PAPER_DIMENSIONS: Record<number, readonly [number, number]> = {
  1: [8.5, 11],
  3: [11, 17],
  5: [8.5, 14],
  8: [11.69, 16.54],
  9: [8.27, 11.69],
  11: [5.83, 8.27],
};
const DEFAULT_MARGINS = {
  top: 0.5,
  bottom: 0.5,
  left: 0.5,
  right: 0.5,
  header: 0.3,
  footer: 0.3,
};
type MarginValues = Record<keyof typeof DEFAULT_MARGINS, string>;
const DEFAULT_MARGIN_VALUES: MarginValues = {
  top: String(DEFAULT_MARGINS.top),
  bottom: String(DEFAULT_MARGINS.bottom),
  left: String(DEFAULT_MARGINS.left),
  right: String(DEFAULT_MARGINS.right),
  header: String(DEFAULT_MARGINS.header),
  footer: String(DEFAULT_MARGINS.footer),
};

type Props = {
  controller: IController;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

function formatPrintArea(pageSetup?: PageSetup): string {
  const range = pageSetup?.printArea;
  if (!range) return '';
  const first = `${intToColumnName(range.col)}${range.row + 1}`;
  const last = `${intToColumnName(range.col + range.colCount - 1)}${range.row + range.rowCount}`;
  return first === last ? first : `${first}:${last}`;
}

export function PageSetupDialog({ controller, isOpen, onOpenChange }: Props) {
  const [paperSize, setPaperSize] = useState('9');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [scale, setScale] = useState('100');
  const [fitToWidth, setFitToWidth] = useState('1');
  const [fitToHeight, setFitToHeight] = useState('0');
  const [margins, setMargins] = useState<MarginValues>(DEFAULT_MARGIN_VALUES);
  const [printArea, setPrintArea] = useState('');
  const [repeatRows, setRepeatRows] = useState('');
  const [header, setHeader] = useState('');
  const [footer, setFooter] = useState('');
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const setup = controller.getSheetInfo()?.pageSetup;
    setPaperSize(String(setup?.paperSize ?? 9));
    setOrientation(setup?.orientation ?? 'portrait');
    setScale(String(setup?.scale ?? 100));
    setFitToWidth(String(setup?.fitToWidth ?? 1));
    setFitToHeight(String(setup?.fitToHeight ?? 0));
    setMargins({
      top: String(setup?.margins?.top ?? DEFAULT_MARGINS.top),
      bottom: String(setup?.margins?.bottom ?? DEFAULT_MARGINS.bottom),
      left: String(setup?.margins?.left ?? DEFAULT_MARGINS.left),
      right: String(setup?.margins?.right ?? DEFAULT_MARGINS.right),
      header: String(setup?.margins?.header ?? DEFAULT_MARGINS.header),
      footer: String(setup?.margins?.footer ?? DEFAULT_MARGINS.footer),
    });
    setPrintArea(formatPrintArea(setup));
    setRepeatRows(
      setup?.repeatRows ? `${setup.repeatRows.start + 1}:${setup.repeatRows.end + 1}` : '',
    );
    setHeader(setup?.headerFooter?.oddHeader ?? '');
    setFooter(setup?.headerFooter?.oddFooter ?? '');
    setInvalid(false);
  }, [controller, isOpen]);

  const confirm = () => {
    const width = Number(fitToWidth);
    const height = Number(fitToHeight);
    const percent = Number(scale);
    const numericMargins = {
      top: Number(margins.top),
      bottom: Number(margins.bottom),
      left: Number(margins.left),
      right: Number(margins.right),
      header: Number(margins.header),
      footer: Number(margins.footer),
    };
    const [paperWidth, paperHeight] = PAPER_DIMENSIONS[Number(paperSize)] ?? [0, 0];
    const orientedWidth = orientation === 'landscape' ? paperHeight : paperWidth;
    const orientedHeight = orientation === 'landscape' ? paperWidth : paperHeight;
    if (
      !PAPER_SIZES.some((item) => item.id === Number(paperSize)) ||
      !['portrait', 'landscape'].includes(orientation) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 0 ||
      height < 0 ||
      width > 100 ||
      height > 100 ||
      !Number.isFinite(percent) ||
      percent < 10 ||
      percent > 400 ||
      Object.values(numericMargins).some(
        (value) => !Number.isFinite(value) || value < 0 || value > 5,
      ) ||
      numericMargins.left + numericMargins.right >= orientedWidth ||
      numericMargins.top + numericMargins.bottom >= orientedHeight
    ) {
      setInvalid(true);
      return false;
    }

    let area: PageSetup['printArea'];
    if (printArea.trim()) {
      const parsed = parseReference(printArea.trim());
      if (!parsed || parsed.sheetId || parsed.rowCount <= 0 || parsed.colCount <= 0) {
        setInvalid(true);
        return false;
      }
      area = { ...parsed.toIRange(), sheetId: controller.getCurrentSheetId() };
    }

    let rows: PageSetup['repeatRows'];
    if (repeatRows.trim()) {
      const match = /^(\d+)(?:\s*:\s*(\d+))?$/.exec(repeatRows.trim());
      const start = match ? Number(match[1]) : 0;
      const end = match ? Number(match[2] ?? match[1]) : 0;
      if (!match || start < 1 || end < start || end > XLSX_MAX_ROW_COUNT) {
        setInvalid(true);
        return false;
      }
      rows = { start: start - 1, end: end - 1 };
    }

    const previous = controller.getSheetInfo()?.pageSetup;
    const nextSetup: PageSetup = {
      ...previous,
      paperSize: Number(paperSize),
      orientation,
      scale: percent,
      fitToWidth: width,
      fitToHeight: height,
      margins: numericMargins,
    };
    const nextHeaderFooter = { ...previous?.headerFooter };
    if (header) nextHeaderFooter.oddHeader = header;
    else delete nextHeaderFooter.oddHeader;
    if (footer) nextHeaderFooter.oddFooter = footer;
    else delete nextHeaderFooter.oddFooter;
    if (Object.keys(nextHeaderFooter).length) nextSetup.headerFooter = nextHeaderFooter;
    else delete nextSetup.headerFooter;
    if (area) nextSetup.printArea = area;
    else delete nextSetup.printArea;
    if (rows) nextSetup.repeatRows = rows;
    else delete nextSetup.repeatRows;
    controller.updateSheetInfo({
      pageSetup: nextSetup,
    });
    setInvalid(false);
    return true;
  };

  return (
    <ConfirmDialog
      title={i18n.t('page-setup')}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      onOk={confirm}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, minWidth: 420 }}>
        <Select
          label={i18n.t('page-paper-size')}
          selectedKey={paperSize}
          onSelectionChange={(key) => key && setPaperSize(String(key))}
        >
          {PAPER_SIZES.map((item) => (
            <SelectItem key={item.id} id={String(item.id)}>
              {item.label}
            </SelectItem>
          ))}
        </Select>
        <Select
          label={i18n.t('page-orientation')}
          selectedKey={orientation}
          onSelectionChange={(key) => key && setOrientation(key as 'portrait' | 'landscape')}
        >
          <SelectItem id="portrait">{i18n.t('page-portrait')}</SelectItem>
          <SelectItem id="landscape">{i18n.t('page-landscape')}</SelectItem>
        </Select>
        <TextField
          label={i18n.t('page-scale')}
          value={scale}
          onChange={setScale}
          inputProps={{ type: 'number', min: 10, max: 400, step: 1 }}
        />
        <TextField
          label={i18n.t('page-fit-width')}
          value={fitToWidth}
          onChange={setFitToWidth}
          inputProps={{ type: 'number', min: 0, max: 100, step: 1 }}
        />
        <TextField
          label={i18n.t('page-fit-height')}
          value={fitToHeight}
          onChange={setFitToHeight}
          inputProps={{ type: 'number', min: 0, max: 100, step: 1 }}
        />
        <TextField label={i18n.t('page-print-area')} value={printArea} onChange={setPrintArea} />
        <TextField
          label={i18n.t('page-repeat-rows')}
          value={repeatRows}
          onChange={setRepeatRows}
          placeholder="1:3"
        />
        <TextField label={i18n.t('page-header')} value={header} onChange={setHeader} />
        <TextField label={i18n.t('page-footer')} value={footer} onChange={setFooter} />
        <div style={{ gridColumn: '1 / -1' }}>
          <div style={{ marginBottom: 8 }}>{i18n.t('page-margins')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {(['top', 'bottom', 'left', 'right'] as const).map((side) => (
              <TextField
                key={side}
                label={i18n.t(`page-margin-${side}`)}
                value={String(margins[side])}
                onChange={(value) => setMargins((current) => ({ ...current, [side]: value }))}
                inputProps={{ type: 'number', min: 0, max: 5, step: 0.1 }}
              />
            ))}
          </div>
        </div>
        {invalid && (
          <div role="alert" style={{ gridColumn: '1 / -1', color: 'var(--text-color-danger)' }}>
            {i18n.t('page-invalid')}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
