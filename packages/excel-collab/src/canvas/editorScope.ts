import type { IController } from '../types';

/**
 * Tracks which DOM elements belong to which editor so document-level input (keyboard and
 * clipboard events that have no focused target) only reaches the editor the user is working in.
 */
const roots = new WeakMap<IController, Set<HTMLElement>>();
let activeController: IController | undefined;
let mountedRoots = 0;

function contains(controller: IController, target: Node) {
  for (const root of roots.get(controller) ?? []) {
    if (root.contains(target)) return true;
  }
  return false;
}

function handleDocumentPointerDown(event: Event) {
  const { target } = event;
  if (!activeController || !(target instanceof Element) || contains(activeController, target)) {
    return;
  }
  // Menus, popovers and dialogs opened by the editor are portaled outside of its roots.
  if (target.closest('[data-rac]')) return;
  activeController = undefined;
}

/** Marks `element` as part of the editor UI until the returned function is called. */
export function registerEditorRoot(controller: IController, element: HTMLElement): () => void {
  let set = roots.get(controller);
  if (!set) {
    set = new Set();
    roots.set(controller, set);
  }
  if (set.has(element)) return () => {};
  set.add(element);
  activeController ??= controller;
  const activate = () => {
    activeController = controller;
  };
  element.addEventListener('pointerdown', activate, true);
  element.addEventListener('focusin', activate);
  if (mountedRoots++ === 0) {
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  }
  return () => {
    element.removeEventListener('pointerdown', activate, true);
    element.removeEventListener('focusin', activate);
    set.delete(element);
    if (set.size === 0 && activeController === controller) activeController = undefined;
    if (--mountedRoots === 0) {
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    }
  };
}

/** Whether `element` is part of the editor UI. Always true while no UI is mounted. */
export function ownsElement(controller: IController, element: Node): boolean {
  const set = roots.get(controller);
  return !set || set.size === 0 || contains(controller, element);
}

/** Whether a document-level event is meant for the editor driven by `controller`. */
export function ownsEvent(controller: IController, event: Event): boolean {
  const set = roots.get(controller);
  // Headless usage: without mounted UI there is nothing to scope the event to.
  if (!set || set.size === 0) return true;
  const { target } = event;
  if (target instanceof Node) {
    if (contains(controller, target)) return true;
    const doc = target.ownerDocument;
    // Events from elements outside the editor belong to the host page.
    if (doc && target !== doc.body && target !== doc.documentElement) return false;
  }
  return activeController === controller;
}

/** Whether `target` accepts text input itself, so keystrokes must be left alone. */
export function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof Element)) return false;
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}
