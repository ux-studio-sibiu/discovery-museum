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
import { round4 as round, downloadText, armTwice, createSay } from './helpers.js';
import { createZoneEditor, MAX as MAX_ZONES } from './zones.js';
import { warpArt } from './warp.js';
import { squareToQuad, apply } from './homography.js';
import { createWallPictures } from './wall-pictures.js';
import { ROOMS, listArt, ZONES_KEY, COMPOSITIONS_KEY, PEOPLE_KEY, loadImage, loadPicture, loadMerged, storeRoom, mergedNow, isVideo } from './catalog.js';
import { createPeople, SHAPES, shapeSrc } from './people.js';
import { viewOf } from './plane-view.js';
import { drawComposition, loadImagesOf, loadEdges, pictureCorners } from './compose.js';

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
const say = createSay(badge); // a warning that passes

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
const normalArt = new Map(); // zone id -> its pictures laid on as they are, not multiplied (blend 'normal'): { art (their alpha, flat), warped, key }
const normalMask = document.createElement('canvas'); // every zone's normal pictures together, W x H (normalLayer)
let normalKey = '';
const visibleArt = new Map(); // zone id -> its pictures shown from the start: { art (flat), warped (W x H), key } (visibleLayer)
const zoneMasks = new Map(); // id -> canvas: that zone alone, faded at its soft edge
// A wall mostly touched by the brush (TURN) turns to another variant (turnVariant): the paint so far, and its pictures shown from the
// start, are kept under (its base), and the next strokes paint the other variant over them, on a fresh layer.
const zoneBases = new Map(); // id -> canvas: the zone's paint from its earlier variants, under the current one
let ink = 0, reachPx = 0; // the paint added, and the walls' area it is counted over (addInk)
const zoneTouches = new Map(); // id -> canvas: where the brush has touched the zone since its variant last turned (zoneShare)
const zoneVariant = new Map(); // id -> the variant the zone shows, once it has turned from the one it started with (startVariant)
const zoneLayerNo = new Map(); // id -> how many times the zone has turned: its pictures are found anew on each layer,
                               // even when a variant comes round again
const layerNoOf = z => zoneLayerNo.get(z.id) ?? 0;
const layerTemp = document.createElement('canvas'); // one zone's layer times its mask, on its way to the view
const compose = document.createElement('canvas'); // all the paint, masked, before it is laid on the photo
const composeCtx = compose.getContext('2d');
const layerTempCtx = layerTemp.getContext('2d');
// a zone's canvas in one of the maps above (its layer, base or touches), made at the window's size the first time
function canvasOf(map, id) {
  let c = map.get(id);
  if (!c) { c = document.createElement('canvas'); c.width = W; c.height = H; map.set(id, c); }
  return c;
}
// every wall back to the room's variant: nothing kept under its paint, no touches counted
function resetTurns() {
  zoneLayerNo.clear();
  zoneBases.clear();
  zoneTouches.clear();
  zoneVariant.clear();
}
function clearPaint() {
  cancelFills(); // nothing left to fill in
  paintCtx.clearRect(0, 0, W, H);
  for (const c of zoneLayers.values()) c.getContext('2d').clearRect(0, 0, W, H);
  resetTurns();
  wallPictures.resetReveals(); // nothing painted: nothing found
  revealVisible(); // but the ones shown from the start
  people.reveal(0); // and nobody in yet
  resetPeopleShuffle();
}
// drawing zones: each zone's soft edge in red, solid where no picture can show, fading as more of it can
const softView = stage.querySelector('.soft-view');
const softViewCtx = softView.getContext('2d');
const scratch = document.createElement('canvas'); // one dab, filled with an artwork
const scratchCtx = scratch.getContext('2d');
const stampScratch = document.createElement('canvas'); // the dab's shape and strength alone, filled per zone
const stampCtx = stampScratch.getContext('2d');

const params = {};
let W = 0, H = 0, dpr = 1;
let roomImage = null;
let arts = []; // the loaded artworks
let artIndex = -1;
let stamps = [];
let stamp = null;
let zones = null; // the zone editor (zones.js), made below
// A stroke paints every zone it passes over, each with its own artwork laid on its own plane, as if it had started
// there. The zones it has reached so far: zone index -> { z, ctx (its layer), clip (its outline), art (its artwork
// on the stage), pattern }, or null for a zone that can't take paint this stroke (its wall still on its way). Each
// zone's box (canvas px) tells which zones a dab may touch.
let strokeParts = null, strokeBoxes = [];
let strokeArt = null; // the press's picture for the zones without a composition, null if none was ready
let roomPart = null; // a room without zones: the one paint canvas and the artwork fitted to the window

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
// the same in canvas px, for a point [u, v]
const toCanvasPx = ([u, v]) => toPx(u, v).map(n => n * dpr);
const toUv = (x, y) => { const r = roomRect(); return [(x * dpr - r.x) / r.w, (y * dpr - r.y) / r.h]; };

// ---- the zoomed view while drawing zones: the picture scaled about the window's centre. Below 1 it shrinks, so
// corners can be put past the window's edges (on the photo it crops off, or beyond the photo); above 1 it grows, for
// fine corners. Painting always sees zoom 1. ----
const view = stage.querySelector('.view');
const roomFull = stage.querySelector('.room-full');
let viewZoom = 1; // the zoom slider's value, kept for the next time zones are drawn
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
  view.style.transform = z !== 1 ? `scale(${z})` : ''; // above 1 it zooms in, for fine corners
  stage.classList.toggle('is-zoomed', z < 1);
  zones?.render();
}

function setViewZoom(z) {
  viewZoom = Math.min(1.5, Math.max(0.25, Math.round(z * 100) / 100));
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
  reachPx = 0;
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
// A picture set to blend 'normal' (the composer's multiply unticked) is laid on again over that, as it is, where it
// is: the paint cut to its shape (normalLayer), so it keeps its own colours and the room's shade doesn't show in it.
function render() {
  composePaint(composeCtx);
  viewCtx.globalCompositeOperation = 'copy';
  viewCtx.drawImage(roomCanvas, 0, 0);
  viewCtx.globalCompositeOperation = 'multiply';
  viewCtx.drawImage(compose, 0, 0);
  viewCtx.globalCompositeOperation = 'source-over';
  const normal = normalLayer();
  if (normal) {
    layerTempCtx.globalCompositeOperation = 'copy';
    layerTempCtx.drawImage(compose, 0, 0);
    layerTempCtx.globalCompositeOperation = 'destination-in';
    layerTempCtx.drawImage(normal, 0, 0);
    layerTempCtx.globalCompositeOperation = 'source-over';
    viewCtx.drawImage(layerTemp, 0, 0);
  }
  queueVideoMasks();
}

// ---- videos while they are painted in: a hidden video is seen in its window only where it is painted (its paint
// read into a small mask, VIDEO_MASK px across, a few times a second while the paint changes), so it shows under the
// brush, and plays once a fifth of it is painted (wall-pictures.js PLAY_FROM). Found, it shows whole. ----
const VIDEO_MASK = 64;
var videoMaskTimer = 0, hasVideos = false; // var: render() may run before this part of the module has (hasVideos: buildWallPictures)
function queueVideoMasks() {
  if (videoMaskTimer || !hasVideos) return;
  videoMaskTimer = setTimeout(() => { videoMaskTimer = 0; updateVideoMasks(); }, 90);
}
function updateVideoMasks() {
  for (const e of wallPictures.entries) {
    if (!e.video || !e.win || wallPictures.isRevealed(e.key)) continue;
    const { mask, share } = videoMaskOf(e);
    wallPictures.paintMask(e, mask, share);
  }
}
// A picture's box on the canvas (round its front's corners, in canvas px), read from each canvas given (a missing one
// gives null): the corners c, the homography q from the unit square onto them, and at(x, y), the alpha's index of a
// canvas px point in the arrays read (-1 outside the box). Null when the picture is off screen.
function readOverPicture(e, canvases) {
  const c = e.corners.map(([x, y]) => [x * dpr, y * dpr]);
  const xs = c.map(p => p[0]), ys = c.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(W, Math.ceil(Math.max(...xs))), y1 = Math.min(H, Math.ceil(Math.max(...ys)));
  if (x1 <= x0 || y1 <= y0) return null;
  const bw = x1 - x0, bh = y1 - y0;
  const data = canvases.map(cv => cv?.getContext('2d').getImageData(x0, y0, bw, bh).data ?? null);
  const at = (x, y) => {
    const px = Math.floor(x) - x0, py = Math.floor(y) - y0;
    return px < 0 || py < 0 || px >= bw || py >= bh ? -1 : (py * bw + px) * 4 + 3;
  };
  return { c, q: squareToQuad(c), data, at };
}

// The paint over a video's window, as a small canvas of its own: its alpha the paint's there, faded by the zone's edge
// (as it shows); and the share of it painted, the paint's mean over the part paint can reach (as found is judged)
function videoMaskOf(e) {
  const m = zoneMasks.get(e.zone.id), layer = zoneLayers.get(e.zone.id);
  const { l, t, ww, wh } = e.win;
  const aspect = (ww * e.item.w) / (wh * e.item.h);
  const mw = VIDEO_MASK, mh = Math.max(4, Math.round(VIDEO_MASK / Math.max(0.1, aspect)));
  const out = (e.maskCanvas ??= document.createElement('canvas'));
  out.width = mw; out.height = mh; // cleared: nothing painted, nothing shows
  const none = { mask: out, share: 0 };
  if (!m || !layer || !e.corners || !W || !H) return none;
  const read = readOverPicture(e, [m, layer]);
  if (!read) return none;
  const { q, at, data: [reach, painted] } = read;
  const g = out.getContext('2d');
  const img = g.createImageData(mw, mh);
  let seen = 0, sum = 0;
  for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) {
    const k = at(...apply(q, l + ((i + 0.5) / mw) * ww, t + ((j + 0.5) / mh) * wh));
    if (k < 0) continue;
    img.data[(j * mw + i) * 4 + 3] = (painted[k] * reach[k]) / 255;
    if (reach[k] >= 128) { seen++; sum += painted[k] / 255; }
  }
  g.putImageData(img, 0, 0);
  return { mask: out, share: seen ? sum / seen : 0 };
}

