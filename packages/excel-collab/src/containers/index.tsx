import styles from './index.module.css';
import { memo, useEffect, useMemo, useState } from 'react';
import FormulaBarContainer from './FormulaBar';
import ToolbarContainer from './ToolBar';
import CanvasContainer from './canvas';
import SheetBarContainer from './SheetBar';
import MenuBarContainer from './MenuBar';
import { getEditorStores, useExcel, useUserInfo } from './store';
import { useEditorRoot } from './hooks';
import { UserItem } from '../types';
import i18n from '../i18n';
import { useLanguage } from '../i18n/useLanguage';
import { RTL_LANGUAGE_LIST } from '../util/constant';
import { ProgressCircle } from '../component/ProgressCircle';
import { FindReplacePanel } from './FindReplace';
import {
  collectMentionNotices,
  collectOfflineMentions,
  getMentionsSeenAt,
  resolveUserName,
  setMentionsSeenAt,
} from '../util';

function useCollaboration() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const setFileInfo = useUserInfo((s) => s.setFileInfo);
  const { provider, controller, awareness, whenSynced, collaborative, userName } = useExcel();
  const resolvedUserName = useMemo(
    () => resolveUserName(userName, i18n.t('user-name')),
    [userName],
  );
  useEffect(() => {
    getEditorStores(controller).user.getState().setUserName(resolvedUserName);
  }, [controller, resolvedUserName]);
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setIsLoading(true);
      setError(undefined);
      if (whenSynced) await whenSynced;
      if (cancelled) return;
      if (provider) {
        const doc = controller.getHooks().doc;
        const file = await provider.getDocument?.(doc.guid);
        if (cancelled) return;
        const content = file?.content ?? '';
        if (content && !collaborative && controller.getSheetList().length === 0) {
          controller.fromJSON(JSON.parse(content));
        }
        setFileInfo(file?.id ?? doc.guid, file?.name ?? '');
      }
      if (controller.getSheetList().length === 0) {
        if (collaborative)
          throw new Error(
            'The collaboration server must initialize the workbook before the first sync',
          );
        controller.addFirstSheet();
      }
      setIsLoading(false);
    }
    init().catch((cause: unknown) => {
      if (!cancelled) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setIsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [controller, provider, whenSynced, collaborative, setFileInfo]);

  useEffect(() => {
    if (!awareness) {
      return;
    }
    const doc = controller.getHooks().doc;
    const userStore = getEditorStores(controller).user;
    const seenMentions = new Set<string>();
    // Notices present before we joined were not meant for this client id.
    collectMentionNotices(awareness.getStates(), doc.clientID, seenMentions);
    const handleAwareness = () => {
      for (const notice of collectMentionNotices(
        awareness.getStates(),
        doc.clientID,
        seenMentions,
      )) {
        // Seen live, so it must not be reported again as an offline mention.
        setMentionsSeenAt(doc.guid, Math.max(Date.now(), notice.time ?? 0));
        controller.emit('toastMessage', {
          type: 'info',
          message: i18n.t('mention-notice', {
            from: notice.from,
            cell: notice.cell,
            text: notice.text,
          }),
        });
      }
      const list: UserItem[] = [];
      for (const item of awareness.getStates().entries()) {
        const [key, value] = item;
        if (!value.range || key === doc.clientID) {
          continue;
        }
        const name = typeof value.user?.name === 'string' ? value.user.name : undefined;
        list.push({ clientId: key, range: value.range, ...(name ? { name } : {}) });
      }
      userStore.getState().setUsers(list);
    };
    awareness.setLocalStateField('user', { name: resolvedUserName });
    awareness.on('update', handleAwareness);
    handleAwareness();
    const offRange = controller.on('rangeChange', (range) => {
      awareness.setLocalStateField('range', range);
    });
    return () => {
      awareness.off('update', handleAwareness);
      offRange();
      awareness.setLocalStateField('range', null);
      awareness.setLocalStateField('mention', null);
      awareness.setLocalStateField('user', null);
      userStore.getState().setUsers([]);
    };
  }, [controller, awareness, resolvedUserName]);

  // Mentions written while this user was away are reported once the workbook is loaded.
  useEffect(() => {
    if (isLoading) return;
    const doc = controller.getHooks().doc;
    const since = getMentionsSeenAt(doc.guid);
    const model = controller.toJSON();
    const names = Object.fromEntries(
      Object.values(model.workbook).map((sheet) => [sheet.sheetId, sheet.name]),
    );
    const mentions = collectOfflineMentions(model.worksheets, names, resolvedUserName, since);
    const latest = mentions[mentions.length - 1];
    // Another client's clock may be ahead, so never fall behind the newest mention.
    setMentionsSeenAt(doc.guid, Math.max(Date.now(), latest?.time ?? 0));
    if (!latest) return;
    controller.emit('toastMessage', {
      type: 'info',
      message:
        mentions.length === 1
          ? i18n.t('mention-notice', latest)
          : i18n.t('mentions-offline', { ...latest, count: mentions.length }),
    });
    return () => setMentionsSeenAt(doc.guid, Date.now());
  }, [controller, isLoading, resolvedUserName]);

  return {
    isLoading,
    error,
  };
}

export type EditorProps = {
  style?: React.CSSProperties;
  menubarLeftChildren?: React.ReactNode;
  menubarRightChildren?: React.ReactNode;
  toolbarChildren?: React.ReactNode;
  sheetBarChildren?: React.ReactNode;
};
const ExcelEditor: React.FunctionComponent<EditorProps> = memo(
  ({ style, menubarLeftChildren, menubarRightChildren, toolbarChildren, sheetBarChildren }) => {
    const { isLoading, error } = useCollaboration();
    const rootRef = useEditorRoot<HTMLDivElement>();
    const language = useLanguage();
    useEffect(() => {
      const root = document.documentElement;
      if ((RTL_LANGUAGE_LIST as readonly string[]).includes(language)) {
        root.dataset.layoutDirection = 'rtl';
      } else {
        delete root.dataset.layoutDirection;
      }
    }, [language]);

    if (error) return <div role="alert">{i18n.t('initialization-failed', { message: error })}</div>;

    if (isLoading) {
      return <ProgressCircle value={60} size={64} isIndeterminate aria-label="Loading editor" />;
    }

    return (
      // Keyed by language: translated labels are read while rendering, so switching language
      // rebuilds the layout instead of reloading the page.
      <div
        key={language}
        className={styles['app-container']}
        data-testid="app-container"
        style={style}
        ref={rootRef}
      >
        <MenuBarContainer leftChildren={menubarLeftChildren} rightChildren={menubarRightChildren} />
        <ToolbarContainer>{toolbarChildren}</ToolbarContainer>
        <FormulaBarContainer />
        <CanvasContainer />
        <SheetBarContainer>{sheetBarChildren}</SheetBarContainer>
        <FindReplacePanel />
      </div>
    );
  },
);

ExcelEditor.displayName = 'ExcelEditor';

export * from './store';
export * from './MenuBar';
export { FindReplacePanel } from './FindReplace';
export {
  ExcelEditor,
  useCollaboration,
  ToolbarContainer,
  FormulaBarContainer,
  CanvasContainer,
  SheetBarContainer,
};
