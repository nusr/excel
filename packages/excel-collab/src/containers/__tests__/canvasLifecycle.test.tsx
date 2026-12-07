import { vi } from 'vitest';
import { initController } from '../../controller';
import { initHeadlessController } from '../../controller/headless';
import { initCanvas } from '../canvas/util';
import { StateContext, getEditorStores } from '../store';
import { CanvasContainer } from '../canvas';
import { render, screen } from '@testing-library/react';
import '../../__tests__/global.mock';

const renderers = vi.hoisted(() => [] as unknown[]);

vi.mock('../../canvas', async (original) => ({
  ...(await original<typeof import('../../canvas')>()),
  MainCanvas: class {
    constructor() {
      renderers.push(this);
    }
    resize = vi.fn();
    render = vi.fn();
  },
  registerGlobalEvent: () => vi.fn(),
}));

test.each([
  [0, 0, 0, 0],
  [12, 10, 0, 0],
  [800, 600, 780, 580],
])(
  'canvas %sx%s keeps scrollbar-adjusted dimensions nonnegative',
  (width, height, expectedWidth, expectedHeight) => {
    const controller = initHeadlessController();
    controller.addFirstSheet();
    const parent = document.createElement('div');
    Object.defineProperties(parent, {
      clientWidth: { value: width },
      clientHeight: { value: height },
    });
    const canvas = document.createElement('canvas');
    parent.append(canvas);
    const cleanup = initCanvas(controller, canvas);
    try {
      expect(controller.getCanvasSize()).toMatchObject({
        width: expectedWidth,
        height: expectedHeight,
      });
    } finally {
      cleanup();
      controller.destroy();
      controller.getHooks().doc.destroy();
    }
  },
);

test('canvas initialization reuses the renderer of a canvas and binds a fresh one to a new canvas', () => {
  const controller = initHeadlessController();
  controller.addFirstSheet();
  const parent = document.createElement('div');
  const canvas = document.createElement('canvas');
  parent.append(canvas);
  vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue({
    top: 50,
    left: 120,
    width: 800,
    height: 400,
  } as DOMRect);
  const left = controller.computeCellPosition(controller.getActiveRange().range).left;
  renderers.length = 0;
  const cleanupFirst = initCanvas(controller, canvas);
  expect(renderers).toHaveLength(1);
  expect(getEditorStores(controller).activeCell.getState().left).toBe(left + 120);
  cleanupFirst();
  const cleanupReplay = initCanvas(controller, canvas);
  expect(renderers).toHaveLength(1);
  const secondCanvas = document.createElement('canvas');
  parent.append(secondCanvas);
  const cleanupSecond = initCanvas(controller, secondCanvas);
  expect(renderers).toHaveLength(2);
  cleanupReplay();
  cleanupSecond();
  controller.destroy();
  controller.getHooks().doc.destroy();
  vi.restoreAllMocks();
});

test('replacing a controller gives it a new transferable canvas even for the same Doc', () => {
  const first = initHeadlessController();
  first.addFirstSheet();
  const worker = new Worker('test-worker');
  const second = initController({ doc: first.getHooks().doc, worker });
  const view = render(
    <StateContext.Provider value={{ controller: first }}>
      <CanvasContainer />
    </StateContext.Provider>,
  );
  const firstCanvas = screen.getByTestId('canvas-main');
  view.rerender(
    <StateContext.Provider value={{ controller: second }}>
      <CanvasContainer />
    </StateContext.Provider>,
  );
  expect(screen.getByTestId('canvas-main')).not.toBe(firstCanvas);
  view.unmount();
  first.destroy();
  second.destroy();
  worker.terminate();
  first.getHooks().doc.destroy();
});
