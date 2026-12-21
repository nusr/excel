import React, {
  CSSProperties,
  memo,
  useCallback,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
} from 'react';
import { EditorStatus } from '../../types';
import styles from './index.module.css';
import { CellStoreType, getEditorStores, useCoreStore, StyleStoreType, useExcel } from '../store';
import { TextArea } from '../../component/TextField';
import {
  MAX_NAME_LENGTH,
  FORMULA_EDITOR_ROLE,
  MERGE_CELL_LINE_BREAK,
  classnames,
  TEXTAREA_MAX_ROWS,
  LINE_BREAK,
  isMergeContent,
  parseReference,
} from '../../util';
import { commitIfAllowed } from '../../canvas';
import {
  getSuggestion,
  applySuggestion,
  getFormulaReferenceTokens,
  activeFormulaArgument,
  type Suggestion,
} from './autocomplete';

interface MultipleLineEditorProps {
  isMergeCell: boolean;
  initValue: string;
  style: CSSProperties | undefined;
  testId?: string;
  className?: string;
}
export function getDisplayStyle(style: StyleStoreType, isFormulaBar = true): CSSProperties {
  const result: CSSProperties = {};
  if (style?.isItalic) {
    result.fontStyle = 'italic';
  }
  if (style?.isBold) {
    result.fontWeight = 'bold';
  }
  if (style?.fontFamily) {
    result.fontFamily = style?.fontFamily;
  }
  if (style?.fontSize && !isFormulaBar) {
    result.fontSize = style?.fontSize;
  }
  if (style?.fillColor && !isFormulaBar) {
    result.backgroundColor = style.fillColor;
  }
  if (style?.fontColor && !isFormulaBar) {
    result.color = style?.fontColor;
  }
  if (style?.underline && style?.isStrike) {
    result.textDecorationLine = 'underline line-through';
  } else if (style?.underline) {
    result.textDecorationLine = 'underline';
  } else if (style?.isStrike) {
    result.textDecorationLine = 'line-through';
  }
  return result;
}
export function getEditorStyle(
  style: CellStoreType,
  editorStatus: EditorStatus,
  cellStyle: StyleStoreType,
): CSSProperties | undefined {
  if (editorStatus === EditorStatus.NONE) {
    return undefined;
  }
  const isFormulaBar = editorStatus === EditorStatus.EDIT_FORMULA_BAR;

  const editorStyle: CSSProperties = getDisplayStyle(cellStyle, isFormulaBar);
  if (isFormulaBar) {
    return editorStyle;
  }
  const result: CSSProperties = {
    ...editorStyle,
    top: style.top,
    left: style.left,
    width: style.width,
    height: style.height,
    borderRadius: 0,
    border: '2px solid var(--tint-900)',
  };
  return result;
}

const minRows = 1;

function countRows(count: number) {
  return Math.max(Math.min(TEXTAREA_MAX_ROWS, count), minRows);
}

