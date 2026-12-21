import english from './locales/en-US';
import type { LocaleDictionary, TranslationKeys } from './types';
import type { LanguageType } from '../types';
import { LANGUAGE_LIST } from '../util/constant';

const languageKey = 'excel-language';
const defaultLanguage = 'en-US';

// English ships with the editor; every other language is fetched the first time it is used.
const loaders: Record<
  Exclude<LanguageType, typeof defaultLanguage>,
  () => Promise<{ default: LocaleDictionary }>
> = {
  'zh-CN': () => import('./locales/zh-CN'),
  'fr-FR': () => import('./locales/fr-FR'),
  'zh-HK': () => import('./locales/zh-HK'),
  'ja-JP': () => import('./locales/ja-JP'),
  'ko-KR': () => import('./locales/ko-KR'),
  'es-ES': () => import('./locales/es-ES'),
  'de-DE': () => import('./locales/de-DE'),
  'it-IT': () => import('./locales/it-IT'),
  'pt-BR': () => import('./locales/pt-BR'),
  'pt-PT': () => import('./locales/pt-PT'),
  'nl-NL': () => import('./locales/nl-NL'),
  'ar-EG': () => import('./locales/ar-EG'),
  'ar-SA': () => import('./locales/ar-SA'),
};

function i18nConfig() {
  const dictionaries = new Map<LanguageType, LocaleDictionary>([[defaultLanguage, english]]);
  const listeners = new Set<() => void>();
  let currentLanguage: LanguageType = defaultLanguage;
  // Only the most recent request may switch the language once its dictionary arrives.
  let requested: LanguageType = defaultLanguage;

  function getLanguage(lang?: string | null): LanguageType {
    const selectedLang = lang || (typeof navigator === 'undefined' ? '' : navigator.language);
    if (!selectedLang) return defaultLanguage;
    if (LANGUAGE_LIST.includes(selectedLang as LanguageType)) {
      return selectedLang as LanguageType;
    }
    return LANGUAGE_LIST.find((v) => v.includes(selectedLang)) ?? defaultLanguage;
  }

  function apply(language: LanguageType) {
    if (language === currentLanguage) return;
    currentLanguage = language;
    for (const listener of listeners) listener();
  }

  async function activate(language: LanguageType): Promise<void> {
    requested = language;
    if (language !== defaultLanguage && !dictionaries.has(language)) {
      const module = await loaders[language]();
      dictionaries.set(language, module.default);
    }
    if (requested === language) apply(language);
  }

  function remembered(): LanguageType {
    return getLanguage(
      typeof localStorage === 'undefined' ? null : localStorage.getItem(languageKey),
    );
  }

  return {
    /** Whether `init` can activate the remembered language without fetching anything. */
    isLoaded: () => dictionaries.has(remembered()),
    /** Switches language and remembers the choice. Resolves once the new language is active. */
    changeLanguage: (lang: LanguageType): Promise<void> => {
      const language = getLanguage(lang);
      localStorage.setItem(languageKey, language);
      return activate(language);
    },
    /** Activates the remembered (or browser) language. Resolves once it is active. */
    init: (): Promise<void> => activate(remembered()),
    t: (key: TranslationKeys, options: Record<string, string | number> = {}) => {
      const template = dictionaries.get(currentLanguage)?.[key] ?? english[key];
      if (!template) {
        throw new Error(`i18n not found key: "${key}"`);
      }
      return template.replace(/{{([a-z]+)}}/gi, (_, name: string) => {
        if (name in options) {
          return String(options[name]);
        }
        throw new Error(`i18n.t not found key: "${name}"`);
      });
    },
    /** Calls `listener` whenever the active language changes. Returns an unsubscribe function. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get current() {
      return currentLanguage;
    },
  };
}

const i18n = i18nConfig();

export type { TranslationKeys, LocaleDictionary };

export default i18n;
