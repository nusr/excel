import type { TextToColumnsOptions } from '../types';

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
  return splitDelimitedLine(
    text,
    delimiters,
    options.textQualifier ?? '"',
    options.consecutive ?? false,
  );
}
