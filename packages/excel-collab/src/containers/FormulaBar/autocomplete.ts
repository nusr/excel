import { FORMULA_FUNCTION_NAMES, FORMULA_SIGNATURES } from '../../util';

export type Suggestion = {
  /** Function names matching the token under the caret. */
  items: string[];
  /** Range of that token inside the editor value. */
  start: number;
  end: number;
  /** Signature of the innermost open function call, if any. */
  hint?: string;
};

export type FormulaReferenceToken = {
  start: number;
  end: number;
  color: string;
};

const MAX_ITEMS = 8;
const identifier = /[A-Za-z_][A-Za-z0-9_.]*$/;
const referencePattern = new RegExp(
  `(?:(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?\\$?[A-Za-z]{1,3}\\$?\\d+(?::\\$?[A-Za-z]{1,3}\\$?\\d+)?`,
  'g',
);
const referenceColors = ['#d32f2f', '#1976d2', '#388e3c', '#8e24aa', '#ef6c00', '#00838f'];

function isValidCellReference(address: string): boolean {
  const column = address
    .replace(/\$/g, '')
    .match(/^[A-Za-z]+/)?.[0]
    .toUpperCase();
  const row = Number(address.match(/\d+$/)?.[0]);
  if (!column || !Number.isInteger(row) || row < 1 || row > 1_048_576) return false;
  const columnNumber = [...column].reduce(
    (value, letter) => value * 26 + letter.charCodeAt(0) - 64,
    0,
  );
  return columnNumber <= 16_384;
}

export function getFormulaReferenceTokens(text: string): FormulaReferenceToken[] {
  const tokens: FormulaReferenceToken[] = [];
  let inString = false;
  let scanFrom = 0;
  referencePattern.lastIndex = 0;
  for (const match of text.matchAll(referencePattern)) {
    const start = match.index ?? 0;
    for (let i = scanFrom; i < start; i++) {
      if (text[i] !== '"') continue;
      if (inString && text[i + 1] === '"') {
        i++;
      } else {
        inString = !inString;
      }
    }
    scanFrom = start + match[0].length;
    const before = text[start - 1] ?? '';
    const after = text[scanFrom] ?? '';
    const address = match[0].slice(match[0].lastIndexOf('!') + 1);
    if (
      inString ||
      /[A-Za-z0-9_.]/.test(before) ||
      /[A-Za-z0-9_.]/.test(after) ||
      !address.split(':').every(isValidCellReference)
    ) {
      continue;
    }
    tokens.push({
      start,
      end: scanFrom,
      color: referenceColors[tokens.length % referenceColors.length],
    });
  }
  return tokens;
}

/** Bounds of the argument containing the caret in the innermost function call. */
export function activeFormulaArgument(text: string, caret: number): [number, number] | undefined {
  const stack: Array<{ start: number; isFunction: boolean }> = [];
  let result: [number, number] | undefined;
  let resultDepth = -1;
  let quote = '';
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote) {
        if (text[i + 1] === quote) i++;
        else quote = '';
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '(' || char === '{') {
      stack.push({
        start: i + 1,
        isFunction: char === '(' && Boolean(identifier.exec(text.slice(0, i))),
      });
    } else if (char === ',' || char === ';' || char === ')' || char === '}' || i === text.length) {
      const frame = stack.at(-1);
      if (
        frame &&
        frame.isFunction &&
        caret >= frame.start &&
        caret <= i &&
        stack.length > resultDepth
      ) {
        result = [frame.start, i];
        resultDepth = stack.length;
      }
      if (frame && (char === ',' || char === ';')) frame.start = i + 1;
      else if (char === ')' || char === '}') stack.pop();
      else if (i === text.length) {
        for (let depth = stack.length - 2; depth >= 0; depth--) {
          const outer = stack[depth];
          if (outer.isFunction && caret >= outer.start && caret <= i && depth + 1 > resultDepth) {
            result = [outer.start, i];
            resultDepth = depth + 1;
          }
        }
      }
    }
  }
  return result;
}

/** Name of the innermost function whose argument list is still open at `caret`. */
export function openFunctionAt(text: string, caret: number): string | undefined {
  let depth = 0;
  let quoted = false;
  for (let i = caret - 1; i >= 0; i--) {
    const char = text[i];
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (char === ')') depth++;
    else if (char === '(') {
      if (depth === 0) {
        const name = identifier.exec(text.slice(0, i))?.[0];
        return name ? name.toUpperCase() : undefined;
      }
      depth--;
    }
  }
  return undefined;
}

export function getSuggestion(text: string, caret: number): Suggestion | undefined {
  if (!text.startsWith('=')) return undefined;
  const before = text.slice(0, caret);
  // Never suggest inside string literals.
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return undefined;
  const token = identifier.exec(before)?.[0] ?? '';
  const start = caret - token.length;
  const previous = before[start - 1] ?? '';
  const atOperand = start === 1 || /[\s(,+\-*/^&=<>:;{]/.test(previous);
  const upper = token.toUpperCase();
  const items =
    token && atOperand && !/^\d/.test(token)
      ? FORMULA_FUNCTION_NAMES.filter((name) => name.startsWith(upper) && name !== upper).slice(
          0,
          MAX_ITEMS,
        )
      : [];
  const open = openFunctionAt(text, caret);
  const hint = open
    ? (FORMULA_SIGNATURES[open] ??
      (FORMULA_FUNCTION_NAMES.includes(open) ? `${open}(…)` : undefined))
    : undefined;
  if (items.length === 0 && !hint) return undefined;
  return { items, start, end: caret, hint };
}

/** Replaces the token with the chosen function and leaves the caret inside its parentheses. */
export function applySuggestion(
  text: string,
  suggestion: Suggestion,
  name: string,
): { text: string; caret: number } {
  const next = `${text.slice(0, suggestion.start)}${name}(${text.slice(suggestion.end)}`;
  return { text: next, caret: suggestion.start + name.length + 1 };
}
