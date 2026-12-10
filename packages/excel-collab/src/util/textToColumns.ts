import Papa from 'papaparse';
import type { TextToColumnsOptions } from '../types';

function parseStandardDelimitedLine(
  text: string,
  delimiter: string,
  qualifier: string,
): string[] | undefined {
  if (
    !text ||
    qualifier.length !== 1 ||
    delimiter === qualifier ||
    Papa.BAD_DELIMITERS.includes(delimiter) ||
    /[\r\n]/.test(text) ||
    text.startsWith('\uFEFF')
  ) {
    return undefined;
  }
  let quoted = false;
  let fieldStarted = false;
  let closedQuote = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === qualifier) {
        if (text[index + 1] === qualifier) index++;
        else {
          quoted = false;
          closedQuote = true;
        }
      }
    } else if (char === delimiter) {
      fieldStarted = false;
      closedQuote = false;
    } else if (char === qualifier) {
      if (fieldStarted || closedQuote) return undefined;
      quoted = true;
      fieldStarted = true;
    } else {
      if (closedQuote) return undefined;
      fieldStarted = true;
    }
  }
  if (quoted) return undefined;
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    quoteChar: qualifier,
    escapeChar: qualifier,
  });
  return parsed.errors.length === 0 && parsed.data.length === 1 ? parsed.data[0] : undefined;
}

function splitDelimitedLine(
  text: string,
  delimiters: Set<string>,
  qualifier: string,
  consecutive: boolean,
): string[] {
  const result: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (qualifier && char === qualifier) {
      if (quoted && text[index + 1] === qualifier) {
        value += qualifier;
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && delimiters.has(char)) {
      result.push(value);
      value = '';
      if (consecutive) {
        while (delimiters.has(text[index + 1])) index++;
      }
    } else {
      value += char;
    }
  }
  result.push(value);
  return result;
}

export function splitTextToColumns(text: string, options: TextToColumnsOptions): string[] {
  if (options.type === 'fixedWidth') {
    const breaks = [
      ...new Set(options.breaks.filter((item) => Number.isInteger(item) && item > 0)),
    ].sort((a, b) => a - b);
    const result: string[] = [];
    let start = 0;
    for (const end of breaks) {
      result.push(text.slice(start, end));
      start = end;
    }
    result.push(text.slice(start));
    return result;
  }
  const delimiters = new Set(options.delimiters.filter((item) => item.length === 1));
  if (delimiters.size === 0) return [text];
  const qualifier = options.textQualifier ?? '"';
  if (delimiters.size === 1 && !options.consecutive) {
    const parsed = parseStandardDelimitedLine(text, [...delimiters][0], qualifier);
    if (parsed) return parsed;
  }
  return splitDelimitedLine(text, delimiters, qualifier, options.consecutive ?? false);
}