export const MultipleLineEditor: React.FunctionComponent<MultipleLineEditorProps> = memo(
  ({ initValue, style, testId, isMergeCell, className }) => {
    const { controller } = useExcel();
    const currentSheetId = useCoreStore((state) => state.currentSheetId);
    const sheets = useCoreStore((state) => state.sheetList);
    const [formulaSheetId] = useState(currentSheetId);
    const setEditorStatus = useCoreStore((state) => state.setEditorStatus);
    const ref = useRef<HTMLTextAreaElement>(null);
    const [rowCount, setRowCount] = useState(minRows);
    const [formulaText, setFormulaText] = useState(initValue);
    const [caret, setCaret] = useState(initValue.length);
    const [suggest, setSuggest] = useState<
      (Suggestion & { index: number; top: number; left: number }) | null
    >(null);
    const refreshSuggest = useCallback(() => {
      const editor = ref.current;
      if (!editor) return;
      const next = getSuggestion(editor.value, editor.selectionStart ?? editor.value.length);
      if (!next) {
        setSuggest(null);
        return;
      }
      const rect = editor.getBoundingClientRect();
      setSuggest((old) => ({
        ...next,
        index:
          old && old.items[old.index] && next.items.includes(old.items[old.index])
            ? next.items.indexOf(old.items[old.index])
            : 0,
        top: rect.bottom + 2,
        left: rect.left,
      }));
    }, []);
    useEffect(() => setFormulaText(initValue), [initValue]);
    useEffect(() => {
      const store = getEditorStores(controller).core;
      const bounds = formulaText.startsWith('=')
        ? activeFormulaArgument(formulaText, caret)
        : undefined;
      const references = formulaText.startsWith('=')
        ? getFormulaReferenceTokens(formulaText).flatMap((token) => {
            const text = formulaText.slice(token.start, token.end);
            const separator = text.lastIndexOf('!');
            const quotedName = text.slice(0, separator);
            const name = quotedName.startsWith("'")
              ? quotedName.slice(1, -1).replace(/''/g, "'")
              : quotedName;
            const referenceSheetId =
              separator < 0
                ? formulaSheetId
                : sheets.find((sheet) => sheet.name.toLowerCase() === name.toLowerCase())?.sheetId;
            const range = parseReference(text.slice(separator + 1));
            if (!range || !referenceSheetId) return [];
            range.sheetId = referenceSheetId;
            const active = Boolean(bounds && token.start >= bounds[0] && token.end <= bounds[1]);
            return [{ range, color: token.color, active }];
          })
        : [];
      store.getState().setFormulaReferences(references);
      return () => store.getState().setFormulaReferences([]);
    }, [controller, formulaSheetId, formulaText, caret, sheets]);
    const referenceTokens = formulaText.startsWith('=')
      ? getFormulaReferenceTokens(formulaText)
      : [];
    const highlightedFormula = referenceTokens.length > 0;
    let renderedText = 0;
    const referenceOverlay = highlightedFormula
      ? referenceTokens.map((token, index) => {
          const before = formulaText.slice(renderedText, token.start);
          const value = formulaText.slice(token.start, token.end);
          renderedText = token.end;
          return (
            <React.Fragment key={`${token.start}-${index}`}>
              {before}
              <span
                data-testid="formula-reference"
                data-reference={value}
                style={{ color: token.color }}
              >
                {value}
              </span>
            </React.Fragment>
          );
        })
      : null;
    const accept = useCallback(
      (name: string) => {
        const editor = ref.current;
        if (!editor || !suggest) return;
        const result = applySuggestion(editor.value, suggest, name);
        // Go through the native setter + input event so the controlled textarea keeps the value.
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) {
          setter.call(editor, result.text);
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          editor.value = result.text;
        }
        editor.setSelectionRange(result.caret, result.caret);
        editor.focus();
        setSuggest(null);
        // Re-evaluate for the parameter hint of the function just inserted.
        setTimeout(refreshSuggest, 0);
      },
      [suggest, refreshSuggest],
    );
    useLayoutEffect(() => {
      const editor = ref.current;
      if (editor) {
        editor.setSelectionRange(editor.value.length, editor.value.length);
      }
    }, []);
    useEffect(() => {
      if (isMergeCell) {
        const count = initValue.split(MERGE_CELL_LINE_BREAK).length;
        setRowCount(countRows(count));
      } else {
        const rows = Math.ceil((ref.current?.scrollHeight || 20) / 20);
        setRowCount(countRows(rows));
      }
    }, [isMergeCell, initValue]);
    const onKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (suggest && suggest.items.length > 0) {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            setSuggest({
              ...suggest,
              index: (suggest.index + delta + suggest.items.length) % suggest.items.length,
            });
            return;
          }
          if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
            event.preventDefault();
            accept(suggest.items[suggest.index]);
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            setSuggest(null);
            return;
          }
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setEditorStatus(EditorStatus.NONE);
          event.currentTarget.blur();
          setSuggest(null);
        } else if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          let value = event.currentTarget.value;
          const { range, isMerged } = controller.getActiveRange();
          const cellData = controller.getCell(range);
          if (typeof cellData?.value === 'string' && isMergeContent(isMerged, cellData?.value)) {
            value = value.replaceAll(LINE_BREAK, MERGE_CELL_LINE_BREAK);
          }
          // A rejected entry is discarded; the toast explains why.
          const direction = event.key === 'Enter' ? 'down' : 'right';
          commitIfAllowed(controller, range, value, () => {
            controller.transaction(() => {
              controller.setCellValue(value, range);
              controller.setNextActiveCell(direction);
            });
          });
          setEditorStatus(EditorStatus.NONE);
          event.currentTarget.value = '';
          event.currentTarget.blur();
          setSuggest(null);
        } else {
          const rows = Math.ceil(event.currentTarget.scrollHeight / 20);
          setRowCount(countRows(rows));
        }
      },
      [setEditorStatus, controller, suggest, accept],
    );
    return (
      <>
        <TextArea
          inputRef={ref}
          inputClassName={classnames(styles['formula-editor'], className)}
          aria-label="Formula editor"
          defaultValue={initValue}
          inputProps={{
            spellCheck: true,
            autoFocus: true,
            style: {
              ...style,
              ...(highlightedFormula
                ? {
                    color: 'transparent',
                    WebkitTextFillColor: 'transparent',
                    backgroundColor: 'transparent',
                  }
                : {}),
            },
            maxLength: MAX_NAME_LENGTH * 100,
            'data-testid': testId,
            'data-role': FORMULA_EDITOR_ROLE,
            onChange: (event) => {
              setFormulaText(event.currentTarget.value);
              setCaret(event.currentTarget.selectionStart);
            },
            onSelect: (event) => setCaret(event.currentTarget.selectionStart),
            onKeyDown,
            onKeyUp: (event) => {
              setCaret(event.currentTarget.selectionStart);
              if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
                refreshSuggest();
              }
            },
            onClick: refreshSuggest,
            onBlur: () => setTimeout(() => setSuggest(null), 150),
            rows: rowCount,
          }}
        />
        {highlightedFormula && (
          <div
            aria-hidden="true"
            className={classnames(styles['formula-reference-overlay'], className)}
            style={style}
          >
            {referenceOverlay}
            {formulaText.slice(renderedText)}
          </div>
        )}
        {suggest && (
          <div
            className={styles['formula-suggest']}
            style={{ top: suggest.top, left: suggest.left }}
            data-testid="formula-suggest"
            role="listbox"
          >
            {suggest.items.map((name, index) => (
              <div
                key={name}
                role="option"
                aria-selected={index === suggest.index}
                className={classnames(styles['formula-suggest-item'], {
                  [styles.active]: index === suggest.index,
                })}
                data-testid="formula-suggest-item"
                onPointerDown={(event) => {
                  event.preventDefault();
                  accept(name);
                }}
              >
                {name}
              </div>
            ))}
            {suggest.hint && (
              <div className={styles['formula-suggest-hint']} data-testid="formula-suggest-hint">
                {suggest.hint}
              </div>
            )}
          </div>
        )}
      </>
    );
  },
);

MultipleLineEditor.displayName = 'MultipleLineEditor';
