import React, { useMemo, memo, useCallback, useState, Key } from 'react';
import {
  FONT_SIZE_LIST,
  QUERY_ALL_LOCAL_FONT,
  LOCAL_FONT_KEY,
  splitCell,
  ZOOM_LEVELS,
  WORKBOOK_THEMES,
} from '../../util';
import { EUnderLine, OptionItem, EHorizontalAlign, EVerticalAlign } from '../../types';
import styles from './index.module.css';
import { useStyleStore, useCoreStore, useExcel } from '../../containers/store';
import { useEditorRoot } from '../hooks';
import { InsertFloatingPicture, InsertChart } from '../FloatElement/Toolbar';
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
import {
  ArrowUpToLine,
  Baseline,
  ChevronDown,
  PaintBucket,
  Paintbrush,
  Search,
  Redo,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  TextAlignJustify,
  AlignHorizontalSpaceAround,
  StretchHorizontal,
  AlignHorizontalJustifyCenter,
  IndentIncrease,
  IndentDecrease,
  Undo,
  ArrowDownToLine,
  ChevronsDownUp,
} from 'lucide-react';

type ToolbarClickHandler = NonNullable<React.ComponentProps<typeof ToggleButton>['onClick']>;

export const ToolbarContainer: React.FunctionComponent<React.PropsWithChildren> = memo(
  ({ children }) => {
    const { controller } = useExcel();
    const rootRef = useEditorRoot<HTMLDivElement>();
    const canRedo = useCoreStore((s) => s.canRedo);
    const canUndo = useCoreStore((s) => s.canUndo);
    const isFilter = useCoreStore((s) => s.isFilter);
    const formatPainterStyle = useCoreStore((s) => s.formatPainterStyle);
    const setFormatPainterStyle = useCoreStore((s) => s.setFormatPainterStyle);
    const findReplace = useCoreStore((s) => s.findReplace);
    const setFindReplace = useCoreStore((s) => s.setFindReplace);
    const zoom = useCoreStore((s) => s.zoom);
    const fontFamilies = useCoreStore((s) => s.fontFamilies);
    const setFontFamilies = useCoreStore((s) => s.setFontFamilies);
    const cellStyle = useStyleStore();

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
    const undo = useCallback(() => {
      controller.undo();
    }, [controller]);
    const redo = useCallback(() => {
      controller.redo();
    }, [controller]);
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
        <ToggleButton
          isDisabled={!canUndo}
          onClick={undo}
          data-testid="toolbar-undo"
          aria-label="Undo"
        >
          <Undo />
        </ToggleButton>
        <ToggleButton
          isDisabled={!canRedo}
          onClick={redo}
          aria-label="Redo"
          data-testid="toolbar-redo"
        >
          <Redo />
        </ToggleButton>
        <ToggleButton onClick={copy} data-testid="toolbar-copy" aria-label="Copy">
          {i18n.t('copy')}
        </ToggleButton>
        <ToggleButton onClick={cut} data-testid="toolbar-cut" aria-label="Cut">
          {i18n.t('cut')}
        </ToggleButton>
        <ToggleButton onClick={paste} data-testid="toolbar-paste" aria-label="Paste">
          {i18n.t('paste')}
        </ToggleButton>
        <ToggleButton
          isSelected={Boolean(formatPainterStyle)}
          onClick={toggleFormatPainter}
          data-testid="toolbar-format-painter"
          aria-label={i18n.t('format-painter')}
        >
          <Paintbrush />
        </ToggleButton>
        <MenuTrigger>
          <Button data-testid="toolbar-cell-styles-trigger" aria-label={i18n.t('cell-styles')}>
            {i18n.t('cell-styles')} <ChevronDown />
          </Button>
          <Menu
            data-testid="toolbar-cell-styles-popup"
            aria-label={i18n.t('cell-styles')}
            onAction={(key) => {
              controller.applyNamedStyle(String(key), controller.getActiveRange().range);
            }}
          >
            {controller.getNamedStyles().map((style) => (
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
        <ToggleButton
          isSelected={cellStyle.isStrike}
          onClick={toggleStrike}
          data-testid="toolbar-strike"
          aria-label="Strike"
        >
          <span className={styles.strike}>A</span>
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
        <ToggleButton
          isSelected={cellStyle.horizontalAlign === EHorizontalAlign.JUSTIFY}
          onClick={() => setHorizontalAlign(EHorizontalAlign.JUSTIFY)}
          data-testid="toolbar-horizontal-justify"
          aria-label={i18n.t('align-justify')}
        >
          <TextAlignJustify />
        </ToggleButton>
        <ToggleButton
          isSelected={cellStyle.horizontalAlign === EHorizontalAlign.DISTRIBUTED}
          onClick={() => setHorizontalAlign(EHorizontalAlign.DISTRIBUTED)}
          data-testid="toolbar-horizontal-distributed"
          aria-label={i18n.t('align-distributed')}
        >
          <AlignHorizontalSpaceAround />
        </ToggleButton>
        <ToggleButton
          isSelected={cellStyle.horizontalAlign === EHorizontalAlign.FILL}
          onClick={() => setHorizontalAlign(EHorizontalAlign.FILL)}
          data-testid="toolbar-horizontal-fill"
          aria-label={i18n.t('align-fill')}
        >
          <StretchHorizontal />
        </ToggleButton>
        <ToggleButton
          isSelected={cellStyle.horizontalAlign === EHorizontalAlign.CENTER_CONTINUOUS}
          onClick={() => setHorizontalAlign(EHorizontalAlign.CENTER_CONTINUOUS)}
          data-testid="toolbar-horizontal-center-continuous"
          aria-label={i18n.t('align-center-continuous')}
        >
          <AlignHorizontalJustifyCenter />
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
        <div className={styles['select-list']}>
          <ToggleButton
            isSelected={cellStyle.isMergeCell}
            onClick={toggleMergeCell}
            data-testid="toolbar-merge-cell"
            className={styles['merge-cell-button']}
            aria-label="Merge And Center"
          >
            {i18n.t('merge-and-center')}
          </ToggleButton>
          <MenuTrigger>
            <Button data-testid="toolbar-merge-cell-select-trigger" aria-label="Merge cell options">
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
        <div className={styles['select-list']}>
          <Button aria-label="Number Format" data-testid="toolbar-number-format-value">
            {numberFormatLabel}
          </Button>
          <MenuTrigger>
            <Button data-testid="toolbar-number-format-trigger" aria-label="Number format options">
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
        <ToggleButton
          isSelected={isFilter}
          onClick={handleFilter}
          data-testid="toolbar-filter"
          className={styles['wrap-text']}
          aria-label="Filter"
        >
          {i18n.t('filter')}
        </ToggleButton>
        <InsertFloatingPicture />
        <InsertChart />
        <ToggleButton
          isSelected={Boolean(findReplace)}
          onClick={() => setFindReplace(findReplace ? undefined : 'replace')}
          data-testid="toolbar-find-replace"
          aria-label={i18n.t('find-and-replace')}
        >
          <Search />
        </ToggleButton>
        <Select
          aria-label={i18n.t('zoom')}
          data-testid="toolbar-zoom"
          selectedKey={String(zoom)}
          onSelectionChange={(key) => controller.setZoom(Number(key))}
        >
          {(ZOOM_LEVELS.includes(zoom) ? ZOOM_LEVELS : [...ZOOM_LEVELS, zoom])
            .slice()
            .sort((a, b) => a - b)
            .map((level) => (
              <SelectItem key={level} id={String(level)} aria-label={`${Math.round(level * 100)}%`}>
                {Math.round(level * 100)}%
              </SelectItem>
            ))}
        </Select>
        {children}
      </div>
    );
  },
);

ToolbarContainer.displayName = 'ToolbarContainer';

export default ToolbarContainer;
