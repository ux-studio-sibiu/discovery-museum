/* Discovery museum: an empty exhibition room, and the cursor a soft brush that paints artworks onto its white walls.

   The mechanics of image-nuage.com (Villa du Parc, by It's Our Playground), on a plain 2D canvas instead of Pixi:
   - every press picks a new artwork at random; that stroke paints it, over whatever is already on the walls
   - the brush is a soft "cloud" stamp (one of a few, picked per stroke) laid at low alpha, so one stroke only
     tints the wall and a full reveal takes several passes
   Added here: the paint is clipped to the white walls by a mask made from the photo itself (light, colourless
   pixels), and multiplied onto the photo so the walls' light and shade carry into it. */

import { restoreUi } from './shared/saved-ui.js';
import { bindCopyButton } from './shared/copy-button.js';
import { fineTune } from './shared/fine-tune.js';
import { foldSections } from './shared/fold.js';
import { createZoneEditor, MAX as MAX_ZONES } from './zones.js';
import { warpArt } from './warp.js';
import { ROOMS, ART, ZONES_KEY, COMPOSITIONS_KEY, loadImage, loadPicture, loadMerged } from './catalog.js';
import { viewOf } from './plane-view.js';
import { drawComposition, loadImagesOf } from './compose.js';

const STAMP_COUNT = 5; // cloud stamps to pick from, one per stroke
const STAMP_RES = 256; // their resolution: drawn scaled to the brush

// The automatic wall mask, for a room without zones: a pixel counts as wall when it is light (WALL_WHITE, give or
// take WALL_EDGE) and colourless (chroma under WALL_CHROMA)
const WALL_WHITE = 0.8, WALL_CHROMA = 0.1, WALL_EDGE = 0.06;

const panel = document.getElementById('panel');
const stage = document.querySelector('.stage');
const roomCanvas = stage.querySelector('.room');
const paintView = stage.querySelector('.paint');
const cursor = stage.querySelector('.brush-cursor');
const badge = stage.querySelector('.stage-badge');
// a warning that passes: shown for a moment (longer for longer text), then faded out. No standing label.
let sayTimer = 0;
function say(text) {
  badge.textContent = text;
  badge.classList.add('is-shown');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => badge.classList.remove('is-shown'), 1800 + text.length * 40);
}

const roomCtx = roomCanvas.getContext('2d', { willReadFrequently: true });
const viewCtx = paintView.getContext('2d');

// offscreen: the paint laid so far (unclipped), the wall mask, the current artwork fitted to the stage, one stamp
const paint = document.createElement('canvas');
const paintCtx = paint.getContext('2d');
const mask = document.createElement('canvas');
const maskCtx = mask.getContext('2d');
const artCanvas = document.createElement('canvas');
const artCtx = artCanvas.getContext('2d');
const zoneMask = document.createElement('canvas'); // every zone, solid inside, fading to nothing at its soft edge
const zoneMaskCtx = zoneMask.getContext('2d');
// Each zone keeps its own paint and its own soft-edge mask (by zone id), and they meet only when shown: each layer
// faded by its own zone's edge, then laid over the others. Merged into one, a stroke clipped to its zone would end
// in a hard line wherever that zone's outline runs inside another zone (stacked or overlapping zones).
const zoneLayers = new Map(); // id -> canvas: the strokes started in that zone
const zoneMasks = new Map(); // id -> canvas: that zone alone, faded at its soft edge
const layerTemp = document.createElement('canvas'); // one zone's layer times its mask, on its way to the view
const compose = document.createElement('canvas'); // all the paint, masked, before it is laid on the photo
const composeCtx = compose.getContext('2d');
const layerTempCtx = layerTemp.getContext('2d');
function layerOf(id) {
  let c = zoneLayers.get(id);
  if (!c) { c = document.createElement('canvas'); c.width = W; c.height = H; zoneLayers.set(id, c); }
  return c;
}
function clearPaint() {
  paintCtx.clearRect(0, 0, W, H);
  for (const c of zoneLayers.values()) c.getContext('2d').clearRect(0, 0, W, H);
}
// drawing zones: each zone's soft edge in red, solid where no picture can show, fading as more of it can
const softView = stage.querySelector('.soft-view');
const softViewCtx = softView.getContext('2d');
const scratch = document.createElement('canvas');
const scratchCtx = scratch.getContext('2d');

const params = {};
let W = 0, H = 0, dpr = 1;
let roomImage = null;
let arts = []; // the loaded artworks
let artIndex = -1;
let stamps = [];
let stamp = null;
let zones = null; // the zone editor (zones.js), made below
let strokeZone = -1; // the zone the current stroke started in, -1 for none
let strokeClip = null; // its outline, canvas pixels: the stroke never leaves it
let strokeCtx = null; // where the stroke paints: its zone's layer, or the one paint canvas in a room without zones

// ---- helpers ----

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-6))); return t * t * (3 - 2 * t); };

// draw an image to fill a w x h canvas, cropped at the edges (CSS object-fit: cover)
function drawCover(ctx, img, w, h) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

// where the room photo lies on the stage, in canvas pixels: zones are kept in shares of the photo (u, v)
function roomRect() {
  const iw = roomImage?.naturalWidth || 1, ih = roomImage?.naturalHeight || 1;
  const s = Math.max(W / iw, H / ih);
  return { x: (W - iw * s) / 2, y: (H - ih * s) / 2, w: iw * s, h: ih * s };
}
// photo shares <-> CSS pixels (the SVG's and the pointer's)
const toPx = (u, v) => { const r = roomRect(); return [(r.x + u * r.w) / dpr, (r.y + v * r.h) / dpr]; };
const toUv = (x, y) => { const r = roomRect(); return [(x * dpr - r.x) / r.w, (y * dpr - r.y) / r.h]; };

