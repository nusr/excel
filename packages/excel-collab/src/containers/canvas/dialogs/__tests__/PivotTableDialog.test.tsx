import { fireEvent, render, screen } from '@testing-library/react';
import { StateContext, createTestContextStore } from '../../../store';
import { initHeadlessController } from '../../../../controller/headless';
import { chooseSelectOption } from '../../../../__tests__/util';
import { PivotTableDialog } from '../PivotTableDialog';

const DATA = [
  ['Region', 'Product', 'Sales'],
  ['East', 'A', 10],
  ['West', 'B', 20],
  ['East', 'A', 5],
];

/** `data-testid` lands on the checkbox field wrapper, so the input carries the click. */
function clickCheckbox(element: HTMLElement) {
  fireEvent.click(element.querySelector('input')!);
}

function setup() {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const sheetId = controller.getCurrentSheetId();
  const range = { sheetId, row: 0, col: 0, rowCount: 4, colCount: 3 };
  controller.setCell(DATA, [], range);
  controller.setActiveRange(range);
  render(
    <StateContext.Provider value={createTestContextStore(controller)}>
      <PivotTableDialog onClose={() => {}} />
    </StateContext.Provider>,
  );
  const value = (row: number, col: number) =>
    controller.getCell({ sheetId, row, col, rowCount: 1, colCount: 1 })?.value;
  return { controller, sheetId, value };
}

