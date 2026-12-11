// The pure logic both pages stand on: the saved variants format, the JSON layout, the plane maths and the pictures'
// geometry. No browser needed.   node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { variantOf, filledOf, poolOf, initialOf, packVariants, brushesOf } from '../js/variants.js';
import { jsonText, round4, armTwice } from '../js/helpers.js';
import { squareToQuad, apply, invert, cornersOf, aspectOf } from '../js/homography.js';
import { toSquare, frameOf, viewOf } from '../js/plane-view.js';
import { cropRect, windowOf, toLocal, pictureCorners, frontOffset, newItem, pictureFilter, SIDE_SLANT, tornEdgeOf } from '../js/compose.js';
import { DOTS, paletteMarkup } from '../js/palette.js';

const near = (a, b, eps = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not ${b}`);
const nearPt = (p, q, eps = 1e-9) => { near(p[0], q[0], eps, 'x'); near(p[1], q[1], eps, 'y'); };

// ---- variants: compositions.json keeps a wall's first variant as the composition itself, the rest in `variants`
const pic = src => ({ items: [{ id: src, src }] });
const empty = { items: [] };

test('variantOf: the first variant is the composition without its list, the others by number', () => {
  const stored = { ...pic('a'), variants: [pic('b'), empty], initial: 1, skip: [2] };
  assert.deepEqual(variantOf(stored, 0), pic('a'));
  assert.deepEqual(variantOf(stored, 1), pic('b'));
  assert.deepEqual(variantOf(stored, 2), empty);
  assert.equal(variantOf(stored, 3), null);
  assert.equal(variantOf(null, 0), null);
});

test('filledOf: only variants with pictures or a background', () => {
  const stored = { ...empty, variants: [pic('b'), empty, { items: [], background: { src: 'x' } }] };
  assert.deepEqual(filledOf(stored), [1, 3]);
  assert.deepEqual(filledOf(null), []);
});

test('poolOf: skipped variants left out, unless that leaves none', () => {
  const stored = { ...pic('a'), variants: [pic('b'), pic('c')], skip: [1] };
  assert.deepEqual(poolOf(stored), [0, 2]);
  assert.deepEqual(poolOf({ ...stored, skip: [0, 1, 2] }), [0, 1, 2]);
});

test('initialOf: only an initial variant that holds something', () => {
  const stored = { ...pic('a'), variants: [empty, pic('c')] };
  assert.equal(initialOf({ ...stored, initial: 2 }), 2);
  assert.equal(initialOf({ ...stored, initial: 1 }), -1); // empty
  assert.equal(initialOf({ ...stored, initial: 7 }), -1);
  assert.equal(initialOf(stored), -1);
});

test('packVariants: rows packed and read back give the same rows', () => {
  const rows = [pic('a'), pic('b'), empty];
  const packed = packVariants(rows, 1, new Set([2, 9, 0]));
  rows.forEach((row, i) => assert.deepEqual(variantOf(packed, i), row));
  assert.equal(packed.initial, 1);
  assert.deepEqual(packed.skip, [0, 2]); // out-of-range dropped, sorted
});

test('packVariants: one row has no variants list, and stale fields are not carried', () => {
  const packed = packVariants([{ ...pic('a'), variants: [pic('old')], initial: 3, skip: [1] }], -1, []);
  assert.deepEqual(packed, pic('a'));
  assert.equal(packVariants([pic('a'), pic('b')], 5, []).initial, undefined);
});

// ---- helpers
test('jsonText: two spaces, [x, y] pairs on one line, a newline at the end, and it parses back', () => {
  const o = { '01': [{ id: 'z', points: [[0.1, -0.2], [1e-5, 3]] }] };
  const text = jsonText(o);
  assert.ok(text.endsWith('}\n'));
  assert.match(text, /"points": \[\n {8}\[0\.1, -0\.2\],\n {8}\[0\.00001, 3\]\n {6}\]/);
  assert.deepEqual(JSON.parse(text), o);
  assert.match(jsonText({ a: [1, 2, 3] }), /\[\n {4}1,/); // only pairs are joined
});

test('round4: four places', () => {
  assert.equal(round4(0.123456), 0.1235);
  assert.equal(round4(-1.00004), -1);
});

test('armTwice: the second press on the same row acts, another row re-arms', () => {
  let done = 0;
  const arm = armTwice(() => {}, 10000);
  arm.press(2, () => done++);
  assert.equal(arm.armed, 2);
  arm.press(3, () => done++);
  assert.equal(arm.armed, 3);
  arm.press(3, () => done++);
  assert.equal(done, 1);
  assert.equal(arm.armed, -1);
});

// ---- plane maths
const SQUARE = [[0, 0], [1, 0], [1, 1], [0, 1]];
const PERSPECTIVE = [[100, 80], [520, 40], [560, 420], [90, 360]];

test('squareToQuad: the unit square lands on the plane\'s corners', () => {
  for (const q of [PERSPECTIVE, [[10, 10], [110, 20], [120, 70], [20, 60]] /* a parallelogram */]) {
    const m = squareToQuad(q);
    SQUARE.forEach(([s, t], i) => nearPt(apply(m, s, t), q[i], 1e-7));
  }
});

test('invert: there and back again', () => {
  const m = squareToQuad(PERSPECTIVE), inv = invert(m);
  for (const [s, t] of [[0.25, 0.5], [0.9, 0.1], [0.5, 0.5]]) {
    const [x, y] = apply(m, s, t);
    nearPt(apply(inv, x, y), [s, t], 1e-9);
  }
});

test('cornersOf: any order sorted to top left, top right, bottom right, bottom left', () => {
  const shuffled = [PERSPECTIVE[2], PERSPECTIVE[0], PERSPECTIVE[3], PERSPECTIVE[1]];
  assert.deepEqual(cornersOf(shuffled), PERSPECTIVE);
});

test('aspectOf: a wall facing the camera keeps its proportions, a turned one stays within reason', () => {
  const front = [[300, 400], [700, 400], [700, 600], [300, 600]]; // 400 x 200, centred in a 1000 x 1000 photo
  near(aspectOf(front), 2, 1e-9, 'flat');
  near(aspectOf(front, 1000, 1000), 2, 1e-6, 'through the lens');
  const turned = aspectOf(PERSPECTIVE, 640, 480);
  assert.ok(turned > 0 && turned <= 16);
});

test('toSquare: the plane\'s corners are the square\'s', () => {
  toSquare(PERSPECTIVE, PERSPECTIVE).forEach((p, i) => nearPt(p, SQUARE[i], 1e-9));
});

test('frameOf: holds the plane and the zone, with a margin, clamped far out', () => {
  const f = frameOf([[-0.5, 0.2], [0.5, 1.5]]);
  assert.ok(f.s0 < -0.5 && f.s1 > 1 && f.t0 < 0 && f.t1 > 1.5);
  const far = frameOf([[-100, 0], [0, 100]]);
  assert.ok(far.s0 >= -4.2 && far.t1 <= 5.2);
});

test('viewOf: a saved width correction (stretch, from the old slider) is ignored, and the outline is in wall units', () => {
  const zone = { points: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]], plane: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]] };
  const plain = viewOf(zone, 1000, 500), old = viewOf({ ...zone, stretch: 1.5 }, 1000, 500);
  near(old.aspect, plain.aspect, 1e-9, 'aspect');
  nearPt(plain.zoneWall[2], [plain.aspect, 1], 1e-9);
});

// ---- the pictures' geometry
test('cropRect: no crop covers the window from the middle; zoom and position move it', () => {
  const it = {}; // a 2000 x 1000 image in a square window
  const c = cropRect(it, 2000, 1000, 100, 100);
  assert.deepEqual([c.sx, c.sy, c.sw, c.sh], [500, 0, 1000, 1000]);
  const left = cropRect({ crop: { x: -1 } }, 2000, 1000, 100, 100);
  assert.equal(left.sx, 0);
  const right = cropRect({ crop: { x: 5 } }, 2000, 1000, 100, 100); // clamped to the edge
  assert.equal(right.sx, 1000);
  const zoomed = cropRect({ crop: { zoom: 2 } }, 2000, 1000, 100, 100);
  assert.deepEqual([zoomed.sw, zoomed.sh], [500, 500]);
  assert.equal(cropRect({ crop: { zoom: 0.2 } }, 2000, 1000, 100, 100).sw, 1000); // never under covering
});

test('windowOf: the picture inside its frame and mat, never nothing', () => {
  assert.deepEqual(windowOf({ w: 1, h: 0.5, frame: { w: 0.05 }, mat: { w: 0.05 } }), { hw: 0.4, hh: 0.15 });
  assert.deepEqual(windowOf({ w: 0.1, h: 0.1, frame: { w: 1 }, mat: { w: 0 } }), { hw: 0.001, hh: 0.001 });
});

test('toLocal: a drag turned into the picture\'s own axes', () => {
  nearPt(toLocal(0, 3, 4), [3, 4]);
  nearPt(toLocal(Math.PI / 2, 1, 0), [0, -1]);
});

test('pictureCorners: centred on the picture, its size, and pushed out by its depth', () => {
  const it = { ...newItem('a.jpg', 2, 1, 0.5, 0.4), rot: 0 };
  const corners = pictureCorners(it, [1, 0.5]);
  nearPt(corners[0], [1 - 0.4, 0.5 - 0.2]);
  nearPt(corners[2], [1 + 0.4, 0.5 + 0.2]);
  const deep = { ...it, depth: 0.3, x: 2 };
  nearPt(frontOffset(deep, [1, 0.5]), [0.1, 0]);
});

test('newItem: plain on the wall, the picture\'s proportions kept', () => {
  const it = newItem('a.jpg', 1.5, 0, 0, 0.2);
  assert.equal(it.mount, 'plain');
  near(it.w / it.h, 1.5);
  assert.equal(it.frame.w + it.mat.w, 0);
  assert.match(it.id, /^[a-z0-9]+$/);
});

// ---- recent: a canvas's thickness turned by hand, the picture's colour adjustments, the brush palette

test('frontOffset: a direction of its own (depthDir) shows the sides that way, the front moved away from them', () => {
  const it = { ...newItem('a.jpg', 1, 1, 0.5, 0.4), depth: 0.1 };
  const len = 0.1 * SIDE_SLANT;
  nearPt(frontOffset({ ...it, depthDir: 90 }, [1, 0.5]), [-len, 0], 1e-12); // sides on the right: the front moves left
  nearPt(frontOffset({ ...it, depthDir: 180 }, [1, 0.5]), [0, -len], 1e-12); // sides below: the front moves up
  nearPt(frontOffset({ ...it, depthDir: 0, x: 5 }, [1, 0.5]), [0, len], 1e-12); // where it hangs doesn't matter
  nearPt(frontOffset({ ...it, x: 2 }, [1, 0.5]), [0.1 / 3, 0], 1e-12); // none: from the photographer's place
});

test('pictureFilter: only the adjustments set, in order; none set is none', () => {
  assert.equal(pictureFilter({}), 'none');
  assert.equal(pictureFilter({ brightness: 0, hue: 0 }), 'none');
  assert.equal(pictureFilter({ saturation: -1 }), 'saturate(0)');
  assert.equal(pictureFilter({ hue: 45 }), 'hue-rotate(45deg)');
  assert.equal(pictureFilter({ brightness: 0.2, contrast: -0.1, saturation: 0.5, hue: -30 }), 'brightness(1.2) contrast(0.9) saturate(1.5) hue-rotate(-30deg)');
});

test('palette: four dots, each a circle numbered 0 to 3', () => {
  assert.equal(DOTS.length, 4);
  const markup = paletteMarkup();
  for (let i = 0; i < 4; i++) assert.match(markup, new RegExp('data-dot="' + i + '"'));
});

test('brushesOf: the rows neither initial nor left out, in order, four at most', () => {
  assert.deepEqual(brushesOf(4, 0, []), [1, 2, 3]);
  assert.deepEqual(brushesOf(4, -1, [2]), [0, 1, 3]);
  assert.deepEqual(brushesOf(8, 0, new Set([3])), [1, 2, 4, 5]); // a Set as the composer keeps them; rows past four unused
  assert.deepEqual(brushesOf(1, 0, []), []);
});

test('tornEdgeOf: paper always tears (1 by default, 0 kept as none), plain only if set, the rest never', () => {
  assert.equal(tornEdgeOf({ mount: 'paper' }), 1);
  assert.equal(tornEdgeOf({ mount: 'paper', edge: 3 }), 3);
  assert.equal(tornEdgeOf({ mount: 'paper', edge: 0 }), 0);
  assert.equal(tornEdgeOf({ mount: 'plain' }), 0);
  assert.equal(tornEdgeOf({ mount: 'plain', edge: 2 }), 2);
  assert.equal(tornEdgeOf({ edge: 2 }), 0); // a passe-partout
  assert.equal(tornEdgeOf({ mount: 'canvas', edge: 2 }), 0);
});
