import { Model } from '../model';
import type { IController, IHooks, WorkerMethod } from '../types';
import { Controller } from './Controller';
import type { Doc } from 'yjs';
import { wrap, type Remote } from 'comlink';

/**
 * Creates a controller for `doc`. `worker` is either a Web Worker running the editor's worker
 * script or an object implementing the same methods on the current thread.
 */
export function initController(options: {
  worker: Worker | Remote<WorkerMethod> | WorkerMethod;
  doc: Doc;
}): IController {
  const { worker } = options;
  const hooks: IHooks = {
    worker:
      typeof Worker !== 'undefined' && worker instanceof Worker
        ? wrap<WorkerMethod>(worker)
        : (worker as Remote<WorkerMethod>),
    doc: options.doc,
  };
  const model = new Model(hooks);
  return new Controller(model, hooks);
}
