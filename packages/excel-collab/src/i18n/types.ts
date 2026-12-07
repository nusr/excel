import type { TranslationKeys } from './locales/en-US';

export type { TranslationKeys };

type FilterKeys = Extract<TranslationKeys, `filter-${string}`>;

/** A translation file. Filter labels it leaves out fall back to English. */
export type LocaleDictionary = Record<Exclude<TranslationKeys, FilterKeys>, string> &
  Partial<Record<FilterKeys, string>>;
