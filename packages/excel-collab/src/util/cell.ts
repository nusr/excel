import type { CellMeta, CommentItem, ModelCellType, StyleType } from '../types';
import { CELL_META_KEYS } from './constant';

/** Separates a cell into its content, its style and its metadata (link, comment, validation). */
export function splitCell(cell: ModelCellType | undefined): {
  content: Pick<ModelCellType, 'value' | 'formula'>;
  style: Partial<StyleType>;
  meta: CellMeta;
} {
  const { value = '', formula, ...rest } = cell ?? { value: '' };
  const meta: CellMeta = {};
  const style: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(rest)) {
    if ((CELL_META_KEYS as readonly string[]).includes(key)) {
      if (item !== undefined) (meta as Record<string, unknown>)[key] = item;
    } else {
      style[key] = item;
    }
  }
  return {
    content: { value, ...(formula === undefined ? {} : { formula }) },
    style: style as Partial<StyleType>,
    meta,
  };
}

/** Options of a list validation whose source is inline (`a,b,c`) rather than a reference. */
export function parseInlineListSource(source: string): string[] | undefined {
  const trimmed = source.trim().replace(/^"(.*)"$/s, '$1');
  if (!trimmed) return [];
  if (
    /^(?:'[^']*'|[A-Za-z_][\w.]*)?!?\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/i.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed
    .split(',')
    .map((item) => item.trim())
    .filter((item, index, list) => item !== '' && list.indexOf(item) === index);
}

/** Normalizes a cell comment into a thread; legacy string notes become a single anonymous item. */
export function getCommentItems(comment: CellMeta['comment']): CommentItem[] {
  if (!comment) return [];
  if (typeof comment === 'string') return [{ id: 'legacy', author: '', text: comment, time: 0 }];
  return comment;
}

/** A thread is resolved when its first comment carries the flag. */
export function isCommentResolved(comment: CellMeta['comment']): boolean {
  return Boolean(getCommentItems(comment)[0]?.resolved);
}

/** Text shown for a comment in tooltips and exports. */
export function commentText(comment: CellMeta['comment']): string {
  return getCommentItems(comment)
    .map((item) => (item.author ? `${item.author}: ${item.text}` : item.text))
    .join('\n');
}

/** True for cells without content, style or metadata. */
export function isEmptyCell(cell: ModelCellType | undefined): boolean {
  if (!cell) return true;
  const { value, formula, ...rest } = cell;
  return (
    (value === '' || value === undefined) &&
    !formula &&
    Object.values(rest).every((item) => item === undefined)
  );
}
