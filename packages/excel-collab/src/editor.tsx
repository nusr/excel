import { ExcelEditor, EditorProps, StateContext, StateContextValue } from './containers';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { initController } from './controller/init';
import Worker from './worker?worker&inline';
import { Doc } from 'yjs';
import i18n from './i18n';

export type DocConfig = ConstructorParameters<typeof Doc>[0];

export type ExcelProps = EditorProps & {
  doc?: Doc;
  docConfig?: DocConfig;
} & Pick<
    StateContextValue,
    'provider' | 'awareness' | 'whenSynced' | 'userName' | 'mentionDirectory'
  >;

export const Excel: React.FunctionComponent<ExcelProps> = memo((props) => {
  const { doc, provider, awareness, docConfig, whenSynced } = props;

  const [value, setValue] = useState<(StateContextValue & { editorKey: number }) | undefined>(
    undefined,
  );
  const generation = useRef(0);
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
      setValue({
        controller,
        provider,
        awareness,
        whenSynced,
        collaborative: Boolean(doc),
        editorKey: ++generation.current,
      });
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
  }, [doc, provider, awareness, whenSynced, docConfig]);

  // The display name can change without recreating the controller.
  const contextValue = useMemo(
    () =>
      value
        ? {
            ...value,
            userName: props.userName,
            mentionDirectory: props.mentionDirectory,
          }
        : undefined,
    [value, props.userName, props.mentionDirectory],
  );

  return (
    <StateContext.Provider value={contextValue}>
      {value && languageReady && <ExcelEditor key={value.editorKey} {...props} />}
    </StateContext.Provider>
  );
});

Excel.displayName = 'Excel';
