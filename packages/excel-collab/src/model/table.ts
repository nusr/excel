import { Map } from 'yjs';
import { v4 } from 'uuid';
import type {
  CreateTableOptions,
  IModel,
  ITable,
  IRange,
  AutoFilterItem,
  TableItem,
  TableTotalFunction,
  TypedMap,
} from '../types';
import { convertToReference } from '../util';

const DEFAULT_TABLE_STYLE = 'TableStyleMedium2';
const TOTAL_FUNCTION_CODES: Record<TableTotalFunction, number> = {
  sum: 9,
  count: 3,
  average: 1,
  max: 4,
  min: 5,
};

function tableName(value: string | undefined, existing: Set<string>): string {
  const normalize = (name: string) => {
    let result = name.trim().replace(/[^A-Za-z0-9_.]/g, '_');
    if (!/^[A-Za-z_\\]/.test(result) || /^[A-Za-z]{1,3}\d+$/.test(result)) {
      result = `Table_${result}`;
    }
    return result.slice(0, 255);
  };
  const base = normalize(value || 'Table');
  if (!existing.has(base.toLowerCase())) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base.slice(0, 255 - String(suffix).length)}${suffix}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
}

function overlaps(left: IRange, right: IRange): boolean {
  return (
    left.sheetId === right.sheetId &&
    left.row < right.row + right.rowCount &&
    right.row < left.row + left.rowCount &&
    left.col < right.col + right.colCount &&
    right.col < left.col + left.colCount
  );
}

function cellRange(sheetId: string, row: number, col: number): IRange {
  return { sheetId, row, col, rowCount: 1, colCount: 1 };
}

export class TableManager implements ITable {
  constructor(private readonly model: IModel) {}

  private totalFormula(table: TableItem, columnIndex: number): string | undefined {
    const totalFunction = table.columns[columnIndex]?.totalFunction as
      | TableTotalFunction
      | undefined;
    const functionCode = totalFunction && TOTAL_FUNCTION_CODES[totalFunction];
    const dataRowCount = table.range.rowCount - 2;
    if (!functionCode || dataRowCount < 1) return undefined;
    const range: IRange = {
      sheetId: table.range.sheetId,
      row: table.range.row + 1,
      col: table.range.col + columnIndex,
      rowCount: dataRowCount,
      colCount: 1,
    };
    const reference = convertToReference(
      range,
      'absolute',
      (sheetId) => this.model.getSheetInfo(sheetId)?.name ?? '',
    );
    return `=SUBTOTAL(${functionCode},${reference})`;
  }

  private writeTotalFunction(table: TableItem, columnIndex: number): void {
    if (!table.totalRow) return;
    const range = cellRange(
      table.range.sheetId,
      table.range.row + table.range.rowCount - 1,
      table.range.col + columnIndex,
    );
    this.model.setCellValue(this.totalFormula(table, columnIndex) ?? '', range);
  }

  private clearTotalFunctions(table: TableItem): void {
    if (!table.totalRow) return;
    table.columns.forEach((_, columnIndex) => {
      const formula = this.totalFormula(table, columnIndex);
      if (!formula) return;
      const range = cellRange(
        table.range.sheetId,
        table.range.row + table.range.rowCount - 1,
        table.range.col + columnIndex,
      );
      if (this.model.getCell(range)?.formula === formula) this.model.setCellValue('', range);
    });
  }

  private syncTotalFunctions(table: TableItem): void {
    if (!table.totalRow) return;
    table.columns.forEach((column, columnIndex) => {
      if (
        column.totalFunction &&
        TOTAL_FUNCTION_CODES[column.totalFunction as TableTotalFunction] !== undefined
      ) {
        this.writeTotalFunction(table, columnIndex);
      }
    });
  }