// src faded by a zone's mask m, laid onto g (by way of layerTemp)
function drawMasked(g, src, m) {
  layerTempCtx.globalCompositeOperation = 'copy';
  layerTempCtx.drawImage(src, 0, 0);
  layerTempCtx.globalCompositeOperation = 'destination-in';
  layerTempCtx.drawImage(m, 0, 0);
  g.drawImage(layerTemp, 0, 0);
}
// withShown: the pictures shown from the start too (left out when measuring how much is painted)
function composePaint(g, withShown = true) {
  g.clearRect(0, 0, W, H);
  g.drawImage(paint, 0, 0);
  // a room with zones has its walls drawn by hand: the automatic mask (which loses shadowed walls) is left out, and
  // the zones' own masks, faded at their soft edges, take its place
  if (zones?.zones.length) {
    // paint from before the room had zones: inside any zone
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(zoneMask, 0, 0);
    g.globalCompositeOperation = 'source-over';
    // each zone, faded by its own edge: its earlier variants' paint (its base), then its pictures shown from the
    // start (visibleLayer), then its strokes
    for (const z of zones.zones) {
      const m = zoneMasks.get(z.id);
      if (!m) continue;
      for (const src of [zoneBases.get(z.id), withShown && visibleLayer(z), zoneLayers.get(z.id)]) if (src) drawMasked(g, src, m);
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

  // each zone's layer (and its base) stretched the same way
  const oldLayers = [...zoneLayers.values(), ...zoneBases.values(), ...zoneTouches.values()].map(c => {
    const copy = document.createElement('canvas');
    copy.width = c.width; copy.height = c.height;
    if (c.width && c.height) copy.getContext('2d').drawImage(c, 0, 0);
    return [c, copy];
  });

  W = w; H = h;
  for (const c of [roomCanvas, paintView, paint, mask, artCanvas, zoneMask, softView, layerTemp, compose]) { c.width = W; c.height = H; }
  if (old.width) paintCtx.drawImage(old, 0, 0, W, H);
  for (const [c, copy] of oldLayers) {
    c.width = W; c.height = H;
    if (copy.width && copy.height) c.getContext('2d').drawImage(copy, 0, 0, W, H);
  }
  if (zones) buildZoneMask();
  if (roomImage) { drawCover(roomCtx, roomImage, W, H); placeRoomFull(); placeWallPictures(); people.place(); }
  // mid-stroke, the artworks are laid again at the new size as the stroke reaches each zone
  if (strokeParts) strokeParts = new Map();
  if (strokeBoxes.length && zones?.zones.length) strokeBoxes = zones.zones.map((_, i) => zoneBox(i));
  if (roomPart && current) layArt(artCtx, null, current);
  buildMask();
  render();
  zones?.render();
}

let current = null; // the artwork the stroke paints: one of arts

// An artwork laid on the stage into g: onto a zone's perspective plane, covering the zone (warp.js), or (a room
// without zones, or no WebGL for the warp) fitted to the whole window
// a zone's wall, its width over its height, as its composition is laid out (plane-view.js), so the warp lays it the same
const aspectOfZone = z => (roomImage ? viewOf(z, roomImage.naturalWidth, roomImage.naturalHeight).aspect : undefined);
function layArt(g, z, art) {
  g.clearRect(0, 0, W, H);
  if (z?.plane) {
    // a composition brings its own place on the wall (fit, wall units) and leaves the wall bare round its pictures
    const warped = warpArt({ img: art.img, plane: z.plane.map(toCanvasPx), zone: z.points.map(toCanvasPx), W, H, fit: art.fit, bare: !!art.fit, aspect: aspectOfZone(z) });
    if (warped) { g.drawImage(warped, 0, 0); return; }
  }
  drawCover(g, art.img, W, H);
}

// a zone's outline's box, canvas px
function zoneBox(i) {
  const pts = zones.zones[i].points.map(([u, v]) => toPx(u, v).map(n => n * dpr));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

// The stroke's part in zone i, made the first time a dab reaches it: its artwork (the wall's composition, or the
// press's picture) laid on its plane, its layer, its outline. Null when it has nothing to paint with this stroke.
const zoneArtCanvases = new Map(); // zone id -> canvas, reused stroke to stroke
function partFor(i) {
  if (strokeParts.has(i)) return strokeParts.get(i);
  const z = zones.zones[i];
  let art = null;
  if (hasComposition(z)) {
    const a = compositionArt.get(z.id);
    if (!a || a instanceof Promise) { if (!a) prepareCompositions(); say('Getting the wall ready…'); }
    else art = a;
  } else if (strokeArt) art = strokeArt;
  else say('No artwork to paint with');
  let part = null;
  if (art) {
    let c = zoneArtCanvases.get(z.id);
    if (!c) { c = document.createElement('canvas'); zoneArtCanvases.set(z.id, c); }
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d');
    layArt(g, z, art);
    // a wall turned to another variant (it has a base): the bare wall round the pictures paints as white, so the
    // strokes wipe the earlier variant back to the wall rather than leave it showing through
    if (art.fit && zoneBases.has(z.id)) {
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
    part = { z, ctx: canvasOf(zoneLayers, z.id).getContext('2d'), touch: canvasOf(zoneTouches, z.id).getContext('2d'), base: zoneBases.get(z.id)?.getContext('2d'), clip: zonePath(i), art: c, pattern: null };
  }
  strokeParts.set(i, part);
  return part;
}

// ---- the room ----

// ---- a crossfade from one room to the next: the room as it was (the paint view, which shows the photo and its paint,
// and a copy of its people) laid over the new one, then faded away once the new one is drawn ----
const FADE_MS = 450;
let fading = null;
function startCrossfade() {
  fading?.remove(); // stepping on before the last one ended: from what shows now
  const box = document.createElement('div');
  box.className = 'room-fade';
  const c = document.createElement('canvas');
  c.width = paintView.width; c.height = paintView.height;
  c.getContext('2d').drawImage(paintView, 0, 0);
  const crowd = stage.querySelector('.people');
  box.append(c, crowd.cloneNode(true));
  crowd.after(box); // over the room, its pictures and its people; under the zone tools
  fading = box;
  return box;
}
function endCrossfade(box) {
  if (!box || box !== fading) return;
  // two frames on, so the new room is drawn under it before it goes
  requestAnimationFrame(() => requestAnimationFrame(() => {
    box.classList.add('is-fading');
    setTimeout(() => { box.remove(); if (fading === box) fading = null; }, FADE_MS + 50);
  }));
}

// The room is shown only once what its walls show from the start is drawn on them, so nothing pops in after it:
// until then the last room stays up (the crossfade's copy), or the first room stays hidden (.stage.is-loading).
// After ROOM_WAIT it shows anyway, with what is ready; the rest comes in as it arrives.
const ROOM_WAIT = 4000; // ms
let roomToken = 0;
async function setRoom(index) {
  const room = ROOMS[index];
  if (!room) return;
  const token = ++roomToken;
  const fade = roomImage ? startCrossfade() : null; // not on the first room
  try {
    const [img] = await Promise.all([loadImage(room.src), zonesReady, peopleReady]);
    if (token !== roomToken) return; // a later pick won (its own fade takes over)
    roomImage = img;
    roomCtx.clearRect(0, 0, W, H);
    drawCover(roomCtx, img, W, H);
    roomFull.src = room.src;
    placeRoomFull();
    paintCtx.clearRect(0, 0, W, H); // other walls: start clean
    cancelFills();
    zoneLayers.clear();
    resetTurns();
    wallPictures.resetReveals(); // another room: its pictures are found anew
    wallPictures.set([]);
    hasVideos = false;
    zoneMasks.clear();
    zones.setZones(zonesByRoom[room.name]);
    keepZoneIds(room.name);
    people.set(peopleByRoom[room.name]); // nobody in yet: the room starts unpainted
    resetPeopleShuffle();
    renderPeopleList();
    renderZoneList();
    showZoneSoft();
    showComposeButton();
    buildZoneMask();
    buildMask();
    await Promise.race([
      compositionsReady.then(() => { if (token === roomToken) { pickVariants(); return prepareCompositions(); } }),
      new Promise(r => setTimeout(r, ROOM_WAIT)),
    ]);
    if (token !== roomToken) return;
    render();
    endCrossfade(fade);
    stage.classList.remove('is-loading');
  } catch (e) {
    endCrossfade(fade);
    stage.classList.remove('is-loading');
    say(e.message);
  }
}

// ---- painting ----

// The press's picture, for every zone without a composition the stroke reaches (a zone with one paints its own wall,
// partFor): any of the art folder, never the last one twice. False when none loaded. Quiet: a zone that needs it says
// so when the stroke gets there.
function pickArt() {
  if (!arts.length) return false;
  let next = Math.floor(Math.random() * arts.length);
  if (arts.length > 1 && next === artIndex) next = (next + 1 + Math.floor(Math.random() * (arts.length - 1))) % arts.length;
  artIndex = next;
  current = arts[artIndex];
  return true;
}

// One dab: the stamp (turned at random so repeated stamps don't line up, as strong as the flow) filled with the
// artwork under it, laid into every zone it reaches (each zone's own artwork, clipped to its outline), or onto the
// one paint canvas in a room without zones.
function dab(x, y) {
  const s = Math.max(2, Math.round(params.size * dpr));
  const r = s / 2;
  // whole pixels, so the dab lands where it was cut from the artwork, with no resampling between the two
  const left = Math.round(x - r), top = Math.round(y - r);
  // exactly the dab's size: every step below then covers the whole of it, never a part (resized only when the size
  // changes)
  for (const c of [scratch, stampScratch]) if (c.width !== s || c.height !== s) { c.width = s; c.height = s; }
  stampCtx.setTransform(1, 0, 0, 1, 0, 0);
  stampCtx.clearRect(0, 0, s, s);
  stampCtx.globalAlpha = params.flow;
  stampCtx.translate(r, r);
  stampCtx.rotate(Math.random() * Math.PI * 2);
  stampCtx.drawImage(stamp, -r, -r, s, s);
  stampCtx.setTransform(1, 0, 0, 1, 0, 0);
  stampCtx.globalAlpha = 1;

  if (roomPart) { fillDab(roomPart, paintCtx, null, s, left, top); addInk(s); return; }
  let laid = false;
  strokeBoxes.forEach((b, i) => {
    if (left > b.x1 || top > b.y1 || left + s < b.x0 || top + s < b.y0) return; // nowhere near this zone
    const part = partFor(i);
    if (!part) return;
    fillDab(part, part.ctx, part.clip, s, left, top);
    laid = true;
    // the brush's footprint, whatever it laid (bare wall round the pictures lays nothing): what zoneShare counts
    part.touch.save();
    part.touch.clip(part.clip);
    part.touch.drawImage(stampScratch, left, top);
    part.touch.restore();
    // on a wall turned to another variant, each dab also thins the earlier layers under it (BASE_WIPE of its
    // strength): the new variant takes over quicker where it is painted, the old one fading there stroke by stroke
    if (part.base) {
      part.base.save();
      part.base.clip(part.clip);
      part.base.globalCompositeOperation = 'destination-out';
      part.base.globalAlpha = BASE_WIPE;
      part.base.drawImage(stampScratch, left, top);
      part.base.restore();
    }
  });
  if (laid) addInk(s);
}
// The stamp filled with an artwork and laid on a layer, clipped. Filled with a fill of the whole square, the artwork
// a pattern shifted under the dab, rather than a copied cut-out rectangle of it: a cut-out reaching past the
// artwork's edge is shrunk by the browser, and some leave the rest of the square uncomposited, which showed as flat
// cut-offs on the strokes.
function fillDab(part, target, clip, s, left, top) {
  scratchCtx.globalCompositeOperation = 'copy';
  scratchCtx.drawImage(stampScratch, 0, 0);
  scratchCtx.globalCompositeOperation = 'source-in';
  part.pattern ||= scratchCtx.createPattern(part.art, 'no-repeat'); // a snapshot of the artwork, made once a stroke
  part.pattern.setTransform(new DOMMatrix([1, 0, 0, 1, -left, -top]));
  scratchCtx.fillStyle = part.pattern;
  scratchCtx.fillRect(0, 0, s, s);
  scratchCtx.globalCompositeOperation = 'source-over';
  if (clip) { target.save(); target.clip(clip); }
  target.drawImage(scratch, left, top);
  if (clip) target.restore();
}

function scatterDab(x, y) {
  const a = Math.random() * Math.PI * 2;
  const d = Math.random() * params.scatter * params.size * dpr * 0.5;
  dab(x + Math.cos(a) * d, y + Math.sin(a) * d);
}

let drawing = false;
// while a stroke goes on, the people are looked at again every PEOPLE_EVERY ms (as at its end): the room fills up, or
// shuffles, under the brush, not only once it is let go
const PEOPLE_EVERY = 2000;
let peopleTimer = 0;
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
  if (params['edit-people']) return; // placing people: people.js has the pointer
  if (params['edit-zones']) {
    stage.setPointerCapture(e.pointerId);
    zones.down([e.clientX, e.clientY], e);
    return;
  }
  // a press on a revealed picture may be a click that opens it (decided on letting go); it paints all the same
  const onPicture = wallPictures.hitTest(e.clientX, e.clientY);
  press = { x: e.clientX, y: e.clientY, t: performance.now(), entry: openable(onPicture) };
  // With zones in the room, a stroke paints each zone it passes over, from wherever it starts (outside them it lays
  // nothing); each zone gets its artwork when the stroke first reaches it (partFor). Without zones, the one artwork
  // fitted to the window.
  strokeArt = pickArt() ? current : null;
  if (zones.zones.length) {
    roomPart = null;
    strokeParts = new Map();
    strokeBoxes = zones.zones.map((_, i) => zoneBox(i));
  } else {
    if (!strokeArt) { say('No artwork to paint with'); return; }
    strokeParts = null;
    strokeBoxes = [];
    layArt(artCtx, null, strokeArt);
    roomPart = { art: artCanvas, pattern: null };
  }
  stamp = stamps[Math.floor(Math.random() * stamps.length)];
  stage.setPointerCapture(e.pointerId);
  drawing = true;
  clearInterval(peopleTimer);
  peopleTimer = setInterval(() => { if (drawing) revealPeople(); }, PEOPLE_EVERY);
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
  if (params['edit-people']) return;
  if (!drawing) {
    // over a found picture of the wall's current layer: it lights up and takes the hand cursor (a click opens it).
    // Hidden ones, and those of a layer painted over, give nothing away.
    const open = e.buttons ? null : openable(wallPictures.hitTest(e.clientX, e.clientY));
    wallPictures.hint(open);
    stage.dataset.hover = open ? 'picture' : '';
    return;
  }
  wallPictures.hint(null);
  stage.dataset.hover = '';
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

// a picture that opens on a click: found, and on its wall's current layer (not one a new layer was started over)
const openable = entry => entry && wallPictures.isRevealed(entry.key) && entry.layer === layerNoOf(entry.zone) ? entry : null;
let press = null; // where and when the last press began, and the revealed picture under it, if any
const endStroke = e => {
  if (params['edit-zones']) zones.up();
  const painted = drawing;
  drawing = false;
  clearInterval(peopleTimer);
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  if (params['edit-zones']) return;
  // a press that hardly moved and let go soon, on a revealed picture: open it
  const p = press;
  press = null;
  if (e.type === 'pointerup' && p?.entry && Math.hypot(e.clientX - p.x, e.clientY - p.y) < CLICK_MOVE && performance.now() - p.t < CLICK_TIME) {
    wallPictures.open(p.entry);
    return;
  }
  // on every wall the stroke crossed: a picture brushed in far enough shows, and a wall touched past TURN in sight
  // (or with PIECES_TURN of its pictures' area covered) turns to another variant, for the next stroke to paint over it
  if (painted && strokeParts) {
    let turned = false;
    for (const part of strokeParts.values()) {
      if (!part) continue;
      checkReveals(part);
      if (readyToTurn(part.z) && turnVariant(part.z)) turned = true;
    }
    if (turned) buildWallPictures();
  }
  if (painted) revealPeople(); // the walls fuller: the next people in, in order
};
stage.addEventListener('pointerup', endStroke);
stage.addEventListener('pointercancel', endStroke);
stage.addEventListener('pointerleave', () => { if (!drawing) stage.classList.remove('is-pointing'); });
stage.addEventListener('dblclick', e => { if (params['edit-zones']) zones.dblclick([e.clientX, e.clientY]); });
stage.addEventListener('contextmenu', e => { if (params['edit-zones'] && zones.contextmenu([e.clientX, e.clientY])) e.preventDefault(); });
// The previous / next room in the rooms' own order (01, 02, ...), round it: the left / right arrows, the titlebar's
// stepper and the visitors' navigation at the bottom. Through the hidden room input, so the room is kept for the tab
// like the other controls.
const roomNumbers = document.querySelectorAll('.room-number'); // the titlebar's and the visitors' navigation's
function stepRoom(dir) {
  const input = panel.querySelector('input[name="room"]');
  const n = ROOMS.length, at = Math.max(0, parseInt(input.value, 10) || 0);
  input.value = (at + dir + n) % n;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
document.getElementById('roomPrev').addEventListener('click', () => stepRoom(-1));
document.getElementById('roomNext').addEventListener('click', () => stepRoom(1));
document.querySelector('.room-nav .room-prev').addEventListener('click', () => stepRoom(-1));
document.querySelector('.room-nav .room-next').addEventListener('click', () => stepRoom(1));

addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea')) return; // a focused slider or field keeps its own arrows
  if (params['edit-people'] && people.key(e)) { e.preventDefault(); return; } // the picked person's keys (arrows nudge it)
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
    ...(z.stretch && z.stretch !== 1 ? { stretch: z.stretch } : {}),
  }));
  storeRoom(ZONES_KEY, name, zonesByRoom[name]); // this room only: the composer may have saved another meanwhile
}

// What a room's zones gained on loading is kept at once: an id (so what belongs to a zone, its wall composition, stays
// with it across visits) and a plane (every zone has one), for zones from an older save or the shipped file.
function keepZoneIds(name) {
  const stored = zonesByRoom[name] || [];
  if (!stored.length || stored.every((z, i) => z.id && z.id === zones.zones[i]?.id && z.plane)) return;
  saveRoomZones(name);
}

// ---- people standing in the rooms (people.js): kept per room like the zones, rooms/people.json under what is placed
// here. The people switch places them (painting and drawing zones wait meanwhile). ----
let peopleByRoom = {};
// people.json may also hold the people's opacity ("opacity", beside the rooms), as copied: the slider opens at it
// unless this tab has moved it off the page's own default
const peopleReady = loadMerged('rooms/people.json', PEOPLE_KEY).then(all => {
  const { opacity, ...rooms } = all;
  peopleByRoom = rooms;
  const input = panel.querySelector('input[name="people-opacity"]');
  if (typeof opacity === 'number' && input && input.value === input.defaultValue) {
    input.value = String(opacity);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
});
const people = createPeople({
  layer: stage.querySelector('.people'), toPx, toUv,
  onChange: list => {
    renderPeopleList();
    const name = ROOMS[params.room]?.name;
    if (!name) return;
    peopleByRoom[name] = list.map(p => ({ ...p }));
    storeRoom(PEOPLE_KEY, name, peopleByRoom[name]); // this room only
  },
  onPick: () => renderPeopleList(),
});

// ---- the room's people as a list, in order: a row each with its number, its silhouette and the share of the walls
// painted that lets it in. A click picks it (placing them, if not already); dragging a row's thumbnail moves it up
// or down; the trash takes it out. ----
// the panel's "people every" (people-step, % of the walls): the first comes in at that much painted, the second at
// twice as much... up to SHUFFLE_FROM; then one in or out every that much more paint (revealPeople)
const peopleStep = () => Math.max(0.01, (params['people-step'] ?? 20) / 100);
const SHUFFLE_FROM = 0.4;
const peopleList = panel.querySelector('.people-list');
const peopleAdd = peopleList.querySelector('.people-add'); // the + box, kept as the list's last row
let sorting = null; // a row being dragged: { from, at, id }
function renderPeopleList() {
  peopleList.replaceChildren();
  people.list.forEach((person, i) => {
    const row = document.createElement('div');
    row.className = 'zone-row' + (person === people.picked ? ' is-selected' : '') + (sorting?.at === i ? ' is-dragged' : '');
    row.setAttribute('role', 'listitem');
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'row-load';
    load.title = `Pick person ${i + 1}`;
    // its silhouette in a tile the size of the + box's, then when it comes in. The tile is the handle: dragged up or
    // down it moves the row, a click picks the person as anywhere else on the row
    const thumb = document.createElement('span');
    thumb.className = 'row-thumb';
    thumb.title = 'Drag up or down to change the order';
    thumb.addEventListener('pointerdown', e => { if (e.button === 0) sortPress = { i, id: e.pointerId, y: e.clientY }; });
    const img = document.createElement('img');
    img.src = shapeSrc(person.shape);
    img.alt = '';
    thumb.append(img);
    const when = document.createElement('span');
    when.className = 'when';
    const at = Math.round((i + 1) * peopleStep() * 100);
    when.textContent = at <= SHUFFLE_FROM * 100 ? `at ${at}% painted` : `after ${SHUFFLE_FROM * 100}%: at random`;
    load.append(thumb, when);
    load.addEventListener('click', () => {
      setSwitch('edit-people', true);
      people.pick(person === people.picked ? null : person);
    });
    const trash = document.createElement('button');
    trash.type = 'button';
    trash.className = 'iconbtn row-action';
    trash.dataset.mark = 'trash';
    trash.title = `Take person ${i + 1} out of the room`;
    trash.setAttribute('aria-label', `Remove person ${i + 1}`);
    trash.addEventListener('click', () => people.remove(person));
    row.append(load, trash);
    peopleList.append(row);
  });
  peopleList.append(peopleAdd);
}
// a row dragged by its thumbnail: once the press moves a few pixels it moves to whichever row the pointer is over, live
let sortPress = null; // a press on a thumbnail, not yet a drag: { i, id, y }
addEventListener('pointermove', e => {
  if (!sortPress || e.pointerId !== sortPress.id || Math.abs(e.clientY - sortPress.y) < 4) return;
  const { i } = sortPress;
  sortPress = null;
  startSort(e, i);
  sortTo(e); // the move that started it may already be over another row
});
addEventListener('pointerup', () => { sortPress = null; });
addEventListener('pointercancel', () => { sortPress = null; });
function startSort(e, i) {
  sorting = { at: i, id: e.pointerId };
  peopleList.classList.add('is-sorting');
  peopleList.setPointerCapture(e.pointerId);
  renderPeopleList();
}
peopleList.addEventListener('pointermove', sortTo);
function sortTo(e) {
  if (!sorting || e.pointerId !== sorting.id) return;
  const rows = [...peopleList.querySelectorAll('.zone-row')];
  const to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY < b.bottom; });
  const top = rows[0]?.getBoundingClientRect().top ?? 0;
  const target = to >= 0 ? to : e.clientY < top ? 0 : rows.length - 1;
  if (target === sorting.at) return;
  const from = sorting.at;
  sorting.at = target;
  people.move(from, target); // renders the list (onChange)
}
const endSort = e => {
  if (!sorting || e.pointerId !== sorting.id) return;
  sorting = null;
  peopleList.classList.remove('is-sorting');
  if (peopleList.hasPointerCapture(e.pointerId)) peopleList.releasePointerCapture(e.pointerId);
  renderPeopleList();
  revealPeople(); // the new order may let in someone else
};
peopleList.addEventListener('pointerup', endSort);
peopleList.addEventListener('pointercancel', endSort);

