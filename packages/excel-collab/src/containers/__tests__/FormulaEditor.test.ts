import { getEditorStyle } from '../FormulaBar/FormulaEditor';
import { activeFormulaArgument, getFormulaReferenceTokens } from '../FormulaBar/autocomplete';
import type { CSSProperties } from 'react';
import { EditorStatus, EUnderLine, EHorizontalAlign, EVerticalAlign } from '../../types';
describe('getEditorStyle', () => {
  test('EditorStatus NONE', () => {
    expect(
      getEditorStyle(
        {
          value: '',
          displayValue: '',
          row: 0,
          col: 0,
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          defineName: '',
          rowCount: 1,
          colCount: 1,
          hasRowOutline: false,
          hasColOutline: false,
        },
        EditorStatus.NONE,
        {
          isBold: false,
          isItalic: false,
          isStrike: false,
          fontColor: '',
          fontSize: 12,
          fontFamily: '',
          fillColor: '',
          isWrapText: false,
          underline: EUnderLine.NONE,
          verticalAlign: EVerticalAlign.TOP,
          horizontalAlign: EHorizontalAlign.LEFT,
          numberFormat: '',
          indent: 0,
          textRotation: 0,
          isMergeCell: false,
          mergeType: '',
        },
      ),
    ).toBeUndefined();
  });

  describe('getFormulaReferenceTokens', () => {
    test('highlights valid cell and sheet-qualified ranges but not strings or names', () => {
      const formula = '=SUM(A1:B2,"C3")+\'Sheet 1\'!$D$4+A1name+XFE1';
      expect(
        getFormulaReferenceTokens(formula).map(({ start, end, color }) => ({
          text: formula.slice(start, end),
          color,
        })),
      ).toEqual([
        { text: 'A1:B2', color: '#d32f2f' },
        { text: "'Sheet 1'!$D$4", color: '#1976d2' },
      ]);
    });
    test('finds the argument at the caret, including nested calls and quoted commas', () => {
      const formula = '=SUM(A1,IF(B2,"x,y",C3),D4)';
      const argumentAt = (position: number) => {
        const bounds = activeFormulaArgument(formula, position);
        return bounds && formula.slice(...bounds);
      };
      expect(argumentAt(formula.indexOf('A1') + 1)).toBe('A1');
      expect(argumentAt(formula.indexOf('B2') + 1)).toBe('B2');
      expect(argumentAt(formula.indexOf('C3') + 1)).toBe('C3');
      expect(argumentAt(formula.indexOf('D4') + 1)).toBe('D4');
      expect(activeFormulaArgument('=SUM(A1,B2', 10)).toEqual([8, 10]);
      expect(activeFormulaArgument('=A1+B2', 4)).toBeUndefined();
    });
  });
  test('EDIT_FORMULA_BAR', () => {
    const result: CSSProperties = {
      fontStyle: 'italic',
      fontWeight: 'bold',
      fontFamily: 'serif',
      // fontSize: 12,
      // backgroundColor: 'red',
      // color: 'green',
      textDecorationLine: 'line-through',
    };
    expect(
      getEditorStyle(
        {
          value: '',
          displayValue: '',
          row: 0,
          col: 0,
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          defineName: '',
          rowCount: 1,
          colCount: 1,
          hasRowOutline: false,
          hasColOutline: false,
        },
        EditorStatus.EDIT_FORMULA_BAR,
        {
          isBold: true,
          isItalic: true,
          isStrike: true,
          fontColor: 'green',
          fontSize: 12,
          fontFamily: 'serif',
          fillColor: 'red',
          isWrapText: false,
          underline: EUnderLine.NONE,
          verticalAlign: EVerticalAlign.TOP,
          horizontalAlign: EHorizontalAlign.LEFT,
          numberFormat: '',
          indent: 0,
          textRotation: 0,
          isMergeCell: false,
          mergeType: '',
        },
      ),
    ).toEqual(result);
  });
  test('EDIT_CELL', () => {
    const result: CSSProperties = {
      fontStyle: 'italic',
      fontWeight: 'bold',
      fontFamily: 'serif',
      fontSize: 12,
      backgroundColor: 'red',
      color: 'green',
      textDecorationLine: 'line-through',
      left: 0,
      top: 0,
      width: 100,
      height: 100,
      borderRadius: 0,
      border: '2px solid var(--tint-900)',
    };
    expect(
      getEditorStyle(
        {
          value: '',
          displayValue: '',
          row: 0,
          col: 0,
          left: 0,
          top: 0,
          width: 100,
          height: 100,
          defineName: '',
          rowCount: 1,
          colCount: 1,
          hasRowOutline: false,
          hasColOutline: false,
        },
        EditorStatus.EDIT_CELL,
        {
          isBold: true,
          isItalic: true,
          isStrike: true,
          fontColor: 'green',
          fontSize: 12,
          fontFamily: 'serif',
          fillColor: 'red',
          isWrapText: false,

          underline: EUnderLine.NONE,
          verticalAlign: EVerticalAlign.TOP,
          horizontalAlign: EHorizontalAlign.LEFT,
          numberFormat: '',
          indent: 0,
          textRotation: 0,
          isMergeCell: false,
          mergeType: '',
        },
      ),
    ).toEqual(result);
  });
});
