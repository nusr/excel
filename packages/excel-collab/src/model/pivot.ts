import { v4 } from 'uuid';
import { Map as YMap } from 'yjs';
import type {
  IPivotTable,
  IModel,
  IRange,
  PivotTableItem,
  PivotGroupField,
  PivotValueField,
  PivotFilter,
  TypedMap,
  ResultType,
  ModelJSON,
  StyleType,
} from '../types';
import { buildPivotTable } from '../util/pivot';

function overlap(a: IRange, b: IRange): boolean {
  return (
    a.sheetId === b.sheetId &&
    a.row < b.row + b.rowCount &&
    b.row < a.row + a.rowCount &&
    a.col < b.col + b.colCount &&
    b.col < a.col + a.colCount
  );
}

function pivotName(existing: Set<string>, preferred?: string): string {
  const normalize = (raw: string) => {
    let n = raw.trim().replace(/[^A-Za-z0-9_.]/g, '_');
    if (!/^[A-Za-z_\\]/.test(n) || /^[A-Za-z]{1,3}\d+$/.test(n)) n = `PivotTable_${n}`;
    return n.slice(0, 255);
  };
  const base = normalize(preferred || 'PivotTable');
  if (!existing.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base.slice(0, 255 - String(i).length)}${i}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
}

export class PivotTableManager implements IPivotTable {
  constructor(private readonly model: IModel) {}

  private root() {
    return this.model.getRoot();
  }

  // IBaseManager --------------------------------------------------------------
  fromJSON(json: ModelJSON): void {
    const root = this.root();
    root.get('pivotTables').clear();
    for (const [id, value] of Object.entries(json.pivotTables ?? {})) {
      root.bindRange(`pivotSource:${id}`, value.source);
      root.bindRange(`pivotTarget:${id}`, value.target);
      root.get('pivotTables').set(id, new YMap(Object.entries(value)) as TypedMap<PivotTableItem>);
    }
  }

  deleteAll(sheetId?: string): void {
    const root = this.root();
    const toDelete: string[] = [];
    for (const [id, stored] of root.get('pivotTables').entries() as IterableIterator<
      [string, TypedMap<PivotTableItem>]
    >) {
      const json = stored.toJSON();
      const source = root.range(`pivotSource:${id}`, json.source);
      if (!sheetId || (source && source.sheetId === sheetId)) {
        toDelete.push(id);
      }
    }
    for (const id of toDelete) this.deletePivotTable(id);
  }

  createPivotTable(
    source: IRange,
    target: IRange,
    options: Omit<PivotTableItem, 'id' | 'source' | 'target'>,
  ): PivotTableItem | undefined {
    const root = this.root();
    const existingNames = new Set<string>();
    for (const stored of root.get('pivotTables').values() as IterableIterator<
      TypedMap<PivotTableItem>
    >) {
      const n = stored.get('name');
      if (n) existingNames.add(String(n).toLowerCase());
    }
    const id = v4();
    const item: PivotTableItem = {
      id,
      name: pivotName(existingNames, options.name),
      source,
      target,
      headerRow: options.headerRow ?? true,
      rowFields: options.rowFields ?? [],
      colFields: options.colFields ?? [],
      valueFields: options.valueFields ?? [],
      filterFields: options.filterFields,
      showGrandTotals: options.showGrandTotals ?? false,
      ...(options.sortBy ? { sortBy: options.sortBy } : {}),
      ...(options.layout ? { layout: options.layout } : {}),
      ...(options.calculatedFields?.length ? { calculatedFields: options.calculatedFields } : {}),
      refreshOnCalc: options.refreshOnCalc ?? true,
    };
    if (item.valueFields.length === 0) return undefined;
    root.bindRange(`pivotSource:${id}`, source);
    root.bindRange(`pivotTarget:${id}`, target);
    root.get('pivotTables').set(id, new YMap(Object.entries(item)) as TypedMap<PivotTableItem>);
    this.refreshPivotTable(id);
    return item;
  }

  getPivotTables(sheetId?: string): PivotTableItem[] {
    const root = this.root();
    const result: PivotTableItem[] = [];
    for (const [id, stored] of root.get('pivotTables').entries() as IterableIterator<
      [string, TypedMap<PivotTableItem>]
    >) {
      const json = stored.toJSON();
      const source = root.range(`pivotSource:${id}`, json.source);
      const target = root.range(`pivotTarget:${id}`, json.target);
      if (!source || !target) continue;
      if (sheetId && source.sheetId !== sheetId && target.sheetId !== sheetId) continue;
      result.push({ ...json, source, target });
    }
    return result;
  }

  getPivotTable(id: string): PivotTableItem | undefined {
    const root = this.root();
    const stored = root.get('pivotTables').get(id) as TypedMap<PivotTableItem> | undefined;
    if (!stored) return undefined;
    const json = stored.toJSON();
    const source = root.range(`pivotSource:${id}`, json.source);
    const target = root.range(`pivotTarget:${id}`, json.target);
    if (!source || !target) return undefined;
    return { ...json, source, target };
  }