// ---- how much of the walls is painted: the paint as shown (masked to the zones, or to the light walls) over the
// area paint can reach, both read small. Only what is in sight counts: the canvases are the window's size (walls the
// photo's crop leaves off the screen are not in them), and the wall under the edit panel is left out, whatever the
// screen. The people come in by it, in order. ----
const COVER_W = 160;
const coverCanvases = []; // the small reads, one per canvas read at once
// The canvases (window-sized) read small, COVER_W wide, and count(i, alphas) called for each pixel in sight (not
// under the panel, unless it is minimized away): alphas[k][i] is canvas k's alpha there.
function readInSight(sources, count) {
  const cw = COVER_W, ch = Math.max(1, Math.round((COVER_W * H) / W));
  const alphas = sources.map((src, k) => {
    const c = coverCanvases[k] ||= document.createElement('canvas');
    c.width = cw; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, cw, ch);
    return g.getImageData(0, 0, cw, ch).data;
  });
  // the panel's box, in the small read's pixels
  const r = panel.getBoundingClientRect();
  const sx = cw / innerWidth, sy = ch / innerHeight;
  const hidden = !document.body.classList.contains('panel-hidden') && r.width && r.height
    ? [Math.floor(r.left * sx), Math.floor(r.top * sy), Math.ceil(r.right * sx), Math.ceil(r.bottom * sy)]
    : null;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    if (hidden && x >= hidden[0] && x < hidden[2] && y >= hidden[1] && y < hidden[3]) continue; // under the panel
    count((y * cw + x) * 4 + 3, alphas);
  }
}
function paintedShare() {
  if (!W || !H) return 0;
  composePaint(composeCtx, false); // what was painted: the pictures shown from the start don't count
  let painted = 0, reach = 0;
  readInSight([compose, zones?.zones.length ? zoneMask : mask], (i, [paint, area]) => { painted += paint[i]; reach += area[i]; });
  return reach ? Math.min(1, painted / reach) : 0;
}
// Up to SHUFFLE_FROM of the walls painted (or until all are in) they come in in order, one each peopleStep(). From
// then on the room keeps changing: every peopleStep() more paint (the paint added, ink: painting over painted wall
// counts too) one person comes in or goes, at random, more likely to come the fewer are in. With one or none in,
// someone comes; with all or all but one in, someone goes.
let shuffling = null; // { from: the ink when it began, steps: the changes made since }
function resetPeopleShuffle() { shuffling = null; ink = 0; }
function revealPeople() {
  const list = people.list;
  if (!shuffling) {
    const share = paintedShare();
    const n = Math.floor(share / peopleStep() + 1e-6);
    people.reveal(n);
    if (list.length > 1 && (share >= SHUFFLE_FROM || n >= list.length)) shuffling = { from: ink, steps: 0 };
    return;
  }
  const due = Math.floor((ink - shuffling.from) / peopleStep() + 1e-6);
  if (due <= shuffling.steps) return;
  const shown = list.filter(p => people.isShown(p));
  for (; shuffling.steps < due; shuffling.steps++) {
    const hidden = list.filter(p => !shown.includes(p));
    const come = shown.length <= 1 ? true : hidden.length <= 1 ? false : Math.random() < hidden.length / list.length;
    if (come && hidden.length) shown.push(hidden[Math.floor(Math.random() * hidden.length)]);
    else if (!come && shown.length) shown.splice(Math.floor(Math.random() * shown.length), 1);
  }
  people.show(shown);
}

