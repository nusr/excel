import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import styles from './index.module.css';
import i18n from '../../i18n';
import type { FindOptions, IRange, StyleType } from '../../types';
import { useCoreStore, useExcel } from '../store';
import { Button } from '../../component/Button';
import { TextField } from '../../component/TextField';
import { Checkbox } from '../../component/Checkbox';
import { Select, SelectItem } from '../../component/Select';
import { scrollToView } from '../../canvas';
import { isSameRange, splitCell } from '../../util';

/** Short human-readable summary of the style fields a format search requires. */
function describeStyle(style: Partial<StyleType>): string {
  const parts: string[] = [];
  if (style.isBold) parts.push('B');
  if (style.isItalic) parts.push('I');
  if (style.underline) parts.push('U');
  if (style.isStrike) parts.push('S');
  if (style.fontColor) parts.push(style.fontColor);
  if (style.fillColor) parts.push(`■ ${style.fillColor}`);
  if (style.fontSize) parts.push(`${style.fontSize}px`);
  if (style.fontFamily) parts.push(style.fontFamily);
  if (style.numberFormat) parts.push(style.numberFormat);
  const rest = Object.keys(style).length - parts.length;
  if (rest > 0) parts.push(`+${rest}`);
  return parts.join(' · ');
}

export const FindReplacePanel = memo(() => {
  const { controller } = useExcel();
  const mode = useCoreStore((s) => s.findReplace);
  const setFindReplace = useCoreStore((s) => s.setFindReplace);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeCell, setWholeCell] = useState(false);
  const [inFormulas, setInFormulas] = useState(false);
  const [workbook, setWorkbook] = useState(false);
  const [searchMode, setSearchMode] = useState<NonNullable<FindOptions['mode']>>('plain');
  const [style, setStyle] = useState<Partial<StyleType> | undefined>(undefined);
  const [replacementStyle, setReplacementStyle] = useState<Partial<StyleType> | undefined>(
    undefined,
  );
  const [cursor, setCursor] = useState(-1);
  const [version, setVersion] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const options = useMemo<FindOptions>(
    () => ({
      query,
      matchCase,
      wholeCell,
      inFormulas,
      scope: workbook ? 'workbook' : 'sheet',
      mode: searchMode,
      style,
    }),
    [query, matchCase, wholeCell, inFormulas, workbook, searchMode, style],
  );
  const hasStyle = Boolean(style && Object.keys(style).length > 0);
  const activeStyle = useCallback(() => {
    const active = controller.getActiveRange().range;
    const picked = splitCell(controller.getCell({ ...active, rowCount: 1, colCount: 1 })).style;
    return Object.keys(picked).length ? picked : undefined;
  }, [controller]);
  const pickStyle = useCallback(() => setStyle(activeStyle()), [activeStyle]);
  const hasReplacementStyle = Boolean(replacementStyle && Object.keys(replacementStyle).length > 0);
  // A format-only replacement needs a format to search for; otherwise every cell would match.
  const canReplace = Boolean(query) || (hasStyle && hasReplacementStyle);
  const replaceOptions = useMemo(
    () => ({ ...options, replacement, replacementStyle }),
    [options, replacement, replacementStyle],
  );
  // Recomputed whenever the document changes so counts stay accurate after edits.
  const matches = useMemo(
    () => (query || hasStyle ? controller.findCells(options) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, options, version, hasStyle],
  );
  useEffect(() => controller.on('renderChange', () => setVersion((v) => v + 1)), [controller]);
  useEffect(() => {
    if (mode) inputRef.current?.focus();
  }, [mode]);
  useEffect(() => {
    setCursor(-1);
  }, [query, matchCase, wholeCell, inFormulas, workbook, searchMode, style]);

  const goTo = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const next = ((index % matches.length) + matches.length) % matches.length;
      setCursor(next);
      scrollToView(controller, matches[next]);
    },
    [controller, matches],
  );
  const findNext = useCallback(() => {
    const active = controller.getActiveRange().range;
    const current = matches.findIndex((range) =>
      isSameRange(range, { ...active, rowCount: 1, colCount: 1 }),
    );
    goTo((current >= 0 ? current : cursor) + 1);
  }, [controller, matches, cursor, goTo]);
  const findPrevious = useCallback(() => goTo((cursor < 0 ? 0 : cursor) - 1), [cursor, goTo]);
  const replaceOne = useCallback(() => {
    const active = controller.getActiveRange().range;
    const target: IRange = { ...active, rowCount: 1, colCount: 1 };
    const index = matches.findIndex((range) => isSameRange(range, target));
    if (index < 0) {
      goTo(cursor + 1);
      return;
    }
    controller.replaceCells(replaceOptions, [target]);
    // The list shrinks by one, so the same index is the next match.
    setTimeout(() => goTo(index), 0);
  }, [controller, matches, cursor, replaceOptions, goTo]);
  const replaceAll = useCallback(() => {
    const count = controller.replaceCells(replaceOptions);
    controller.emit('toastMessage', {
      type: 'success',
      message: i18n.t('replaced-count', { count }),
    });
  }, [controller, replaceOptions]);
  const close = useCallback(() => setFindReplace(undefined), [setFindReplace]);

  if (!mode) return null;
  return (
    <div
      className={styles.panel}
      data-testid="find-replace-panel"
      role="dialog"
      aria-label={i18n.t(mode === 'replace' ? 'find-and-replace' : 'find')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        } else if (event.key === 'Enter' && event.target === inputRef.current) {
          event.preventDefault();
          if (event.shiftKey) findPrevious();
          else findNext();
        }
      }}
    >
      <div className={styles.header}>
        <span>{i18n.t(mode === 'replace' ? 'find-and-replace' : 'find')}</span>
        <Button
          variant="quiet"
          aria-label={i18n.t('cancel')}
          onPress={close}
          data-testid="find-replace-close"
        >
          <X size={16} />
        </Button>
      </div>
      <TextField
        label={i18n.t('find')}
        value={query}
        onChange={setQuery}
        inputRef={inputRef}
        inputProps={{ 'data-testid': 'find-input' }}
      />
      {mode === 'replace' && (
        <TextField
          label={i18n.t('replace-with')}
          value={replacement}
          onChange={setReplacement}
          inputProps={{ 'data-testid': 'replace-input' }}
        />
      )}
      <Select
        label={i18n.t('search-mode')}
        data-testid="find-mode"
        selectedKey={searchMode}
        onSelectionChange={(key) => setSearchMode(key as NonNullable<FindOptions['mode']>)}
      >
        {(['plain', 'wildcard', 'regex'] as const).map((item) => (
          <SelectItem key={item} id={item} aria-label={i18n.t(`search-mode-${item}`)}>
            {i18n.t(`search-mode-${item}`)}
          </SelectItem>
        ))}
      </Select>
      <div className={styles.actions}>
        <Button
          onPress={pickStyle}
          data-testid="find-pick-format"
          aria-label={i18n.t('find-format-pick')}
        >
          {i18n.t('find-format-pick')}
        </Button>
        {hasStyle && (
          <Button
            variant="quiet"
            onPress={() => setStyle(undefined)}
            data-testid="find-clear-format"
            aria-label={i18n.t('find-format-clear')}
          >
            {i18n.t('find-format-clear')}
          </Button>
        )}
        <span className={styles.status} data-testid="find-format-summary">
          {hasStyle ? describeStyle(style!) : i18n.t('find-format-none')}
        </span>
      </div>
      {mode === 'replace' && (
        <div className={styles.actions}>
          <Button
            onPress={() => setReplacementStyle(activeStyle())}
            data-testid="replace-pick-format"
            aria-label={i18n.t('replace-format-pick')}
          >
            {i18n.t('replace-format-pick')}
          </Button>
          {hasReplacementStyle && (
            <Button
              variant="quiet"
              onPress={() => setReplacementStyle(undefined)}
              data-testid="replace-clear-format"
              aria-label={i18n.t('find-format-clear')}
            >
              {i18n.t('find-format-clear')}
            </Button>
          )}
          <span className={styles.status} data-testid="replace-format-summary">
            {hasReplacementStyle ? describeStyle(replacementStyle!) : i18n.t('replace-format-none')}
          </span>
        </div>
      )}
      <div className={styles.options}>
        <Checkbox isSelected={matchCase} onChange={setMatchCase} data-testid="find-match-case">
          {i18n.t('match-case')}
        </Checkbox>
        <Checkbox isSelected={wholeCell} onChange={setWholeCell} data-testid="find-whole-cell">
          {i18n.t('match-whole-cell')}
        </Checkbox>
        <Checkbox isSelected={inFormulas} onChange={setInFormulas} data-testid="find-in-formulas">
          {i18n.t('search-formulas')}
        </Checkbox>
        <Checkbox isSelected={workbook} onChange={setWorkbook} data-testid="find-workbook">
          {i18n.t('search-workbook')}
        </Checkbox>
      </div>
      <div className={styles.actions}>
        <Button
          onPress={findPrevious}
          isDisabled={matches.length === 0}
          data-testid="find-previous"
          aria-label={i18n.t('find-previous')}
        >
          {i18n.t('find-previous')}
        </Button>
        <Button
          onPress={findNext}
          isDisabled={matches.length === 0}
          data-testid="find-next"
          aria-label={i18n.t('find-next')}
        >
          {i18n.t('find-next')}
        </Button>
        {mode === 'replace' && (
          <>
            <Button
              onPress={replaceOne}
              isDisabled={matches.length === 0 || !canReplace}
              data-testid="replace-one"
              aria-label={i18n.t('replace')}
            >
              {i18n.t('replace')}
            </Button>
            <Button
              variant="primary"
              onPress={replaceAll}
              isDisabled={matches.length === 0 || !canReplace}
              data-testid="replace-all"
              aria-label={i18n.t('replace-all')}
            >
              {i18n.t('replace-all')}
            </Button>
          </>
        )}
        <span className={styles.status} data-testid="find-status">
          {query || hasStyle
            ? i18n.t('find-status', {
                current: cursor >= 0 ? cursor + 1 : 0,
                total: matches.length,
              })
            : ''}
        </span>
      </div>
    </div>
  );
});
FindReplacePanel.displayName = 'FindReplacePanel';