// ---- the zoomed-out view while drawing zones: the picture shrunk about the window's centre, so corners can be put
// past the window's edges (on the photo it crops off, or beyond the photo). Painting always sees zoom 1. ----
const view = stage.querySelector('.view');
const roomFull = stage.querySelector('.room-full');
let viewZoom = 1; // the zoom-out slider's value, kept for the next time zones are drawn
const zoomNow = () => (params['edit-zones'] ? viewZoom : 1);
const zoomed = ([x, y]) => { const z = zoomNow(), cx = innerWidth / 2, cy = innerHeight / 2; return [cx + (x - cx) * z, cy + (y - cy) * z]; };
const unzoomed = ([x, y]) => { const z = zoomNow(), cx = innerWidth / 2, cy = innerHeight / 2; return [cx + (x - cx) / z, cy + (y - cy) / z]; };
// what the zone editor works in: the screen as it looks, zoomed or not
const viewToPx = (u, v) => zoomed(toPx(u, v));
const viewToUv = (x, y) => toUv(...unzoomed([x, y]));

function placeRoomFull() {
  const r = roomRect();
  Object.assign(roomFull.style, { left: `${r.x / dpr}px`, top: `${r.y / dpr}px`, width: `${r.w / dpr}px`, height: `${r.h / dpr}px` });
}

function applyView() {
  const z = zoomNow();
  view.style.transform = z < 1 ? `scale(${z})` : '';
  stage.classList.toggle('is-zoomed', z < 1);
  zones?.render();
}

function setViewZoom(z) {
  viewZoom = Math.min(1, Math.max(0.25, Math.round(z * 100) / 100));
  const input = document.getElementById('zoneZoom');
  input.value = viewZoom;
  input.closest('.row').querySelector('output').textContent = viewZoom.toFixed(2);
  applyView();
}

// a small seeded random, so each stamp keeps its shape when softness is changed
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- the brush: soft clouds of overlapping blobs, feathered to a round edge ----

function makeStamp(seed, softness) {
  const c = document.createElement('canvas');
  c.width = c.height = STAMP_RES;
  const ctx = c.getContext('2d');
  const rand = seeded(seed * 7919 + 13);
  const R = STAMP_RES / 2;
  const hard = 1 - softness;

  for (let i = 0; i < 16; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * R * 0.45;
    const x = R + Math.cos(a) * d, y = R + Math.sin(a) * d;
    const r = R * (0.22 + rand() * 0.3);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(Math.min(0.95, 0.15 + hard * 0.8), 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, STAMP_RES, STAMP_RES);
  }
  // the whole cloud feathered to a circle, so nothing reaches the square's corners
  ctx.globalCompositeOperation = 'destination-in';
  const f = ctx.createRadialGradient(R, R, 0, R, R, R);
  f.addColorStop(0, '#000');
  f.addColorStop(Math.min(0.98, 0.25 + hard * 0.7), '#000');
  f.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = f;
  ctx.fillRect(0, 0, STAMP_RES, STAMP_RES);
  return c;
}

function buildStamps() {
  const keep = stamps.indexOf(stamp);
  stamps = Array.from({ length: STAMP_COUNT }, (_, i) => makeStamp(i + 1, params.softness));
  stamp = stamps[Math.max(0, keep)];
}

// ---- the wall mask: light, colourless pixels of the photo ----

let maskQueued = false;
function queueMask() {
  if (maskQueued) return;
  maskQueued = true;
  requestAnimationFrame(() => { maskQueued = false; buildMask(); });
}

function buildMask() {
  if (!roomImage) return;
  const src = roomCtx.getImageData(0, 0, W, H).data;
  const out = new ImageData(W, H);
  const o = out.data;
  const lo = WALL_WHITE - WALL_EDGE, hi = WALL_WHITE + WALL_EDGE;
  const c1 = WALL_CHROMA, c0 = c1 * 0.5;
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i] / 255, g = src[i + 1] / 255, b = src[i + 2] / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const a = smooth(lo, hi, lum) * (1 - smooth(c0, c1, chroma));
    o[i + 3] = a * 255;
  }
  // a touch of blur takes the grain out of the edge
  const tmp = document.createElement('canvas');
  tmp.width = W; tmp.height = H;
  tmp.getContext('2d').putImageData(out, 0, 0);
  maskCtx.clearRect(0, 0, W, H);
  maskCtx.filter = `blur(${(1 + WALL_EDGE * 12) * dpr}px)`;
  maskCtx.drawImage(tmp, 0, 0);
  maskCtx.filter = 'none';
  queueRender();
}

// ---- what is shown: the paint, clipped to the walls ----

let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

// The paint, masked, is put together offscreen (compose), then laid on a copy of the room photo in the paint view,
// multiplied there, in the canvas, so the walls' light and shade carry into it and the artwork sits in the room. Not
// a CSS mix-blend-mode over the photo: left to the browser's compositor, that can leave stale bands on some GPUs.
function render() {
  composePaint(composeCtx);
  viewCtx.globalCompositeOperation = 'copy';
  viewCtx.drawImage(roomCanvas, 0, 0);
  viewCtx.globalCompositeOperation = 'multiply';
  viewCtx.drawImage(compose, 0, 0);
  viewCtx.globalCompositeOperation = 'source-over';
}

