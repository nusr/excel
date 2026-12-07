import {
  type ChangeEventType,
  type IController,
  type IRange,
  type ResultType,
  type ClipboardData,
  type DrawingElement,
  type CustomClipboardData,
  type PasteMode,
  type PasteOptions,
  type StyleType,
  type ClipboardSnapshot,
} from '../types';
import {
  PLAIN_FORMAT,
  HTML_FORMAT,
  generateHTML,
  convertToCssString,
  parseHTML,
  parseText,
  convertPxToPt,
  isRow,
  isCol,
  isSameRange,
  CUSTOM_FORMAT,
  convertFileToTextOrBase64,
  getImageSize,
  convertBase64toBlob,
  extractImageType,
  IMAGE_FORMAT,
  formatCustomData,
  parseCustomData,
  extractCustomData,
  copyOrCut,
  paste,
  normalizePasteMode,
  transposeGrid,
  buildClipboardSnapshot,
  parseClipboardSnapshot,
  placeClipboardSnapshot,
  isBlankPasteCell,
  applyPasteOperation,
  convertStringToResultType,
  VALUE_PASTE_MODES,
} from '../util';
import { numberFormat } from '../formula/numberFormat';
import { v4 } from 'uuid';

// Modes that paste cell content but leave the target's sizes and (most) style alone.
const CONTENT_ONLY_MODES = new Set<PasteMode>([
  'values',
  'formulas',
  'valuesAndNumberFormats',
  'formulasAndNumberFormats',
]);

// Plain-text clipboard data carries nothing these modes could paste.
const EXTERNAL_TEXT_IGNORED = new Set<PasteMode>([
  'formats',
  'link',
  'comments',
  'validation',
  'columnWidths',
]);

export type ClipboardHost = Pick<
  IController,
  | 'model'
  | 'getActiveRange'
  | 'setActiveRange'
  | 'getSheetInfo'
  | 'getCurrentSheetId'
  | 'getDrawingList'
  | 'addDrawing'
  | 'getCellSize'
  | 'getRow'
  | 'getCol'
  | 'validateRange'
  | 'getReadOnly'
  | 'emitChange'
> & {
  transaction<T>(fn: () => T): T;
  isDisposed(): boolean;
  getFloatElementUuid(): string;
  setFloatElementUuid(uuid: string): void;
  markChanged(key: ChangeEventType): void;
};

/** Copy, cut and paste for cells and floating elements. */
export class Clipboard {
  private copyRange: IRange | undefined = undefined;
  private isCut = false;
  private clipboardId = '';
  private copiedFloatElementUuid = '';
  private pasteVersion = 0;
  constructor(private readonly host: ClipboardHost) {}

