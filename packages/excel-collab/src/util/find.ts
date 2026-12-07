import type { FindOptions } from '../types';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Regular expression for wildcard / regex searches, or undefined for plain text. Invalid
 * regular expressions fall back to matching nothing.
 */
export function buildFindPattern(options: FindOptions, global = false): RegExp | undefined {
  if (!options.mode || options.mode === 'plain') return undefined;
  let source: string;
  if (options.mode === 'wildcard') {
    source = options.query
      .split(/([*?])/)
      .map((part) => (part === '*' ? '.*' : part === '?' ? '.' : escapeRegExp(part)))
      .join('');
  } else {
    source = options.query;
  }
  if (options.wholeCell) source = `^(?:${source})$`;
  const flags = `${options.matchCase ? '' : 'i'}${global ? 'g' : ''}${options.mode === 'regex' ? 's' : ''}`;
  try {
    return new RegExp(source, flags);
  } catch {
    return /(?!)/;
  }
}