// ---- the paint added (ink), a share of the walls' area: each dab laid on a wall adds the strip of wall it sweeps (its
// size across, the spacing between dabs along: the dabs overlap) times its strength, about what a soft round stamp
// lays, over the area paint can reach on screen (reachPx, measured when needed). Painting over painted wall counts too. ----
function addInk(s) {
  if (!reachPx) {
    let n = 0;
    readInSight([zones?.zones.length ? zoneMask : mask], (i, [area]) => { if (area[i] >= 128) n++; });
    const cw = COVER_W, ch = Math.max(1, Math.round((COVER_W * H) / W));
    reachPx = Math.max(1, n * (W * H) / (cw * ch));
  }
  const along = Math.min(s, Math.max(1, params.spacing * params.size * dpr)); // as the stroke spaces its dabs
  ink += (s * along * params.flow * 0.6) / reachPx;
}

function setPlacing(on) {
  stage.classList.toggle('is-placing', on);
  people.setEditing(on);
  if (on && params['edit-zones']) setSwitch('edit-zones', false); // one or the other
}
// a mode switch turned off as a person would, so the page follows (onChange)
// a panel switch (edit-zones, edit-people) flipped as if clicked, so everything that follows it follows; nothing when
// it is already so
function setSwitch(name, on) {
  if (!!params[name] === on) return;
  const sw = panel.querySelector(`input[name="${name}"]`);
  sw.checked = on;
  sw.dispatchEvent(new Event('change', { bubbles: true }));
}
const showPeopleOpacity = () => stage.style.setProperty('--people-opacity', params['people-opacity'] ?? 1);

// The + box (the people list's last row) drops down the silhouettes as tiles: a click on one stands it in the room,
// picked, switches to placing and closes the drop-down. A press anywhere else, or Esc, closes it too.
const addBox = peopleAdd.querySelector('.add-box');
const peoplePicker = peopleAdd.querySelector('.people-picker');
function openPeoplePicker(open) {
  peoplePicker.hidden = !open;
  addBox.setAttribute('aria-expanded', String(open));
  if (open) peoplePicker.querySelector('button')?.focus();
}
addBox.addEventListener('click', () => openPeoplePicker(peoplePicker.hidden));
document.addEventListener('pointerdown', e => { if (!peoplePicker.hidden && !peopleAdd.contains(e.target)) openPeoplePicker(false); });
peopleAdd.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || peoplePicker.hidden) return;
  openPeoplePicker(false);
  addBox.focus();
  e.preventDefault();
  e.stopPropagation();
});
for (let n = 1; n <= SHAPES; n++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.title = 'Stand this person in the room';
  b.setAttribute('aria-label', `Add person ${n}`);
  const img = document.createElement('img');
  img.src = shapeSrc(n);
  img.alt = '';
  b.append(img);
  b.addEventListener('click', () => {
    if (!roomImage) return;
    setSwitch('edit-people', true);
    people.add(n);
    openPeoplePicker(false);
  });
  peoplePicker.append(b);
}
document.getElementById('clearPeople').addEventListener('click', e => {
  people.clear();
  e.currentTarget.classList.add('is-reset');
  setTimeout(() => document.getElementById('clearPeople').classList.remove('is-reset'), 900);
});
// every room's people as JSON, as people.json holds it: copied, or downloaded to put in rooms/
// every room's people, and the opacity they are shown at
const peopleJson = () => {
  const { opacity: _, ...rooms } = mergedNow(peopleByRoom, PEOPLE_KEY, ROOMS[params.room]?.name);
  return JSON.stringify({ opacity: round(params['people-opacity'] ?? 1), ...rooms }, null, 2) + '\n';
};
bindCopyButton(document.getElementById('copyPeople'), peopleJson);
document.getElementById('downloadPeople').addEventListener('click', e => downloadText('people.json', peopleJson(), e.currentTarget));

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
  reachPx = 0; // the walls' area, measured again when next needed
  zoneMaskCtx.clearRect(0, 0, W, H);
  softViewCtx.clearRect(0, 0, W, H);
  const h = roomRect().h;
  const a = featherA.getContext('2d'), b = featherB.getContext('2d');
  // zones gone (deleted, or undone): their paint and masks go too
  const ids = new Set(zones.zones.map(z => z.id));
  for (const map of [zoneLayers, zoneMasks, zoneBases, zoneTouches, zoneVariant, zoneLayerNo]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id);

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

let dragSaveTimer = 0;
zones = createZoneEditor({
  svg: stage.querySelector('.zones-view'),
  toPx: viewToPx, toUv: viewToUv,
  onChange: kind => {
    // mid-drag: the padding and soft edge redrawn round the moving outline, and the zones kept (a little behind the
    // pointer) so an open composer follows too
    if (kind === 'drag') {
      queueZoneMask();
      clearTimeout(dragSaveTimer);
      dragSaveTimer = setTimeout(() => { const name = ROOMS[params.room]?.name; if (name) saveRoomZones(name); }, 120);
      return;
    }
    if (kind === 'edit') {
      clearTimeout(dragSaveTimer);
      const name = ROOMS[params.room]?.name;
      if (name) saveRoomZones(name);
      queueRender(); // the first zone, or the last one gone, switches the automatic mask
    }
    if (kind === 'edit' || kind === 'soft') queueZoneMask();
    if (kind === 'edit') prepareCompositions(); // a plane or an outline moved: the compositions are laid anew
    if (kind !== 'soft') { showZoneSoft(); showComposeButton(); }
    renderZoneList();
  },
  onMessage: say,
});

// the room's zones in the panel: picking a row picks the zone, its trashcan deletes it (armed by the first click)
const zoneList = panel.querySelector('.zone-list');
const zoneArm = armTwice(() => renderZoneList()); // a zone's trashcan deletes on the second click
function renderZoneList() {
  // the rows go, the edge settings stay where they are: a slider being dragged in them must not be taken out and put
  // back (every change redraws the list)
  for (const el of [...zoneList.children]) if (el !== zoneSettings) el.remove();
  if (!zones.zones.length) {
    const p = document.createElement('p');
    p.className = 'zone-empty';
    p.textContent = 'No zones: the brush paints anywhere on the walls';
    zoneList.append(p);
    return;
  }
  zones.zones.forEach((z, i) => {
    const row = document.createElement('div');
    row.className = 'zone-row' + (i === zones.selected ? ' is-selected' : '') + (i === zoneArm.armed ? ' is-armed' : '');
    row.setAttribute('role', 'listitem');
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'row-load';
    load.innerHTML = `<span class="name">${i === zoneArm.armed ? 'click the trash again' : `zone ${i + 1}`}</span>`;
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
    // the picked zone only: its edge settings (the cog drops them below the row)
    const tools = [];
    if (i === zones.selected) {
      const cog = rowButton('settings', `Zone ${i + 1}'s edges: padding and soft edge`, `Edge settings of zone ${i + 1}`);
      cog.classList.add('zone-cog');
      cog.setAttribute('aria-expanded', String(!zoneSettings.hidden));
      cog.addEventListener('click', () => openZoneSettings(zoneSettings.hidden));
      tools.push(cog);
    }
    const trash = document.createElement('button');
    trash.type = 'button';
    trash.className = 'iconbtn row-action';
    trash.dataset.mark = 'trash';
    trash.title = 'Delete this zone: click twice';
    trash.setAttribute('aria-label', `Delete zone ${i + 1}`);
    trash.addEventListener('click', () => zoneArm.press(i, () => zones.remove(i)));
    row.append(load, ...tools, eye, trash);
    // rows up to the picked one before the open settings, the rest after them
    if (zoneSettings.parentNode === zoneList && i <= zones.selected) zoneList.insertBefore(row, zoneSettings);
    else zoneList.append(row);
  });
  placeZoneSettings();
}

