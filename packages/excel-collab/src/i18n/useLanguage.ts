import { useSyncExternalStore } from 'react';
import i18n from './index';

const getLanguage = () => i18n.current;

/** The active UI language; the component re-renders when it changes. */
export function useLanguage() {
  return useSyncExternalStore(i18n.subscribe, getLanguage, getLanguage);
}
