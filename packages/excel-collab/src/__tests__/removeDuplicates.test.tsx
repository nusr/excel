import { fireEvent, render, screen, within } from '@testing-library/react';
import { StateContext, createTestContextStore } from '../containers';
import { RemoveDuplicatesDialog } from '../containers/canvas/dialogs/RemoveDuplicatesDialog';
import { initHeadlessController } from '../controller/headless';
import './global.mock';

test('a single-column selection next to data offers to expand, defaulting to expand', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(
    [
      ['a', 1],
      ['a', 2],
      ['b', 3],
    ],
    [],
    { sheetId, row: 0, col: 0, rowCount: 3, colCount: 2 },
  );
  controller.setActiveRange({ sheetId, row: 0, col: 0, rowCount: 3, colCount: 1 });
  render(
    <StateContext.Provider value={createTestContextStore(controller)}>
      <RemoveDuplicatesDialog onClose={() => {}} />
    </StateContext.Provider>,
  );
  expect(screen.getByTestId('remove-duplicates-scope')).toBeInTheDocument();
  expect(screen.getAllByTestId('remove-duplicates-column')).toHaveLength(2);
  // Comparing only column A in the expanded region removes the second "a" row entirely.
  fireEvent.click(
    within(screen.getAllByTestId('remove-duplicates-column')[1]).getByRole('checkbox'),
  );
  fireEvent.click(screen.getByTestId('dialog-confirm-button'));
  expect(
    [0, 1].map(
      (row) => controller.getCell({ sheetId, row, col: 1, rowCount: 1, colCount: 1 })?.value,
    ),
  ).toEqual([1, 3]);
  controller.destroy();
});

test('no expansion choice for a multi-column selection', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const sheetId = controller.getCurrentSheetId();
  controller.setCell(
    [
      ['a', 1],
      ['a', 1],
    ],
    [],
    { sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 },
  );
  controller.setActiveRange({ sheetId, row: 0, col: 0, rowCount: 2, colCount: 2 });
  render(
    <StateContext.Provider value={createTestContextStore(controller)}>
      <RemoveDuplicatesDialog onClose={() => {}} />
    </StateContext.Provider>,
  );
  expect(screen.queryByTestId('remove-duplicates-scope')).toBeNull();
  controller.destroy();
});
