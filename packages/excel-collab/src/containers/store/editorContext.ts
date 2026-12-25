import type { ICollaborationProvider, IController } from '../../types';
import type { MentionDirectoryEntry } from '../../types';
import type { CollaborationAwareness } from './context';

/**
 * Non-reactive dependencies (controller, provider, awareness) and collaboration
 * config held in a vanilla zustand store so all global data flows through zustand.
 * Controller is a mutable class instance — it is stored here for access, but
 * components should subscribe to the reactive UI stores (core, activeCell, etc.)
 * for state updates.
 */
export interface EditorContextStore {
  controller: IController;
  provider?: Partial<ICollaborationProvider>;
  awareness?: CollaborationAwareness;
  whenSynced?: Promise<void>;
  collaborative?: boolean;
  userName?: string;
  mentionDirectory?: MentionDirectoryEntry[];
}
