import {
  type ChangeEventType,
  type IController,
  type IRange,
  type ResultType,
  type ClipboardData,
  type DrawingElement,
  type CustomClipboardData,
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
} from '../util';
import { numberFormat } from '../formula';
import { v4 } from 'uuid';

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
  private parseText(text: string) {
    const textList = parseText(text);
    const range = this.getPasteRange(textList);
    if (textList.length > 0) {
      this.host.model.setCell(textList, [], range);
      return range;
    }
    return undefined;
  }
  private parseHTML(htmlString: string) {
    const { textList, styleList, rowMap, colMap } = parseHTML(htmlString);
    const range = this.getPasteRange(textList);
    for (const [row, height] of rowMap.entries()) {
      if (row >= range.rowCount) continue;
      this.host.model.setRowHeight(range.row + row, height, range.sheetId);
      this.host.markChanged('customHeight');
    }
    for (const [col, width] of colMap.entries()) {
      if (col >= range.colCount) continue;
      this.host.model.setColWidth(range.col + col, width, range.sheetId);
      this.host.markChanged('customWidth');
    }
    if (textList.length > 0 || styleList.length > 0) {
      this.host.model.setCell(textList, styleList, range);
      return range;
    }

    return undefined;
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
    const customData: CustomClipboardData = {
      range: activeCell,
      type,
      floatElementUuid: this.host.getFloatElementUuid(),
      clipboardId: this.clipboardId,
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
  paste(event?: ClipboardEvent): Promise<boolean> {
    const version = ++this.pasteVersion;
    const destination = { ...this.host.getActiveRange().range };
    return this.basePaste(event, version, destination);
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
  ): Promise<boolean> {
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
    if (files.length > 0 && !custom) {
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
      if (this.pasteFloatElement(custom.floatElementUuid, custom.type === 'cut')) {
        this.host.markChanged('drawings');
        return true;
      }
      return false;
    }
    if (custom) {
      const activeCell = this.host.transaction(() =>
        this.host.model.pasteRange(custom.range, custom.type === 'cut'),
      );
      if (custom.type === 'cut') {
        this.clearCopyState();
      }
      this.host.setActiveRange(activeCell);
      return true;
    }
    html = html.trim();
    if (html) {
      const result = this.host.transaction(() => this.parseHTML(html));
      if (result) {
        this.host.setActiveRange(result);
        return true;
      }
    }
    if (text) {
      const result = this.host.transaction(() => this.parseText(text));
      if (result) {
        this.host.setActiveRange(result);
        return true;
      }
    }
    if (!event && this.copiedFloatElementUuid) {
      if (this.pasteFloatElement(this.copiedFloatElementUuid, this.isCut)) {
        this.host.markChanged('drawings');
        return true;
      } else {
        this.clearCopyState();
      }
      return false;
    }
    if (!event && this.copyRange) {
      const activeCell = this.host.transaction(() =>
        this.host.model.pasteRange(this.copyRange!, this.isCut),
      );
      this.host.setActiveRange(activeCell);
      if (this.isCut) {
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