  private getPasteRange(textList: Array<Array<ResultType>>): IRange {
    const activeCell = this.host.getActiveRange().range;
    const info = this.host.getSheetInfo(activeCell.sheetId);
    const rowCount = Math.min(textList.length, (info?.rowCount || 0) - activeCell.row);
    const colCount = Math.min(
      textList.reduce((count, values) => Math.max(count, values.length), 0),
      (info?.colCount || 0) - activeCell.col,
    );
    return {
      ...activeCell,
      rowCount,
      colCount,
    };
  }
  private parseText(text: string, mode: PasteMode, options: PasteOptions) {
    const { content, options: opts } = normalizePasteMode(mode, options);
    if (EXTERNAL_TEXT_IGNORED.has(content)) return undefined;
    let textList: ResultType[][] = parseText(text);
    if (opts.transpose) textList = transposeGrid(textList, '');
    const range = this.getPasteRange(textList);
    if (textList.length > 0) {
      this.writeGrid(textList, [], range, content, opts);
      return range;
    }
    return undefined;
  }
  /**
   * Writes an external grid. Without switches this is a plain `setCell`; skip blanks and
   * operations need the target cell, so they go cell by cell.
   */
  private writeGrid(
    values: ResultType[][],
    styles: Array<Array<Partial<StyleType>>>,
    range: IRange,
    content: PasteMode,
    opts: PasteOptions,
  ) {
    const operation = opts.operation && VALUE_PASTE_MODES.has(content) ? opts.operation : undefined;
    if (!opts.skipBlanks && !operation) {
      this.host.model.setCell(values, styles, range);
      return;
    }
    for (let r = 0; r < range.rowCount; r++) {
      for (let c = 0; c < range.colCount; c++) {
        let value: ResultType = values[r]?.[c] ?? '';
        const style = styles[r]?.[c];
        if (opts.skipBlanks && isBlankPasteCell(value, style)) continue;
        const target: IRange = {
          sheetId: range.sheetId,
          row: range.row + r,
          col: range.col + c,
          rowCount: 1,
          colCount: 1,
        };
        if (operation) {
          const existing = this.host.model.getCell(target)?.value ?? '';
          const result = applyPasteOperation(operation, existing, convertStringToResultType(value));
          if (result === undefined) continue;
          value = result;
        }
        this.host.model.setCell([[value]], style ? [[style]] : [], target);
      }
    }
  }
  private applyStyles(styleList: Array<Array<Partial<StyleType>>>, range: IRange) {
    for (let r = 0; r < Math.min(styleList.length, range.rowCount); r++) {
      for (let c = 0; c < Math.min(styleList[r]?.length ?? 0, range.colCount); c++) {
        const style = styleList[r][c];
        if (!style || Object.keys(style).length === 0) continue;
        this.host.model.updateCellStyle(style, {
          sheetId: range.sheetId,
          row: range.row + r,
          col: range.col + c,
          rowCount: 1,
          colCount: 1,
        });
      }
    }
  }
  private parseHTML(htmlString: string, pasteMode: PasteMode, options: PasteOptions) {
    const { content: mode, options: opts } = normalizePasteMode(pasteMode, options);
    if (mode === 'link' || mode === 'comments' || mode === 'validation') return undefined;
    const parsed = parseHTML(htmlString);
    const textList: ResultType[][] = opts.transpose
      ? transposeGrid<ResultType>(parsed.textList, '')
      : parsed.textList;
    let styleList: Array<Array<Partial<StyleType>>> = opts.transpose
      ? transposeGrid<Partial<StyleType>>(parsed.styleList, {})
      : parsed.styleList;
    if (opts.skipBlanks) {
      // A skipped cell keeps its own format as well as its value.
      styleList = styleList.map((row, r) =>
        row.map((style, c) => (isBlankPasteCell(textList[r]?.[c], style) ? {} : style)),
      );
    }
    // Row heights and column widths do not survive a transpose.
    const rowMap = opts.transpose ? new Map<number, number>() : parsed.rowMap;
    const colMap = opts.transpose ? new Map<number, number>() : parsed.colMap;
    const range = this.getPasteRange(textList);
    const contentOnly = CONTENT_ONLY_MODES.has(mode);
    if (!contentOnly) {
      for (const [row, height] of mode === 'columnWidths' ? [] : rowMap.entries()) {
        if (row >= range.rowCount) continue;
        this.host.model.setRowHeight(range.row + row, height, range.sheetId);
        this.host.markChanged('customHeight');
      }
      for (const [col, width] of colMap.entries()) {
        if (col >= range.colCount) continue;
        this.host.model.setColWidth(range.col + col, width, range.sheetId);
        this.host.markChanged('customWidth');
      }
    }
    if (mode === 'columnWidths') return colMap.size > 0 ? range : undefined;
    if (mode === 'formats') {
      if (styleList.length === 0) return undefined;
      this.applyStyles(styleList, range);
      return range;
    }
    if (textList.length > 0 || styleList.length > 0) {
      if (contentOnly) {
        this.writeGrid(textList, [], range, mode, opts);
        if (mode === 'valuesAndNumberFormats' || mode === 'formulasAndNumberFormats') {
          this.applyStyles(
            styleList.map((row) =>
              row.map((style) =>
                style?.numberFormat === undefined ? {} : { numberFormat: style.numberFormat },
              ),
            ),
            range,
          );
        }
        return range;
      }
      const styles =
        mode === 'allExceptBorders'
          ? styleList.map((row) =>
              row.map(
                ({
                  borderTop: _top,
                  borderBottom: _bottom,
                  borderLeft: _left,
                  borderRight: _right,
                  ...rest
                }) => rest,
              ),
            )
          : styleList;
      this.writeGrid(textList, styles, range, mode, opts);
      return range;
    }

    return undefined;
  }
  /** Applies a snapshot from another editor; returns the area it covered, if any. */
  private restoreSnapshot(
    snapshot: ClipboardSnapshot | undefined,
    origin: IRange,
    mode: PasteMode,
    options: PasteOptions,
  ): IRange | undefined {
    if (!snapshot) return undefined;
    const sheetId = origin.sheetId || this.host.getCurrentSheetId();
    const info = this.host.getSheetInfo(sheetId);
    if (!info) return undefined;
    const { content, options: opts } = normalizePasteMode(mode, options);
    const placed = placeClipboardSnapshot(
      snapshot,
      { sheetId, row: origin.row, col: origin.col },
      info,
      content,
      opts,
      v4,
    );
    if (!placed) return undefined;
    this.host.model.applyClipboardSnapshot(placed);
    this.host.markChanged('worksheets');
    if (placed.rules.length || placed.replaceRules) this.host.markChanged('conditionalFormats');
    return placed.area;
  }
  private getCopyData(type: 'cut' | 'copy'): [ClipboardData, string] {
    const { range: activeCell, isMerged } = this.host.getActiveRange();
    const info = this.host.getSheetInfo(activeCell.sheetId);
    const row = isCol(activeCell) ? 0 : activeCell.row;
    const col = isRow(activeCell) ? 0 : activeCell.col;
    const rowCount = activeCell.rowCount || info?.rowCount || 0;
    const colCount = activeCell.colCount || info?.colCount || 0;
    const result: ResultType[][] = [];
    const trList: string[] = [];
    let index = 1;
    const classList: string[] = [];
    const currentSheetId = this.host.model.getCurrentSheetId();
    const colSet = new Set<string>();
    for (let r = row, endRow = row + rowCount; r < endRow; r++) {
      const temp: ResultType[] = [];
      const t: string[] = [];
      const h = convertPxToPt(this.host.getRow(r).len, '');
      for (let c = col, endCol = col + colCount; c < endCol; c++) {
        const a = this.host.model.getCell({
          row: r,
          col: c,
          rowCount: 1,
          colCount: 1,
          sheetId: currentSheetId,
        });
        const str = a ? numberFormat(a.value, a.numberFormat) : '';
        const cellText = document.createElement('span');
        cellText.textContent = str;
        temp.push(str);
        const w = convertPxToPt(this.host.getCol(c).len, '');
        const style = `height=${h} width=${w} style='height:${h}pt;width:${w}pt;'`;
        colSet.add(`<col width=${w} style='width:${w}pt;'>`);
        if (a) {
          let text = convertToCssString(a);
          if (!str) {
            // copy background-color
            text += 'mso-pattern:black none;';
          }
          const className = `xl${index++}`;
          classList.push(`.${className}{${text}}`);
          t.push(`<td ${style} class="${className}">${cellText.innerHTML}</td>`);
        } else {
          t.push(`<td ${style}>${cellText.innerHTML}</td>`);
        }
        if (isMerged) {
          break;
        }
      }
      result.push(temp);
      trList.push(`<tr height=${h} style='height:${h}pt;'>${t.join('\n')}</tr>`);
      if (isMerged) {
        break;
      }
    }
    const floatElementUuid = this.host.getFloatElementUuid();
    const snapshot = floatElementUuid
      ? undefined
      : buildClipboardSnapshot(
          { row, col, rowCount: isMerged ? 1 : rowCount, colCount: isMerged ? 1 : colCount },
          (r, c) =>
            this.host.model.getCell({
              row: r,
              col: c,
              rowCount: 1,
              colCount: 1,
              sheetId: currentSheetId,
            }),
          this.host.model.getConditionalFormats(currentSheetId),
        );
    const customData: CustomClipboardData = {
      range: activeCell,
      type,
      floatElementUuid,
      clipboardId: this.clipboardId,
      ...(snapshot ? { snapshot } : {}),
    };
    const customDataStr = JSON.stringify(customData);
    const htmlData = generateHTML(
      classList.join('\n'),
      `
      ${Array.from(colSet).join('\n')}
      ${trList.join('\n')}`,
      formatCustomData(customDataStr),
    );
    const text = `${result.map((item) => item.join('\t')).join('\r\n')}\r\n`;

    const clipboardData: ClipboardData = {
      [PLAIN_FORMAT]: text,
      [HTML_FORMAT]: htmlData,
      [CUSTOM_FORMAT]: customData,
      [IMAGE_FORMAT]: null,
    };

    let imageData = '';

    if (this.host.getFloatElementUuid()) {
      const list = this.host.getDrawingList(this.host.getCurrentSheetId());
      const item = list.find((v) => v.uuid === this.host.getFloatElementUuid());
      if (item) {
        const dom = Array.from(
          document.querySelectorAll<HTMLCanvasElement>('canvas[data-uuid]'),
        ).find((canvas) => canvas.dataset.uuid === item.uuid);
        imageData = dom ? dom.toDataURL() : item.imageSrc || '';
        if (imageData) {
          const image = extractImageType(imageData);
          if (image.base64) {
            clipboardData[IMAGE_FORMAT] = convertBase64toBlob(image.base64, image.type);
          }
        }
      }
    }

    return [clipboardData, imageData];
  }
  /** Forgets any pending copy and invalidates in-flight pastes, e.g. after loading a new file. */
  reset() {
    this.pasteVersion++;
    this.clearCopyState();
    this.clipboardId = '';
  }
  private clearCopyState() {
    this.copyRange = undefined;
    this.isCut = false;
    this.copiedFloatElementUuid = '';
    this.host.markChanged('antLine');
  }
  private pasteFloatElement(floatElementUuid: string, isCut: boolean) {
    if (!floatElementUuid) {
      return false;
    }
    const list = this.host.getDrawingList(this.copyRange?.sheetId);
    const item = list.find((drawing) => drawing.uuid === floatElementUuid);
    if (!item) return false;

    if (isCut) {
      const range = this.host.getActiveRange().range;
      this.host.transaction(() =>
        this.host.model.updateDrawing(floatElementUuid, {
          sheetId: range.sheetId,
          fromCol: range.col,
          fromRow: range.row,
          marginX: 0,
          marginY: 0,
        }),
      );
      this.host.setFloatElementUuid('');
      this.clearCopyState();
      this.host.emitChange();
      return true;
    }
    const size = this.host.getCellSize({
      row: item.fromRow,
      col: item.fromCol,
      rowCount: 1,
      colCount: 1,
      sheetId: item.sheetId,
    });
    let { marginX, marginY } = item;
    const offset = 14;
    if (marginX + offset < size.width) {
      marginX += offset;
    } else if (marginX - offset >= 0) {
      marginX -= offset;
    }
    if (marginY + offset < size.height) {
      marginY += offset;
    } else if (marginY - offset >= 0) {
      marginY -= offset;
    }
    this.host.addDrawing({
      ...item,
      sheetId: this.host.getCurrentSheetId(),
      uuid: v4(),
      marginX,
      marginY,
    });
    return true;
  }
  /** Resolves to true when something was pasted. */
  paste(
    event?: ClipboardEvent,
    mode: PasteMode = 'all',
    options: PasteOptions = {},
  ): Promise<boolean> {
    const version = ++this.pasteVersion;
    const destination = { ...this.host.getActiveRange().range };
    return this.basePaste(event, version, destination, mode, options);
  }
  private canPaste(version: number, destination: IRange): boolean {
    return (
      !this.host.isDisposed() &&
      !this.host.getReadOnly() &&
      version === this.pasteVersion &&
      this.host.validateRange({ ...destination }) &&
      isSameRange(destination, this.host.getActiveRange().range)
    );
  }
  private async basePaste(
    event: ClipboardEvent | undefined,
    version: number,
    destination: IRange,
    mode: PasteMode,
    options: PasteOptions,
  ): Promise<boolean> {
    // Only a plain "all" paste moves cut cells; any switch turns it into a copy.
    const plain = mode === 'all' && !options.operation && !options.skipBlanks && !options.transpose;
    let html = '';
    let text = '';
    let custom: CustomClipboardData | null = null;
    let files: File[] = [];
    if (!event) {
      const data = await paste();
      if (!this.canPaste(version, destination)) return false;
      html = data[HTML_FORMAT];
      text = data[PLAIN_FORMAT];
      if (data[IMAGE_FORMAT]) {
        files.push(new File([data[IMAGE_FORMAT]], 'image.png', { type: IMAGE_FORMAT }));
      }
      if (data[CUSTOM_FORMAT]) {
        custom = parseCustomData(JSON.stringify(data[CUSTOM_FORMAT]));
      }
    } else {
      html = event.clipboardData?.getData(HTML_FORMAT) || '';
      text = event.clipboardData?.getData(PLAIN_FORMAT) || '';
      const t = event.clipboardData?.getData(CUSTOM_FORMAT) || '';
      if (t) {
        custom = parseCustomData(t);
      }
      if (event.clipboardData?.files) {
        files = Array.from(event.clipboardData.files);
      }
    }
    custom = custom || extractCustomData(html);
    // Copied in another editor (or document): its cells cannot be read here, but the metadata
    // and conditional formats it captured can be restored after the HTML / text paste.
    const foreign =
      custom && !custom.floatElementUuid && custom.clipboardId !== this.clipboardId
        ? parseClipboardSnapshot(custom.snapshot)
        : undefined;
    const origin = this.host.getActiveRange().range;
    if (
      custom &&
      (!this.clipboardId ||
        custom.clipboardId !== this.clipboardId ||
        (custom.type === 'cut' && !this.isCut) ||
        !this.host.model.validateRange(custom.range))
    ) {
      custom = null;
    }
    if (
      custom?.floatElementUuid &&
      !this.host
        .getDrawingList(custom.range.sheetId)
        .some((item) => item.uuid === custom!.floatElementUuid)
    ) {
      custom = null;
      this.clearCopyState();
    }
    if (files.length > 0 && !custom && mode === 'all') {
      const list: DrawingElement[] = [];
      for (const file of files) {
        if (file.size <= 0 || !file.type.startsWith('image/')) {
          continue;
        }
        let fileName = file.name;
        const fileType = file.type.slice('image/'.length);
        fileName = fileName.slice(0, -(fileType.length + 1));

        const base64 = await convertFileToTextOrBase64(file, true);
        if (!this.canPaste(version, destination)) return false;
        if (!base64) {
          continue;
        }
        const size = await getImageSize(base64);
        if (!this.canPaste(version, destination)) return false;
        const range = destination;
        list.push({
          width: size.width,
          height: size.height,
          originHeight: size.height,
          originWidth: size.width,
          title: fileName,
          type: 'floating-picture',
          uuid: v4(),
          imageSrc: base64,
          sheetId: range.sheetId,
          fromRow: range.row,
          fromCol: range.col,
          marginX: 0,
          marginY: 0,
        });
      }
      if (list.length > 0) {
        this.host.addDrawing(...list);
        return true;
      }
    }
    if (custom && custom.floatElementUuid) {
      if (!plain) return false;
      if (this.pasteFloatElement(custom.floatElementUuid, custom.type === 'cut')) {
        this.host.markChanged('drawings');
        return true;
      }
      return false;
    }
    if (custom) {
      const isCut = custom.type === 'cut' && plain;
      const activeCell = this.host.transaction(() =>
        this.host.model.pasteRange(custom.range, isCut, mode, options),
      );
      if (isCut) {
        this.clearCopyState();
      }
      this.host.setActiveRange(activeCell);
      return true;
    }
    html = html.trim();
    if (html) {
      const result = this.host.transaction(() => {
        const pasted = this.parseHTML(html, mode, options);
        const restored = this.restoreSnapshot(foreign, origin, mode, options);
        return pasted ?? restored;
      });
      if (result) {
        this.host.setActiveRange(result);
        return true;
      }
    }
    if (text) {
      const result = this.host.transaction(() => {
        const pasted = this.parseText(text, mode, options);
        const restored = this.restoreSnapshot(foreign, origin, mode, options);
        return pasted ?? restored;
      });
      if (result) {
        this.host.setActiveRange(result);
        return true;
      }
    }
    if (!event && this.copiedFloatElementUuid) {
      if (!plain) return false;
      if (this.pasteFloatElement(this.copiedFloatElementUuid, this.isCut)) {
        this.host.markChanged('drawings');
        return true;
      } else {
        this.clearCopyState();
      }
      return false;
    }
    if (!event && this.copyRange) {
      const isCut = this.isCut && plain;
      const activeCell = this.host.transaction(() =>
        this.host.model.pasteRange(this.copyRange!, isCut, mode, options),
      );
      this.host.setActiveRange(activeCell);
      if (isCut) {
        this.clearCopyState();
      }
      return true;
    }
    return false;
  }
  copy(event?: ClipboardEvent): Promise<void> {
    this.copyRange = { ...this.host.getActiveRange().range };
    this.isCut = false;
    this.clipboardId = v4();
    this.copiedFloatElementUuid = this.host.getFloatElementUuid();
    return this.baseCopy('copy', event);
  }
  cut(event?: ClipboardEvent): Promise<void> {
    if (this.host.getReadOnly()) return this.copy(event);
    this.copyRange = { ...this.host.getActiveRange().range };
    this.isCut = true;
    this.clipboardId = v4();
    this.copiedFloatElementUuid = this.host.getFloatElementUuid();
    return this.baseCopy('cut', event);
  }
  private async baseCopy(type: 'cut' | 'copy', event?: ClipboardEvent) {
    const clipboardId = this.clipboardId;
    const [data, imageData] = this.getCopyData(type);
    if (event) {
      event.preventDefault?.();
      event.clipboardData?.setData(HTML_FORMAT, data[HTML_FORMAT]);
      event.clipboardData?.setData(PLAIN_FORMAT, data[PLAIN_FORMAT]);
      event.clipboardData?.setData(
        CUSTOM_FORMAT,
        data[CUSTOM_FORMAT] ? JSON.stringify(data[CUSTOM_FORMAT]) : '',
      );
      event.clipboardData?.setData(IMAGE_FORMAT, imageData);
    } else {
      await copyOrCut(data);
    }
    if (this.host.isDisposed() || clipboardId !== this.clipboardId) return;
    this.host.markChanged('antLine');

    this.host.emitChange();
  }
  getCopyRange() {
    return this.copyRange;
  }
  setCopyRange(range: IRange | undefined) {
    this.copyRange = range;
  }
}