function composePaint(g) {
  g.clearRect(0, 0, W, H);
  g.drawImage(paint, 0, 0);
  // a room with zones has its walls drawn by hand: the automatic mask (which loses shadowed walls) is left out, and
  // the zones' own masks, faded at their soft edges, take its place
  if (zones?.zones.length) {
    // paint from before the room had zones: inside any zone
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(zoneMask, 0, 0);
    g.globalCompositeOperation = 'source-over';
    // each zone's strokes, faded by that zone's own edge
    for (const z of zones.zones) {
      const layer = zoneLayers.get(z.id), m = zoneMasks.get(z.id);
      if (!layer || !m) continue;
      layerTempCtx.globalCompositeOperation = 'copy';
      layerTempCtx.drawImage(layer, 0, 0);
      layerTempCtx.globalCompositeOperation = 'destination-in';
      layerTempCtx.drawImage(m, 0, 0);
      g.drawImage(layerTemp, 0, 0);
    }
  } else {
    // no zones: the light walls the photo shows (the automatic mask)
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(mask, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
}

// ---- sizes ----

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  if (w === W && h === H) return;

  // the paint so far, stretched to the new size rather than lost
  const old = document.createElement('canvas');
  old.width = W; old.height = H;
  if (W && H) old.getContext('2d').drawImage(paint, 0, 0);

  // each zone's layer stretched the same way
  const oldLayers = [...zoneLayers].map(([id, c]) => {
    const copy = document.createElement('canvas');
    copy.width = c.width; copy.height = c.height;
    if (c.width && c.height) copy.getContext('2d').drawImage(c, 0, 0);
    return [id, copy];
  });

  W = w; H = h;
  for (const c of [roomCanvas, paintView, paint, mask, artCanvas, zoneMask, softView, layerTemp, compose]) { c.width = W; c.height = H; }
  if (old.width) paintCtx.drawImage(old, 0, 0, W, H);
  for (const [id, copy] of oldLayers) {
    const c = zoneLayers.get(id);
    c.width = W; c.height = H;
    if (copy.width && copy.height) c.getContext('2d').drawImage(copy, 0, 0, W, H);
  }
  if (zones) buildZoneMask();
  if (roomImage) { drawCover(roomCtx, roomImage, W, H); placeRoomFull(); }
  if (current) fitArt();
  buildMask();
  render();
  zones?.render();
}

let current = null; // the artwork the stroke paints: one of arts, or a random photo

// the artwork laid onto the zone's perspective plane, or (a room without zones) fitted to the whole window
let artPattern = null; // the artwork as a fill for the dabs, made from artCanvas on the stroke's first dab

function fitArt() {
  artPattern = null;
  artCtx.clearRect(0, 0, W, H);
  // a zone (every zone has a plane): the picture laid onto that plane, covering the zone (warp.js)
  const z = strokeZone >= 0 ? zones.zones[strokeZone] : null;
  if (z?.plane) {
    const toCanvas = ([u, v]) => toPx(u, v).map(n => n * dpr);
    // a composition brings its own place on the wall (fit, wall units) and leaves the wall bare round its pictures
    const warped = warpArt({ img: current.img, plane: z.plane.map(toCanvas), zone: z.points.map(toCanvas), W, H, fit: current.fit, bare: !!current.fit });
    if (warped) { artCtx.drawImage(warped, 0, 0); return; }
  }
  drawCover(artCtx, current.img, W, H); // no zones, or no WebGL for the warp
}

// ---- random photos (picsum.photos, a fresh /seed/ each time) ----
// A few always load ahead, so a press paints at once with a photo that is ready and fetches another. Presses faster
// than the network keep the photo they had.
const AHEAD = 3;
const readyRandom = []; // { name, img }, loaded
let loadingRandom = 0;
function fetchRandom() {
  while (readyRandom.length + loadingRandom < AHEAD) {
    loadingRandom++;
    const seed = Math.random().toString(36).slice(2, 10);
    const w = Math.min(1920, Math.round(innerWidth * dpr)), h = Math.min(1920, Math.round(innerHeight * dpr));
    loadImage(`https://picsum.photos/seed/${seed}/${w}/${h}`)
      .then(img => { readyRandom.push({ name: `random photo ${seed}`, img }); })
      .catch(() => {})
      .finally(() => { loadingRandom--; });
  }
}

// ---- the room ----

let roomToken = 0;
async function setRoom(index) {
  const room = ROOMS[index];
  if (!room) return;
  const token = ++roomToken;
  try {
    const [img] = await Promise.all([loadImage(room.src), zonesReady]);
    if (token !== roomToken) return; // a later pick won
    roomImage = img;
    roomCtx.clearRect(0, 0, W, H);
    drawCover(roomCtx, img, W, H);
    roomFull.src = room.src;
    placeRoomFull();
    paintCtx.clearRect(0, 0, W, H); // other walls: start clean
    zoneLayers.clear();
    zoneMasks.clear();
    zones.setZones(zonesByRoom[room.name]);
    keepZoneIds(room.name);
    renderZoneList();
    showZoneHistory();
    showZoneSoft();
    showZonePlane();
    buildZoneMask();
    compositionsReady.then(prepareCompositions);
    buildMask();
  } catch (e) {
    say(e.message);
  }
}

// ---- painting ----

function pickArt() {
  const z = strokeZone >= 0 ? zones.zones[strokeZone] : null;
  if (hasComposition(z)) {
    // the zone's own wall composition, drawn flat ahead (prepareCompositions); still on its way: say so
    const art = compositionArt.get(z.id);
    if (!art || art instanceof Promise) { if (!art) prepareCompositions(); say('Getting the wall ready…'); return false; }
    current = art;
  } else if (params.artwork === 'random') {
    const next = readyRandom.shift();
    fetchRandom();
    if (next) current = next;
    else if (!current || !current.name.startsWith('random')) { say('Loading a random photo…'); return false; }
  } else {
    if (!arts.length) return false;
    let next = Math.floor(Math.random() * arts.length);
    if (arts.length > 1 && next === artIndex) next = (next + 1 + Math.floor(Math.random() * (arts.length - 1))) % arts.length;
    artIndex = next;
    current = arts[artIndex];
  }
  fitArt();
  stamp = stamps[Math.floor(Math.random() * stamps.length)];
  return true;
}

function dab(x, y) {
  const s = Math.max(2, Math.round(params.size * dpr));
  const r = s / 2;
  // whole pixels, so the dab lands where it was cut from the artwork, with no resampling between the two
  const left = Math.round(x - r), top = Math.round(y - r);
  // exactly the dab's size: every step below then covers the whole of it, never a part (resized only when the size
  // changes)
  if (scratch.width !== s || scratch.height !== s) { scratch.width = s; scratch.height = s; }
  scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
  scratchCtx.globalCompositeOperation = 'source-over';
  scratchCtx.globalAlpha = 1;
  scratchCtx.clearRect(0, 0, s, s);
  // the stamp, turned at random so repeated stamps don't line up
  scratchCtx.globalAlpha = params.flow;
  scratchCtx.translate(r, r);
  scratchCtx.rotate(Math.random() * Math.PI * 2);
  scratchCtx.drawImage(stamp, -r, -r, s, s);
  scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
  // Filled with the artwork under it: a fill of the whole square with the artwork as a pattern, shifted under the
  // dab, rather than copying a cut-out rectangle of it. A cut-out reaching past the artwork's edge is shrunk by the
  // browser, and some leave the rest of the square uncomposited, which showed as flat cut-offs on the strokes.
  scratchCtx.globalAlpha = 1;
  scratchCtx.globalCompositeOperation = 'source-in';
  artPattern ||= scratchCtx.createPattern(artCanvas, 'no-repeat'); // a snapshot of the artwork, made once a stroke
  artPattern.setTransform(new DOMMatrix([1, 0, 0, 1, -left, -top]));
  scratchCtx.fillStyle = artPattern;
  scratchCtx.fillRect(0, 0, s, s);
  scratchCtx.globalCompositeOperation = 'source-over';
  const target = strokeCtx || paintCtx;
  if (strokeClip) { target.save(); target.clip(strokeClip); }
  target.drawImage(scratch, left, top);
  if (strokeClip) target.restore();
}

function scatterDab(x, y) {
  const a = Math.random() * Math.PI * 2;
  const d = Math.random() * params.scatter * params.size * dpr * 0.5;
  dab(x + Math.cos(a) * d, y + Math.sin(a) * d);
}

let drawing = false;
let last = null;
let carry = 0; // distance travelled since the last stamp

const toCanvas = e => ({ x: e.clientX * dpr, y: e.clientY * dpr });

// the brush's look: solid as far out as the stamp stays solid (softness), as strong as one stamp lays paint (flow)
function styleCursor() {
  cursor.style.setProperty('--core', `${Math.round((1 - params.softness) * 70)}%`);
  cursor.style.setProperty('--strength', (0.2 + params.flow * 0.5).toFixed(2));
}

function moveCursor(e) {
  const s = params.size;
  cursor.style.width = cursor.style.height = s + 'px';
  cursor.style.transform = `translate(${e.clientX - s / 2}px, ${e.clientY - s / 2}px)`;
}

stage.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !roomImage) return;
  if (params['edit-zones']) {
    stage.setPointerCapture(e.pointerId);
    zones.down([e.clientX, e.clientY], e);
    return;
  }
  // with zones in the room, a stroke paints only when it starts inside one, and stays in it
  strokeZone = zones.zones.length ? zones.zoneAt(e.clientX, e.clientY) : -1;
  if (zones.zones.length && strokeZone < 0) { say('Start inside a zone'); return; }
  strokeClip = strokeZone >= 0 ? zonePath(strokeZone) : null;
  strokeCtx = strokeZone >= 0 ? layerOf(zones.zones[strokeZone].id).getContext('2d') : paintCtx;
  if (!pickArt()) return;
  stage.setPointerCapture(e.pointerId);
  drawing = true;
  last = toCanvas(e);
  carry = 0;
  scatterDab(last.x, last.y);
  queueRender();
});

