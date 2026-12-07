import type { CustomItem } from '../types';
import { widthOrHeightKeyToData } from './util';

/**
 * Sizes along one axis (rows or columns) where most entries use a default size.
 * Only customized indices are stored, so range sums are O(log k) for k customized
 * indices instead of O(n) for n rows/columns.
 */
export class AxisSizes {
  private readonly sizes = new Map<number, number>();
  private indices: number[] = [];
  // prefix[i] = sum of (size - defaultSize) for indices[0..i)
  private prefix: number[] = [0];
  constructor(private readonly defaultSize: number) {}

  static fromCustomItems(
    defaultSize: number,
    items: Record<string, CustomItem> | undefined,
    sheetId: string,
    zoom = 1,
  ): AxisSizes {
    const result = new AxisSizes(defaultSize * zoom);
    for (const [key, item] of Object.entries(items ?? {})) {
      const { sheetId: id, rowOrCol } = widthOrHeightKeyToData(key);
      if (id !== sheetId || rowOrCol < 0 || !item) continue;
      result.sizes.set(rowOrCol, item.isHide ? 0 : item.len * zoom);
    }
    result.rebuild();
    return result;
  }

  /** Overrides the size of an index, e.g. rows hidden by a filter. Call `rebuild` afterwards. */
  set(index: number, size: number) {
    this.sizes.set(index, size);
  }

  rebuild() {
    this.indices = [...this.sizes.keys()].sort((a, b) => a - b);
    this.prefix = [0];
    for (const index of this.indices) {
      this.prefix.push(
        this.prefix[this.prefix.length - 1] + this.sizes.get(index)! - this.defaultSize,
      );
    }
  }

  get(index: number): number {
    return this.sizes.get(index) ?? this.defaultSize;
  }

  /** Sum of sizes for indices in [start, end). */
  sum(start: number, end: number): number {
    if (end <= start) return 0;
    return (end - start) * this.defaultSize + this.deltaBefore(end) - this.deltaBefore(start);
  }

  /**
   * Index of the entry containing `offset` among the first `count` entries, clamped to the
   * last one. Zero-sized entries that end exactly at `offset` are skipped.
   */
  indexAt(offset: number, count: number): number {
    if (offset <= 0 || count <= 0) return 0;
    let low = 0;
    let high = count;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.sum(0, mid) < offset) low = mid + 1;
      else high = mid;
    }
    const index = this.sum(0, low) === offset ? low : low - 1;
    return Math.min(index, count - 1);
  }

  private deltaBefore(index: number): number {
    let low = 0;
    let high = this.indices.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.indices[mid] < index) low = mid + 1;
      else high = mid;
    }
    return this.prefix[low];
  }
}
