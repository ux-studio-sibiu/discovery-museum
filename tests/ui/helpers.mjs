// What the UI tests share: opening a page with every error caught, waiting for the room, and reading the paint.
// Each test runs in a fresh browser context: its own empty localStorage and sessionStorage, nothing of yours.
import { test as base, expect } from '@playwright/test';

// a test that fails on any error the page throws or logs
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    // the copy buttons: what they would put on the clipboard, kept for the test to read
    await page.addInitScript(() => {
      window.__copied = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.__copied.push(t); } }, configurable: true });
    });
    await use(page);
    expect(errors, 'errors on the page').toEqual([]);
  },
});
export { expect };

// the main page, its room loaded
export async function openMain(page) {
  await page.goto('/index.html?compose');
  await expect(page.locator('.stage')).not.toHaveClass(/is-loading/);
  await settle(page);
}

// the room shown, as the titlebar says
export const roomNumber = page => page.locator('.phead .room-number').textContent();

// step to a room by the arrows (left / right), as a person would
export async function goToRoom(page, name) {
  for (let i = 0; i < 10 && (await roomNumber(page)) !== name; i++) {
    await page.locator('#roomNext').click();
    await settle(page);
  }
  await expect(page.locator('.phead .room-number')).toHaveText(name);
}

// a short wait for the crossfades and fills to finish
export const settle = (page, ms = 700) => page.waitForTimeout(ms);

// a fingerprint of a canvas's pixels (the main page's paint view by default), read once it has held still for three
// readings in a row (a room's crossfade, a wall's fill, still running otherwise)
export async function pixels(page, selector = '.stage canvas.paint') {
  let last = null, same = 0;
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate(sel => {
      const c = document.querySelector(sel);
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0, ink = 0;
      for (let i = 0; i < d.length; i += 4) {
        h = (h * 31 + d[i] * 7 + d[i + 1] * 13 + d[i + 2] * 17 + d[i + 3]) | 0;
        if (d[i + 3]) ink++;
      }
      return `${c.width}x${c.height}:${h}:${ink}`;
    }, selector);
    same = now === last ? same + 1 : 0;
    if (same >= 2) return now;
    last = now;
    await page.waitForTimeout(300);
  }
  return last;
}

// a brush stroke across the stage, from (x0, y0) to (x1, y1) as shares of the window
export async function stroke(page, x0, y0, x1, y1) {
  const { width, height } = page.viewportSize();
  await page.mouse.move(x0 * width, y0 * height);
  await page.mouse.down();
  await page.mouse.move(x1 * width, y1 * height, { steps: 25 });
  await page.mouse.up();
}

// open a side tab
export async function openTab(page, name) {
  await page.locator(`#tab-${name}`).click();
  await expect(page.locator(`#tab-${name}`)).toHaveAttribute('aria-selected', 'true');
}