stage.addEventListener('pointermove', e => {
  stage.classList.add('is-pointing');
  moveCursor(e);
  if (params['edit-zones']) {
    zones.move([e.clientX, e.clientY]);
    if (!e.buttons) stage.dataset.hover = zones.hoverKind([e.clientX, e.clientY]); // the cursor says what a press grabs
    return;
  }
  if (!drawing) return;
  // every point the pointer passed through since the last event (coalesced), stamped at even spacing
  const points = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  const step = Math.max(1, params.spacing * params.size * dpr);
  for (const p of (points.length ? points : [e])) {
    const to = toCanvas(p);
    const dx = to.x - last.x, dy = to.y - last.y;
    const dist = Math.hypot(dx, dy);
    let t = step - carry;
    while (t <= dist) {
      scatterDab(last.x + dx * (t / dist), last.y + dy * (t / dist));
      t += step;
    }
    carry = dist - (t - step);
    last = to;
  }
  queueRender();
});

const endStroke = e => {
  if (params['edit-zones']) zones.up();
  drawing = false;
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
};
stage.addEventListener('pointerup', endStroke);
stage.addEventListener('pointercancel', endStroke);
stage.addEventListener('pointerleave', () => { if (!drawing) stage.classList.remove('is-pointing'); });
stage.addEventListener('dblclick', e => { if (params['edit-zones']) zones.dblclick([e.clientX, e.clientY]); });
stage.addEventListener('contextmenu', e => { if (params['edit-zones'] && zones.contextmenu([e.clientX, e.clientY])) e.preventDefault(); });
// the rooms in a random order (Fisher-Yates), for the arrow keys
const roomOrder = ROOMS.map((_, i) => i);
for (let i = roomOrder.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [roomOrder[i], roomOrder[j]] = [roomOrder[j], roomOrder[i]];
}

// The previous / next room in that shuffled order (new on each load, so the rooms come in a random order, yet back
// goes to the room just left), round the order: the left / right arrows and the titlebar's stepper. Through the
// hidden room input, so the room is kept for the tab like the other controls.
const roomNumber = panel.querySelector('.room-number');
function stepRoom(dir) {
  const input = panel.querySelector('input[name="room"]');
  let at = roomOrder.indexOf(parseInt(input.value, 10));
  if (at < 0) at = 0;
  const n = roomOrder.length;
  input.value = roomOrder[(at + dir + n) % n];
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
document.getElementById('roomPrev').addEventListener('click', () => stepRoom(-1));
document.getElementById('roomNext').addEventListener('click', () => stepRoom(1));

addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea')) return; // a focused slider or field keeps its own arrows
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    stepRoom(e.key === 'ArrowRight' ? 1 : -1);
    e.preventDefault();
    return;
  }
  if (params['edit-zones'] && zones.key(e)) e.preventDefault();
});

// ---- zones: kept per room, by the room's file name ----
// rooms/zones.json (downloaded from the panel and put there) gives every visitor the zones; what is drawn here is
// kept in this browser (localStorage) and wins over it, room by room.
let zonesByRoom = {};
const zonesReady = loadMerged('rooms/zones.json', ZONES_KEY).then(all => { zonesByRoom = all; });

// a room's zones, as kept: their outlines and planes to 4 places, their id, padding and soft edge
function saveRoomZones(name) {
  zonesByRoom[name] = zones.zones.map(z => ({
    id: z.id,
    points: z.points.map(([u, v]) => [round(u), round(v)]), soft: z.soft, pad: z.pad ?? 0,
    ...(z.plane ? { plane: z.plane.map(([u, v]) => [round(u), round(v)]) } : {}),
    ...(z.planeHidden ? { planeHidden: true } : {}),
  }));
  storeZones();
}

