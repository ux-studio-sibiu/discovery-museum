// The main page: it loads, the rooms step, the brush paints and takes strokes back, zones and people are drawn and
// placed, the copy button and the panel's values hold.
import { test, expect, openMain, goToRoom, roomNumber, settle, pixels, stroke, openTab } from './helpers.mjs';

test('loads on room 01 with its zones listed', async ({ page }) => {
  await openMain(page);
  expect(await roomNumber(page)).toBe('01');
  await openTab(page, 'zones');
  await expect(page.locator('#pane-zones .zone-list .zone-row')).toHaveCount(2);
});

test('the arrows and the titlebar step the rooms, round the list', async ({ page }) => {
  await openMain(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.phead .room-number')).toHaveText('02');
  await page.locator('#roomPrev').click();
  await expect(page.locator('.phead .room-number')).toHaveText('01');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.phead .room-number')).toHaveText('10');
  await page.locator('.room-nav .room-next').click();
  await expect(page.locator('.phead .room-number')).toHaveText('01');
});

test('brush: strokes paint, undo takes them back to the clean wall, redo brings them back', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '10'); // no videos on its walls: the paint holds still between strokes
  const clean = await pixels(page);
  await stroke(page, 0.1, 0.4, 0.6, 0.5);
  await stroke(page, 0.2, 0.7, 0.65, 0.3);
  await stroke(page, 0.05, 0.6, 0.6, 0.65);
  const painted = await pixels(page);
  expect(painted).not.toBe(clean);
  await expect(page.locator('#undoStroke')).toBeEnabled();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  expect(await pixels(page)).toBe(clean);
  await expect(page.locator('#undoStroke')).toBeDisabled();
  for (let i = 0; i < 3; i++) await page.locator('#redoStroke').click();
  expect(await pixels(page)).toBe(painted);
});

test('brush: another room starts unpainted, and a painted room keeps its paint when stepped back to', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '10');
  const clean = await pixels(page);
  await stroke(page, 0.1, 0.4, 0.6, 0.5);
  const painted = await pixels(page);
  expect(painted).not.toBe(clean);
  await page.keyboard.press('ArrowRight');
  await settle(page);
  const next = await pixels(page);
  await stroke(page, 0.1, 0.4, 0.6, 0.5);
  expect(await pixels(page)).not.toBe(next); // room 04 was clean: the stroke shows
  await page.keyboard.press('ArrowLeft');
  await settle(page, 1200);
  expect(await pixels(page)).not.toBe(clean); // room 10 as it was left
});

test('a new visit starts in room 01, a reload keeps the room', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '10');
  await page.reload();
  await expect(page.locator('.stage')).not.toHaveClass(/is-loading/);
  await expect(page.locator('.phead .room-number')).toHaveText('10');
  await page.goto(page.url()); // the same address opened anew, as a new visit
  await expect(page.locator('.stage')).not.toHaveClass(/is-loading/);
  await expect(page.locator('.phead .room-number')).toHaveText('01');
});

test('zones: a zone drawn by its corners, taken back and brought back', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '02');
  await openTab(page, 'zones');
  const rows = page.locator('#pane-zones .zone-list .zone-row');
  const before = await rows.count();
  // the view zooms out while drawing zones: the corners in the bottom left, clear of the room's own zones
  const { width, height } = page.viewportSize();
  for (const [x, y] of [[0.06, 0.8], [0.18, 0.8], [0.18, 0.92], [0.06, 0.92]]) await page.mouse.click(x * width, y * height);
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(before + 1);
  await page.keyboard.press('Control+z');
  await expect(rows).toHaveCount(before);
  await page.keyboard.press('Control+Shift+z');
  await expect(rows).toHaveCount(before + 1);
  // kept: a new tab on the same browser finds it
  await settle(page, 1200);
  const other = await page.context().newPage();
  await other.goto('/index.html?compose');
  await expect(other.locator('.stage')).not.toHaveClass(/is-loading/);
  await other.locator('#roomNext').click();
  await settle(other);
  await other.locator('#tab-zones').click();
  await expect(other.locator('#pane-zones .zone-list .zone-row')).toHaveCount(before + 1);
});

test('people: one added from the + box, then deleted', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '02');
  await openTab(page, 'people');
  const rows = page.locator('#pane-people .people-list .zone-row');
  const before = await rows.count();
  await page.locator('#pane-people .add-box').click();
  await page.locator('#pane-people .people-picker > *').first().click();
  await expect(rows).toHaveCount(before + 1);
  await expect(page.locator('.stage .people > *')).toHaveCount(before + 1);
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(before);
});