// a small icon button for a zone's row
function rowButton(mark, title, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'iconbtn row-tool';
  b.dataset.mark = mark;
  b.title = title;
  b.setAttribute('aria-label', label);
  return b;
}

// ---- the picked zone's edge settings: a small dropdown under its row, opened by the cog. It closes with a press
// elsewhere, Esc, or when no zone is picked. ----
const zoneArea = panel.querySelector('.zone-area');
const zoneSettings = panel.querySelector('.zone-settings');
function openZoneSettings(open) {
  zoneSettings.hidden = !open || zones.selected < 0;
  zoneList.querySelector('.zone-cog')?.setAttribute('aria-expanded', String(!zoneSettings.hidden));
  placeZoneSettings();
}
// in the list, just after the picked row, pushing the rows below down (floating over the panel, the panel's own
// edge would cut it off). The list redraws on every change, so it is put back each time.
function placeZoneSettings() {
  const row = zoneList.querySelector('.zone-row.is-selected');
  if (!row) zoneSettings.hidden = true;
  if (zoneSettings.hidden) { if (zoneSettings.parentNode !== zoneArea) zoneArea.append(zoneSettings); return; }
  if (row.nextElementSibling !== zoneSettings) row.after(zoneSettings); // moved only when it must be
}
document.addEventListener('pointerdown', e => {
  if (!zoneSettings.hidden && !zoneSettings.contains(e.target) && !e.target.closest?.('.zone-cog')) openZoneSettings(false);
});
zoneSettings.addEventListener('keydown', e => { if (e.key === 'Escape') { openZoneSettings(false); zoneList.querySelector('.zone-cog')?.focus(); } });

// the one compose button (the zones' title): it opens the composer on the picked zone's wall, or the first zone with a
// plane; the composer switches between the walls itself. Off while no zone has a plane.
const composeTarget = () => zones.zones[zones.selected]?.plane ? zones.selected : zones.zones.findIndex(z => z.plane);
function showComposeButton() { document.getElementById('composeWalls').disabled = composeTarget() < 0; }
document.getElementById('composeWalls').addEventListener('click', () => { const i = composeTarget(); if (i >= 0) openComposer(i); });

// a zone's plane shown: it is seen (blue) and placed while drawing zones, so showing one switches to that
function togglePlane(i) {
  const z = zones.zones[i];
  const turningOn = !z.plane || z.planeHidden;
  if (turningOn) setSwitch('edit-zones', true);
  zones.togglePlane(i);
}

// ---- the wall composer: the picked zone's wall seen straight on, in a page of its own (composer.html), where
// pictures are hung on it. What is saved there is what strokes in that zone reveal here (see compositions below). ----
function openComposer(i) {
  const z = zones.zones[i];
  const room = ROOMS[params.room]?.name;
  if (!z?.plane || !room) return;
  keepZoneIds(room); // the composer finds the zone by its id, so it must be kept first
  const tab = window.open(`composer.html?room=${encodeURIComponent(room)}&zone=${encodeURIComponent(z.id)}`, '_blank');
  if (!tab) say('Allow pop-ups for this page to open the composer');
}

// ---- compositions: per room and zone, the pictures hung on its wall (compose.js). A stroke started in a zone
// that has one reveals it, laid onto the wall through the zone's plane, instead of a random artwork. Kept in this
// browser, over the shipped rooms/compositions.json; the composer's saves arrive here at once (the storage event).
let compositions = {};
let compositionsReady = loadMerged('rooms/compositions.json', COMPOSITIONS_KEY).then(all => { compositions = all; });
const compositionArt = new Map(); // zone id -> { name, img (the composition drawn flat), fit } or a promise of it
const COMPOSITION_MAX_SIDE = 4096;

// A wall may have variants (the composer's rows): it shows one at a time, the first of them when the room opens and
// again when the walls are cleared, each wall on its own (the walls of a room don't change together). One may be the
// initial state (the composer's checkmark, initial): then the wall always starts with it, and never turns back to it.
const startVariant = new Map(); // id -> the variant the zone starts with: 0, the composition itself; 1 on, its variants
// a zone's stored composition in this room (by its id), its variants with it
const storedAt = id => compositions[ROOMS[params.room]?.name]?.[id];
const storedOf = z => storedAt(z.id);
const variantsOf = id => 1 + (storedAt(id)?.variants?.length ?? 0);
// the zone's variants that hold something (pictures, or a background): the only ones it shows. The composer keeps a
// row for every wall, so a wall may have empty ones; shown, those would fall back to the room's own artwork.
const filledOf = id => {
  const c = storedAt(id);
  if (!c) return [];
  return [c, ...(c.variants ?? [])].flatMap((v, i) => (v?.items?.length || v?.background ? [i] : []));
};
// the random pool: the filled variants not left out of it (the composer's pool boxes, skip). All of them left out,
// the filled ones still are, so a wall is never left on the room's artwork.
const poolOf = id => { const skip = storedAt(id)?.skip ?? [], f = filledOf(id), p = f.filter(v => !skip.includes(v)); return p.length ? p : f; };
// the zone's initial state, if it has one it can show (and it holds something)
const initialOf = id => { const v = storedAt(id)?.initial; return Number.isInteger(v) && filledOf(id).includes(v) ? v : -1; };
// each wall's variant picked: true when any is another than before (the compositions then need laying anew)
function pickVariants() {
  let changed = false;
  for (const z of zones.zones) {
    const pool = poolOf(z.id), first = initialOf(z.id);
    const v = first >= 0 ? first : pool.length ? pool[0] : 0; // the first of the pool, in the composer's order; none: as before
    if (v !== (startVariant.get(z.id) ?? 0)) changed = true;
    startVariant.set(z.id, v);
  }
  return changed;
}
const variantOfZone = z => zoneVariant.get(z.id) ?? startVariant.get(z.id) ?? 0;
function compositionOf(z) {
  const c = storedOf(z), v = variantOfZone(z);
  return v && c ? c.variants?.[v - 1] : c;
}
const hasComposition = z => { const c = compositionOf(z); return !!(z?.plane && (c?.items?.length || c?.background)); }; // pictures, or only a background

