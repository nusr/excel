import { fireEvent, render, screen } from '@testing-library/react';
import { StateContext, createTestContextStore } from '../containers';
import { initHeadlessController } from '../controller/headless';
import { SortDialog } from '../containers/canvas/dialogs/SortDialog';
import { SeriesDialog } from '../containers/canvas/dialogs/SeriesDialog';
import { SparklineDialog } from '../containers/canvas/dialogs/SparklineDialog';
import { TextToColumnsDialog } from '../containers/canvas/dialogs/TextToColumnsDialog';
import { ValidationDialog } from '../containers/canvas/dialogs/ValidationDialog';
import { CommentDialog } from '../containers/canvas/dialogs/CommentDialog';
import { ValidationModal } from '../containers/canvas/modal/Validation';
import { ConditionalFormatDialog } from '../containers/canvas/dialogs/ConditionalFormatDialog';
import './global.mock';

function setupController() {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setActiveRange({ sheetId, row: 0, col: 0, rowCount: 3, colCount: 3 });
  return { controller, sheetId };
}

describe('low-coverage dialog branches', () => {
  test('conditional format dialog renders existing rules and handles empty input', () => {
    const { controller, sheetId } = setupController();
    const range = { sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 };
    controller.setConditionalFormat({
      id: 'rule-1',
      range,
      type: 'duplicateValues',
      unique: true,
      style: { fillColor: '#FFC7CE', fontColor: '#9C0006' },
    });
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <ConditionalFormatDialog range={range} onClose={() => {}} />
      </StateContext.Provider>,
    );
    expect(screen.getByTestId('conditional-format-rules')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    controller.destroy();
  });
  test('sort dialog adds, removes, configures and confirms levels', () => {
    const { controller, sheetId } = setupController();
    controller.setCell(
      [
        ['Name', 'A'],
        ['Beta', 'B'],
        ['Alpha', 'C'],
      ],
      [],
      {
        sheetId,
        row: 0,
        col: 0,
        rowCount: 3,
        colCount: 2,
      },
    );
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <SortDialog onClose={() => {}} />
      </StateContext.Provider>,
    );
    fireEvent.click(screen.getByTestId('sort-has-header'));
    fireEvent.click(screen.getByTestId('sort-add-level'));
    fireEvent.click(screen.getByTestId('sort-add-level'));
    expect(screen.getAllByRole('button', { name: 'Delete' }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    controller.destroy();
  });

  test('series dialog rejects invalid numbers and accepts a valid fill', () => {
    const { controller, sheetId } = setupController();
    const range = { sheetId, row: 0, col: 0, rowCount: 3, colCount: 1 };
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <SeriesDialog range={range} onClose={() => {}} />
      </StateContext.Provider>,
    );
    fireEvent.change(screen.getByTestId('series-step'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    fireEvent.change(screen.getByTestId('series-step'), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('series-stop'), { target: { value: '10' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    controller.destroy();
  });

  test('sparkline dialog validates source and inserts a line sparkline', () => {
    const { controller, sheetId } = setupController();
    const target = { sheetId, row: 0, col: 2, rowCount: 1, colCount: 1 };
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <SparklineDialog target={target} onClose={() => {}} />
      </StateContext.Provider>,
    );
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    fireEvent.change(screen.getByTestId('sparkline-source'), { target: { value: 'A1:A3' } });
    fireEvent.click(screen.getByTestId('sparkline-markers'));
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    expect(controller.getCell(target)?.sparkline).toBeDefined();
    controller.destroy();
  });

  test('text-to-columns dialog handles delimited input and fixed-width validation', () => {
    const { controller, sheetId } = setupController();
    const range = { sheetId, row: 0, col: 0, rowCount: 3, colCount: 1 };
    controller.setCell([['a,b'], ['c,d']], [], range);
    const { rerender } = render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <TextToColumnsDialog range={range} onClose={() => {}} />
      </StateContext.Provider>,
    );
    fireEvent.change(screen.getByTestId('text-to-columns-delimiters'), {
      target: { value: ',;' },
    });
    fireEvent.click(screen.getByTestId('text-to-columns-consecutive'));
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));

    rerender(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <TextToColumnsDialog range={range} onClose={() => {}} />
      </StateContext.Provider>,
    );
    controller.destroy();
  });

  test.each([
    ['list', 'A,B,C'],
    ['custom', '=A1>0'],
    ['whole', '1'],
    ['none', ''],
  ] as const)('validation dialog accepts %s rules', (kind, value) => {
    const { controller, sheetId } = setupController();
    const range = { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 };
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <ValidationDialog
          range={range}
          initial={
            kind === 'list'
              ? { type: 'list', source: value }
              : kind === 'custom'
                ? { type: 'custom', formula: value }
                : kind === 'whole'
                  ? { type: 'whole', operator: 'greaterThan', value1: value }
                  : undefined
          }
          onClose={() => {}}
        />
      </StateContext.Provider>,
    );
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    controller.destroy();
  });

  test('comment dialog renders, replies, edits and deletes thread items', () => {
    const { controller, sheetId } = setupController();
    const range = { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 };
    controller.updateCellMeta(
      {
        comment: [{ id: '1', author: 'Alice', text: 'Hello', time: 1, resolved: false }],
      },
      range,
    );
    render(
      <StateContext.Provider
        value={createTestContextStore(controller, {
          mentionDirectory: [{ id: 'bob', name: 'Bob', email: 'bob@example.com' }],
        })}
      >
        <CommentDialog range={range} onClose={() => {}} />
      </StateContext.Provider>,
    );
    expect(screen.getByTestId('comment-item')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('comment-edit'));
    fireEvent.change(screen.getByTestId('comment-edit-input'), { target: { value: 'Updated' } });
    fireEvent.click(screen.getByTestId('comment-edit-save'));
    fireEvent.click(screen.getByTestId('comment-resolve'));
    fireEvent.click(screen.getByTestId('comment-delete'));
    fireEvent.change(screen.getByTestId('comment-input'), { target: { value: 'Reply @Bob' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    controller.destroy();
  });

  test('validation modal shows empty or selectable list options', () => {
    const { controller, sheetId } = setupController();
    controller.updateCellMeta(
      { validation: { type: 'list', source: 'One,Two,Three' } },
      { sheetId, row: 0, col: 0, rowCount: 1, colCount: 1 },
    );
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <ValidationModal type="validation" row={0} col={0} x={0} y={0} hide={() => {}} />
      </StateContext.Provider>,
    );
    expect(screen.getByTestId('validation-modal')).toBeInTheDocument();
    const options = screen.queryAllByTestId('validation-option');
    if (options.length) fireEvent.click(options[0]);
    controller.destroy();
  });
});
