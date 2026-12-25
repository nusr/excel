import { ERROR_SET } from './constant';

/** Returns the spreadsheet error code (e.g. `#REF!`) carried by `err`, if any. */
export const anyError = (err: unknown) => {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string' || err instanceof String
        ? String(err)
        : undefined;
  return [...ERROR_SET].find((value) => value === message);
};

/**
 * Canonical lookup key for an external workbook reference such as `[Book.xlsx]`,
 * `'[Sales 2025]'` or `[C:\reports\Book.xlsx]`: the quotes, brackets and any directory part are
 * dropped and the remaining file name is lower-cased, matching how Excel resolves links.
 */
export function normalizeExternalWorkbookName(workbook: string): string {
  const inner = workbook
    .trim()
    .replace(/^'+|'+$/g, '')
    .replace(/^\[|\]$/g, '');
  return (inner.replace(/\\/g, '/').split('/').pop() ?? inner).trim().toLowerCase();
}
