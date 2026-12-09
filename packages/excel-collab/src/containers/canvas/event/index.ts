import type { EventHandler } from '../../../types';
import { MainHandler } from './main';
import { FilterHandler } from './filter';
import { ResizeHandler } from './resize';
import { FormatPainterHandler } from './formatPainter';
import { FillHandleHandler } from './fillHandle';
import { HyperlinkHandler } from './hyperlink';
import { ValidationHandler } from './validation';
import { MoveRangeHandler } from './moveRange';
import { DividerHandler } from './divider';
import { CommentHandler } from './comment';
import { OutlineHandler } from './outline';

/** Handlers keep pointer state (e.g. double-click timing), so every canvas gets its own set. */
export function createHandlers(): EventHandler[] {
  return [
    new OutlineHandler(),
    new FilterHandler(),
    new ValidationHandler(),
    new CommentHandler(),
    new DividerHandler(),
    new ResizeHandler(),
    new FillHandleHandler(),
    new MoveRangeHandler(),
    new HyperlinkHandler(),
    new MainHandler(),
    new FormatPainterHandler(),
  ];
}
