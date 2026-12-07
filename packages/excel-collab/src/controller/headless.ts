import { Doc } from 'yjs';
import workerMethod from '../canvas/worker';
import type { IController } from '../types';
import { initController } from './init';

/**
 * Creates a controller that renders and calculates on the current thread instead of in a Web
 * Worker. Kept out of the editor entry point because it pulls in the whole formula engine.
 */
export function initHeadlessController(doc: Doc = new Doc()): IController {
  return initController({ worker: workerMethod, doc });
}