  updatePivotTable(id: string, value: Partial<Omit<PivotTableItem, 'id'>>): void {
    const root = this.root();
    const map = root.get('pivotTables').get(id) as TypedMap<PivotTableItem> | undefined;
    if (!map) return;
    const current = map.toJSON();
    if (value.source) {
      root.bindRange(`pivotSource:${id}`, value.source);
      map.set('source', value.source);
    }
    if (value.target) {
      root.bindRange(`pivotTarget:${id}`, value.target);
      map.set('target', value.target);
    }
    if (value.name !== undefined) map.set('name', value.name);
    if (value.headerRow !== undefined) map.set('headerRow', value.headerRow);
    if (value.rowFields !== undefined) map.set('rowFields', value.rowFields);
    if (value.colFields !== undefined) map.set('colFields', value.colFields);
    if (value.valueFields !== undefined) map.set('valueFields', value.valueFields);
    if (value.filterFields !== undefined) map.set('filterFields', value.filterFields);
    if (value.showGrandTotals !== undefined) map.set('showGrandTotals', value.showGrandTotals);
    if (value.sortBy !== undefined) map.set('sortBy', value.sortBy);
    if (value.layout !== undefined) map.set('layout', value.layout);
    if (value.calculatedFields !== undefined) map.set('calculatedFields', value.calculatedFields);
    if (value.refreshOnCalc !== undefined) map.set('refreshOnCalc', value.refreshOnCalc);

    const newSource = value.source ?? current.source;
    const newTarget = value.target ?? current.target;
    const newHeader = value.headerRow ?? current.headerRow;
    const rowF = value.rowFields ?? current.rowFields;
    const colF = value.colFields ?? current.colFields;
    const valF = value.valueFields ?? current.valueFields;
    const filters = value.filterFields ?? current.filterFields;
    const grand = value.showGrandTotals ?? current.showGrandTotals ?? false;
    const sortBy = value.sortBy ?? current.sortBy;
    const layout = value.layout ?? current.layout;
    const calculated = value.calculatedFields ?? current.calculatedFields;
    this.refreshAndWrite(
      newSource,
      newTarget,
      newHeader,
      rowF,
      colF,
      valF,
      filters,
      grand,
      sortBy,
      layout,
      calculated,
    );
  }

  refreshPivotTablesForRange(range: IRange): string[] {
    const refreshed: string[] = [];
    const all = this.getPivotTables();
    for (const pt of all) {
      if (pt.refreshOnCalc === false) continue;
      if (!overlap(pt.source, range)) continue;
      if (this.refreshPivotTable(pt.id)) refreshed.push(pt.id);
    }
    return refreshed;
  }

  refreshPivotTable(id: string): boolean {
    const pt = this.getPivotTable(id);
    if (!pt || pt.valueFields.length === 0) return false;
    this.refreshAndWrite(
      pt.source,
      pt.target,
      pt.headerRow,
      pt.rowFields,
      pt.colFields,
      pt.valueFields,
      pt.filterFields,
      pt.showGrandTotals ?? false,
      pt.sortBy,
      pt.layout,
      pt.calculatedFields,
    );
    return true;
  }

  private refreshAndWrite(
    source: IRange,
    target: IRange,
    headerRow: boolean,
    rowFields: PivotGroupField[],
    colFields: PivotGroupField[],
    valueFields: PivotValueField[],
    filterFields: PivotFilter[] | undefined,
    showGrandTotals: boolean,
    sortBy?: PivotTableItem['sortBy'],
    layout?: PivotTableItem['layout'],
    calculatedFields?: PivotTableItem['calculatedFields'],
  ) {
    const { headers, rows } = this.readSource(source, headerRow);
    const { matrix, indents } = buildPivotTable({
      rows,
      headers,
      headerRow,
      rowFields,
      colFields,
      valueFields,
      filterFields,
      showGrandTotals,
      sortBy,
      layout,
      calculatedFields,
    });
    this.writeOutput(target, matrix, indents);
  }

  private readSource(
    source: IRange,
    headerRow: boolean,
  ): { headers: string[]; rows: ResultType[][] } {
    const rows: ResultType[][] = [];
    for (let r = 0; r < source.rowCount; r++) {
      const row: ResultType[] = [];
      for (let c = 0; c < source.colCount; c++) {
        const cell = this.model.getCell({
          sheetId: source.sheetId,
          row: source.row + r,
          col: source.col + c,
          rowCount: 1,
          colCount: 1,
        });
        const v = cell?.value ?? '';
        row.push(v as ResultType);
      }
      rows.push(row);
    }
    const headers =
      headerRow && rows.length > 0
        ? rows[0].map((v, i) => String(v ?? `Column${i + 1}`))
        : Array.from({ length: source.colCount }, (_, i) => `Column${i + 1}`);
    return { headers, rows };
  }

  private writeOutput(
    target: IRange,
    matrix: ResultType[][],
    indents?: Array<{ row: number; col: number; indent: number }>,
  ): void {
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        const cell = matrix[r][c];
        this.model.setCellValue(cell, {
          sheetId: target.sheetId,
          row: target.row + r,
          col: target.col + c,
          rowCount: 1,
          colCount: 1,
        });
      }
    }
    for (const { row, col, indent } of indents ?? []) {
      this.model.updateCellStyle({ indent } as Partial<StyleType>, {
        sheetId: target.sheetId,
        row: target.row + row,
        col: target.col + col,
        rowCount: 1,
        colCount: 1,
      });
    }
  }

  deletePivotTable(id: string): void {
    const root = this.root();
    root.get('pivotTables').delete(id);
    root.anchors.delete(`pivotSource:${id}`);
    root.anchors.delete(`pivotTarget:${id}`);
  }
}
