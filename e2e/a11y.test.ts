import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './util';

// Existing debt in the desktop UI, pinned by count so new instances fail the check.
// Fixing these needs visual design changes, so they are tracked here instead of ignored.
const KNOWN_VIOLATIONS = new Map([
  ['color-contrast', 7],
  ['label-content-name-mismatch', 3],
]);

const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

test.skip(
  ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
  'Desktop ribbon layout only',
);

test('the workbook page has no new blocking accessibility violations', async ({ page }) => {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const regressions = results.violations
    .filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ''))
    .filter((violation) => violation.nodes.length > (KNOWN_VIOLATIONS.get(violation.id) ?? 0))
    .map((violation) => `${violation.id} (${violation.nodes.length} nodes)`);
  expect(regressions).toEqual([]);
});

test('toolbar controls expose accessible names', async ({ page }) => {
  for (const testId of ['toolbar-bold', 'toolbar-italic', 'toolbar-merge-cell']) {
    const control = page.getByTestId(testId);
    await expect(control).toBeVisible();
    const name = await control.getAttribute('aria-label');
    const text = (await control.textContent())?.trim();
    expect(Boolean(name || text)).toBe(true);
  }
});