// the zone's composition drawn flat, over its view's frame, at the photo's detail (capped), ready to be warped
async function buildCompositionArt(z, comp = compositionOf(z)) {
  const iw = roomImage.naturalWidth, ih = roomImage.naturalHeight;
  const v = viewOf(z, iw, ih);
  const unit = Math.min(v.planePx, COMPOSITION_MAX_SIDE / Math.max(v.wall.w, v.wall.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(v.wall.w * unit));
  c.height = Math.max(1, Math.round(v.wall.h * unit));
  const [images] = await Promise.all([loadImagesOf([comp], loadPicture), loadEdges()]); // the pictures, and the torn edges for paper mounts
  drawComposition(c.getContext('2d'), comp, { unit, x0: v.wall.x0, y0: v.wall.y0, foot: v.foot, zone: v.zoneWall }, images);
  return { name: `the wall of zone ${zones.zones.indexOf(z) + 1}`, img: c, fit: [v.wall.x0, v.wall.y0, v.wall.w, v.wall.h] };
}

// get every composition of the room ready ahead of the first stroke, and its pictures as elements. Resolves once what
// the walls show from the start (their first layer) is ready to draw: setRoom waits for it before showing the room.
function prepareCompositions() {
  compositionArt.clear();
  visibleArt.clear();
  normalArt.clear();
  if (!roomImage) return Promise.resolve();
  const ready = [...zones.zones.map(prepareZone), buildWallPictures()];
  queueRender();
  return Promise.all(ready.map(p => p.catch(() => {}))); // a picture that fails is left out, as when painting
}
// one zone's composition (and its pictures shown from the start) made ready; resolves once those it shows from the
// start are drawn flat (warped in the next render)
function prepareZone(z) {
  compositionArt.delete(z.id);
  visibleArt.delete(z.id);
  normalArt.delete(z.id);
  if (!hasComposition(z)) return Promise.resolve();
  const ready = [];
  // its pictures laid on as they are (blend 'normal'): drawn alone, without their shadows (those stay multiplied, as
  // shade on the wall), for their shape
  const normal = compositionOf(z).items.filter(it => it.blend === 'normal').map(it => ({ ...it, shadow: 0 }));
  if (normal.length) {
    const entry = { art: null, warped: null, key: '' };
    normalArt.set(z.id, entry);
    entry.ready = buildCompositionArt(z, { items: normal }).then(art => { if (normalArt.get(z.id) === entry) { entry.art = art; queueRender(); } });
    ready.push(entry.ready);
  }
  const job = buildCompositionArt(z).then(art => { if (compositionArt.get(z.id) === job) compositionArt.set(z.id, art); return art; });
  compositionArt.set(z.id, job);
  // its pictures marked visible (the composer's checkbox): drawn alone, to show from the start. Only the variant the
  // wall shows on entering the room: a wall turned to another (it has a base) paints them in like the rest.
  const shown = compositionOf(z).items.filter(it => it.visible);
  if (shown.length && !zoneBases.has(z.id)) {
    const entry = { art: null, warped: null, key: '' };
    visibleArt.set(z.id, entry);
    entry.ready = buildCompositionArt(z, { items: shown }).then(art => { if (visibleArt.get(z.id) === entry) { entry.art = art; queueRender(); } });
    ready.push(entry.ready);
  }
  return Promise.all(ready);
}

// ---- pictures shown from the start (visible in the composer): each zone's drawn flat, laid on its plane at the
// window's size (again when it changes), and drawn under the paint through the zone's edge mask, so they sit in the
// room as painted ones do. They count as found: clickable, filled in. ----
const visibleLayer = z => warpedLayer(visibleArt.get(z.id), z);
// every zone's normal pictures in one canvas (made again only when one of them is), or null when there are none
function normalLayer() {
  const layers = zones?.zones.map(z => warpedLayer(normalArt.get(z.id), z)).filter(Boolean) ?? [];
  if (!layers.length) return null;
  const key = zones.zones.map(z => normalArt.get(z.id)?.key ?? '').join('|');
  if (key !== normalKey || normalMask.width !== W || normalMask.height !== H) {
    normalMask.width = W; normalMask.height = H;
    const g = normalMask.getContext('2d');
    for (const c of layers) g.drawImage(c, 0, 0);
    normalKey = key;
  }
  return normalMask;
}
// a zone's pictures drawn flat (entry.art), laid on its plane in a W x H canvas of the entry's own, kept until the
// window or the zone changes
function warpedLayer(entry, z) {
  if (!entry?.art || !z.plane) return null;
  const key = `${W}x${H}:${JSON.stringify([z.points, z.plane, z.stretch])}`;
  if (entry.key !== key) {
    const warped = warpArt({ img: entry.art.img, plane: z.plane.map(toCanvasPx), zone: z.points.map(toCanvasPx), W, H, fit: entry.art.fit, bare: true, aspect: aspectOfZone(z) });
    if (!warped) return null; // no WebGL: they come with the paint only
    const c = entry.warped ?? document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.clearRect(0, 0, W, H);
    g.drawImage(warped, 0, 0);
    entry.warped = c;
    entry.key = key;
  }
  return entry.warped;
}
// the visible ones count as found (after the pictures are set, and again after the walls are cleared); on a wall
// turned to another variant they are painted in and found like the rest
function revealVisible() {
  for (const e of wallPictures.entries) if (e.item.visible && !zoneBases.has(e.zone.id)) wallPictures.reveal(e.key);
  turnFoundWalls();
}
// A wall whose pictures are (nearly) all found from the start, the visible ones (one visible piece, say), turns at
// once: the first stroke paints its next variant. Its visible pieces wait to be drawn first, so they go under it.
async function turnFoundWalls() {
  let turned = false;
  for (const z of zones.zones) {
    const pieces = readPieces(z);
    if (zoneBases.has(z.id) || pieceShare(z, pieces) < PIECES_TURN || !piecesFound(z, pieces)) continue;
    const entry = visibleArt.get(z.id);
    await entry?.ready;
    // laid anew meanwhile (another room, the walls cleared, a new build): that build decides
    if (visibleArt.get(z.id) !== entry || zoneBases.has(z.id) || !zones.zones.includes(z)) continue;
    if (turnVariant(z)) turned = true;
  }
  if (turned) buildWallPictures();
}

// ---- the composed walls' pictures as crisp elements (wall-pictures.js): hidden until brushed in past REVEAL of
// their area, then their paint filled in (fillIn) and opened large by a click (a press that hardly moves) ----
const wallPictures = createWallPictures({ layer: stage.querySelector('.wall-pictures') });
const REVEAL = 0.5; // how much of a picture must be painted before it is found: filled in and can be opened
const CLICK_MOVE = 6, CLICK_TIME = 600; // px, ms: a press that moves less, and lets go sooner, is a click
let pictureToken = 0;

async function buildWallPictures() {
  const token = ++pictureToken;
  const room = ROOMS[params.room]?.name;
  const list = [];
  for (const z of zones.zones) {
    if (!hasComposition(z)) continue;
    compositionOf(z).items.forEach((it, i) => list.push({
      // keyed by the wall's layer too: each layer's pictures are found anew, even when a variant comes round again
      key: `${room}/${z.id}/${layerNoOf(z)}/${it.id}`, zone: z, layer: layerNoOf(z), item: it, src: it.src,
      label: it.src.startsWith('idb:') ? `picture ${i + 1} of zone ${zones.zones.indexOf(z) + 1}` : decodeURIComponent(it.src.split('/').pop().split('?')[0]),
    }));
  }
  // an upload is kept in this browser: its element shows it through the loaded picture's own address
  await Promise.all(list.map(e => loadPicture(e.item.src).then(img => { e.src = img.src; e.video = isVideo(img); }, () => {})));
  if (token !== pictureToken) return; // a later build won
  wallPictures.set(list);
  hasVideos = list.some(e => e.video);
  if (hasVideos) updateVideoMasks(); // nothing painted over them yet: hidden
  placeWallPictures();
  revealVisible();
}

// a picture's four front corners on screen (css px): its corners in wall units, pushed off the wall by the frame's
// depth as compose.js draws it, through the zone's plane
const viewCache = new Map();
function cornersOfPicture(entry) {
  const z = entry.zone, it = entry.item;
  if (!z.plane || !roomImage) return null;
  let v = viewCache.get(z);
  if (!v) { v = viewOf(z, roomImage.naturalWidth, roomImage.naturalHeight); viewCache.set(z, v); }
  const m = squareToQuad(z.plane.map(([u, w]) => toPx(u, w)));
  return pictureCorners(it, v.foot).map(([X, Y]) => apply(m, X / v.aspect, Y));
}
function placeWallPictures() {
  viewCache.clear();
  wallPictures.place(cornersOfPicture);
}

// A zone's pictures (its current layer's) read on its paint: each at 9 x 9 points across its front, only where paint
// can reach (inside the zone, not its soft edge; on screen; not under the panel). Per picture: its size on screen
// there (area), how many points paint can reach (seen), their paint summed (alpha, 0 to 1 each) and how many are
// clearly painted (hit, past TOUCHED). A picture paint can't reach at all has seen 0: it can't be found, and doesn't
// count.
function readPieces(z) {
  const m = zoneMasks.get(z.id), layer = zoneLayers.get(z.id);
  if (!m || !W || !H) return [];
  const r = document.body.classList.contains('panel-hidden') ? null : panel.getBoundingClientRect();
  const list = [];
  for (const e of wallPictures.entries) {
    if (e.zone !== z || !e.corners) continue;
    const piece = { e, area: 0, seen: 0, alpha: 0, hit: 0 };
    list.push(piece);
    const read = readOverPicture(e, [m, layer]);
    if (!read) continue; // off screen
    const { c, q, at, data: [reach, painted] } = read;
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      const [x, y] = apply(q, (i + 0.5) / 9, (j + 0.5) / 9);
      const k = at(x, y);
      if (k < 0) continue; // off screen
      if (r && x / dpr >= r.left && x / dpr < r.right && y / dpr >= r.top && y / dpr < r.bottom) continue; // under the panel
      if (reach[k] < 128) continue; // outside the zone, or in its soft edge: paint can't reach it
      piece.seen++;
      const a = painted ? painted[k] : 0;
      piece.alpha += a / 255;
      if (a > TOUCHED) piece.hit++;
    }
    const whole = Math.abs(c.reduce((sum, [x, y], i) => { const [nx, ny] = c[(i + 1) % c.length]; return sum + x * ny - nx * y; }, 0)) / 2;
    piece.area = whole * piece.seen / 81;
  }
  return list;
}

// after a stroke in a zone: each of its hidden pictures is found once the part of it paint can reach is painted past
// REVEAL on average. Found, it is not shown crisp: its paint is topped up instead, the bare parts brushed in to about
// FILL, the brushed ones left as they are (fillIn).
function checkReveals(part) {
  for (const { e, seen, alpha } of readPieces(part.z)) {
    if (!seen || wallPictures.isRevealed(e.key) || alpha / seen < REVEAL) continue;
    wallPictures.reveal(e.key);
    fillIn(part, e.corners);
  }
}

// ---- a wall turning to another variant: once the brush has clearly painted TURN of the zone since it last turned
// (its touches past TOUCHED, over pictures or bare wall alike), as seen (on screen, not under the panel), or PIECES_TURN
// of its pictures' area is painted (turnFoundWalls: at once, when the visible ones already are), and every picture it
// can reach is found, its paint
// and its pictures shown from the start are laid into the zone's base, the layer and the touches start empty, and
// another of the zone's variants (at random) is made ready for the next stroke. A zone with one variant stays as it is. ----
const TURN = 0.85; // of the zone's surface clearly painted by the brush (TOUCHED), though not necessarily to full paint
const TOUCHED = 100; // the alpha (of 255) from which a spot counts as painted: the brush's faint edge doesn't
const PIECES_TURN = 0.9; // or this share of the area of all the wall's pictures painted
// The share of the zone's pictures' area (its current layer's, as far as paint can reach them) painted: one shown
// from the start wholly, another as far as its paint goes (a found one's filled-in paint too). A wall without pictures
// turns by its surface only.
const shownFromStart = (e, z) => e.item.visible && !zoneBases.has(z.id); // on the wall from the start, not in the paint
function pieceShare(z, pieces = readPieces(z)) {
  let covered = 0, total = 0;
  for (const { e, area, seen, hit } of pieces) {
    if (!seen) continue;
    total += area;
    covered += shownFromStart(e, z) ? area : area * hit / seen;
  }
  return total ? covered / total : 0;
}
// every picture paint can reach found (a wall waits for them before it turns, so none is left half painted under the
// next layer)
const piecesFound = (z, pieces = readPieces(z)) => pieces.every(({ e, seen }) => !seen || wallPictures.isRevealed(e.key));
// and not while the earlier layers (the base) still show through more than this share of the zone
const HOLD_TURN = 0.3;
const BASE_WIPE = 0.4; // how much each dab of a new layer thins the earlier ones under it (0: not at all, 1: as strongly as it paints)
function readyToTurn(z) {
  const pieces = readPieces(z);
  return (zoneShare(z) >= TURN || pieceShare(z, pieces) >= PIECES_TURN) && piecesFound(z, pieces) && baseShowing(z) <= HOLD_TURN;
}
// how much of the zone in sight (its solid part) still shows the earlier layers: the base, as far as the current
// layer leaves it uncovered. 0 for a wall that never turned.
function baseShowing(z) {
  const base = zoneBases.get(z.id), m = zoneMasks.get(z.id);
  if (!base || !m || !W || !H) return 0;
  const layer = canvasOf(zoneLayers, z.id);
  let showing = 0, reach = 0;
  readInSight([base, layer, m], (i, [b, l, area]) => {
    if (area[i] < 128) return; // outside the zone, or in its soft edge
    reach++;
    showing += (b[i] / 255) * (1 - l[i] / 255);
  });
  return reach ? showing / reach : 0;
}
// the share of the zone in sight the brush has touched since it last turned (its solid part: not the soft edge)
function zoneShare(z) {
  const touches = zoneTouches.get(z.id), m = zoneMasks.get(z.id);
  if (!touches || !m || !W || !H) return 0;
  let touched = 0, reach = 0;
  readInSight([touches, m], (i, [t, area]) => {
    if (area[i] < 128) return; // outside the zone, or in its soft edge
    reach++;
    if (t[i] > TOUCHED) touched++;
  });
  return reach ? touched / reach : 0;
}
function turnVariant(z) {
  // the next of its variants (those that hold something, in the pool), in the composer's order, round and round,
  // never the initial state: from the initial one, the first of the others
  const now = variantOfZone(z), first = initialOf(z.id);
  const cycle = poolOf(z.id).filter(v => v !== first);
  const next = cycle.find(v => v > now) ?? cycle[0];
  if (next === undefined || next === now) return false;
  const g = canvasOf(zoneBases, z.id).getContext('2d');
  // its pictures still filling in carry on, in the base with the rest of this layer's paint (not finished at once)
  for (const job of fills) if (job.zone === z.id) job.moveTo(g);
  const shown = visibleLayer(z);
  if (shown) g.drawImage(shown, 0, 0);
  const layer = canvasOf(zoneLayers, z.id);
  g.drawImage(layer, 0, 0);
  layer.getContext('2d').clearRect(0, 0, W, H);
  canvasOf(zoneTouches, z.id).getContext('2d').clearRect(0, 0, W, H); // the next variant's touches counted afresh
  zoneVariant.set(z.id, next);
  zoneLayerNo.set(z.id, layerNoOf(z) + 1);
  prepareZone(z);
  queueRender();
  return true;
}

