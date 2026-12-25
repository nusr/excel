import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { createStore } from 'zustand/vanilla';
import type { IController } from '../../types';
import type { EditorContextStore } from './editorContext';

/**
 * The subset of y-protocols' `Awareness` used by the editor. Declared structurally so the
 * published types do not depend on y-protocols; an `Awareness` instance satisfies it.
 */
export interface CollaborationAwareness {
  getStates(): Map<number, { [key: string]: any }>;
  on(name: 'update', handler: (...args: any[]) => void): unknown;
  off(name: 'update', handler: (...args: any[]) => void): unknown;
  setLocalStateField(field: string, value: any): void;
}

/**
 * Backwards-compatible shape of what `useExcel()` returns. Components destructure
 * `{ controller, provider, awareness, ... }` — this type keeps that contract.
 */
export type StateContextValue = EditorContextStore;

/**
 * Per-instance routing layer: React Context only carries the StoreApi, so multiple
 * editors on one page each get their own zustand store. All actual data lives in
 * the zustand store, not in React state.
 */
export const StateContext = createContext<StoreApi<EditorContextStore> | undefined>(undefined);

/**
 * Hook to read the current editor's context store. Subscribes to zustand state,
 * so components that select `controller` get the controller instance, and
 * components that select reactive fields get re-rendered on change.
 */
export function useExcel(): StateContextValue;
export function useExcel<T>(selector: (state: EditorContextStore) => T): T;
export function useExcel<T>(selector?: (state: EditorContextStore) => T): T | StateContextValue {
  const store = useContext(StateContext);
  if (store === undefined) {
    throw new Error(`must use StateContext.Provider before`);
  }
  return useStore(store, selector ?? ((s) => s as unknown as T));
}

/**
 * Non-reactive accessor for the context store's controller. Use inside event
 * handlers / effects where you do not want subscription overhead.
 */
export function useExcelStore<T>(selector: (state: EditorContextStore) => T): T {
  const store = useContext(StateContext);
  if (store === undefined) {
    throw new Error(`must use StateContext.Provider before`);
  }
  return useStore(store, selector);
}

/** Creates a fresh context store for a new editor instance. */
export function createContextStore(initial: EditorContextStore): StoreApi<EditorContextStore> {
  return createStore<EditorContextStore>(() => initial);
}

/**
 * Test helper: wrap a controller (and optional extra context fields) into a
 * StoreApi suitable for <StateContext.Provider value={...}>.
 */
export function createTestContextStore(
  controller: IController,
  extra?: Partial<Omit<EditorContextStore, 'controller'>>,
): StoreApi<EditorContextStore> {
  return createContextStore({ controller, ...extra });
}