  fromJSON(json: Parameters<ITable['fromJSON']>[0]): void {
    const tables = this.model.getRoot().get('tables');
    for (const id of tables.keys()) this.model.getRoot().anchors.delete(`table:${id}`);
    tables.clear();
    for (const [id, table] of Object.entries(json.tables ?? {})) {
      const range = {
        ...table.range,
        sheetId: table.range.sheetId || this.model.getCurrentSheetId(),
      };
      if (!this.model.validateRange(range) || range.rowCount < 1 || range.colCount < 1) continue;
      const item = { ...table, id, range };
      tables.set(id, new Map(Object.entries(item)) as TypedMap<TableItem>);
      this.model.getRoot().bindRange(`table:${id}`, range);
      const filter = this.model.getFilter(range.sheetId);
      if (
        !item.filters &&
        filter &&
        filter.range.row === range.row &&
        filter.range.col === range.col &&
        filter.range.rowCount === range.rowCount - Number(item.totalRow) &&
        filter.range.colCount === range.colCount
      ) {
        const filters = Object.fromEntries(
          Object.entries(filter.filters ?? {}).map(([column, criterion]) => [
            String(Number(column) - range.col),
            criterion,
          ]),
        );
        tables.get(id)?.set('filters', filters);
        this.model.deleteFilter(range.sheetId);
      }
    }
  }

  deleteAll(sheetId?: string): void {
    const targetSheet = sheetId || this.model.getCurrentSheetId();
    for (const table of this.getTables(targetSheet)) this.deleteTable(table.id);
  }

  expandFromWrite(range: IRange): void {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const target = { ...range, sheetId };
    if (target.rowCount < 1 || target.colCount < 1) return;
    for (const table of this.getTables(sheetId)) {
      const oldRange = table.range;
      const oldEndRow = oldRange.row + oldRange.rowCount;
      const oldEndCol = oldRange.col + oldRange.colCount;
      const targetEndRow = target.row + target.rowCount;
      const targetEndCol = target.col + target.colCount;
      const overlapsColumns = target.col < oldEndCol && targetEndCol > oldRange.col;
      const overlapsRows = target.row < oldEndRow && targetEndRow > oldRange.row;
      const rowCount =
        target.row >= oldRange.row && target.row <= oldEndRow && targetEndRow > oldEndRow
          ? targetEndRow - oldRange.row + Number(table.totalRow)
          : oldRange.rowCount;
      const colCount =
        target.col >= oldRange.col && target.col <= oldEndCol && targetEndCol > oldEndCol
          ? targetEndCol - oldRange.col
          : oldRange.colCount;
      if ((!overlapsColumns || rowCount === oldRange.rowCount) && colCount === oldRange.colCount)
        continue;
      if (
        (!overlapsRows && colCount > oldRange.colCount) ||
        (!overlapsColumns && rowCount > oldRange.rowCount)
      )
        continue;

      const nextRange = { ...oldRange, rowCount, colCount };
      if (
        this.getTables(sheetId).some(
          (other) => other.id !== table.id && overlaps(other.range, nextRange),
        )
      ) {
        continue;
      }

      const columns = [...table.columns];
      const newHeaders: Array<{ name: string; range: IRange }> = [];
      for (let col = oldEndCol; col < oldRange.col + colCount; col++) {
        const headerCell = cellRange(sheetId, oldRange.row, col);
        const header = this.model.getCell(headerCell)?.value;
        const base =
          typeof header === 'string' || typeof header === 'number' || typeof header === 'boolean'
            ? String(header).trim()
            : '';
        const baseName = base && !base.startsWith('=') ? base : `Column${col - oldRange.col + 1}`;
        let name = baseName;
        for (
          let suffix = 2;
          columns.some((column) => column.name.toLowerCase() === name.toLowerCase());
          suffix++
        ) {
          name = `${baseName.slice(0, 250)}${suffix}`;
        }
        if (name !== header) newHeaders.push({ name, range: headerCell });
        columns.push({ name });
      }
      this.clearTotalFunctions(table);
      this.updateTable(table.id, { range: nextRange, columns });
      this.syncTotalFunctions({ ...table, range: nextRange, columns });
      for (const header of newHeaders) this.model.setCellValue(header.name, header.range);
      const filter = this.model.getFilter(sheetId);
      if (
        filter &&
        filter.range.row === oldRange.row &&
        filter.range.col === oldRange.col &&
        filter.range.rowCount === oldRange.rowCount - Number(table.totalRow) &&
        filter.range.colCount === oldRange.colCount
      ) {
        this.model.updateFilter(sheetId, {
          range: { ...nextRange, rowCount: nextRange.rowCount - Number(table.totalRow) },
        });
      }
    }
  }

