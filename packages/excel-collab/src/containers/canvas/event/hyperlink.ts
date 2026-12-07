import type { EventHandler, EventData, IController } from '../../../types';
import type { PointerEvent } from 'react';
import { parseReference } from '../../../util';
import { scrollToView } from '../../../canvas/shortcut';

/** Whether a link targets a place in this workbook (`#Sheet1!A1`, `#B2`) rather than a URL. */
export function isInternalLink(link: string): boolean {
  return link.startsWith('#');
}

export function openHyperlink(link: string, controller?: IController) {
  if (isInternalLink(link)) {
    if (!controller) return;
    const target = parseReference(
      link.slice(1),
      (name) =>
        controller.getSheetList().find((sheet) => sheet.name.toLowerCase() === name.toLowerCase())
          ?.sheetId ?? '',
    )?.toIRange();
    if (target) {
      scrollToView(controller, {
        ...target,
        sheetId: target.sheetId || controller.getCurrentSheetId(),
        rowCount: Math.max(1, target.rowCount),
        colCount: Math.max(1, target.colCount),
      });
    }
    return;
  }
  const url = /^[a-z][a-z0-9+.-]*:/i.test(link) ? link : `https://${link}`;
  if (!/^(https?|mailto):/i.test(url)) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Ctrl/Cmd+click opens a cell's hyperlink; hovering shows a pointer. */
export class HyperlinkHandler implements EventHandler {
  private linkAt(data: EventData) {
    const { controller, position } = data;
    if (!position) return undefined;
    return controller.getCell({ ...position, rowCount: 1, colCount: 1, sheetId: '' })?.hyperlink;
  }
  getCursor(data: EventData) {
    return this.linkAt(data) ? 'pointer' : '';
  }
  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
    const link = this.linkAt(data);
    if (!link) return false;
    openHyperlink(link, data.controller);
    return true;
  }
  pointerMove() {
    return false;
  }
}