describe('PivotTableDialog', () => {
  test('prefills the source and lists field names from the header row', () => {
    const { controller } = setup();
    expect((screen.getByTestId('pivot-source') as HTMLInputElement).value).toContain('A1:C4');
    const rowFields = screen.getAllByTestId('pivot-row-field');
    expect(rowFields).toHaveLength(3);
    expect(rowFields[0]).toHaveTextContent('A (Region)');
    expect(rowFields[1]).toHaveTextContent('B (Product)');
    expect(rowFields[2]).toHaveTextContent('C (Sales)');
    controller.destroy();
  });

  test('confirm creates one pivot table and writes the target area', () => {
    const { controller, sheetId, value } = setup();
    clickCheckbox(screen.getAllByTestId('pivot-row-field')[0]);
    clickCheckbox(screen.getAllByTestId('pivot-value-field')[2]);
    fireEvent.change(screen.getByTestId('pivot-target'), { target: { value: 'F1' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));

    const tables = controller.getPivotTables();
    expect(tables).toHaveLength(1);
    expect(tables[0].source).toMatchObject({ sheetId, row: 0, col: 0, rowCount: 4, colCount: 3 });
    expect(tables[0].target).toMatchObject({ sheetId, row: 0, col: 5, rowCount: 1, colCount: 1 });
    expect(tables[0].rowFields).toEqual([{ col: 0 }]);
    expect(tables[0].colFields).toEqual([]);
    expect(tables[0].valueFields).toEqual([{ col: 2, agg: 'sum' }]);

    expect(value(0, 5)).toBe('Region');
    expect(value(0, 6)).toBe('Sales');
    expect(value(1, 5)).toBe('East');
    expect(value(1, 6)).toBe(15);
    expect(value(2, 5)).toBe('West');
    expect(value(2, 6)).toBe(20);
    controller.destroy();
  });

  test('adds a calculated field and uses it as a value field', () => {
    const { controller, value } = setup();
    fireEvent.click(screen.getByTestId('pivot-calculated-add'));
    fireEvent.change(screen.getByTestId('pivot-calculated-name'), {
      target: { value: 'Double' },
    });
    fireEvent.change(screen.getByTestId('pivot-calculated-formula'), {
      target: { value: 'Sales*2' },
    });
    // The virtual column shows up as a fourth field in every list.
    const rowFields = screen.getAllByTestId('pivot-row-field');
    const valueFields = screen.getAllByTestId('pivot-value-field');
    expect(rowFields).toHaveLength(4);
    expect(rowFields[3]).toHaveTextContent('Double');
    clickCheckbox(rowFields[0]);
    clickCheckbox(valueFields[3]);
    fireEvent.change(screen.getByTestId('pivot-target'), { target: { value: 'F1' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));

    const tables = controller.getPivotTables();
    expect(tables).toHaveLength(1);
    expect(tables[0].calculatedFields).toEqual([{ name: 'Double', formula: 'Sales*2' }]);
    expect(tables[0].valueFields).toEqual([{ col: 3, agg: 'sum' }]);
    expect(value(0, 6)).toBe('Double');
    // East: (10 + 5) * 2 = 30, West: 20 * 2 = 40
    expect(value(1, 5)).toBe('East');
    expect(value(1, 6)).toBe(30);
    expect(value(2, 5)).toBe('West');
    expect(value(2, 6)).toBe(40);
    controller.destroy();
  });

  test('removing a calculated field drops it from the selected fields', () => {
    const { controller } = setup();
    fireEvent.click(screen.getByTestId('pivot-calculated-add'));
    fireEvent.change(screen.getByTestId('pivot-calculated-name'), { target: { value: 'Double' } });
    fireEvent.change(screen.getByTestId('pivot-calculated-formula'), {
      target: { value: 'Sales*2' },
    });
    clickCheckbox(screen.getAllByTestId('pivot-row-field')[0]);
    clickCheckbox(screen.getAllByTestId('pivot-value-field')[3]);
    fireEvent.click(screen.getByTestId('pivot-calculated-remove'));
    expect(screen.getAllByTestId('pivot-row-field')).toHaveLength(3);
    // The removed value field leaves the confirm button disabled again.
    expect(screen.getByTestId('dialog-confirm-button')).toBeDisabled();
    controller.destroy();
  });

  test('groups a row field into numeric intervals', async () => {
    const { controller, value } = setup();
    clickCheckbox(screen.getAllByTestId('pivot-row-field')[2]);
    await chooseSelectOption('pivot-grouping-2', 'Number range');
    fireEvent.change(screen.getByTestId('pivot-grouping-interval'), { target: { value: '10' } });
    clickCheckbox(screen.getAllByTestId('pivot-value-field')[2]);
    fireEvent.change(screen.getByTestId('pivot-target'), { target: { value: 'F1' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));

    const tables = controller.getPivotTables();
    expect(tables).toHaveLength(1);
    expect(tables[0].rowFields).toEqual([{ col: 2, grouping: { type: 'number', size: 10 } }]);
    // Sales 10, 20 and 5 fall into 0-9, 10-19 and 20-29.
    expect(value(1, 5)).toBe('0-9');
    expect(value(2, 5)).toBe('10-19');
    expect(value(3, 5)).toBe('20-29');
    controller.destroy();
  });

  test('cancelling does not create a pivot table', () => {
    const { controller } = setup();
    clickCheckbox(screen.getAllByTestId('pivot-row-field')[0]);
    clickCheckbox(screen.getAllByTestId('pivot-value-field')[2]);
    fireEvent.click(screen.getByTestId('dialog-cancel-button'));
    expect(controller.getPivotTables()).toHaveLength(0);
    controller.destroy();
  });

  test('confirm is disabled until a value field is picked', () => {
    const { controller } = setup();
    expect(screen.getByTestId('dialog-confirm-button')).toBeDisabled();
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));
    expect(controller.getPivotTables()).toHaveLength(0);
    controller.destroy();
  });

  test('changing the aggregate and enabling grand totals writes the totals row', async () => {
    const { controller, value } = setup();
    clickCheckbox(screen.getAllByTestId('pivot-row-field')[0]);
    clickCheckbox(screen.getAllByTestId('pivot-value-field')[2]);
    await chooseSelectOption('pivot-value-agg-2', 'Count non-empty');
    clickCheckbox(screen.getByTestId('pivot-grand-totals'));
    fireEvent.change(screen.getByTestId('pivot-target'), { target: { value: 'F1' } });
    fireEvent.click(screen.getByTestId('dialog-confirm-button'));

    const tables = controller.getPivotTables();
    expect(tables).toHaveLength(1);
    expect(tables[0].valueFields).toEqual([{ col: 2, agg: 'counta' }]);
    expect(tables[0].showGrandTotals).toBe(true);
    expect(value(1, 6)).toBe(2);
    expect(value(2, 6)).toBe(1);
    expect(value(3, 5)).toBe('Grand Total');
    expect(value(3, 6)).toBe(3);
    controller.destroy();
  });
});
