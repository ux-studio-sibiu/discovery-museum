// The wall composer: as the main page's compose tab, and on composer.html of its own.
import { readFileSync } from 'node:fs';
import { test, expect, openMain, goToRoom, settle, openTab } from './helpers.mjs';

const COMPS = 'discovery-museum:compositions';
const zones = JSON.parse(readFileSync(new URL('../../rooms/zones.json', import.meta.url), 'utf8'));
const walls = page => page.locator('.composer-host .wall-stage');

test('the tab swaps the room for the walls, and back', async ({ page }) => {
  await openMain(page);
  await openTab(page, 'compose');
  await expect(walls(page)).toHaveCount(1);
  await expect(page.locator('#pane-compose .composer-body .picture-picker .image-tile').first()).toBeVisible();
  await expect(page.locator('.stage')).toBeHidden();
  await openTab(page, 'brush');
  await expect(walls(page)).toHaveCount(0);
  await expect(page.locator('#pane-compose .composer-body')).toHaveCount(0);
  await expect(page.locator('.stage')).toBeVisible();
});

test('opened and closed ten times, one composer at most', async ({ page }) => {
  await openMain(page);
  for (let i = 0; i < 10; i++) {
    await openTab(page, 'compose');
    await openTab(page, i % 2 ? 'zones' : 'brush');
  }
  await openTab(page, 'compose');
  await expect(walls(page)).toHaveCount(1);
  await expect(page.locator('#pane-compose .composer-body')).toHaveCount(1);
});

test('a picture hung in the tab is kept, and the tab comes back after a reload', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '02'); // no compositions shipped for it
  await openTab(page, 'compose');
  const tile = page.locator('#pane-compose .picture-picker .image-tile:not(.action-tile)').first();
  // a click hangs it, and picks it, once the walls are in (a click before then does nothing: tried again)
  await expect(async () => {
    await tile.click();
    await expect(page.locator('#pane-compose .item-group')).toHaveClass(/has-item/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await openTab(page, 'brush'); // what is waiting is kept on the way out
  const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), COMPS);
  expect(JSON.stringify(stored['02'] ?? {})).toContain('"src"');
  await openTab(page, 'compose');
  await page.reload();
  await expect(page.locator('#tab-compose')).toHaveAttribute('aria-selected', 'true');
  await expect(walls(page)).toHaveCount(1);
});

test('the room stepper and the arrows move the tab to the next room', async ({ page }) => {
  await openMain(page);
  await openTab(page, 'compose');
  await settle(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.phead .room-number')).toHaveText('02');
  await page.locator('#roomNext').click();
  await expect(page.locator('.phead .room-number')).toHaveText('03');
  await settle(page, 1000);
  await expect(walls(page)).toHaveCount(1);
});

test('the zones list\'s compose button opens the tab', async ({ page }) => {
  await openMain(page);
  await openTab(page, 'zones');
  await page.locator('#composeWalls').click();
  await expect(page.locator('#tab-compose')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('input[name="edit-zones"]')).not.toBeChecked();
  await expect(walls(page)).toHaveCount(1);
});

test('composer.html on its own: the wall asked for, the URL following the room', async ({ page }) => {
  const zone = zones['03'].find(z => z.plane).id;
  await page.goto(`/composer.html?room=03&zone=${zone}`);
  await expect(page).toHaveTitle(/room 03/);
  await expect(page.locator('.room-number')).toHaveText('03');
  await page.locator('#roomNext').click();
  await expect(page).toHaveURL(/room=04/);
  await expect(page).toHaveTitle(/room 04/);
  await page.locator('#copyJson').click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(1);
  expect(Object.keys(JSON.parse(await page.evaluate(() => window.__copied[0])))).toContain('03');
});

test('interactive: unticked, the picture is kept as one a click does not open', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '02');
  await openTab(page, 'compose');
  const tile = page.locator('#pane-compose .picture-picker .image-tile:not(.action-tile)').first();
  await expect(async () => {
    await tile.click();
    await expect(page.locator('#pane-compose .item-group')).toHaveClass(/has-item/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  const box = page.locator('#c_interactive');
  await expect(box).toBeChecked(); // a new picture opens on a click
  await box.uncheck();
  await openTab(page, 'brush');
  const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), COMPS);
  expect(JSON.stringify(stored['02'] ?? {})).toContain('"interactive":false');
});
