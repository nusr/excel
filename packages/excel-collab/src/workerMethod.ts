/**
 * Entry point for hosting the editor's worker yourself, e.g. when a Content Security Policy
 * forbids the inlined worker:
 *
 *   import { expose } from 'comlink';
 *   import { workerMethod } from 'excel-collab/worker';
 *   expose(workerMethod);
 *
 * It carries the renderer and the formula engine, which the editor entry point leaves out.
 */
export { default as workerMethod } from './canvas/worker';
export { getFunction, getCustomError } from './formula/functions';