// What a room's zones gained on loading is kept at once: an id (so what belongs to a zone, its wall composition, stays
// with it across visits) and a plane (every zone has one), for zones from an older save or the shipped file.
function keepZoneIds(name) {
  const stored = zonesByRoom[name] || [];
  if (!stored.length || stored.every((z, i) => z.id && z.id === zones.zones[i]?.id && z.plane)) return;
  saveRoomZones(name);
}

function storeZones() {
  try { localStorage.setItem(ZONES_KEY, JSON.stringify(zonesByRoom)); } catch {}
}
const round = n => Math.round(n * 10000) / 10000; // shares of the photo, to 4 places: well under a pixel

function zonePath(i) {
  const path = new Path2D();
  zones.zones[i].points.forEach(([u, v], k) => {
    const [x, y] = toPx(u, v);
    k ? path.lineTo(x * dpr, y * dpr) : path.moveTo(x * dpr, y * dpr);
  });
  path.closePath();
  return path;
}

// The zones' mask: each polygon shrunk by its soft edge (a stroke twice as wide cut away), blurred by half of it,
// then cut back to its outline. So the paint is all but nil at the outline and reaches full strength a soft edge or
// two in, however hard it is brushed; it never spills out. Rebuilt when the zones, their softness or the size change.
const featherA = document.createElement('canvas');
const featherB = document.createElement('canvas');
let zoneMaskQueued = false;
function queueZoneMask() {
  if (zoneMaskQueued) return;
  zoneMaskQueued = true;
  requestAnimationFrame(() => { zoneMaskQueued = false; buildZoneMask(); });
}
function buildZoneMask() {
  zoneMaskCtx.clearRect(0, 0, W, H);
  softViewCtx.clearRect(0, 0, W, H);
  const h = roomRect().h;
  const a = featherA.getContext('2d'), b = featherB.getContext('2d');
  // zones gone (deleted, or undone): their paint and masks go too
  const ids = new Set(zones.zones.map(z => z.id));
  for (const map of [zoneLayers, zoneMasks]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id);

  zones.zones.forEach((z, i) => {
    const path = zonePath(i);
    const f = Math.max(0, z.soft) * h; // the soft edge, canvas pixels
    const p = Math.max(0, z.pad ?? 0) * h; // the padding: a hard edge this far in from the outline, canvas pixels
    let m = zoneMasks.get(z.id);
    if (!m) { m = document.createElement('canvas'); zoneMasks.set(z.id, m); }
    m.width = W; m.height = H; // also clears it
    const mCtx = m.getContext('2d');
    // the padding: a band of its width cut off inside the outline (a stroke twice as wide, centred on it, takes as much
    // outside, where there is nothing anyway)
    const inset = ctx => {
      if (p < 0.5) return;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = p * 2;
      ctx.lineJoin = 'miter';
      ctx.stroke(path);
      ctx.globalCompositeOperation = 'source-over';
    };
    if (f < 1) {
      mCtx.fillStyle = '#000';
      mCtx.fill(path);
      inset(mCtx);
    } else {
      // Made on canvases with a margin round the window as wide as the whole fade: a blur reads past a canvas's edge
      // as empty, so without it a zone running out past the window (or the photo) would fade there too. Only the
      // polygon's own outline fades.
      const margin = Math.ceil((f + p) * 3);
      for (const c of [featherA, featherB]) { c.width = W + margin * 2; c.height = H + margin * 2; } // also clears them
      a.setTransform(1, 0, 0, 1, margin, margin);
      a.fillStyle = '#000';
      a.fill(path);
      // shrunk by the padding and the soft edge together, so the fade starts at the padding's inner edge
      a.globalCompositeOperation = 'destination-out';
      a.lineWidth = (f + p) * 2;
      a.lineJoin = 'round';
      a.stroke(path);
      a.globalCompositeOperation = 'source-over';
      a.setTransform(1, 0, 0, 1, 0, 0);
      b.filter = `blur(${f / 2}px)`;
      b.drawImage(featherA, 0, 0);
      b.filter = 'none';
      b.setTransform(1, 0, 0, 1, margin, margin);
      b.globalCompositeOperation = 'destination-in';
      b.fill(path);
      b.globalCompositeOperation = 'source-over';
      inset(b); // and nothing at all within the padding: its edge is hard
      b.setTransform(1, 0, 0, 1, 0, 0);
      mCtx.drawImage(featherB, -margin, -margin);
    }
    zoneMaskCtx.drawImage(m, 0, 0);

    // its soft edge in red: the zone filled red, less its own mask, so red = 1 - how much picture can show there
    if (featherA.width < W || featherA.height < H) { featherA.width = W; featherA.height = H; }
    a.clearRect(0, 0, featherA.width, featherA.height);
    a.globalCompositeOperation = 'copy';
    a.fillStyle = '#ff2a1a';
    a.fillRect(0, 0, W, H);
    a.globalCompositeOperation = 'destination-in';
    a.fill(path);
    a.globalCompositeOperation = 'destination-out';
    a.drawImage(m, 0, 0);
    a.globalCompositeOperation = 'source-over';
    softViewCtx.drawImage(featherA, 0, 0);
  });
  queueRender();
}

zones = createZoneEditor({
  svg: stage.querySelector('.zones-view'),
  toPx: viewToPx, toUv: viewToUv,
  onChange: kind => {
    if (kind === 'edit') {
      const name = ROOMS[params.room]?.name;
      if (name) saveRoomZones(name);
      queueRender(); // the first zone, or the last one gone, switches the automatic mask
    }
    if (kind === 'edit' || kind === 'soft') queueZoneMask();
    if (kind === 'edit') prepareCompositions(); // a plane or an outline moved: the compositions are laid anew
    if (kind !== 'soft') { showZoneSoft(); showZonePlane(); }
    renderZoneList();
    showZoneHistory();
  },
  onMessage: say,
});

