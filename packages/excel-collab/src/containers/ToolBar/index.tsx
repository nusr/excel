import React, { Fragment, useMemo, memo, useCallback, useState, Key } from 'react';
import {
  FONT_SIZE_LIST,
  QUERY_ALL_LOCAL_FONT,
  LOCAL_FONT_KEY,
  splitCell,
  ZOOM_LEVELS,
  WORKBOOK_THEMES,
  DEFAULT_NAMED_STYLES,
} from '../../util';
import {
  EUnderLine,
  OptionItem,
  EHorizontalAlign,
  EVerticalAlign,
  type IRange,
  MetaDialog,
} from '../../types';
import styles from './index.module.css';
import {
  useStyleStore,
  useCoreStore,
  useActiveCell,
  useExcel,
  useEditorStores,
} from '../../containers/store';
import { useEditorRoot } from '../hooks';
import {
  InsertFloatingPicture,
  InsertChart,
  InsertShape,
  InsertTextBox,
} from '../FloatElement/Toolbar';
import i18n from '../../i18n';
import { BorderToolBar } from './Border';
import { isSupportFontFamily } from '../canvas/isSupportFontFamily';
import {
  getNumberFormatOptionList,
  getUnderlineOptionList,
  getMergeOptionList,
  getTextRotationOptionList,
} from './constant';
import { Select, SelectItem } from '../../component/Select';
import { ColorPicker, type ColorPickerProps } from '../../component/ColorPicker';
import { ToggleButton } from '../../component/ToggleButton';
import { Button } from '../../component/Button';
import { Menu, MenuItem, MenuTrigger } from '../../component/Menu';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import { TextField } from '../../component/TextField';
import { ValidationDialog } from '../canvas/dialogs/ValidationDialog';
import { SortDialog } from '../canvas/dialogs/SortDialog';
import { PasteSpecialDialog } from '../canvas/dialogs/PasteSpecialDialog';
import { SeriesDialog } from '../canvas/dialogs/SeriesDialog';
import { RemoveDuplicatesDialog } from '../canvas/dialogs/RemoveDuplicatesDialog';
import { ConditionalFormatDialog } from '../canvas/dialogs/ConditionalFormatDialog';
import { CommentDialog } from '../canvas/dialogs/CommentDialog';
import { TextToColumnsDialog } from '../canvas/dialogs/TextToColumnsDialog';
import { SparklineDialog } from '../canvas/dialogs/SparklineDialog';
import { PivotTableDialog } from '../canvas/dialogs/PivotTableDialog';
import { openHyperlink } from '../canvas/event/hyperlink';
import {
  ArrowUpToLine,
  Baseline,
  ChevronDown,
  PaintBucket,
  Paintbrush,
  Search,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  IndentIncrease,
  IndentDecrease,
  ArrowDownToLine,
  ChevronsDownUp,
  MoreHorizontal,
} from 'lucide-react';

type ToolbarClickHandler = NonNullable<React.ComponentProps<typeof ToggleButton>['onClick']>;

/** A ribbon group: items on top with the group label underneath, like Excel for the web. */
function ToolbarGroup(props: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles['toolbar-group']}>
      <div className={styles['toolbar-group-items']}>{props.children}</div>
      <div className={styles['toolbar-group-label']}>{props.label}</div>
    </div>
  );
}