test('people come in on a clock, whatever is painted: one by one, then never fewer than two', async ({ page }) => {
  await openMain(page);
  await openTab(page, 'people');
  await page.locator('#pane-people input[name="people-every"]').evaluate(r => { r.value = 1; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await openTab(page, 'brush');
  await goToRoom(page, '03'); // five people: room for them to come and go
  const shown = () => page.locator('.stage .people').first().locator(':scope > .is-shown').count();
  expect(await shown()).toBeLessThan(2); // a new room starts empty: they come one interval apart, nothing painted
  await expect.poll(shown, { timeout: 5000 }).toBe(2);
  const counts = [];
  for (let i = 0; i < 20; i++) { counts.push(await shown()); await page.waitForTimeout(300); }
  expect(Math.min(...counts)).toBeGreaterThanOrEqual(2);
  expect(Math.max(...counts)).toBeGreaterThan(2); // at two, the next one always comes
});

test('the panel keeps its values over a reload', async ({ page }) => {
  await openMain(page);
  const size = page.locator('#pane-brush input[name="size"]');
  const was = await size.inputValue();
  const box = await size.boundingBox();
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2); // a click along the slider sets it there
  const set = await size.inputValue();
  expect(set).not.toBe(was);
  await page.locator('#roomNext').click(); // and the room
  await settle(page, 1000);
  await page.reload();
  await expect(page.locator('.stage')).not.toHaveClass(/is-loading/);
  await expect(page.locator('#pane-brush input[name="size"]')).toHaveValue(set);
  await expect(page.locator('.phead .room-number')).toHaveText('02');
});

test('copy: every setting as JSON, the rooms\' zones among them', async ({ page }) => {
  await openMain(page);
  await page.locator('#copyPrompt').click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(1);
  const copied = JSON.parse(await page.evaluate(() => window.__copied[0]));
  expect(JSON.stringify(copied)).toContain('"01"');
  await expect(page.locator('#copyPrompt')).toHaveClass(/is-copied/);
});

// ---- recent: the brush palette (the wheel picks a variant), the first stroke, painting and clearing a room at once,
// the eye level dragged by hand

const dots = page => page.locator('.brush-palette .dot');

test('brush: the first stroke in room 01 paints with the first brush, no wheel needed', async ({ page }) => {
  await openMain(page);
  const clean = await pixels(page);
  await stroke(page, 0.6, 0.35, 0.9, 0.6); // across the right wall, still on its initial state
  await expect(dots(page).nth(0)).toHaveClass(/is-picked/);
  expect(await pixels(page)).not.toBe(clean);
  await expect(page.locator('.stage-badge')).not.toHaveText(/Getting the wall ready/);
});

test('wheel: a notch picks a brush and shows the room\'s dots, the initial state not among them', async ({ page }) => {
  await openMain(page);
  const { width, height } = page.viewportSize();
  await page.mouse.move(width * 0.5, height * 0.5);
  await page.mouse.wheel(0, 120);
  await expect(page.locator('.stage')).toHaveClass(/is-picking-dot/);
  await expect(page.locator('.brush-palette .dot:not(.is-absent)')).toHaveCount(3); // room 01: three variants besides the initial one
  await expect(page.locator('.brush-palette .dot.is-picked')).toHaveCount(1);
});

test('Ctrl+Q paints the whole room at once, one undo step; Shift+Q clears it', async ({ page }) => {
  await openMain(page);
  await goToRoom(page, '10');
  const clean = await pixels(page);
  await page.keyboard.press('Control+q');
  const painted = await pixels(page);
  expect(painted).not.toBe(clean);
  await expect(page.locator('#undoStroke')).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undoStroke')).toBeDisabled();
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Shift+Q');
  await expect(page.locator('#undoStroke')).toBeDisabled();
  expect(await pixels(page)).toBe(clean);
});

test('eye level: dragged, kept over a reload', async ({ page }) => {
  await openMain(page);
  await openTab(page, 'people');
  await page.locator('#eyeLevel').check();
  const hit = page.locator('svg.eye-level line.hit');
  await expect(hit).toHaveCount(1);
  const box = await hit.boundingBox();
  const x = box.x + box.width * 0.3, y = box.y + box.height * 0.3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 10 });
  await page.mouse.up();
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('discovery-museum:people') || '{}').eyeLevel?.['01'] ?? null);
  await expect.poll(kept).not.toBeNull();
  await page.reload();
  await expect(page.locator('.stage')).not.toHaveClass(/is-loading/);
  expect(await kept()).not.toBeNull();
});
