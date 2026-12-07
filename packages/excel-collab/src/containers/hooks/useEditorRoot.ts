import { useLayoutEffect, useState } from 'react';
import { registerEditorRoot } from '../../canvas/editorScope';
import { useExcel } from '../store/context';

/**
 * Returns a ref callback. The element it is attached to counts as part of this editor, so
 * keyboard and clipboard shortcuts only apply while the user is working inside it.
 */
export function useEditorRoot<T extends HTMLElement>() {
  const { controller } = useExcel();
  const [element, setElement] = useState<T | null>(null);
  useLayoutEffect(() => {
    if (element) return registerEditorRoot(controller, element);
  }, [controller, element]);
  return setElement;
}