// the room's zones in the panel: picking a row picks the zone, its trashcan deletes it (armed by the first click)
const zoneList = panel.querySelector('.zone-list');
let armed = -1, armTimer = 0;
function renderZoneList() {
  zoneList.replaceChildren();
  if (!zones.zones.length) {
    const p = document.createElement('p');
    p.className = 'zone-empty';
    p.textContent = 'No zones: the brush paints anywhere on the walls';
    zoneList.append(p);
    return;
  }
  zones.zones.forEach((z, i) => {
    const row = document.createElement('div');
    row.className = 'zone-row' + (i === zones.selected ? ' is-selected' : '') + (i === armed ? ' is-armed' : '');
    row.setAttribute('role', 'listitem');
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'row-load';
    load.innerHTML = `<span class="name">${i === armed ? 'click the trash again' : `zone ${i + 1}`}</span>`;
    load.title = 'Pick this zone (switch to drawing zones to edit it)';
    load.addEventListener('click', () => zones.select(i === zones.selected ? -1 : i));
    // its perspective plane shown or hidden while drawing zones (the studio's layer eye); in use either way
    const shown = !!z.plane && !z.planeHidden;
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eyebtn plane-eye';
    eye.setAttribute('aria-pressed', String(shown));
    eye.title = !z.plane
      ? `Zone ${i + 1} has no perspective plane yet. Click to give it one: four corners you drag to where a rectangle on that wall shows in the photo`
      : shown
        ? `Hide zone ${i + 1}'s perspective plane while drawing zones (it is still used: painting and the composed wall follow it)`
        : `Show zone ${i + 1}'s perspective plane while drawing zones, to place its corners`;
    eye.setAttribute('aria-label', `Perspective plane of zone ${i + 1}`);
    eye.addEventListener('click', () => togglePlane(i));
    const trash = document.createElement('button');
    trash.type = 'button';
    trash.className = 'iconbtn row-action';
    trash.dataset.mark = 'trash';
    trash.title = 'Delete this zone: click twice';
    trash.setAttribute('aria-label', `Delete zone ${i + 1}`);
    trash.addEventListener('click', () => {
      clearTimeout(armTimer);
      if (armed === i) { armed = -1; zones.remove(i); return; }
      armed = i;
      renderZoneList();
      armTimer = setTimeout(() => { armed = -1; renderZoneList(); }, 2500);
    });
    row.append(load, eye, trash);
    zoneList.append(row);
  });
  const count = document.createElement('p');
  count.className = 'zone-empty';
  count.textContent = `${zones.zones.length} / ${MAX_ZONES} zones in this room`;
  zoneList.append(count);
}

// the compose wall button: there while the picked zone has a plane, shown or hidden
function showZonePlane() {
  planeFront.hidden = !zones.zones[zones.selected]?.plane;
}

// a zone's plane shown: it is seen (blue) and placed while drawing zones, so showing one switches to that
function togglePlane(i) {
  const z = zones.zones[i];
  const turningOn = !z.plane || z.planeHidden;
  if (turningOn && !params['edit-zones']) {
    const sw = panel.querySelector('input[name="edit-zones"]');
    sw.checked = true;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
  }
  zones.togglePlane(i);
}

// ---- the wall composer: the picked zone's wall seen straight on, in a page of its own (composer.html), where
// pictures are hung on it. What is saved there is what strokes in that zone reveal here (see compositions below). ----
const planeFront = document.getElementById('planeFront');
planeFront.addEventListener('click', () => {
  const z = zones.zones[zones.selected];
  const room = ROOMS[params.room]?.name;
  if (!z?.plane || !room) return;
  keepZoneIds(room); // the composer finds the zone by its id, so it must be kept first
  const tab = window.open(`composer.html?room=${encodeURIComponent(room)}&zone=${encodeURIComponent(z.id)}`, '_blank');
  if (!tab) say('Allow pop-ups for this page to open the composer');
});

// ---- compositions: per room and zone, the pictures hung on its wall (compose.js). A stroke started in a zone
// that has one reveals it, laid onto the wall through the zone's plane, instead of a random artwork. Kept in this
// browser, over the shipped rooms/compositions.json; the composer's saves arrive here at once (the storage event).
let compositions = {};
let compositionsReady = loadMerged('rooms/compositions.json', COMPOSITIONS_KEY).then(all => { compositions = all; });
const compositionArt = new Map(); // zone id -> { name, img (the composition drawn flat), fit } or a promise of it
const COMPOSITION_MAX_SIDE = 4096;

const compositionOf = z => compositions[ROOMS[params.room]?.name]?.[z.id];
const hasComposition = z => !!(z?.plane && compositionOf(z)?.items?.length);

