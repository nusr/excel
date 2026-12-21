import type { TranslationKeys } from './locales/en-US';

export type { TranslationKeys };

type FilterKeys = Extract<TranslationKeys, `filter-${string}`>;
type FallbackKeys =
  | FilterKeys
  | Extract<TranslationKeys, `page-${string}`>
  | Extract<TranslationKeys, `ribbon-${string}`>;

/** Filter and page-setting labels may fall back to English. */
export type LocaleDictionary = Record<Exclude<TranslationKeys, FallbackKeys>, string> &
  Partial<Record<FallbackKeys, string>>;
