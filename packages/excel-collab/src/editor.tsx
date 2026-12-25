import { ExcelEditor, EditorProps, StateContext, createContextStore } from './containers';
import type { EditorContextStore } from './containers/store/editorContext';
import { memo, useEffect, useState } from 'react';
import { initController } from './controller/init';
import Worker from './worker?worker&inline';
import { Doc } from 'yjs';
import i18n from './i18n';

export type DocConfig = ConstructorParameters<typeof Doc>[0];

export type ExcelProps = EditorProps & {
  doc?: Doc;
  docConfig?: DocConfig;
} & Pick<
    EditorContextStore,
    'provider' | 'awareness' | 'whenSynced' | 'userName' | 'mentionDirectory'
  >;

export const Excel: React.FunctionComponent<ExcelProps> = memo((props) => {
  const { doc, provider, awareness, docConfig, whenSynced, userName, mentionDirectory } = props;

  // `key` bumps on every controller recreation so controller-bound UI remounts.
  const [editor, setEditor] = useState<
    { store: ReturnType<typeof createContextStore>; key: number } | undefined
  >(undefined);
  // Wait for the remembered language so the editor does not flash English first.
  const [languageReady, setLanguageReady] = useState(i18n.isLoaded);

  useEffect(() => {
    let cancelled = false;
    i18n
      .init()
      .catch((error: unknown) => console.error('Failed to load translations', error))
      .then(() => {
        if (!cancelled) setLanguageReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let realDoc: Doc | undefined = undefined;

    if (doc) {
      realDoc = doc;
    } else {
      realDoc = docConfig ? new Doc(docConfig) : new Doc();
    }

    const worker = new Worker();
    try {
      const controller = initController({
        worker,
        doc: realDoc,
      });
      const store = createContextStore({
        controller,
        provider,
        awareness,
        whenSynced,
        collaborative: Boolean(doc),
        userName,
        mentionDirectory,
      });
      setEditor((prev) => ({ store, key: (prev?.key ?? 0) + 1 }));
      return () => {
        controller.destroy();
        worker.terminate();
        if (!doc) realDoc.destroy();
      };
    } catch (error) {
      worker.terminate();
      if (!doc) realDoc.destroy();
      throw error;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, provider, awareness, whenSynced, docConfig]);

  // The display name / mention directory can change without recreating the controller.
  useEffect(() => {
    editor?.store.setState({ userName, mentionDirectory });
  }, [editor, userName, mentionDirectory]);

  return (
    <StateContext.Provider value={editor?.store}>
      {editor && languageReady && <ExcelEditor key={editor.key} {...props} />}
    </StateContext.Provider>
  );
});

Excel.displayName = 'Excel';