// the zone's composition drawn flat, over its view's frame, at the photo's detail (capped), ready to be warped
async function buildCompositionArt(z) {
  const comp = compositionOf(z);
  const iw = roomImage.naturalWidth, ih = roomImage.naturalHeight;
  const v = viewOf(z, iw, ih);
  const unit = Math.min(v.planePx, COMPOSITION_MAX_SIDE / Math.max(v.wall.w, v.wall.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(v.wall.w * unit));
  c.height = Math.max(1, Math.round(v.wall.h * unit));
  const images = await loadImagesOf([comp], loadPicture);
  drawComposition(c.getContext('2d'), comp, { unit, x0: v.wall.x0, y0: v.wall.y0, foot: v.foot }, images);
  return { name: `the wall of zone ${zones.zones.indexOf(z) + 1}`, img: c, fit: [v.wall.x0, v.wall.y0, v.wall.w, v.wall.h] };
}

// get every composition of the room ready ahead of the first stroke
function prepareCompositions() {
  compositionArt.clear();
  if (!roomImage) return;
  for (const z of zones.zones) {
    if (!hasComposition(z)) continue;
    const job = buildCompositionArt(z).then(art => { compositionArt.set(z.id, art); return art; });
    compositionArt.set(z.id, job);
  }
}

addEventListener('storage', e => {
  if (e.key !== COMPOSITIONS_KEY) return;
  compositionsReady = loadMerged('rooms/compositions.json', COMPOSITIONS_KEY).then(all => { compositions = all; prepareCompositions(); });
});

// soft edge: the picked zone's, or every zone's in the room when none is picked. Not a named control: its value
// belongs to the zones (saved with them), not to the panel
const softInput = document.getElementById('zoneSoft');
const softRow = softInput.closest('.row');
const padInput = document.getElementById('zonePad');
const padRow = padInput.closest('.row');
function showZoneSoft() {
  const n = zones.selected + 1;
  softInput.value = zones.softOf();
  softRow.querySelector('output').textContent = parseFloat(softInput.value).toFixed(3);
  softRow.querySelector('label').textContent = zones.selected >= 0 ? `soft edge ${n}` : 'soft edges';
  softInput.title = zones.selected >= 0
    ? `How far in from zone ${n}'s outline (or its padding) the picture fades in, a share of the photo's height: its edge never reaches full strength, however hard it is brushed`
    : 'Every zone in this room at once (pick one in the list to set it alone): how far in from the outline (or the padding) the picture fades in';
  padInput.value = zones.padOf();
  padRow.querySelector('output').textContent = parseFloat(padInput.value).toFixed(3);
  padRow.querySelector('label').textContent = zones.selected >= 0 ? `padding ${n}` : 'padding';
  padInput.title = zones.selected >= 0
    ? `How far in from zone ${n}'s outline the paint stops, with a hard edge (a share of the photo's height); the soft edge starts from there`
    : 'Every zone in this room at once (pick one in the list to set it alone): how far in from the outline the paint stops, with a hard edge';
}
// the padding, kept the same way as the soft edge
let padTimer = 0;
const keepPad = () => { clearTimeout(padTimer); zones.setPad(parseFloat(padInput.value), true); };
padInput.addEventListener('input', () => {
  padRow.querySelector('output').textContent = parseFloat(padInput.value).toFixed(3);
  zones.setPad(parseFloat(padInput.value), false);
  clearTimeout(padTimer);
  padTimer = setTimeout(keepPad, 600);
});
padInput.addEventListener('change', keepPad);
// live while it moves; kept (saved, one undo step) once let go, or a moment after the fine-tune arrows stop
let softTimer = 0;
const keepSoft = () => { clearTimeout(softTimer); zones.setSoft(parseFloat(softInput.value), true); };
softInput.addEventListener('input', () => {
  softRow.querySelector('output').textContent = parseFloat(softInput.value).toFixed(3);
  zones.setSoft(parseFloat(softInput.value), false);
  clearTimeout(softTimer);
  softTimer = setTimeout(keepSoft, 600);
});
softInput.addEventListener('change', keepSoft);

// undo / redo of zone edits (the room's own history: another room starts a new one)
const undoButton = document.getElementById('undoZones');
const redoButton = document.getElementById('redoZones');
function showZoneHistory() {
  undoButton.disabled = !zones.canUndo();
  redoButton.disabled = !zones.canRedo();
}
undoButton.addEventListener('click', () => zones.undo());
redoButton.addEventListener('click', () => zones.redo());

// every room's zones as JSON: copied to the clipboard, or downloaded as a file to put in rooms/ so they come with the
// page. Both give the same text, the one zones.json holds.
const zonesJson = () => JSON.stringify(zonesByRoom, null, 2) + '\n';
bindCopyButton(document.getElementById('copyZones'), zonesJson);
const downloadButton = document.getElementById('downloadZones');
downloadButton.addEventListener('click', () => {
  const blob = new Blob([zonesJson()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'zones.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  downloadButton.classList.add('is-saved');
  setTimeout(() => downloadButton.classList.remove('is-saved'), 900);
});

function setZoning(on) {
  stage.classList.toggle('is-zoning', on);
  zones.setEditing(on);
  applyView(); // zoomed out only while drawing zones
  if (!on && !arts.length && params.artwork !== 'random') say('No artworks in art/');
}

// zoom out: the slider, or the wheel over the photo while drawing zones
document.getElementById('zoneZoom').addEventListener('input', e => setViewZoom(parseFloat(e.target.value)));
stage.addEventListener('wheel', e => {
  if (!params['edit-zones']) return;
  e.preventDefault();
  setViewZoom(viewZoom * Math.exp(-e.deltaY * 0.0015));
  zones.move([e.clientX, e.clientY]);
}, { passive: false });

// ---- the panel ----

function readParams() {
  for (const input of panel.querySelectorAll('input[name]')) {
    if (input.type === 'range') params[input.name] = parseFloat(input.value);
    else if (input.type === 'checkbox') params[input.name] = input.checked;
    else if (input.type === 'radio' && input.checked) params[input.name] = input.value;
  }
}

function showValue(input) {
  if (input.name === 'room') { roomNumber.textContent = ROOMS[+input.value]?.name.slice(0, 3) ?? ''; return; }
  const out = input.closest('.row')?.querySelector('output');
  if (!out) return;
  if (input.step && !input.step.includes('.')) out.textContent = input.value;
  else out.textContent = parseFloat(input.value).toFixed(2);
}

function onChange(e) {
  const input = e.target;
  if (!input.name) return;
  readParams();
  if (input.type === 'range') showValue(input);
  switch (input.name) {
    case 'room': setRoom(params.room); break;
    case 'artwork': if (params.artwork === 'random') fetchRandom(); break;
    case 'softness': buildStamps(); styleCursor(); break;
    case 'flow': styleCursor(); break;
    case 'edit-zones': setZoning(params['edit-zones']); break;
  }
}
panel.addEventListener('input', onChange);
panel.addEventListener('change', onChange);

// clear the walls, and flash inverted
const clearButton = document.getElementById('clearPaint');
let clearTimer = 0;
clearButton.addEventListener('click', () => {
  clearPaint();
  render();
  clearButton.classList.add('is-reset');
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => clearButton.classList.remove('is-reset'), 900);
});

bindCopyButton(document.getElementById('copyPrompt'), () => {
  const room = ROOMS[params.room]?.name;
  const here = zones.zones.map(z => ({
    points: z.points.map(([u, v]) => [round(u), round(v)]), pad: z.pad ?? 0, soft: z.soft,
    ...(z.plane ? { plane: z.plane.map(([u, v]) => [round(u), round(v)]) } : {}),
  }));
  return `Build a two-page web experiment, a "discovery museum": photos of empty exhibition rooms with white walls, where the cursor is a soft brush that reveals pictures on the walls, laid in each wall's perspective, and a second page where a wall is seen straight on and pictures are hung on it. Attach your own room photos and artworks; they are not included.

Stack: plain HTML + ES modules, 2D canvas plus one WebGL pass, no libraries, no build step, a static server. devicePixelRatio capped at 2. The panel is a floating window (drag by its titlebar, minimize), with fine-tune arrows on its sliders.

MAIN PAGE
- Rooms: a fixed list of room photos (${ROOMS.map(r => r.name).join(', ')}), the photo covering the window (object-fit: cover). The titlebar's left holds < room number >, and the left / right arrow keys do the same: both walk the rooms in an order shuffled on each load, round the list.
- View: the room photo, then a paint view that draws the room photo and multiplies the masked paint onto it inside the canvas (globalCompositeOperation 'multiply', not a CSS blend, which leaves stale bands on some GPUs), so the walls' light and shade carry into the paint.
- Brush (after image-nuage.com): each press picks a new artwork at random (${params.artwork === 'random' ? 'a picsum.photos photo with a fresh /seed/, three preloaded ahead so a press never waits' : 'from the art folder, never the last one twice'}) and one of ${STAMP_COUNT} cloud stamps (${STAMP_RES}px: 16 overlapping radial-gradient blobs at alpha 0.45, feathered to a circle). Each dab: the stamp turned at random, at globalAlpha = flow, into a scratch canvas exactly the dab's size; then source-in a fillRect of the whole square with the artwork as a no-repeat pattern shifted under the dab (the pattern made once per stroke: a drawImage of a cut-out rectangle is composited only partly by some browsers and leaves flat cut-offs); then drawn onto the paint, so overlapping strokes build up. Dabs evenly spaced along the path from coalesced pointer events. Now: size ${params.size}px, flow ${params.flow}, softness ${params.softness}, spacing ${params.spacing} x size, scatter ${params.scatter} x size. The cursor is a soft white radial gradient the brush's size (solid to (1 - softness) * 70% of its radius, opacity 0.2 + flow * 0.5, mix-blend-mode difference).
- A room without zones keeps the paint on its light walls by an automatic mask: lum = 0.2126r + 0.7152g + 0.0722b, chroma = max - min; alpha = smoothstep(${WALL_WHITE - WALL_EDGE}, ${WALL_WHITE + WALL_EDGE}, lum) * (1 - smoothstep(${WALL_CHROMA / 2}, ${WALL_CHROMA}, chroma)), blurred a little.
- Zones: up to ${MAX_ZONES} hand-drawn polygons a room, one per wall, kept in shares of the photo (u, v) so they stay put under any crop, each with a stable id. A stroke paints only if it starts inside one and never leaves it. Each zone keeps its own paint layer and its own mask, combined only when shown, so stacked zones never cut each other's strokes. The mask: the polygon less a stroke of width 2(pad + soft), blurred by soft / 2, cut back to the polygon and less a band of width pad inside it: so a hard edge pad in from the outline (padding), then a fade over soft. pad and soft are shares of the photo's height; the masks are built with a margin round the window so they fade only at the polygon's own outline, never at the window's edge.
- Perspective plane: every zone has one (made from its four corners, or its box), four corners standing for a rectangle on its wall. Strokes paint the artwork through it: a WebGL pass inverts the homography from the unit square to the plane (Heckbert) per pixel, the picture cover-fitted over the zone's extent in plane units (width = the plane's mean side ratio), nothing past the horizon.
- Drawing zones (a switch titling the zones section): click corners, close on the first one / double-click / Enter; drag corners, edges (they move parallel, their ends sliding along the neighbouring edges, stopping and merging where they meet), or whole zones; the dot halfway along a hovered edge adds a corner; right-click removes one; neighbouring corners within 8px merge; corners snap to other zones' corners; undo / redo (100 steps); zoom out (wheel or slider, to place corners past the window, the cropped photo shown dimmed). The plane shows in blue with a 4 x 4 perspective grid and square corners; an eye in each zone's row hides it while drawing (it stays in use). Soft edges and padding show in red, solid where no picture can show. Each zone's row: its name, the eye, a trashcan that deletes on a second click.
- Compose wall (for the picked zone) opens the composer for it. A zone with a composed wall reveals that wall's pictures instead of an artwork, through the plane with the wall left bare round them; the composer's saves arrive at once (the storage event).

COMPOSER PAGE (composer.html?room=&zone=)
- The room photo straightened through the zone's plane (bilinear, at the photo's own detail), framed to hold the plane and the zone, the zone lit and the rest dimmed.
- Pictures from the art folder, a random photo or an upload (kept in IndexedDB, referred to as idb:<id>), dropped files too. Each: centre, outer size, turn, a frame (width, colour), a passe-partout (width, colour), depth and shadow. Drag to move (snapping to the plane's middle and to other pictures' centres and edges), a corner to size it (proportions kept), a knob to turn it (snaps straight). Sizes shown in cm from the plane's real height (default 2.8 m). Undo / redo, Delete, arrow nudges.
- Drawing: a soft drop shadow (light from the upper left), the frame's thickness swept from the wall to its front, the front displaced by (centre - foot) * depth / 3 where the foot is the photo's centre seen through the plane (so the sides show toward where the photo was taken from), then frame, passe-partout with a fine bevel, and the picture covering its window. Save image writes the straightened wall with its pictures at full detail.

DATA (localStorage, over shipped files in rooms/, room by room; copy and download buttons for each)
- zones.json: { "<room>": [{ "id", "points": [[u, v], ...], "plane": [[u, v] x 4], "pad", "soft", "planeHidden"? }] }
- compositions.json: { "<room>": { "<zone id>": { "planeHeight", "items": [{ "id", "src", "x", "y", "w", "h", "rot", "frame": { "w", "color" }, "mat": { "w", "color" }, "depth", "shadow" }] } } } in wall units (the plane is 1 high)${room && here.length ? `\n\nThis room (${room}) now: ${JSON.stringify(here)}` : ''}`;
});

// ---- start ----

readParams();
buildStamps();
resize();
addEventListener('resize', resize);

fineTune(panel);
foldSections(panel);
restoreUi(panel);
readParams();
for (const input of panel.querySelectorAll('input[type="range"]')) showValue(input);
buildStamps();
styleCursor();
if (params.artwork === 'random') fetchRandom();
renderZoneList();

const artsLoaded = Promise.allSettled(ART.map(a => loadImage(a.src).then(img => ({ ...a, img })))).then(results => {
  arts = results.filter(r => r.status === 'fulfilled').map(r => r.value);
});
Promise.all([artsLoaded, setRoom(params.room)]).then(() => setZoning(params['edit-zones']));
