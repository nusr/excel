import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { ExcelEditor, StateContext, createTestContextStore } from '../containers';
import { getEditorStores } from '../containers/store';
import { CommentDialog } from '../containers/canvas/dialogs/CommentDialog';
import { initHeadlessController } from '../controller/headless';
import { getCommentItems } from '../util';
import './global.mock';

function stubAwareness(states = new Map<number, Record<string, unknown>>()) {
  const handlers = new Set<() => void>();
  return {
    states,
    getStates: () => states,
    on: (_: 'update', handler: () => void) => handlers.add(handler),
    off: (_: 'update', handler: () => void) => handlers.delete(handler),
    setLocalStateField: vi.fn(),
    emit: () => handlers.forEach((handler) => handler()),
  };
}

test('mentioning a collaborator stores the name and publishes a notice', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const awareness = stubAwareness();
  const range = {
    sheetId: controller.getCurrentSheetId(),
    row: 0,
    col: 1,
    rowCount: 1,
    colCount: 1,
  };
  const user = getEditorStores(controller).user.getState();
  user.setClientId(7);
  user.setUsers([{ clientId: 42, range }]);
  render(
    <StateContext.Provider value={createTestContextStore(controller, { awareness })}>
      <CommentDialog range={range} onClose={() => {}} />
    </StateContext.Provider>,
  );
  fireEvent.click(screen.getByTestId('comment-mention'));
  const input = screen.getByTestId('comment-input') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: `${input.value}please check` } });
  fireEvent.click(screen.getByTestId('dialog-confirm-button'));

  const [item] = getCommentItems(controller.getCell(range)?.comment);
  expect(item).toMatchObject({ text: '@User 42 please check', mentions: ['User 42'] });
  expect(awareness.setLocalStateField).toHaveBeenCalledWith(
    'mention',
    expect.objectContaining({ to: [42], from: 'User 7', cell: 'Sheet1!B1' }),
  );
  controller.destroy();
});

test('external directory mentions emit a host notification without exposing it through awareness', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const awareness = stubAwareness();
  const range = {
    sheetId: controller.getCurrentSheetId(),
    row: 0,
    col: 0,
    rowCount: 1,
    colCount: 1,
  };
  const notification = vi.fn();
  controller.on('mention', notification);
  render(
    <StateContext.Provider
      value={createTestContextStore(controller, {
        awareness,
        mentionDirectory: [{ id: 'ops-1', name: 'Ops Team', email: 'ops@example.test' }],
      })}
    >
      <CommentDialog range={range} onClose={() => {}} />
    </StateContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '@Ops Team' }));
  const input = screen.getByTestId('comment-input') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: `${input.value}please review` } });
  fireEvent.click(screen.getByTestId('dialog-confirm-button'));

  expect(notification).toHaveBeenCalledWith(
    expect.objectContaining({
      recipients: [{ id: 'directory:ops-1', name: 'Ops Team', email: 'ops@example.test' }],
      cell: 'Sheet1!A1',
      text: '@Ops Team please review',
    }),
  );
  expect(awareness.setLocalStateField).not.toHaveBeenCalled();
  controller.destroy();
});

test('a notice addressed to this client shows a toast once', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const awareness = stubAwareness();
  const toast = vi.fn();
  controller.on('toastMessage', toast);
  act(() => {
    render(
      <StateContext.Provider value={createTestContextStore(controller, { awareness })}>
        <ExcelEditor />
      </StateContext.Provider>,
    );
  });
  const self = controller.getHooks().doc.clientID;
  awareness.states.set(99, {
    mention: { id: 'n1', to: [self], from: 'User 99', cell: 'Sheet1!A1', text: 'hi' },
  });
  act(() => awareness.emit());
  act(() => awareness.emit());
  const mentions = toast.mock.calls.filter(([arg]) => String(arg.message).includes('User 99'));
  expect(mentions).toHaveLength(1);
  expect(mentions[0][0]).toMatchObject({ type: 'info' });
  controller.destroy();
});

test('mentions written while away are reported once when the editor loads', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const sheetId = controller.getCurrentSheetId();
  const range = { sheetId, row: 1, col: 2, rowCount: 1, colCount: 1 };
  controller.updateCellMeta(
    {
      comment: [
        { id: 'c1', author: 'Ann', text: '@Bob look', time: Date.now() + 1000, mentions: ['Bob'] },
      ],
    },
    range,
  );
  localStorage.removeItem(`excel-collab-mentions-seen:${controller.getHooks().doc.guid}`);
  const toast = vi.fn();
  controller.on('toastMessage', toast);
  const mount = () =>
    render(
      <StateContext.Provider value={createTestContextStore(controller, { userName: 'Bob' })}>
        <ExcelEditor />
      </StateContext.Provider>,
    );
  let view!: ReturnType<typeof render>;
  act(() => {
    view = mount();
  });
  const offline = () => toast.mock.calls.filter(([arg]) => String(arg.message).includes('Ann'));
  expect(offline()).toHaveLength(1);
  expect(offline()[0][0].message).toContain('Sheet1!C2');
  expect(getEditorStores(controller).user.getState().userName).toBe('Bob');
  view.unmount();
  act(() => {
    mount();
  });
  expect(offline()).toHaveLength(1);
  controller.destroy();
});