export const ToolbarContainer: React.FunctionComponent<React.PropsWithChildren> = memo(
  ({ children }) => {
    const { controller } = useExcel();
    const { toast: queue } = useEditorStores();
    const rootRef = useEditorRoot<HTMLDivElement>();
    const ribbonTab = useCoreStore((s) => s.ribbonTab);
    const isFilter = useCoreStore((s) => s.isFilter);
    const formatPainterStyle = useCoreStore((s) => s.formatPainterStyle);
    const setFormatPainterStyle = useCoreStore((s) => s.setFormatPainterStyle);
    const findReplace = useCoreStore((s) => s.findReplace);
    const setFindReplace = useCoreStore((s) => s.setFindReplace);
    const zoom = useCoreStore((s) => s.zoom);
    const fontFamilies = useCoreStore((s) => s.fontFamilies);
    const setFontFamilies = useCoreStore((s) => s.setFontFamilies);
    const cellStyle = useStyleStore();
    const row = useActiveCell((s) => s.row);
    const col = useActiveCell((s) => s.col);
    const rowCount = useActiveCell((s) => s.rowCount);
    const colCount = useActiveCell((s) => s.colCount);
    const activeCellValue = useActiveCell((s) => s.cell);
    const currentSheetId = useCoreStore((s) => s.currentSheetId);
    const tables = useCoreStore((s) => s.tables);
    const sheetList = useCoreStore((s) => s.sheetList);
    const currentSheet = sheetList.find((sheet) => sheet.sheetId === currentSheetId);
    const isFrozen = Boolean(currentSheet?.freezeRow || currentSheet?.freezeCol);
    const isSplit = Boolean(currentSheet?.splitRow || currentSheet?.splitCol);
    const customNamedStyles = useCoreStore((s) => s.namedStyles);
    const namedStyles = useMemo(() => {
      const styles = new Map(
        DEFAULT_NAMED_STYLES.map((style) => [style.name.toLowerCase(), style]),
      );
      for (const style of customNamedStyles) {
        styles.set(style.name.toLowerCase(), style);
      }
      return Array.from(styles.values());
    }, [customNamedStyles]);
    const activeRange: IRange = {
      sheetId: currentSheetId,
      row,
      col,
      rowCount,
      colCount,
    };
    const activeCell: IRange = {
      ...activeRange,
      rowCount: 1,
      colCount: 1,
    };
    const activeHyperlink = activeCellValue?.hyperlink;
    const activeTable = tables.find(
      (table) =>
        table.range.sheetId === activeCell.sheetId &&
        activeCell.row >= table.range.row &&
        activeCell.row < table.range.row + table.range.rowCount &&
        activeCell.col >= table.range.col &&
        activeCell.col < table.range.col + table.range.colCount,
    );
    const [cellActionDialog, setCellActionDialog] = useState<MetaDialog | null>(null);
    const [hyperlink, setHyperlink] = useState('');

    const openCellActionDialog = (type: Exclude<typeof cellActionDialog, null>) => {
      if (type === 'hyperlink') {
        setHyperlink(activeCellValue?.hyperlink ?? '');
      }
      setCellActionDialog(type);
    };
    const closeCellActionDialog = () => setCellActionDialog(null);
    const hyperlinkTitle = i18n.t(activeCellValue?.hyperlink ? 'edit-link' : 'insert-link');
    const commentTitle = i18n.t(activeCellValue?.comment ? 'edit-comment' : 'insert-comment');
    const validationTitle = i18n.t('data-validation');

    const fontFamilyList = useCoreStore((s) => s.fontFamilies);
    // Labels are translated, so the lists are built when the toolbar mounts for a language.
    const [numberFormatOptionList] = useState(getNumberFormatOptionList);
    const [underlineOptionList] = useState(getUnderlineOptionList);
    const [mergeOptionList] = useState(getMergeOptionList);
    const [textRotationOptionList] = useState(getTextRotationOptionList);

    const [numberFormatLabel, numberFormatValue] = useMemo(() => {
      let item: OptionItem = numberFormatOptionList[0];
      if (cellStyle.numberFormat) {
        const t = numberFormatOptionList.find((v) => v.value === cellStyle.numberFormat);
        if (t) {
          item = t;
        } else {
          item = numberFormatOptionList[numberFormatOptionList.length - 1];
        }
      }
      return [item.label, String(item.value)];
    }, [cellStyle.numberFormat, numberFormatOptionList]);

    const handleFontFamilyChange = useCallback(
      (value: Key | null) => {
        if (!value) {
          return;
        }
        if (
          String(value) === QUERY_ALL_LOCAL_FONT &&
          typeof window.queryLocalFonts === 'function'
        ) {
          window.queryLocalFonts().then((list) => {
            let fontList = list.map((v) => v.fullName);
            fontList = Array.from(new Set(fontList)).filter((v) => isSupportFontFamily(v));
            fontList.sort((a, b) => a.localeCompare(b));
            const l = fontList.map((v) => ({
              label: v,
              value: v,
              disabled: false,
            }));
            if (fontList.length > 0) {
              setFontFamilies(l);
              localStorage.setItem(LOCAL_FONT_KEY, JSON.stringify(fontList));
            } else {
              setFontFamilies(fontFamilies.filter((v) => v.value !== QUERY_ALL_LOCAL_FONT));
            }
          });
        } else {
          controller.updateCellStyle(
            { fontFamily: String(value) },
            controller.getActiveRange().range,
          );
        }
      },
      [setFontFamilies, controller, fontFamilies],
    );
    const copy = useCallback<ToolbarClickHandler>(
      (event) => {
        controller.copy();
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
      },
      [controller],
    );
    const cut = useCallback<ToolbarClickHandler>(
      (event) => {
        controller.cut();
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
      },
      [controller],
    );
    const paste = useCallback<ToolbarClickHandler>(
      (event) => {
        controller.paste();
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
      },
      [controller],
    );
    const setFontSize = useCallback(
      (value: Key | null) => {
        controller.updateCellStyle({ fontSize: Number(value) }, controller.getActiveRange().range);
      },
      [controller],
    );
    const toggleBold = useCallback(() => {
      controller.updateCellStyle({ isBold: !cellStyle.isBold }, controller.getActiveRange().range);
    }, [cellStyle.isBold, controller]);
    const toggleItalic = useCallback(() => {
      controller.updateCellStyle(
        { isItalic: !cellStyle.isItalic },
        controller.getActiveRange().range,
      );
    }, [cellStyle.isItalic, controller]);
    const toggleStrike = useCallback(() => {
      controller.updateCellStyle(
        { isStrike: !cellStyle.isStrike },
        controller.getActiveRange().range,
      );
    }, [cellStyle.isStrike, controller]);
    const setUnderline = useCallback(
      (value: Key | null) => {
        const t = Number(value);
        let underline = EUnderLine.NONE;
        if (t === EUnderLine.SINGLE) {
          underline = EUnderLine.SINGLE;
        } else if (t === EUnderLine.DOUBLE) {
          underline = EUnderLine.DOUBLE;
        }
        controller.updateCellStyle({ underline }, controller.getActiveRange().range);
      },
      [controller],
    );
    const setFillColor: ColorPickerProps['onChange'] = useCallback(
      (value) => {
        controller.updateCellStyle(
          { fillColor: value.toString('hex') },
          controller.getActiveRange().range,
        );
      },
      [controller],
    );
    const setFontColor: ColorPickerProps['onChange'] = useCallback(
      (value) => {
        controller.updateCellStyle(
          { fontColor: value.toString('hex') },
          controller.getActiveRange().range,
        );
      },
      [controller],
    );
    const toggleWrapText = useCallback(() => {
      controller.updateCellStyle(
        { isWrapText: !cellStyle.isWrapText },
        controller.getActiveRange().range,
      );
    }, [cellStyle.isWrapText, controller]);
    const toggleMergeCell = useCallback(() => {
      const { range, isMerged } = controller.getActiveRange();
      if (isMerged) {
        controller.deleteMergeCell(range);
      } else {
        controller.addMergeCell(range);
      }
    }, [controller]);
    const handleMergeCell = useCallback(
      (value: string) => {
        if (!value) {
          return;
        }
        const { range, isMerged } = controller.getActiveRange();
        if (isMerged) {
          controller.deleteMergeCell(range);
        } else {
          controller.addMergeCell(range, Number(value));
        }
      },
      [controller],
    );
    const handleNumberFormat = useCallback(
      (value: string) => {
        if (!value) {
          return;
        }
        controller.updateCellStyle({ numberFormat: value }, controller.getActiveRange().range);
      },
      [controller],
    );
    const horizontalLeft = useCallback(() => {
      controller.updateCellStyle(
        { horizontalAlign: EHorizontalAlign.LEFT },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const horizontalCenter = useCallback(() => {
      controller.updateCellStyle(
        { horizontalAlign: EHorizontalAlign.CENTER },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const horizontalRight = useCallback(() => {
      controller.updateCellStyle(
        { horizontalAlign: EHorizontalAlign.RIGHT },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const setHorizontalAlign = useCallback(
      (horizontalAlign: EHorizontalAlign) => {
        controller.updateCellStyle({ horizontalAlign }, controller.getActiveRange().range);
      },
      [controller],
    );
    const changeIndent = useCallback(
      (delta: number) => {
        const indent = Math.max(0, (cellStyle.indent || 0) + delta);
        controller.updateCellStyle({ indent }, controller.getActiveRange().range);
      },
      [cellStyle.indent, controller],
    );
    const setTextRotation = useCallback(
      (value: Key | null) => {
        if (value === null) return;
        controller.updateCellStyle(
          { textRotation: Number(value) },
          controller.getActiveRange().range,
        );
      },
      [controller],
    );
    const toggleFormatPainter = useCallback(() => {
      if (formatPainterStyle) {
        setFormatPainterStyle(undefined);
        return;
      }
      setFormatPainterStyle(splitCell(controller.getCell(controller.getActiveRange().range)).style);
    }, [controller, formatPainterStyle, setFormatPainterStyle]);

    const verticalTop = useCallback(() => {
      controller.updateCellStyle(
        { verticalAlign: EVerticalAlign.TOP },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const verticalMiddle = useCallback(() => {
      controller.updateCellStyle(
        { verticalAlign: EVerticalAlign.MIDDLE },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const verticalBottom = useCallback(() => {
      controller.updateCellStyle(
        { verticalAlign: EVerticalAlign.BOTTOM },
        controller.getActiveRange().range,
      );
    }, [controller]);
    const handleFilter = useCallback(() => {
      const filter = controller.getFilter();
      if (filter) {
        controller.deleteFilter();
      } else {
        controller.addFilter(controller.getActiveRange().range);
      }
    }, [controller]);
    return (
      <div className={styles['toolbar-wrapper']} data-testid="toolbar" ref={rootRef}>
        {ribbonTab === 'home' && (
          <Fragment>
            <ToolbarGroup label={i18n.t('ribbon-group-clipboard')}>
              <div className={styles['select-list']}>
                <Button
                  onClick={paste}
                  data-testid="toolbar-paste"
                  aria-label="Paste"
                  splitButton="main"
                >
                  {i18n.t('paste')}
                </Button>
                <MenuTrigger>
                  <Button
                    data-testid="toolbar-paste-select-trigger"
                    aria-label="Paste options"
                    splitButton="options"
                  >
                    <ChevronDown />
                  </Button>
                  <Menu data-testid="toolbar-paste-select-popup" aria-label="Paste options">
                    <MenuItem
                      id="paste-values"
                      key="paste-values"
                      textValue={i18n.t('paste-values')}
                      onPress={() => {
                        controller.pasteSpecial('values');
                      }}
                    >
                      {i18n.t('paste-values')}
                    </MenuItem>
                    <MenuItem
                      id="paste-formats"
                      key="paste-formats"
                      textValue={i18n.t('paste-formats')}
                      onPress={() => {
                        controller.pasteSpecial('formats');
                      }}
                    >
                      {i18n.t('paste-formats')}
                    </MenuItem>
                    <MenuItem
                      id="paste-special"
                      key="paste-special"
                      textValue={i18n.t('paste-special')}
                      onPress={() => {
                        openCellActionDialog('pasteSpecial');
                      }}
                    >
                      {i18n.t('paste-special')}
                    </MenuItem>
                  </Menu>
                </MenuTrigger>
              </div>
              <Button onClick={cut} data-testid="toolbar-cut" aria-label="Cut">
                {i18n.t('cut')}
              </Button>
              <Button onClick={copy} data-testid="toolbar-copy" aria-label="Copy">
                {i18n.t('copy')}
              </Button>
              <ToggleButton
                isSelected={Boolean(formatPainterStyle)}
                onClick={toggleFormatPainter}
                data-testid="toolbar-format-painter"
                aria-label={i18n.t('format-painter')}
              >
                <Paintbrush />
              </ToggleButton>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-font')}>
              <Select
                aria-label="Select font family"
                data-testid="toolbar-font-family"
                value={cellStyle.fontFamily}
                onChange={handleFontFamilyChange}
              >
                {fontFamilyList.map((item) => (
                  <SelectItem
                    key={item.value}
                    id={item.value}
                    aria-label={item.label}
                    style={{ fontFamily: String(item.value) }}
                    isDisabled={item.disabled}
                  >
                    {item.label}
                  </SelectItem>
                ))}
              </Select>
              <Select
                aria-label="Select font size"
                data-testid="toolbar-font-size"
                value={cellStyle.fontSize}
                onChange={setFontSize}
                style={{ width: 100 }}
              >
                {FONT_SIZE_LIST.map((item) => (
                  <SelectItem key={item} id={item} aria-label={String(item)}>
                    {item}
                  </SelectItem>
                ))}
              </Select>
              <ToggleButton
                isSelected={cellStyle.isBold}
                onClick={toggleBold}
                data-testid="toolbar-bold"
                aria-label="Bold"
              >
                <span className={styles.bold}>B</span>
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.isItalic}
                onClick={toggleItalic}
                data-testid="toolbar-italic"
                aria-label="Italic"
              >
                <span className={styles.italic}>I</span>
              </ToggleButton>
              <Select
                aria-label="Select underline"
                data-testid="toolbar-underline"
                value={cellStyle.underline}
                onChange={setUnderline}
              >
                {underlineOptionList.map((item) => (
                  <SelectItem key={item.value} id={item.value} aria-label={item.label}>
                    {item.label}
                  </SelectItem>
                ))}
              </Select>
              <ToggleButton
                isSelected={cellStyle.isStrike}
                onClick={toggleStrike}
                data-testid="toolbar-strike"
                aria-label="Strike"
              >
                <span className={styles.strike}>A</span>
              </ToggleButton>
              <BorderToolBar />
              <ColorPicker
                key="fill-color"
                value={cellStyle.fillColor}
                onChange={setFillColor}
                data-testid="toolbar-fill-color"
                label={<PaintBucket />}
                addTriggerColor={true}
              />
              <ColorPicker
                key="font-color"
                value={cellStyle.fontColor}
                onChange={setFontColor}
                defaultValue="#000000"
                onReset={() =>
                  controller.updateCellStyle({ fontColor: '' }, controller.getActiveRange().range)
                }
                data-testid="toolbar-font-color"
                label={<Baseline />}
                addTriggerColor={true}
              />
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-alignment')}>
              <ToggleButton
                isSelected={cellStyle.verticalAlign === EVerticalAlign.TOP}
                onClick={verticalTop}
                data-testid="toolbar-vertical-top"
                aria-label="Top Align"
              >
                <ArrowUpToLine />
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.verticalAlign === EVerticalAlign.MIDDLE}
                onClick={verticalMiddle}
                data-testid="toolbar-vertical-middle"
                aria-label="Middle Align"
              >
                <ChevronsDownUp />
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.verticalAlign === EVerticalAlign.BOTTOM}
                onClick={verticalBottom}
                data-testid="toolbar-vertical-bottom"
                aria-label="Bottom Align"
              >
                <ArrowDownToLine />
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.horizontalAlign === EHorizontalAlign.LEFT}
                onClick={horizontalLeft}
                data-testid="toolbar-horizontal-left"
                aria-label="Align Text Left"
              >
                <TextAlignStart />
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.horizontalAlign === EHorizontalAlign.CENTER}
                onClick={horizontalCenter}
                data-testid="toolbar-horizontal-center"
                aria-label="Align Text Center"
              >
                <TextAlignCenter />
              </ToggleButton>
              <ToggleButton
                isSelected={cellStyle.horizontalAlign === EHorizontalAlign.RIGHT}
                onClick={horizontalRight}
                data-testid="toolbar-horizontal-right"
                aria-label="Align Text Right"
              >
                <TextAlignEnd />
              </ToggleButton>
              <MenuTrigger>
                <Button data-testid="toolbar-more-alignment-trigger" aria-label="More alignment">
                  <MoreHorizontal />
                </Button>
                <Menu
                  data-testid="toolbar-more-alignment-popup"
                  aria-label="More alignment"
                  selectionMode="single"
                  selectedKeys={[String(cellStyle.horizontalAlign)]}
                  onSelectionChange={(selection) => {
                    const selectedKey =
                      typeof selection === 'string' ? selection : Array.from(selection)[0];
                    if (selectedKey != null) {
                      setHorizontalAlign(Number(selectedKey) as EHorizontalAlign);
                    }
                  }}
                >
                  <MenuItem
                    id={String(EHorizontalAlign.JUSTIFY)}
                    data-testid="toolbar-horizontal-justify"
                    textValue={i18n.t('align-justify')}
                  >
                    {i18n.t('align-justify')}
                  </MenuItem>
                  <MenuItem
                    id={String(EHorizontalAlign.DISTRIBUTED)}
                    data-testid="toolbar-horizontal-distributed"
                    textValue={i18n.t('align-distributed')}
                  >
                    {i18n.t('align-distributed')}
                  </MenuItem>
                  <MenuItem
                    id={String(EHorizontalAlign.FILL)}
                    data-testid="toolbar-horizontal-fill"
                    textValue={i18n.t('align-fill')}
                  >
                    {i18n.t('align-fill')}
                  </MenuItem>
                  <MenuItem
                    id={String(EHorizontalAlign.CENTER_CONTINUOUS)}
                    data-testid="toolbar-horizontal-center-continuous"
                    textValue={i18n.t('align-center-continuous')}
                  >
                    {i18n.t('align-center-continuous')}
                  </MenuItem>
                </Menu>
              </MenuTrigger>
              <Select
                aria-label={i18n.t('text-rotation')}
                data-testid="toolbar-text-rotation"
                value={cellStyle.textRotation}
                onChange={setTextRotation}
              >
                {textRotationOptionList.map((item) => (
                  <SelectItem key={item.value} id={item.value} aria-label={item.label}>
                    {item.label}
                  </SelectItem>
                ))}
              </Select>
              <ToggleButton
                isSelected={cellStyle.isWrapText}
                onClick={toggleWrapText}
                data-testid="toolbar-wrap-text"
                className={styles['wrap-text']}
                aria-label="Wrap Text"
              >
                {i18n.t('wrap-text')}
              </ToggleButton>
              <ToggleButton
                onClick={() => changeIndent(-1)}
                isDisabled={!cellStyle.indent}
                data-testid="toolbar-decrease-indent"
                aria-label={i18n.t('decrease-indent')}
              >
                <IndentDecrease />
              </ToggleButton>
              <ToggleButton
                onClick={() => changeIndent(1)}
                data-testid="toolbar-increase-indent"
                aria-label={i18n.t('increase-indent')}
              >
                <IndentIncrease />
              </ToggleButton>
              <div className={styles['select-list']}>
                <ToggleButton
                  isSelected={cellStyle.isMergeCell}
                  onClick={toggleMergeCell}
                  data-testid="toolbar-merge-cell"
                  className={styles['merge-cell-button']}
                  aria-label="Merge And Center"
                  splitButton="main"
                >
                  {i18n.t('merge-and-center')}
                </ToggleButton>
                <MenuTrigger>
                  <Button
                    data-testid="toolbar-merge-cell-select-trigger"
                    aria-label="Merge cell options"
                    splitButton="options"
                  >
                    <ChevronDown />
                  </Button>
                  <Menu
                    data-testid="toolbar-merge-cell-select-popup"
                    selectionMode="single"
                    selectedKeys={[String(cellStyle.mergeType)]}
                    onSelectionChange={(selection) => {
                      const selectedKey =
                        typeof selection === 'string' ? selection : Array.from(selection)[0];
                      if (selectedKey != null) handleMergeCell(String(selectedKey));
                    }}
                    aria-label="Merge cell options"
                  >
                    {mergeOptionList.map((item) => (
                      <MenuItem
                        id={String(item.value)}
                        key={item.value}
                        textValue={item.label}
                        isDisabled={item.disabled}
                      >
                        {item.label}
                      </MenuItem>
                    ))}
                  </Menu>
                </MenuTrigger>
              </div>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-number')}>
              <div className={styles['select-list']}>
                <Button
                  aria-label="Number Format"
                  data-testid="toolbar-number-format-value"
                  splitButton="main"
                >
                  {numberFormatLabel}
                </Button>
                <MenuTrigger>
                  <Button
                    data-testid="toolbar-number-format-trigger"
                    aria-label="Number format options"
                    splitButton="options"
                  >
                    <ChevronDown />
                  </Button>
                  <Menu
                    data-testid="toolbar-number-format-popup"
                    selectionMode="single"
                    selectedKeys={[numberFormatValue]}
                    onSelectionChange={(selection) => {
                      const selectedKey =
                        typeof selection === 'string' ? selection : Array.from(selection)[0];
                      if (selectedKey != null) handleNumberFormat(String(selectedKey));
                    }}
                    aria-label="Number format options"
                  >
                    {numberFormatOptionList.map((item) => (
                      <MenuItem id={String(item.value)} key={item.value} textValue={item.label}>
                        {item.label}
                      </MenuItem>
                    ))}
                  </Menu>
                </MenuTrigger>
              </div>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-styles')}>
              <Button
                data-testid="toolbar-conditional-format"
                aria-label={i18n.t('conditional-formatting')}
                onPress={() => openCellActionDialog('conditionalFormat')}
              >
                {i18n.t('conditional-formatting')}
              </Button>
              <MenuTrigger>
                <Button
                  data-testid="toolbar-cell-styles-trigger"
                  aria-label={i18n.t('cell-styles')}
                >
                  {i18n.t('cell-styles')} <ChevronDown />
                </Button>
                <Menu
                  data-testid="toolbar-cell-styles-popup"
                  aria-label={i18n.t('cell-styles')}
                  onAction={(key) => {
                    controller.applyNamedStyle(String(key), controller.getActiveRange().range);
                  }}
                >
                  {namedStyles.map((style) => (
                    <MenuItem id={style.name} key={style.name} textValue={style.name}>
                      {style.name}
                    </MenuItem>
                  ))}
                </Menu>
              </MenuTrigger>
              <MenuTrigger>
                <Button
                  data-testid="toolbar-workbook-theme-trigger"
                  aria-label={i18n.t('workbook-theme')}
                >
                  {i18n.t('workbook-theme')} <ChevronDown />
                </Button>
                <Menu
                  data-testid="toolbar-workbook-theme-popup"
                  aria-label={i18n.t('workbook-theme')}
                  onAction={(key) => {
                    const theme = WORKBOOK_THEMES.find((item) => item.name === String(key));
                    if (theme) controller.setWorkbookTheme(theme);
                  }}
                >
                  {WORKBOOK_THEMES.map((theme) => (
                    <MenuItem id={theme.name} key={theme.name} textValue={theme.name}>
                      {theme.name}
                    </MenuItem>
                  ))}
                </Menu>
              </MenuTrigger>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-cells')}>
              <MenuTrigger>
                <Button data-testid="toolbar-insert-cells-trigger" aria-label={i18n.t('insert')}>
                  {i18n.t('insert')} <ChevronDown />
                </Button>
                <Menu data-testid="toolbar-insert-cells-popup" aria-label={i18n.t('insert')}>
                  <MenuItem
                    data-testid="toolbar-insert-row-above"
                    textValue={i18n.t('insert-row-above')}
                    onPress={() => controller.addRow(row, rowCount, true)}
                  >
                    {i18n.t('insert-row-above')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-insert-row-below"
                    textValue={i18n.t('insert-row-below')}
                    onPress={() => controller.addRow(row, rowCount)}
                  >
                    {i18n.t('insert-row-below')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-insert-column-left"
                    textValue={i18n.t('insert-column-left')}
                    onPress={() => controller.addCol(col, colCount)}
                  >
                    {i18n.t('insert-column-left')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-insert-column-right"
                    textValue={i18n.t('insert-column-right')}
                    onPress={() => controller.addCol(col, colCount, true)}
                  >
                    {i18n.t('insert-column-right')}
                  </MenuItem>
                </Menu>
              </MenuTrigger>
              <MenuTrigger>
                <Button data-testid="toolbar-delete-cells-trigger" aria-label={i18n.t('delete')}>
                  {i18n.t('delete')} <ChevronDown />
                </Button>
                <Menu data-testid="toolbar-delete-cells-popup" aria-label={i18n.t('delete')}>
                  <MenuItem
                    data-testid="toolbar-delete-rows"
                    textValue={i18n.t('delete-rows')}
                    onPress={() => controller.deleteRow(row, rowCount)}
                  >
                    {i18n.t('delete-rows')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-delete-columns"
                    textValue={i18n.t('delete-columns')}
                    onPress={() => controller.deleteCol(col, colCount)}
                  >
                    {i18n.t('delete-columns')}
                  </MenuItem>
                </Menu>
              </MenuTrigger>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-editing')}>
              <MenuTrigger>
                <Button
                  data-testid="toolbar-sort-filter-trigger"
                  aria-label={i18n.t('ribbon-group-sort-filter')}
                >
                  {i18n.t('ribbon-group-sort-filter')} <ChevronDown />
                </Button>
                <Menu data-testid="toolbar-sort-filter-popup" aria-label="Sort and filter">
                  <MenuItem
                    data-testid="toolbar-sort-filter-ascending"
                    textValue={i18n.t('sort-ascending')}
                    onPress={() => {
                      controller.sortColumn(activeCell.col, 'ascending');
                    }}
                  >
                    {i18n.t('sort-ascending')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-sort-filter-descending"
                    textValue={i18n.t('sort-descending')}
                    onPress={() => {
                      controller.sortColumn(activeCell.col, 'descending');
                    }}
                  >
                    {i18n.t('sort-descending')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-sort-filter-custom"
                    textValue={i18n.t('custom-sort')}
                    onPress={() => {
                      openCellActionDialog('sort');
                    }}
                  >
                    {i18n.t('custom-sort')}
                  </MenuItem>
                  <MenuItem
                    data-testid="toolbar-sort-filter-filter"
                    textValue={i18n.t('filter')}
                    onPress={handleFilter}
                  >
                    {i18n.t('filter')}
                  </MenuItem>
                </Menu>
              </MenuTrigger>
              <ToggleButton
                isSelected={Boolean(findReplace)}
                onClick={() => setFindReplace(findReplace ? undefined : 'replace')}
                data-testid="toolbar-find-replace"
                aria-label={i18n.t('find-and-replace')}
              >
                <Search />
              </ToggleButton>
            </ToolbarGroup>
          </Fragment>
        )}
        {ribbonTab === 'insert' && (
          <Fragment>
            <ToolbarGroup label={i18n.t('ribbon-group-tables')}>
              {!activeTable && (
                <Button
                  data-testid="toolbar-format-as-table"
                  aria-label={i18n.t('format-as-table')}
                  onPress={() => {
                    if (!controller.createTable(activeRange)) {
                      queue.add({ title: i18n.t('format-as-table-error') });
                    }
                  }}
                >
                  {i18n.t('format-as-table')}
                </Button>
              )}
              <Button
                data-testid="toolbar-pivot-table"
                aria-label={i18n.t('pivot-table')}
                onPress={() => openCellActionDialog('pivotTable')}
              >
                {i18n.t('pivot-table')}
              </Button>
              {activeTable && (
                <Fragment>
                  <Button
                    data-testid="toolbar-table-total-row"
                    aria-label={i18n.t('table-total-row')}
                    onPress={() => {
                      if (!controller.setTableTotalRow(activeTable.id, !activeTable.totalRow)) {
                        queue.add({ title: i18n.t('table-total-row-error') });
                      }
                    }}
                  >
                    {`${activeTable.totalRow ? '✓ ' : ''}${i18n.t('table-total-row')}`}
                  </Button>
                  <Button
                    data-testid="toolbar-convert-to-range"
                    aria-label={i18n.t('convert-to-range')}
                    onPress={() => controller.deleteTable(activeTable.id)}
                  >
                    {i18n.t('convert-to-range')}
                  </Button>
                  {activeTable.totalRow &&
                    activeCell.row === activeTable.range.row + activeTable.range.rowCount - 1 && (
                      <Fragment>
                        {(['sum', 'count', 'average', 'max', 'min'] as const).map(
                          (totalFunction) => (
                            <Button
                              key={totalFunction}
                              data-testid={`toolbar-table-total-${totalFunction}`}
                              aria-label={totalFunction.toUpperCase()}
                              onPress={() =>
                                controller.setTableTotalFunction(
                                  activeTable.id,
                                  activeCell.col - activeTable.range.col,
                                  totalFunction,
                                )
                              }
                            >
                              {totalFunction.toUpperCase()}
                            </Button>
                          ),
                        )}
                        <Button
                          data-testid="toolbar-table-total-clear"
                          aria-label={i18n.t('table-total-function-clear')}
                          onPress={() =>
                            controller.setTableTotalFunction(
                              activeTable.id,
                              activeCell.col - activeTable.range.col,
                              undefined,
                            )
                          }
                        >
                          {i18n.t('table-total-function-clear')}
                        </Button>
                      </Fragment>
                    )}
                </Fragment>
              )}
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-illustrations')}>
              <InsertFloatingPicture />
              <InsertShape />
              <InsertTextBox />
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-charts')}>
              <InsertChart />
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-sparklines')}>
              <Button
                data-testid="toolbar-sparkline"
                aria-label={i18n.t(
                  activeCellValue?.sparkline ? 'sparkline-edit' : 'sparkline-insert',
                )}
                onPress={() => openCellActionDialog('sparkline')}
              >
                {i18n.t(activeCellValue?.sparkline ? 'sparkline-edit' : 'sparkline-insert')}
              </Button>
              {activeCellValue?.sparkline && (
                <Button
                  data-testid="toolbar-remove-sparkline"
                  aria-label={i18n.t('sparkline-remove')}
                  onPress={() => controller.updateCellMeta({ sparkline: undefined }, activeCell)}
                >
                  {i18n.t('sparkline-remove')}
                </Button>
              )}
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-links')}>
              <Button
                data-testid="toolbar-hyperlink"
                aria-label={hyperlinkTitle}
                onPress={() => openCellActionDialog('hyperlink')}
              >
                {hyperlinkTitle}
              </Button>
              {activeHyperlink && (
                <Button
                  data-testid="toolbar-open-link"
                  aria-label={i18n.t('open-link')}
                  onPress={() => openHyperlink(activeHyperlink, controller)}
                >
                  {i18n.t('open-link')}
                </Button>
              )}
            </ToolbarGroup>
          </Fragment>
        )}
        {ribbonTab === 'data' && (
          <Fragment>
            <ToolbarGroup label={i18n.t('ribbon-group-sort-filter')}>
              <Button
                data-testid="toolbar-sort-ascending"
                aria-label={i18n.t('sort-ascending')}
                onPress={() => controller.sortColumn(activeCell.col, 'ascending')}
              >
                {i18n.t('sort-ascending')}
              </Button>
              <Button
                data-testid="toolbar-sort-descending"
                aria-label={i18n.t('sort-descending')}
                onPress={() => controller.sortColumn(activeCell.col, 'descending')}
              >
                {i18n.t('sort-descending')}
              </Button>
              <Button
                data-testid="toolbar-custom-sort"
                aria-label={i18n.t('custom-sort')}
                onPress={() => openCellActionDialog('sort')}
              >
                {i18n.t('custom-sort')}
              </Button>
              <ToggleButton
                isSelected={isFilter}
                onClick={handleFilter}
                data-testid="toolbar-filter"
                className={styles['wrap-text']}
                aria-label="Filter"
              >
                {i18n.t('filter')}
              </ToggleButton>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-data-tools')}>
              {activeRange.colCount === 1 && (
                <Button
                  data-testid="toolbar-text-to-columns"
                  aria-label={i18n.t('text-to-columns')}
                  onPress={() => openCellActionDialog('textToColumns')}
                >
                  {i18n.t('text-to-columns')}
                </Button>
              )}
              <Button
                data-testid="toolbar-flash-fill"
                aria-label={i18n.t('flash-fill')}
                onPress={() => controller.flashFill(activeRange)}
              >
                {i18n.t('flash-fill')}
              </Button>
              <Button
                data-testid="toolbar-remove-duplicates"
                aria-label={i18n.t('remove-duplicates')}
                onPress={() => openCellActionDialog('removeDuplicates')}
              >
                {i18n.t('remove-duplicates')}
              </Button>
              <Button
                data-testid="toolbar-validation"
                aria-label={validationTitle}
                onPress={() => openCellActionDialog('validation')}
              >
                {validationTitle}
              </Button>
              {!activeTable && (
                <Button
                  data-testid="toolbar-series"
                  aria-label={i18n.t('series')}
                  onPress={() => openCellActionDialog('series')}
                >
                  {i18n.t('series')}
                </Button>
              )}
            </ToolbarGroup>
          </Fragment>
        )}
        {ribbonTab === 'review' && (
          <Fragment>
            <ToolbarGroup label={i18n.t('ribbon-group-comments')}>
              <Button
                data-testid="toolbar-comment"
                aria-label={commentTitle}
                onPress={() => openCellActionDialog('comment')}
              >
                {commentTitle}
              </Button>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-protect')}>
              <Button
                data-testid="toolbar-unlock-cells"
                aria-label={i18n.t('unlock-cells')}
                onPress={() => controller.updateCellStyle({ locked: false }, activeRange)}
              >
                {i18n.t('unlock-cells')}
              </Button>
              <Button
                data-testid="toolbar-lock-cells"
                aria-label={i18n.t('lock-cells')}
                onPress={() => controller.updateCellStyle({ locked: true }, activeRange)}
              >
                {i18n.t('lock-cells')}
              </Button>
            </ToolbarGroup>
          </Fragment>
        )}
        {ribbonTab === 'view' && (
          <Fragment>
            <ToolbarGroup label={i18n.t('ribbon-group-zoom')}>
              <Select
                aria-label={i18n.t('zoom')}
                data-testid="toolbar-zoom"
                value={String(zoom)}
                onChange={(key) => controller.setZoom(Number(key))}
                style={{ width: 100 }}
              >
                {(ZOOM_LEVELS.includes(zoom) ? ZOOM_LEVELS : [...ZOOM_LEVELS, zoom])
                  .slice()
                  .sort((a, b) => a - b)
                  .map((level) => (
                    <SelectItem
                      key={level}
                      id={String(level)}
                      aria-label={`${Math.round(level * 100)}%`}
                    >
                      {Math.round(level * 100)}%
                    </SelectItem>
                  ))}
              </Select>
            </ToolbarGroup>
            <ToolbarGroup label={i18n.t('ribbon-group-window')}>
              <Button
                data-testid="toolbar-freeze-panes"
                aria-label={i18n.t(isFrozen ? 'unfreeze-panes' : 'freeze-panes')}
                onPress={() => controller.setFreeze(isFrozen ? 0 : row, isFrozen ? 0 : col)}
              >
                {i18n.t(isFrozen ? 'unfreeze-panes' : 'freeze-panes')}
              </Button>
              <Button
                data-testid="toolbar-split-panes"
                aria-label={i18n.t(isSplit ? 'unsplit-panes' : 'split-panes')}
                onPress={() => controller.setSplit(isSplit ? 0 : row, isSplit ? 0 : col)}
              >
                {i18n.t(isSplit ? 'unsplit-panes' : 'split-panes')}
              </Button>
            </ToolbarGroup>
          </Fragment>
        )}
        {cellActionDialog === 'hyperlink' && (
          <ConfirmDialog
            title={hyperlinkTitle}
            isOpen={true}
            onOpenChange={(open) => {
              if (!open) closeCellActionDialog();
            }}
            onOk={() => {
              controller.updateCellMeta({ hyperlink: hyperlink.trim() || undefined }, activeRange);
              return true;
            }}
          >
            <TextField
              aria-label={hyperlinkTitle}
              value={hyperlink}
              onChange={setHyperlink}
              autoFocus
              description={i18n.t('link-hint')}
              placeholder="https://"
              inputProps={{ 'data-testid': 'toolbar-hyperlink-input' }}
            />
          </ConfirmDialog>
        )}
        {cellActionDialog === 'comment' && (
          <CommentDialog range={activeCell} onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'validation' && (
          <ValidationDialog
            range={activeRange}
            initial={activeCellValue?.validation}
            onClose={closeCellActionDialog}
          />
        )}
        {cellActionDialog === 'sort' && <SortDialog onClose={closeCellActionDialog} />}
        {cellActionDialog === 'pasteSpecial' && (
          <PasteSpecialDialog onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'series' && (
          <SeriesDialog range={activeRange} onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'removeDuplicates' && (
          <RemoveDuplicatesDialog onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'conditionalFormat' && (
          <ConditionalFormatDialog range={activeRange} onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'textToColumns' && (
          <TextToColumnsDialog range={activeRange} onClose={closeCellActionDialog} />
        )}
        {cellActionDialog === 'sparkline' && (
          <SparklineDialog
            target={activeCell}
            initial={activeCellValue?.sparkline}
            onClose={closeCellActionDialog}
          />
        )}
        {cellActionDialog === 'pivotTable' && <PivotTableDialog onClose={closeCellActionDialog} />}
        {children}
      </div>
    );
  },
);

ToolbarContainer.displayName = 'ToolbarContainer';

export default ToolbarContainer;