  createTable(range: IRange, options: Partial<CreateTableOptions> = {}): TableItem | undefined {
    const sheetId = range.sheetId || this.model.getCurrentSheetId();
    const target = { ...range, sheetId };
    if (
      !this.model.validateRange(target) ||
      target.rowCount < 1 ||
      target.colCount < 1 ||
      this.model.getMergeCellList(sheetId).some((merge) => overlaps(merge, target)) ||
      this.getTables(sheetId).some((item) => overlaps(item.range, target))
    ) {
      return undefined;
    }

    const existingNames = new Set(this.getTables().map((item) => item.name.toLowerCase()));
    const name = tableName(options.name, existingNames);
    const usedHeaders = new Set<string>();
    const columns = Array.from({ length: target.colCount }, (_, index) => {
      const col = target.col + index;
      const header = this.model.getCell(cellRange(sheetId, target.row, col))?.value;
      let columnName =
        typeof header === 'string' || typeof header === 'number' || typeof header === 'boolean'
          ? String(header).trim()
          : '';
      if (!columnName || columnName.startsWith('=')) columnName = `Column${index + 1}`;
      const base = columnName;
      for (let suffix = 2; usedHeaders.has(columnName.toLowerCase()); suffix++) {
        columnName = `${base.slice(0, 250)}${suffix}`;
      }
      usedHeaders.add(columnName.toLowerCase());
      if (columnName !== header) {
        this.model.setCellValue(columnName, cellRange(sheetId, target.row, col));
      }
      return { name: columnName };
    });

    const filter = this.model.getFilter(sheetId);
    const filterMatchesTable = Boolean(
      filter &&
      filter.range.row === target.row &&
      filter.range.col === target.col &&
      filter.range.rowCount === target.rowCount &&
      filter.range.colCount === target.colCount,
    );
    const filters =
      filter && filterMatchesTable
        ? Object.fromEntries(
            Object.entries(filter.filters ?? {}).map(([column, criterion]) => [
              String(Number(column) - target.col),
              criterion,
            ]),
          )
        : {};
    if (filterMatchesTable) this.model.deleteFilter(sheetId);

    const item: TableItem = {
      id: v4(),
      name,
      range: target,
      style: options.style || DEFAULT_TABLE_STYLE,
      headerRow: true,
      totalRow: false,
      columns,
      filters,
      showFirstColumn: options.showFirstColumn ?? false,
      showLastColumn: options.showLastColumn ?? false,
      showRowStripes: options.showRowStripes ?? true,
      showColumnStripes: options.showColumnStripes ?? false,
    };
    this.model
      .getRoot()
      .get('tables')
      .set(item.id, new Map(Object.entries(item)) as TypedMap<TableItem>);
    this.model.getRoot().bindRange(`table:${item.id}`, item.range);
    return item;
  }

  getTables(sheetId?: string): TableItem[] {
    const result = this.model.getRoot().snapshot().tables ?? {};
    return Object.values(result).filter((table) => !sheetId || table.range.sheetId === sheetId);
  }

  getTableFilter(id: string): AutoFilterItem | undefined {
    const table = this.getTables().find((item) => item.id === id);
    if (!table) return undefined;
    return {
      range: {
        ...table.range,
        rowCount: table.range.rowCount - Number(table.totalRow),
      },
      filters: Object.fromEntries(
        Object.entries(table.filters ?? {}).map(([column, criterion]) => [
          String(table.range.col + Number(column)),
          criterion,
        ]),
      ),
    };
  }

  updateTableFilter(id: string, value: Partial<AutoFilterItem>): boolean {
    const table = this.getTables().find((item) => item.id === id);
    if (!table) return false;
    const filters = { ...table.filters };
    if (value.filters) {
      for (const column of Object.keys(filters)) delete filters[column];
      for (const [column, criterion] of Object.entries(value.filters)) {
        const relativeColumn = Number(column) - table.range.col;
        if (relativeColumn >= 0 && relativeColumn < table.range.colCount) {
          filters[String(relativeColumn)] = criterion;
        }
      }
    } else if (value.col === undefined && value.value === undefined) {
      for (const column of Object.keys(filters)) delete filters[column];
    } else if (value.col !== undefined) {
      const relativeColumn = value.col - table.range.col;
      if (relativeColumn < 0 || relativeColumn >= table.range.colCount) return false;
      if (value.value) filters[String(relativeColumn)] = value.value;
      else delete filters[String(relativeColumn)];
    }
    this.updateTable(id, { filters });
    return true;
  }

