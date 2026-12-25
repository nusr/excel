import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { IController, ModelJSON } from '../../types';
import { createToastQueue, type EditorToastQueue } from '../../component/Toast';
import { createActiveCellStore, type CellStoreType } from './activeCell';
import { createCoreStore, type CoreStore, type CoreStoreAction } from './core';
import { createScrollStore, type ScrollStore } from './scroll';
import { createStyleStore, type StyleStoreType } from './style';
import { createUserInfoStore, type UserInfo, type UserInfoAction } from './user';
import type { EditorContextStore } from './editorContext';
import { useExcelStore } from './context';

/** UI state owned by a single editor instance. */
export type EditorStores = {
  /** Non-reactive dependencies: controller, provider, awareness, collaboration config. */
  context: StoreApi<EditorContextStore>;
  core: StoreApi<CoreStore & CoreStoreAction>;
  activeCell: StoreApi<CellStoreType>;
  document: StoreApi<{ snapshot: ModelJSON }>;
  scroll: StoreApi<ScrollStore>;
  style: StoreApi<StyleStoreType>;
  user: StoreApi<UserInfo & UserInfoAction>;
  toast: EditorToastQueue;
};

const storesByController = new WeakMap<IController, EditorStores>();

/**
 * Returns the UI stores of the editor driven by `controller`, creating them on
 * first use. `initial` provides the non-reactive dependencies that live in the
 * context store (controller, provider, awareness, etc.).
 */
export function getEditorStores(
  controller: IController,
  initial?: Omit<EditorContextStore, 'controller'>,
): EditorStores {
  let stores = storesByController.get(controller);
  if (!stores) {
    stores = {
      context: createStore<EditorContextStore>(() => ({
        controller,
        ...initial,
      })),
      core: createCoreStore(),
      activeCell: createActiveCellStore(),
      document: createStore(() => ({ snapshot: controller.model.getRoot().snapshot() })),
      scroll: createScrollStore(),
      style: createStyleStore(),
      user: createUserInfoStore(),
      toast: createToastQueue(),
    };
    const sheetId = controller.getCurrentSheetId();
    const range = controller.getActiveRange().range;
    stores.core.setState({ currentSheetId: sheetId });
    stores.activeCell.setState({
      row: range.row,
      col: range.col,
      rowCount: range.rowCount,
      colCount: range.colCount,
      cell: controller.getCell(range),
    });
    storesByController.set(controller, stores);
  } else if (initial) {
    // Update non-reactive dependencies if they changed (e.g. userName).
    stores.context.setState(initial);
  }
  return stores;
}

/**
 * Returns the EditorStores for the current editor instance. Reads the controller
 * from the context store (zustand) — no longer depends on React Context.
 */
export function useEditorStores(): EditorStores {
  const controller = useExcelStore((s) => s.controller);
  return getEditorStores(controller);
}

function createStoreHook<S>(pick: (stores: EditorStores) => StoreApi<S>) {
  function useEditorStore(): S;
  function useEditorStore<T>(selector: (state: S) => T): T;
  function useEditorStore<T>(selector?: (state: S) => T) {
    return useStore(pick(useEditorStores()), selector ?? ((state: S) => state as unknown as T));
  }
  return useEditorStore;
}

export const useCoreStore = createStoreHook((stores) => stores.core);
export const useActiveCell = createStoreHook((stores) => stores.activeCell);
export const useScrollStore = createStoreHook((stores) => stores.scroll);
export const useStyleStore = createStoreHook((stores) => stores.style);
export const useUserInfo = createStoreHook((stores) => stores.user);
