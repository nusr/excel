export type StructuredReferenceSection = 'all' | 'data' | 'headers' | 'totals' | 'thisRow';

export type StructuredReference = {
  tableName: string;
  columnName?: string;
  section: StructuredReferenceSection;
};

const sectionNames: Record<StructuredReferenceSection, string> = {
  all: '#All',
  data: '#Data',
  headers: '#Headers',
  totals: '#Totals',
  thisRow: '#This Row',
};

function splitParts(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '[') depth++;
    else if (source[index] === ']') {
      let runEnd = index;
      while (source[runEnd] === ']') runEnd++;
      const runLength = runEnd - index;
      let closeCount = Math.min(depth, runLength);
      while ((runLength - closeCount) % 2 !== 0) closeCount--;
      depth -= closeCount;
      index = runEnd - 1;
    } else if (source[index] === ',' && depth === 0) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
    if (depth < 0) return [];
  }
  if (depth !== 0) return [];
  parts.push(source.slice(start));
  return parts;
}

function unwrap(source: string): string {
  const value = source.trim();
  return value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
}

export function parseStructuredReference(source: string): StructuredReference | undefined {
  const firstBracket = source.indexOf('[');
  if (firstBracket < 0 || !source.endsWith(']')) return undefined;
  const tableName = source.slice(0, firstBracket);
  const body = source.slice(firstBracket + 1, -1);
  const parts = splitParts(body);
  if (!parts.length) return undefined;

  let section: StructuredReferenceSection = 'data';
  let columnName: string | undefined;
  for (const part of parts) {
    const value = unwrap(part).trim();
    const selector = value.toLowerCase();
    if (selector.startsWith('#')) {
      if (selector === '#all') section = 'all';
      else if (selector === '#data') section = 'data';
      else if (selector === '#headers') section = 'headers';
      else if (selector === '#totals') section = 'totals';
      else if (selector === '#this row') section = 'thisRow';
      else if (selector.startsWith('#') && !part.trim().startsWith('[')) {
        return undefined;
      } else {
        const name = unwrap(part).replace(/]]/g, ']');
        if (!name || columnName) return undefined;
        columnName = name;
      }
      if (
        selector !== '#all' &&
        selector !== '#data' &&
        selector !== '#headers' &&
        selector !== '#totals' &&
        selector !== '#this row'
      ) {
        continue;
      }
      continue;
    }
    const rowColumn = value.startsWith('@');
    const name = unwrap(rowColumn ? value.slice(1) : value).replace(/]]/g, ']');
    if (!name || columnName) return undefined;
    columnName = name;
    if (rowColumn) section = 'thisRow';
  }
  return { tableName, columnName, section };
}

export function formatStructuredReference(reference: StructuredReference): string {
  const { tableName, columnName, section } = reference;
  const escapedColumn = columnName?.replace(/]/g, ']]');
  if (section === 'thisRow' && columnName) {
    const rowColumn = /[,[\]#]/.test(columnName) ? `@[${escapedColumn}]` : `@${escapedColumn}`;
    return `${tableName}[${rowColumn}]`;
  }
  if (section === 'data' && columnName) {
    const column = /[,[\]#]/.test(columnName) ? `[${escapedColumn}]` : escapedColumn;
    return `${tableName}[${column}]`;
  }

  const parts: string[] = [];
  if (section !== 'data' || !columnName) parts.push(sectionNames[section]);
  if (columnName) parts.push(`[${escapedColumn}]`);
  return `${tableName}[${parts.join(',')}]`;
}
