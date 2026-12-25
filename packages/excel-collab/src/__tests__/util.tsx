import { screen, fireEvent, render, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExcelEditor, StateContext, createTestContextStore } from '../containers';
import { initHeadlessController } from '../controller/headless';
import { getEditorStores, type RibbonTab } from '../containers/store';
import type { IController } from '../types';

/** Switches the ribbon tab, like clicking a tab in the menubar. */
export function activateRibbonTab(controller: IController, tab: RibbonTab) {
  act(() => {
    getEditorStores(controller).core.getState().setRibbonTab(tab);
  });
}

export function type(content: string, isEnter = true) {
  fireEvent.click(screen.getByTestId('formula-editor-trigger'));
  fireEvent.change(screen.getByTestId('formula-editor'), {
    target: { value: content },
  });

  fireEvent.keyDown(screen.getByTestId('formula-editor'), {
    key: isEnter ? 'Enter' : 'Tab',
  });
  if (isEnter) {
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
  } else {
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
  }
}

export async function chooseSelectOption(testId: string, label: string | RegExp) {
  const user = userEvent.setup();
  const select = screen.getByTestId(testId);
  await user.click(select.querySelector('button')!);
  await user.click(await screen.findByRole('option', { name: label }));
}

export function extractDataFromTransform(
  transform: string,
  type: 'translateX' | 'translateY' | 'rotate',
): number {
  const p = type === 'rotate' ? 'deg' : 'px';
  const reg = new RegExp(type + `\\((\\d+)${p}\\)`);
  const t = transform.match(reg) ?? [];
  return Number(t[1]);
}

export async function renderComponent() {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  act(() => {
    render(
      <StateContext.Provider value={createTestContextStore(controller)}>
        <ExcelEditor />
      </StateContext.Provider>,
    );
  });
  controller.setCanvasSize({ top: 144, left: 0, width: 1300, height: 500 });
  return { controller };
}
