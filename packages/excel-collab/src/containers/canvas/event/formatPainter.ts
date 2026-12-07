import type { EventHandler, EventData } from '../../../types';
import { getEditorStores } from '../../store';

/** Applies the style captured by the format painter once a selection is finished. */
export class FormatPainterHandler implements EventHandler {
  private armed = false;
  pointerDown(data: EventData) {
    this.armed = Boolean(getEditorStores(data.controller).core.getState().formatPainterStyle);
    return false;
  }
  pointerMove() {
    return false;
  }
  pointerUp(data: EventData) {
    if (!this.armed) return false;
    this.armed = false;
    const { controller } = data;
    const core = getEditorStores(controller).core.getState();
    const style = core.formatPainterStyle;
    if (!style) return false;
    core.setFormatPainterStyle(undefined);
    controller.updateCellStyle(style, controller.getActiveRange().range);
    return true;
  }
}
