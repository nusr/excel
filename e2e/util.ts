import { randomUUID } from 'node:crypto';
import { Page, expect, test as base } from '@playwright/test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

export const MAIN_CANVAS = 'canvas-main';

export async function decodeImageData(data: Uint8Array) {
  const image = await loadImage(data);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return {
    width: image.width,
    height: image.height,
    data: context.getImageData(0, 0, image.width, image.height).data,
  };
}

const baseURL = process.env.BASE_URL ?? '';

const isWhiteList = (text: string) => {
  const whiteList = [
    'due to access control checks',
    'ingest.us.sentry.io',
    'has been classified as a bounce tracker',
  ];
  return whiteList.some((item) => text.includes(item));
};

export async function gotoHomePage(page: Page) {
  page.on('pageerror', (err) => {
    if (
      page.context().browser()?.browserType().name() === 'webkit' &&
      err.message === 'ResizeObserver loop completed with undelivered notifications.'
    ) {
      console.warn(`WebKit deferred a ResizeObserver notification: ${err.message}`);
      return;
    }
    if (isWhiteList(err.message)) {
      return;
    }
    throw err;
  });

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if ((type === 'error' || type === 'warning') && !isWhiteList(text)) {
      // Fetching the per-test document before it exists logs a 404 console error.
      if (text.includes('404') && /\/document\/[^/]+$/.test(msg.location().url)) {
        return;
      }
      throw new Error(text);
    }
  });

  page.on('requestfailed', (req) => {
    if (isWhiteList(req.url())) {
      return;
    }
    throw new Error(`Request failed: ${req.url()} - ${req.failure()?.errorText}`);
  });

  page.on('response', (res) => {
    if (!res.ok() && res.status() >= 400) {
      // Each test works on its own document; the initial lookup of a
      // not-yet-existing document is expected to answer 404.
      if (
        res.request().method() === 'GET' &&
        /\/document\/[^/]+$/.test(new URL(res.url()).pathname)
      ) {
        return;
      }
      throw new Error(`Response failed: ${res.url()} - ${res.status()}`);
    }
  });

  if (!baseURL) {
    throw new Error('process.env.BASE_URL is not defined');
  }

  // A unique document per test keeps runs independent from each other and
  // from data left over in a shared backend.
  const url = new URL(baseURL);
  url.hash = `e2e-${randomUUID()}`;
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });

  await expect(page.getByTestId(MAIN_CANVAS)).toBeVisible({
    timeout: 10 * 1000,
  });
}

export async function clickFirstCell(page: Page, isDbClick = false) {
  const position = {
    x: 40,
    y: 40,
  };
  if (isDbClick) {
    await page.getByTestId(MAIN_CANVAS).dblclick({
      position,
    });
  } else {
    await page.getByTestId(MAIN_CANVAS).click({
      position,
    });
  }
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ribbon tabs available in the menubar, matching Excel for the web. */
export type RibbonTab = 'home' | 'insert' | 'data' | 'review' | 'view';

/** Switches the ribbon tab before interacting with toolbar items on it. */
export async function activateRibbonTab(page: Page, tab: RibbonTab) {
  await page.getByTestId(`menubar-tab-${tab}`).click();
  await sleep(50);
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await gotoHomePage(page);

    await use(page);
  },
});

export { expect };
