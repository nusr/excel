import { createContext, useContext } from 'react';
import { IController, ICollaborationProvider } from '../../types';
import type { MentionDirectoryEntry } from '../../types';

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

export type StateContextValue = {
  controller: IController;
  provider?: Partial<ICollaborationProvider>;
  awareness?: CollaborationAwareness;
  whenSynced?: Promise<void>;
  collaborative?: boolean;
  /**
   * Stable display name used for comment authors and @mentions. When omitted a generated name
   * is remembered in localStorage, so offline mentions can still be matched next session.
   */
  userName?: string;
  /** Optional host directory, including recipients who are not currently connected. */
  mentionDirectory?: MentionDirectoryEntry[];
};

export const StateContext = createContext<StateContextValue | undefined>(undefined);

export function useExcel() {
  const state = useContext(StateContext);
  if (state === undefined) {
    throw new Error(`must use StateContext.Provider before`);
  }
  return state;
}
