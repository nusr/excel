import type { EventHandler, EventData } from '../../../types';
import type { PointerEvent } from 'react';

const EDGE = 4;

/**
 * Pane dividers can be dragged to another row or column boundary, or back into the headers
 * to remove that axis.
 */
export class DividerHandler implements EventHandler {
  private axis: 'row' | 'col' | undefined;
  private pointerId = -1;
  private isSplit = false;

  private hit(data: EventData): 'row' | 'col' | undefined {
    const { controller, x, y } = data;
    const freeze = controller.getFreeze();
    const split = controller.getSplit();
    const header = controller.getHeaderSize();
    if (freeze.row && Math.abs(y - (header.height + freeze.height)) <= EDGE && x >= header.width) {
      return 'row';
    }
    if (freeze.col && Math.abs(x - (header.width + freeze.width)) <= EDGE && y >= header.height) {
      return 'col';
    }
    if (split.row && Math.abs(y - (header.height + split.height)) <= EDGE && x >= header.width) {
      return 'row';
    }
    if (split.col && Math.abs(x - (header.width + split.width)) <= EDGE && y >= header.height) {
      return 'col';
    }
    return undefined;
  }

  getCursor(data: EventData) {
    const axis = this.axis ?? this.hit(data);
    return axis === 'row' ? 'row-resize' : axis === 'col' ? 'col-resize' : '';
  }

  pointerDown(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return false;
    const axis = this.hit(data);
    if (!axis) return false;
    this.axis = axis;
    this.pointerId = event.pointerId;
    const split = data.controller.getSplit();
    this.isSplit = Boolean(split.row || split.col);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    return true;
  }

  pointerMove() {
    return Boolean(this.axis);
  }

  pointerUp(data: EventData, event: PointerEvent<HTMLCanvasElement>) {
    const axis = this.axis;
    if (!axis) return false;
    if (event.currentTarget.hasPointerCapture?.(this.pointerId)) {
      event.currentTarget.releasePointerCapture(this.pointerId);
    }
    this.axis = undefined;
    const { controller, position, x, y } = data;
    const header = controller.getHeaderSize();
    const freeze = controller.getFreeze();
    const split = controller.getSplit();
    const isSplit = this.isSplit;
    this.isSplit = false;
    const insideHeader = axis === 'row' ? y < header.height : x < header.width;
    let next = insideHeader ? 0 : undefined;
    if (next === undefined && position) {
      const size =
        axis === 'row'
          ? controller.getRowHeight(position.row)
          : controller.getColWidth(position.col);
      const margin = axis === 'row' ? position.marginY : position.marginX;
      const index = axis === 'row' ? position.row : position.col;
      // Snap to the nearest boundary of the row/column under the pointer.
      next = margin > size / 2 ? index + 1 : index;
    }
    if (next === undefined) return true;
    if (isSplit) {
      if (axis === 'row') controller.setSplit(next, split.col);
      else controller.setSplit(split.row, next);
    } else if (axis === 'row') controller.setFreeze(next, freeze.col);
    else controller.setFreeze(freeze.row, next);
    return true;
  }
}