  updateTable(id: string, value: Partial<Omit<TableItem, 'id'>>): void {
    const current = this.model.getRoot().table(id);
    const stored = this.model.getRoot().get('tables').get(id);
    if (!current || !stored) return;
    const next = { ...current, ...value, id };
    if (
      !this.model.validateRange(next.range) ||
      next.range.rowCount < 1 ||
      next.range.colCount < 1 ||
      next.columns.length !== next.range.colCount ||
      !next.name ||
      this.getTables().some(
        (table) => table.id !== id && table.name.toLowerCase() === next.name.toLowerCase(),
      ) ||
      this.getTables(next.range.sheetId).some(
        (table) => table.id !== id && overlaps(table.range, next.range),
      )
    ) {
      return;
    }
    for (const [key, field] of Object.entries(next)) {
      stored.set(key as keyof TableItem, field as TableItem[keyof TableItem]);
    }
    this.model.getRoot().bindRange(`table:${id}`, next.range);
  }

  setTableTotalRow(id: string, enabled: boolean): boolean {
    const table = this.getTables().find((item) => item.id === id);
    if (!table) return false;
    if (table.totalRow === enabled) return true;

    const nextRange = {
      ...table.range,
      rowCount: table.range.rowCount + (enabled ? 1 : -1),
    };
    if (nextRange.rowCount < 1 || !this.model.validateRange(nextRange)) return false;
    if (enabled) {
      if (
        this.model
          .getMergeCellList(table.range.sheetId)
          .some((merge) => overlaps(merge, nextRange)) ||
        this.getTables(table.range.sheetId).some(
          (other) => other.id !== id && overlaps(other.range, nextRange),
        )
      ) {
        return false;
      }
      const totalRow = table.range.row + table.range.rowCount;
      for (let col = table.range.col; col < table.range.col + table.range.colCount; col++) {
        const cell = this.model.getCell(cellRange(table.range.sheetId, totalRow, col));
        if (cell?.formula || (cell?.value !== undefined && cell.value !== '')) return false;
      }
    } else {
      this.clearTotalFunctions(table);
    }

    this.updateTable(id, { range: nextRange, totalRow: enabled });
    const filter = this.model.getFilter(table.range.sheetId);
    if (
      filter &&
      filter.range.row === table.range.row &&
      filter.range.col === table.range.col &&
      filter.range.rowCount === table.range.rowCount - Number(table.totalRow) &&
      filter.range.colCount === table.range.colCount
    ) {
      this.model.updateFilter(table.range.sheetId, {
        range: { ...nextRange, rowCount: nextRange.rowCount - Number(enabled) },
      });
    }
    this.syncTotalFunctions({ ...table, range: nextRange, totalRow: enabled });
    return true;
  }

  setTableTotalFunction(
    id: string,
    columnIndex: number,
    totalFunction: TableTotalFunction | undefined,
  ): boolean {
    const table = this.getTables().find((item) => item.id === id);
    if (
      !table?.totalRow ||
      !Number.isInteger(columnIndex) ||
      columnIndex < 0 ||
      columnIndex >= table.columns.length
    ) {
      return false;
    }
    const columns = [...table.columns];
    const column = { ...columns[columnIndex] };
    if (totalFunction) column.totalFunction = totalFunction;
    else delete column.totalFunction;
    columns[columnIndex] = column;
    this.updateTable(id, { columns });
    this.writeTotalFunction({ ...table, columns }, columnIndex);
    return true;
  }

  deleteTable(id: string): void {
    const table = this.model.getRoot().table(id);
    if (!table) return;
    this.model.getRoot().get('tables').delete(id);
    this.model.getRoot().anchors.delete(`table:${id}`);
    const filter = this.model.getFilter(table.range.sheetId);
    if (
      filter &&
      filter.range.row === table.range.row &&
      filter.range.col === table.range.col &&
      filter.range.rowCount === table.range.rowCount &&
      filter.range.colCount === table.range.colCount
    ) {
      this.model.deleteFilter(table.range.sheetId);
    }
  }
}