// A found picture's paint topped up: the wall's artwork laid under what is painted (destination-over) inside the
// picture's front, building up to FILL, so a bare spot ends about FILL painted and a brushed one a little more, never
// less. It spreads from the paint already there into the gaps, the nearest first, with a soft front (no spot comes in
// all at once), over FILL_MS: each spot's share follows its nearness to the paint (the paint blurred, read once).
// Worked out at half the screen's detail (FILL_SCALE) and laid in small steps, each under the paint as it is then:
// strokes painted meanwhile stay, and it carries on under them. Several can run at once.
const FILL = 0.6, FILL_MS = 2400;
const FILL_SCALE = 0.5; // the fill's detail, of the canvas's: soft by nature, so half is plenty and four times cheaper
const FILL_SOFT = 0.45; // how wide the spreading front is, as a share of the way from the paint to the farthest gap
const fills = new Set();
const ease = t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
// every picture still filling in dropped (the walls cleared, another room)
function cancelFills() { for (const job of [...fills]) job.cancel(); }
function fillIn(part, corners) {
  let ctx = part.ctx; // the zone's layer; its base once the wall turns (moveTo)
  const quad = new Path2D();
  corners.forEach(([x, y], i) => (i ? quad.lineTo(x * dpr, y * dpr) : quad.moveTo(x * dpr, y * dpr)));
  quad.closePath();
  // the picture's box on the canvas, and the same at the fill's detail
  const xs = corners.map(p => p[0] * dpr), ys = corners.map(p => p[1] * dpr);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const bw = Math.min(W, Math.ceil(Math.max(...xs))) - x0, bh = Math.min(H, Math.ceil(Math.max(...ys))) - y0;
  if (bw <= 0 || bh <= 0) return;
  const mw = Math.max(1, Math.round(bw * FILL_SCALE)), mh = Math.max(1, Math.round(bh * FILL_SCALE));
  const n = mw * mh;
  // the artwork under the picture, kept: the zone's artwork canvas is laid anew for the next stroke (another variant,
  // once the wall turns), while this one carries on
  const src = document.createElement('canvas');
  src.width = bw; src.height = bh;
  src.getContext('2d').drawImage(part.art, x0, y0, bw, bh, 0, 0, bw, bh);

  // nearness to the paint: the layer's paint in the box, small and blurred wide, stretched so the most painted part
  // reads 1. The gaps far from any paint read about 0.
  const near = new Float32Array(n);
  {
    const c = document.createElement('canvas');
    c.width = mw; c.height = mh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.filter = `blur(${Math.max(2, Math.round(Math.max(mw, mh) * 0.12))}px)`; // no canvas filters: the paint as it is
    g.drawImage(ctx.canvas, x0, y0, bw, bh, 0, 0, mw, mh);
    const d = g.getImageData(0, 0, mw, mh).data;
    let top = 1;
    for (let i = 0; i < n; i++) top = Math.max(top, d[i * 4 + 3]);
    for (let i = 0; i < n; i++) near[i] = d[i * 4 + 3] / top;
  }
  const laid = new Float32Array(n); // the share laid under each spot so far

  // one step: each spot's share now, the increment that takes it there (a layer under at L, then another at s, cover
  // 1 - (1 - L)(1 - s)) in the mask's alpha, the artwork cut by that mask and laid under the paint
  const mask = document.createElement('canvas');
  mask.width = mw; mask.height = mh;
  const maskCtx = mask.getContext('2d');
  const step = maskCtx.createImageData(mw, mh);
  const piece = document.createElement('canvas');
  piece.width = bw; piece.height = bh;
  const pieceCtx = piece.getContext('2d');
  const layAt = e => {
    const sd = step.data;
    let any = false;
    for (let i = 0; i < n; i++) {
      // the front reaches a spot as e passes its farness (1 - near), softly over FILL_SOFT
      const target = FILL * smooth(0, 1, (e * (1 + FILL_SOFT) - (1 - near[i])) / FILL_SOFT);
      const L = laid[i];
      // in whole steps of the mask's alpha, what is laid kept to what was actually laid (none this frame: it waits)
      const q = target > L ? Math.round(((target - L) / (1 - L)) * 255) : 0;
      if (q) { laid[i] = L + (1 - L) * (q / 255); any = true; }
      sd[i * 4 + 3] = q;
    }
    if (!any) return;
    maskCtx.putImageData(step, 0, 0);
    pieceCtx.globalCompositeOperation = 'copy';
    pieceCtx.drawImage(src, 0, 0);
    pieceCtx.globalCompositeOperation = 'destination-in';
    pieceCtx.imageSmoothingEnabled = true;
    pieceCtx.drawImage(mask, 0, 0, mw, mh, 0, 0, bw, bh); // the half-detail mask, smoothed up
    ctx.save();
    ctx.clip(quad);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(piece, x0, y0);
    ctx.restore();
    queueRender();
  };

  const start = performance.now();
  let raf = 0;
  const job = {
    zone: part.z.id,
    moveTo(g) { ctx = g; },
    finish() { cancelAnimationFrame(raf); layAt(1); fills.delete(job); },
    cancel() { cancelAnimationFrame(raf); fills.delete(job); },
  };
  const tick = now => {
    const t = Math.min(1, (now - start) / FILL_MS);
    if (t >= 1) { job.finish(); return; }
    layAt(ease(t));
    raf = requestAnimationFrame(tick);
  };
  fills.add(job);
  raf = requestAnimationFrame(tick);
}

