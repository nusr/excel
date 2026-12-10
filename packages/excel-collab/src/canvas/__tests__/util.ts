import OffScreenWorker from '../offScreenWorker';
import { createCanvas } from 'canvas';
import { createCanvas as createImageCanvas, loadImage } from '@napi-rs/canvas';
import { IController, ChangeEventType, ThemeType, RequestRender } from '../../types';
import fs from 'fs';
import { setDpr } from '../../util';
import path from 'path';
import pixelMatch from './pixelMatch';

const defaultWidth = 200;
const defaultHeight = 100;

beforeAll(async () => {
  const imageDir = path.join(import.meta.dirname, './static');
  if (!fs.existsSync(imageDir)) {
    await fs.promises.mkdir(imageDir);
  }
});

export function getRenderData(controller: IController, theme: ThemeType) {
  const jsonData = controller.toJSON();
  const currentId = controller.getCurrentSheetId();
  const sheetInfo = controller.getSheetInfo(currentId)!;
  const copyRange = controller.getCopyRange();
  const eventData: RequestRender = {
    changeSet: new Set<ChangeEventType>(['scroll', 'cellStyle', 'worksheets']),
    theme,
    canvasSize: {
      top: 0,
      left: 0,
      width: defaultWidth,
      height: defaultHeight,
    },
    headerSize: controller.getHeaderSize(),
    currentSheetInfo: sheetInfo,
    scroll: controller.getScroll(currentId),
    range: controller.getActiveRange().range,
    copyRange,
    currentMergeCells: controller.getMergeCellList(currentId),
    customHeight: jsonData.customHeight,
    customWidth: jsonData.customWidth,
    sheetData: jsonData.worksheets,
    autoFilter: jsonData.autoFilter[currentId],
  };
  return eventData;
}

async function compareImage(
  basePath: string,
  baseBuffer: Buffer,
  newImageBuffer: Buffer,
  maxThreshold: number,
) {
  const [baseImage, newImage] = await Promise.all([
    loadImage(baseBuffer),
    loadImage(newImageBuffer),
  ]);
  const { width, height } = baseImage;
  if (newImage.width !== width || newImage.height !== height) {
    throw new Error('Screenshot dimensions do not match');
  }
  const baseCanvas = createImageCanvas(width, height);
  const baseContext = baseCanvas.getContext('2d');
  baseContext.drawImage(baseImage, 0, 0);
  const baseData = baseContext.getImageData(0, 0, width, height).data;
  const newCanvas = createImageCanvas(width, height);
  const newContext = newCanvas.getContext('2d');
  newContext.drawImage(newImage, 0, 0);
  const newData = newContext.getImageData(0, 0, width, height).data;
  const diffCanvas = createImageCanvas(width, height);
  const diffContext = diffCanvas.getContext('2d');
  const diff = diffContext.createImageData(width, height);
  const result = pixelMatch(baseData, newData, diff.data, width, height, {
    threshold: 0,
  });
  const threshold = Math.sqrt(result / (width * height));
  if (threshold > maxThreshold) {
    console.log(`threshold: ${threshold},maxThreshold: ${maxThreshold}`);
    diffContext.putImageData(diff, 0, 0);
    await fs.promises.writeFile(
      basePath.replace('.png', '.diff.png'),
      diffCanvas.toBuffer('image/png'),
    );
    await fs.promises.writeFile(basePath.replace('.png', '.actual.png'), newImageBuffer);
    return 1;
  } else {
    return 0;
  }
}

function renderCanvas(controller: IController, theme: ThemeType) {
  const canvas = createCanvas(defaultWidth, defaultHeight);

  const instance = new OffScreenWorker(canvas as unknown as OffscreenCanvas);
  instance.resize({ width: defaultWidth, height: defaultHeight });
  const data = instance.render(getRenderData(controller, theme));
  if (data) {
    for (const [row, h] of Object.entries(data.rowMap)) {
      const r = parseInt(row, 10);
      controller.setRowHeight(r, h);
    }
    for (const [col, w] of Object.entries(data.colMap)) {
      const c = parseInt(col, 10);
      controller.setColWidth(c, w);
    }
    instance.render(getRenderData(controller, theme));
  }
  return canvas;
}

export async function compareScreenShot(
  controller: IController,
  options?: { theme?: ThemeType; maxThreshold?: number },
) {
  const { theme = 'light', maxThreshold = 0.4 } = options || {};
  setDpr(2);
  const canvas = renderCanvas(controller, theme);
  const imageName = (expect.getState().currentTestName || '')
    .replaceAll(' > ', ' ')
    .replaceAll(' ', '_')
    .toLowerCase();
  const imageDir = path.join(import.meta.dirname, './static');
  const imagePath = path.join(imageDir, encodeURIComponent(imageName) + '.png');
  const newBuffer = canvas.toBuffer('image/png');
  let baseBuffer: Buffer;
  try {
    baseBuffer = await fs.promises.readFile(imagePath);
  } catch (error) {
    if ((error as unknown as { code: string }).code === 'ENOENT') {
      fs.promises.writeFile(imagePath, newBuffer as any);
      return;
    }
    throw error;
  }
  const result = await compareImage(imagePath, baseBuffer, newBuffer, maxThreshold);
  expect(result).toEqual(0);
}
