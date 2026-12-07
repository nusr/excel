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