addEventListener('storage', e => {
  if (e.key === COMPOSITIONS_KEY) {
    compositionsReady = loadMerged('rooms/compositions.json', COMPOSITIONS_KEY).then(all => {
      compositions = all;
      for (const [id, v] of startVariant) if (v >= variantsOf(id)) startVariant.set(id, 0); // that variant was deleted in the composer
      for (const [id, v] of zoneVariant) if (v > (storedAt(id)?.variants?.length ?? 0)) zoneVariant.delete(id);
      prepareCompositions();
    });
  } else if (e.key === ZONES_KEY) {
    // the composer set a zone's edges (padding, soft edge) or moved its corners: this room's zones take them on, by
    // id, and repaint
    let stored = {};
    try { stored = JSON.parse(e.newValue) || {}; } catch { return; }
    const room = ROOMS[params.room]?.name;
    let changed = false, reshaped = false;
    for (const s of stored[room] || []) {
      const z = zones.zones.find(q => q.id === s.id);
      if (!z) continue;
      for (const key of ['pad', 'soft']) if (s[key] != null && s[key] !== z[key]) { z[key] = s[key]; changed = true; }
      // its width correction (the composer's width slider): the wall is laid out anew
      if ((s.stretch ?? 1) !== (z.stretch ?? 1)) { if (s.stretch && s.stretch !== 1) z.stretch = s.stretch; else delete z.stretch; reshaped = true; }
      if (Array.isArray(s.points) && JSON.stringify(s.points) !== JSON.stringify(z.points)) { z.points = s.points.map(p => [...p]); reshaped = true; }
    }
    if (!changed && !reshaped) return;
    zonesByRoom[room] = stored[room];
    showZoneSoft();
    queueZoneMask();
    if (reshaped) { zones.render(); prepareCompositions(); queueRender(); }
  }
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
  softRow.querySelector('label').textContent = 'soft edge'; // the dropdown is the picked zone's own
  softInput.title = zones.selected >= 0
    ? `How far in from zone ${n}'s outline (or its padding) the picture fades in, a share of the photo's height: its edge never reaches full strength, however hard it is brushed`
    : 'Every zone in this room at once (pick one in the list to set it alone): how far in from the outline (or the padding) the picture fades in';
  padInput.value = zones.padOf();
  padRow.querySelector('output').textContent = parseFloat(padInput.value).toFixed(3);
  padRow.querySelector('label').textContent = 'padding';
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

// every room's zones as JSON: copied to the clipboard, or downloaded as a file to put in rooms/ so they come with the
// page. Both give the same text, the one zones.json holds.
// every room's zones as they are saved now (the composer's latest corners and edges too), over the shipped file's
const zonesJson = () => JSON.stringify(mergedNow(zonesByRoom, ZONES_KEY, ROOMS[params.room]?.name), null, 2) + '\n';
bindCopyButton(document.getElementById('copyZones'), zonesJson);
// the brush section's settings, as JSON: every named control in it, numbers as numbers (the same names as the panel's)
bindCopyButton(document.getElementById('copyBrush'), () => {
  const out = {};
  for (const input of panel.querySelectorAll('[data-fold="brush"] input[name]')) {
    if (input.type === 'radio' && !input.checked) continue;
    out[input.name] = input.type === 'range' ? parseFloat(input.value) : input.type === 'checkbox' ? input.checked : input.value;
  }
  return JSON.stringify(out, null, 2);
});
document.getElementById('downloadZones').addEventListener('click', e => downloadText('zones.json', zonesJson(), e.currentTarget));

function setZoning(on) {
  stage.classList.toggle('is-zoning', on);
  zones.setEditing(on);
  applyView(); // zoomed out only while drawing zones
  if (!on && !arts.length) say('No artworks in art/');
}

// zoom: the slider, or the wheel over the photo while drawing zones
document.getElementById('zoneZoom').addEventListener('input', e => setViewZoom(parseFloat(e.target.value)));
stage.addEventListener('wheel', e => {
  if (!params['edit-zones']) return;
  e.preventDefault();
  setViewZoom(viewZoom * Math.exp(-e.deltaY * 0.0015));
  zones.move([e.clientX, e.clientY]);
}, { passive: false });

// ---- the panel ----

// the brush button: its sliders drop down under it, its right edge on the button's (upwards when there is no room
// below), in the top layer so the panel can't clip them; the row reads the brush's size and flow
const brushPop = document.getElementById('brushPop');
const brushButton = document.getElementById('brushButton');
const brushSum = panel.querySelector('.brush-sum');
const showBrushSum = () => { brushSum.textContent = `${Math.round(params.size)} px, flow ${Number(params.flow).toFixed(2)}`; };
brushPop.addEventListener('beforetoggle', e => {
  if (e.newState !== 'open') { brushButton.classList.remove('is-open'); return; }
  const box = brushButton.getBoundingClientRect();
  brushPop.style.left = `${box.right}px`;
  const up = box.bottom + 190 > innerHeight;
  brushPop.style.top = `${up ? box.top - 4 : box.bottom + 4}px`;
  brushPop.style.translate = up ? '-100% -100%' : '';
  brushButton.classList.add('is-open');
});
brushPop.addEventListener('keydown', e => e.stopPropagation()); // its keys stay its own (Esc closes it), not the rooms'

function readParams() {
  for (const input of panel.querySelectorAll('input[name]')) {
    if (input.type === 'range') params[input.name] = parseFloat(input.value);
    else if (input.type === 'checkbox') params[input.name] = input.checked;
    else if (input.type === 'radio' && input.checked) params[input.name] = input.value;
    else if (input.type === 'text') params[input.name] = input.value;
  }
}

function showValue(input) {
  if (input.name === 'room') { for (const el of roomNumbers) el.textContent = ROOMS[+input.value]?.name.slice(0, 3) ?? ''; return; }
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
    case 'softness': buildStamps(); styleCursor(); break;
    case 'flow': styleCursor(); showBrushSum(); break;
    case 'size': showBrushSum(); break;
    case 'edit-zones':
      if (params['edit-zones'] && params['edit-people']) setSwitch('edit-people', false); // one or the other
      setZoning(params['edit-zones']);
      break;
    case 'edit-people': setPlacing(params['edit-people']); break;
    case 'people-opacity': showPeopleOpacity(); break;
    case 'people-step': renderPeopleList(); break; // the list's "at X% painted" follows
  }
}
panel.addEventListener('input', onChange);
panel.addEventListener('change', onChange);

// clear the walls, and flash inverted
const clearButton = document.getElementById('clearPaint');
let clearTimer = 0;
clearButton.addEventListener('click', () => {
  const turned = zoneVariant.size > 0; // walls turned to another variant start afresh
  clearPaint();
  if (pickVariants() || turned) prepareCompositions(); // the bare walls may hide another variant this time
  render();
  clearButton.classList.add('is-reset');
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => clearButton.classList.remove('is-reset'), 900);
});
// the visitors' navigation's middle button, the room's number: the same, flashing there
const roomClear = document.querySelector('.room-nav .room-clear');
let roomClearTimer = 0;
roomClear.addEventListener('click', () => {
  clearButton.click();
  roomClear.classList.add('is-reset');
  clearTimeout(roomClearTimer);
  roomClearTimer = setTimeout(() => roomClear.classList.remove('is-reset'), 900);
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
- Rooms: a fixed list of room photos (${ROOMS.map(r => r.name).join(', ')}), the photo covering the window (object-fit: cover). The titlebar's left holds < room number >, and the left / right arrow keys do the same: both walk the rooms in their own order (01, 02, ...), round the list; the visitors' navigation at the bottom centre does the same.
- View: the room photo, then a paint view that draws the room photo and multiplies the masked paint onto it inside the canvas (globalCompositeOperation 'multiply', not a CSS blend, which leaves stale bands on some GPUs), so the walls' light and shade carry into the paint. A picture with blend 'normal' (the composer's multiply unticked; kept in compositions.json) is laid on again over that, the paint cut to its own shape (it drawn alone, without its shadow, warped onto its plane), so it keeps its own colours; its shadow stays multiplied.
- Brush (after image-nuage.com): each press picks a new artwork at random (from the art folder, never the last one twice) and one of ${STAMP_COUNT} cloud stamps (${STAMP_RES}px: 16 overlapping radial-gradient blobs at alpha 0.45, feathered to a circle). Each dab: the stamp turned at random, at globalAlpha = flow, into a scratch canvas exactly the dab's size; then source-in a fillRect of the whole square with the artwork as a no-repeat pattern shifted under the dab (the pattern made once per stroke: a drawImage of a cut-out rectangle is composited only partly by some browsers and leaves flat cut-offs); then drawn onto the paint, so overlapping strokes build up. Dabs evenly spaced along the path from coalesced pointer events. Now: size ${params.size}px, flow ${params.flow}, softness ${params.softness}, spacing ${params.spacing} x size, scatter ${params.scatter} x size. The cursor is a soft white radial gradient the brush's size (solid to (1 - softness) * 70% of its radius, opacity 0.2 + flow * 0.5, mix-blend-mode difference).
- A room without zones keeps the paint on its light walls by an automatic mask: lum = 0.2126r + 0.7152g + 0.0722b, chroma = max - min; alpha = smoothstep(${WALL_WHITE - WALL_EDGE}, ${WALL_WHITE + WALL_EDGE}, lum) * (1 - smoothstep(${WALL_CHROMA / 2}, ${WALL_CHROMA}, chroma)), blurred a little.
- Zones: up to ${MAX_ZONES} hand-drawn polygons a room, one per wall, kept in shares of the photo (u, v) so they stay put under any crop, each with a stable id. A stroke paints every zone it passes over, from wherever it starts, each zone with its own artwork laid on its own plane (or its wall composition), clipped to its outline; outside the zones it lays nothing. Each zone keeps its own paint layer and its own mask, combined only when shown, so stacked zones never cut each other's strokes. The mask: the polygon less a stroke of width 2(pad + soft), blurred by soft / 2, cut back to the polygon and less a band of width pad inside it: so a hard edge pad in from the outline (padding), then a fade over soft. pad and soft are shares of the photo's height; the masks are built with a margin round the window so they fade only at the polygon's own outline, never at the window's edge.
- Perspective plane: every zone has one (made from its four corners, or its box), four corners standing for a rectangle on its wall. Strokes paint the artwork through it: a WebGL pass inverts the homography from the unit square to the plane (Heckbert) per pixel, the picture cover-fitted over the zone's extent in plane units (width = the plane's mean side ratio), nothing past the horizon.
- Drawing zones (a switch titling the zones section): click corners, close on the first one / double-click / Enter; drag corners, edges (they move parallel, their ends sliding along the neighbouring edges, stopping and merging where they meet), or whole zones; the dot halfway along a hovered edge adds a corner; right-click removes one; neighbouring corners within 8px merge; corners snap to other zones' corners; undo / redo (100 steps); zoom 0.25 to 1.5 (wheel or slider; below 1 to place corners past the window, the cropped photo shown dimmed). The plane shows in blue with a 4 x 4 perspective grid and square corners; an eye in each zone's row hides it while drawing (it stays in use). Soft edges and padding show in red, solid where no picture can show. Each zone's row: its name, the eye, a trashcan that deletes on a second click.
- The compose button in the zones title opens the composer on the picked zone's wall (or the first zone with a plane); the composer switches between walls. A zone with a composed wall reveals that wall's pictures instead of an artwork, through the plane with the wall left bare round them; the composer's saves arrive at once (the storage event).
- Finding a picture: after each stroke, a picture's front is sampled at 9 x 9 points of its zone's paint layer; past ${REVEAL * 100}% on average it is found. Found, it is not shown crisp: its paint is topped up instead, the wall's artwork laid under the paint (destination-over) at ${FILL} inside the picture's front, eased in and out over ${FILL_MS}ms, under any strokes painted meanwhile, so a bare spot ends about ${FILL * 100}% painted and a brushed one keeps what it had. A found picture opens large on a click (a press that hardly moves) or Enter, with the room's other found ones a step left and right. Before that, hovering a picture's place shows a faint shimmer round it: an empty element per picture, mapped onto its four corners by a matrix3d, carries the shimmer, the focus and the keys.

COMPOSER PAGE (composer.html?room=&zone=&variant=)
- Variants: the walls again as more rows under the first, the same zones with their own pictures, backgrounds and picture settings. The panel lists them: a click edits one, copy duplicates it, the trashcan (twice) deletes it, + adds an empty one. Stored in the zone's composition as variants: [{ items, background }], the composition itself being variant 1. The main page shows one variant per wall at a time, each wall picking its own at random when the room opens and when the walls are cleared. A variant's checkmark makes it the initial state (moved to the top: variant 1) (initial: its number from 0, kept on every zone): every wall starts with it and never turns back to it.
- The room's walls side by side, like an unfolded elevation: each zone's photo straightened through its plane (bilinear, at the photo's own detail), one scale for all, the plane tops on one line, scrolling sideways when they don't fit. One wall is edited at a time (its padding and soft edge shown in red), the others dimmed; a press on one picks it. Alt-click copies a wall's settings (background, padding, soft edge; an eyedropper cursor), Ctrl+Alt-click pastes them onto another (a syringe; not allowed with nothing copied).
- Pictures from the art folder, a random photo or an upload (kept in IndexedDB, referred to as idb:<id>), dropped files too. Each: centre, outer size, turn, a mount (a framed passe-partout, or unframed white paper with a torn edge, one of four masks), and a shadow. Drag to move (snapping to the plane's middle and to other pictures' centres and edges), a corner to size it (proportions kept), a side handle to reshape it (the opposite side stays put), a knob to turn it (snaps straight). Its crop: a double-click, then drag to move the picture in its window and the wheel (or a zoom slider, 1 to 4) to zoom it, the rest of the picture faint round the window; stored as crop { zoom, x, y }, x and y from -1 to 1 across the room it has to move, so a crop keeps its meaning when the window is reshaped. The panel's thumb of the picture replaces it with an upload, a dice with a random photo, either at the same size. The shadow's direction is set per picture. No real dimensions: the panel's sizes are steps of 1/400 of the plane's height. A wall may also have a background photo covering the zone, with scale (below 1 it tiles) and opacity. Undo / redo, Delete, arrow nudges.
- Drawing: a soft drop shadow (light from the upper left), the frame's thickness swept from the wall to its front, the front displaced by (centre - foot) * depth / 3 where the foot is the photo's centre seen through the plane (so the sides show toward where the photo was taken from), then frame, passe-partout with a fine bevel, and the picture in its window as cropped (covering it at zoom 1). Save image writes the straightened wall with its pictures at full detail.

DATA (localStorage, over shipped files in rooms/, room by room; copy and download buttons for each)
- zones.json: { "<room>": [{ "id", "points": [[u, v], ...], "plane": [[u, v] x 4], "pad", "soft", "planeHidden"?, "stretch"? }] }
- compositions.json: { "<room>": { "<zone id>": { "items": [{ "id", "src", "x", "y", "w", "h", "rot", "frame": { "w", "color" }, "mat": { "w", "color" }, "mount"?, "edge"?, "shadow", "shadowDir"?, "crop"?: { "zoom", "x", "y" } }], "background"?: { "src", "scale", "rot"?, "x"?, "y"?, "mirror"?, "opacity" } } } } in wall units (the plane is 1 high)${room && here.length ? `\n\nThis room (${room}) now: ${JSON.stringify(here)}` : ''}`;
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
showBrushSum();
renderZoneList();

// the art folder, read now (catalog.js listArt), its pictures loaded for painting
const artsLoaded = listArt().then(list => {
  return Promise.allSettled(list.map(a => loadImage(a.src).then(img => ({ ...a, img }))));
}).then(results => {
  arts = results.filter(r => r.status === 'fulfilled').map(r => r.value);
});
showPeopleOpacity();
Promise.all([artsLoaded, setRoom(params.room)]).then(() => {
  if (params['edit-zones'] && params['edit-people']) setSwitch('edit-people', false);
  setZoning(params['edit-zones']);
  setPlacing(params['edit-people']);
});
