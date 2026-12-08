/* Wall composer: a room's walls seen straight on, side by side, with pictures hung on them.

   Opened from the main page (compose wall) as composer.html?room=<name>&zone=<id>, that zone's wall the one edited.
   Each zone's photo is straightened through its perspective plane (plane-view.js); the edited wall is lit, the
   others dimmed, and a press on one picks it. Pictures are added from the art folder, as a random photo or as an
   upload, then moved, sized, reshaped, turned, cropped, framed and given a passe-partout, depth and a shadow. Every
   change is kept at once (localStorage, compose.js's format), and the main page, open in another tab, lays it onto
   the wall for its strokes to reveal.

   Pointer: drag a picture to move it; drag a corner to size it (its proportions kept), a side handle to reshape it
   (the opposite side stays put); drag the knob above it to turn it (snaps to straight). Ctrl+click (Cmd) picks several:
   they move together, the dashed box round them sizes them together, and the panel's settings go to all. Double-click a picture to crop
   it: drag moves it in its window, the wheel zooms it. The edited zone's corners (round handles) drag to fit its
   outline to the wall's edges, kept with the zone at once. The wheel zooms the view about the pointer; a drag on
   bare ground (or with the middle button, or Space held) moves it; 0 or a double-click off the walls fits it again. Alt-click copies a wall's settings, Ctrl+Alt-click pastes them.
   Keys: Delete removes the picked picture, arrows nudge it (1 step, Shift 10; compose.js STEPS), Ctrl+Z / Ctrl+Shift+Z
   undo and redo, Esc ends the crop, then lets go of the picture; with none picked, left / right step the rooms (as the
   panel header's stepper does), in their own order. */

import { fineTune } from './shared/fine-tune.js';
import { foldSections } from './shared/fold.js';
import { round4, downloadText, armTwice, createSay } from './helpers.js';
import { ROOMS, listArt, ZONES_KEY, COMPOSITIONS_KEY, loadImage, loadPicture, storePicture, loadMerged, storeRoom, mergedNow, isVideo, mediaSize, uploadedFile, storedFolder, storeFolder, storedNow } from './catalog.js';
import { viewOf, straighten } from './plane-view.js';
import { squareToQuad, apply } from './homography.js';
import { drawComposition, newItem, windowOf, cropRect, loadEdges, zoneMask, STEPS, SHADOW_DIR, frontOffset, pictureCorners, toLocal } from './compose.js';

const params = new URLSearchParams(location.search);
const roomName = params.get('room');
let zoneId = params.get('zone'); // the wall being edited (the URL follows it)

const panel = document.getElementById('panel');
const stage = document.querySelector('.wall-stage');
const canvas = stage.querySelector('.wall');
const ctx = canvas.getContext('2d');
const badge = stage.querySelector('.stage-badge');
const itemGroup = panel.querySelector('.item-group');

const HANDLE = 7; // px: a corner handle's half size, and how near counts as on it
const SIDE = 6; // px: a side handle's short side (its long side twice that)
const KNOB = 26; // px: how far above the picture its turning knob sits
const SNAP_PX = 8; // px: how near a centre line pulls a picture onto it
const VERTEX = 5; // px: a zone corner's radius (it counts as on it a little further out)
const BG_MAX_SIDE = 2400; // the straightened photo shown here: plenty for a screen, quick to make

// Every zone of the room that has a plane is a wall, laid out side by side, left to right as they stand in the photo
// (an unfolded elevation): { zone, id, number, view, comp, photo (the photo straightened), layout, history, mask }.
// One is edited at a time, the active one; the others are dimmed. The names below (comp, view, zone, layout,
// history) are the active wall's, swapped by activate().
let walls = [], active = null;
let compositions = {};
let comp = null; // { items, background? }
let view = null; // viewOf(zone)
let zone = null, zoneNumber = 1;
let zonesAll = {}; // every room's zones, as loaded: the zone's edges are saved back through it
let photo = null, photoCanvas = null;
const images = new Map(); // src -> loaded picture
let selected = null; // the picked item's id (with several picked, the one the panel shows: the last one clicked)
// Ctrl+click (Cmd on a Mac) adds a picture to the pick or takes it out. With two or more picked they move together
// (a drag on any of them, or the arrow keys) and size together (the group box's corners); the panel's settings, delete,
// duplicate apply to all of them.
let group = new Set(); // every picked id, selected among them; empty with one or none picked
const pickedItems = () => (group.size > 1 ? comp.items.filter(it => group.has(it.id)) : [itemOf(selected)].filter(Boolean));
const isGroup = () => group.size > 1;
function pickOnly(id) { selected = id; group = new Set(); }
let dpr = 1, layout = { unit: 1, ox: 0, oy: 0 }; // css px per wall unit, and where the frame's top left sits

const say = createSay(badge); // a warning that passes

// ---- coordinates: css px on the stage <-> wall units ----
const toWall = (x, y) => [view.wall.x0 + (x - layout.ox) / layout.unit, view.wall.y0 + (y - layout.oy) / layout.unit];
const toScreen = (X, Y) => [layout.ox + (X - view.wall.x0) * layout.unit, layout.oy + (Y - view.wall.y0) * layout.unit];
const itemOf = id => comp.items.find(it => it.id === id);

// where a picture's front sits: its frame's depth pushes it off the wall, away from the photographer (compose.js)
const frontOf = it => frontOffset(it, view.foot);

// the picture's four front corners in css px, top left first, clockwise
const cornersOf = it => pictureCorners(it, view.foot).map(([X, Y]) => toScreen(X, Y));
// the middles of its sides: top, right, bottom, left
function sidesOf(it) {
  const p = cornersOf(it);
  return p.map((a, i) => { const b = p[(i + 1) % 4]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; });
}
function knobOf(it) {
  const [p0, p1] = cornersOf(it);
  const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
  return [mx + Math.sin(it.rot) * KNOB, my - Math.cos(it.rot) * KNOB];
}
function inside(it, x, y) {
  const [fx, fy] = frontOf(it);
  const [X, Y] = toWall(x, y);
  const [lx, ly] = toLocal(it.rot, X - it.x - fx, Y - it.y - fy);
  return Math.abs(lx) <= it.w / 2 && Math.abs(ly) <= it.h / 2;
}

// ---- drawing ----
// The walls side by side, one scale for all (a plane's height is the same on screen for every wall), each wall's
// plane top on one line, so they read as the room unfolded, a row per variant. A wall wider than the screen is shrunk
// to fit it; more walls than fit run off to the right. That is the layout at zoom 1; the camera (below) zooms and
// moves it.
const MARGIN = 32, TOP = 48, GAP = 40; // css px: round the row, above it (room for the walls' names), between walls
const ROW_GAP = 36; // css px: between the variants' rows (room for their names)
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  const W = stage.clientWidth, H = stage.clientHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  if (!walls.length) { render(); return; }
  const first = walls.filter(w => w.variant === 0); // a row: every variant's is laid out the same
  const top = Math.min(...first.map(w => w.view.wall.y0)), bottom = Math.max(...first.map(w => w.view.wall.y0 + w.view.wall.h));
  const clear = Math.max(W / 2, W - (panel.offsetWidth || 0)) - MARGIN * 2; // what the panel leaves in sight
  // every row in the height, one under the other
  const rows = variantCount;
  const unit = Math.min((H - TOP - MARGIN - ROW_GAP * (rows - 1)) / ((bottom - top) * rows), ...first.map(w => clear / w.view.wall.w));
  const rowW = first.reduce((sum, w) => sum + w.view.wall.w * unit, 0) + GAP * (first.length - 1);
  const rowH = (bottom - top) * unit;
  const fits = rowW + MARGIN * 2 <= W;
  const y = TOP + (H - TOP - MARGIN - rowH * rows - ROW_GAP * (rows - 1)) / 2;
  for (let v = 0; v < rows; v++) {
    let x = fits ? (W - rowW) / 2 : MARGIN;
    for (const f of first) {
      const w = walls.find(o => o.id === f.id && o.variant === v);
      if (!w) continue;
      w.base = { x, y: y + v * (rowH + ROW_GAP) + (w.view.wall.y0 - top) * unit };
      w.baseUnit = unit;
      x += w.view.wall.w * unit + GAP;
    }
  }
  placeWalls();
}

// ---- the camera: the laid-out walls zoomed (about the pointer) and moved. The wheel zooms (a trackpad's pinch too);
// a drag on bare ground, or with the middle button, or with Space held, moves the view; 0 (or a double-click on bare
// ground) fits it all again. ----
const VIEW_ZOOM_MIN = 0.5, VIEW_ZOOM_MAX = 8;
const cam = { zoom: 1, x: 0, y: 0 };
// each wall where the camera puts it
function placeWalls() {
  for (const w of walls) {
    w.layout.unit = w.baseUnit * cam.zoom;
    w.layout.ox = w.base.x * cam.zoom + cam.x;
    w.layout.oy = w.base.y * cam.zoom + cam.y;
  }
  render();
}
function zoomAt(px, py, zoom) {
  const z = Math.min(VIEW_ZOOM_MAX, Math.max(VIEW_ZOOM_MIN, zoom));
  const k = z / cam.zoom;
  cam.x = px - (px - cam.x) * k;
  cam.y = py - (py - cam.y) * k;
  cam.zoom = z;
  placeWalls();
}
function fitView() { cam.zoom = 1; cam.x = 0; cam.y = 0; placeWalls(); }
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; // lines, from some mice
  zoomAt(e.clientX, e.clientY, cam.zoom * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)));
}, { passive: false });
let spaceHeld = false;
// Space held (the keys below set it): a drag anywhere moves the view
addEventListener('keyup', e => { if (e.code === 'Space') { spaceHeld = false; if (stage.dataset.hover === 'pan') stage.dataset.hover = ''; } });

let queued = false;
function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); if (videoShowing()) render(); });
}
// a video hung on any wall: the walls are drawn again every frame while it plays
const videoShowing = () => walls.some(w => w.comp.items.some(it => isVideo(images.get(it.src))));

// offscreen layers for draw(), a set per wall at its size on screen, cleared
const layers = new Map();
function layerOf(name, w, h) {
  let c = layers.get(name);
  if (!c) { c = document.createElement('canvas'); layers.set(name, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, w, h);
  return g;
}

// A wall's edge mask at its size on screen, in device px, its top left at the wall's: the zone's padding and soft
// edge (shares of the photo's height, as the main page measures them) turned into this view's pixels through the
// plane's height in the photo (in perspective they vary along the wall; this takes the plane's own scale). Kept
// until the size or a value changes.
// Zoomed in, the whole wall would be far too many pixels: the mask is made at most MASK_MAX_SIDE across (it is soft,
// so drawn larger it still reads) and `scale` says how many of its px make a device px of the wall.
const MASK_MAX_SIDE = 2048;
function edgeMaskOf(w) {
  const { unit } = w.layout;
  const fw = w.view.wall.w * unit * dpr, fh = w.view.wall.h * unit * dpr; // the whole wall, in device px
  const scale = Math.min(1, MASK_MAX_SIDE / Math.max(fw, fh));
  const lw = Math.max(1, Math.ceil(fw * scale)), lh = Math.max(1, Math.ceil(fh * scale));
  const toMaskPx = z => z * photo.naturalHeight / w.view.planePx * unit * dpr * scale;
  const pad = toMaskPx(w.zone.pad ?? 0), soft = toMaskPx(w.zone.soft ?? 0);
  const key = [lw, lh, pad, soft].join(':');
  if (w.mask?.key !== key) {
    const path = new Path2D();
    const { x0, y0 } = w.view.wall;
    const k = unit * dpr * scale;
    w.view.zoneWall.forEach(([X, Y], i) => { const x = (X - x0) * k, y = (Y - y0) * k; i ? path.lineTo(x, y) : path.moveTo(x, y); });
    path.closePath();
    w.mask = { key, scale, canvas: zoneMask(lw, lh, path, pad, soft) };
  }
  return w.mask;
}

// One wall: its straightened photo, dimmed where paint can't reach, its pictures cut by its edge mask. The active
// one shows its padding and soft edge in red, as the main page shows them while drawing zones; the others are dimmed
// all over, as the parts out of the zone are. Each is drawn on its own layers, then onto the screen where it sits.
function drawWall(w, isActive) {
  const { unit, ox, oy } = w.layout;
  const v = w.view;
  const ww = v.wall.w * unit, wh = v.wall.h * unit;
  // only the part on screen is drawn (in the wall's own css px, from its top left): zoomed in, the rest is far off
  const sw = canvas.width / dpr, sh = canvas.height / dpr;
  const vx0 = Math.max(0, Math.floor(-ox)), vy0 = Math.max(0, Math.floor(-oy));
  const vx1 = Math.min(ww, Math.ceil(sw - ox)), vy1 = Math.min(wh, Math.ceil(sh - oy));
  const zonePath = new Path2D(); // in the wall's own css px
  v.zoneWall.forEach(([X, Y], i) => { const x = (X - v.wall.x0) * unit, y = (Y - v.wall.y0) * unit; i ? zonePath.lineTo(x, y) : zonePath.moveTo(x, y); });
  zonePath.closePath();
  if (vx1 > vx0 && vy1 > vy0) {
    const lw = Math.ceil((vx1 - vx0) * dpr), lh = Math.ceil((vy1 - vy0) * dpr);
    // the edge mask, that part of it at this size
    const edge = edgeMaskOf(w);
    const m = layerOf(`${w.id}:mask`, lw, lh);
    const ms = dpr * edge.scale;
    m.drawImage(edge.canvas, vx0 * ms, vy0 * ms, (vx1 - vx0) * ms, (vy1 - vy0) * ms, 0, 0, lw, lh);
    const mask = m.canvas;
    // css px of the wall -> device px of the layers
    const toLayer = c => c.setTransform(dpr, 0, 0, dpr, -vx0 * dpr, -vy0 * dpr);

    const g = layerOf(`${w.id}:wall`, lw, lh);
    toLayer(g);
    if (w.photo) g.drawImage(w.photo, 0, 0, ww, wh);
    g.setTransform(1, 0, 0, 1, 0, 0);

    // what paint can't reach, dimmed
    const dim = layerOf(`${w.id}:dim`, lw, lh);
    dim.fillStyle = 'rgba(0, 0, 0, 0.5)';
    dim.fillRect(0, 0, lw, lh);
    dim.globalCompositeOperation = 'destination-out';
    dim.drawImage(mask, 0, 0);
    g.drawImage(dim.canvas, 0, 0);

    // the pictures, faded as the wall's edges fade them
    const pic = layerOf(`${w.id}:pictures`, lw, lh);
    toLayer(pic);
    drawComposition(pic, w.comp, { unit, x0: v.wall.x0, y0: v.wall.y0, foot: v.foot, zone: v.zoneWall }, images);
    pic.setTransform(1, 0, 0, 1, 0, 0);
    // faint where paint can't reach (out of the zone, or under its padding): there, but not on the painted wall
    g.globalAlpha = 0.3;
    g.drawImage(pic.canvas, 0, 0);
    g.globalAlpha = 1;
    pic.globalCompositeOperation = 'destination-in';
    pic.drawImage(mask, 0, 0);
    g.drawImage(pic.canvas, 0, 0);

    if (isActive) {
      // its padding and soft edge in red: the zone filled red, less its own mask, so red = 1 - how much picture shows
      const red = layerOf(`${w.id}:red`, lw, lh);
      toLayer(red);
      red.fillStyle = '#ff2a1a';
      red.fill(zonePath);
      red.setTransform(1, 0, 0, 1, 0, 0);
      red.globalCompositeOperation = 'destination-out';
      red.drawImage(mask, 0, 0);
      g.globalAlpha = 0.8;
      g.drawImage(red.canvas, 0, 0);
      g.globalAlpha = 1;
    } else {
      g.fillStyle = 'rgba(0, 0, 0, 0.5)';
      g.fillRect(0, 0, lw, lh);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(g.canvas, Math.round((ox + vx0) * dpr), Math.round((oy + vy0) * dpr));
  }

  // its outline, dashed, and its name above it
  ctx.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = isActive ? 'rgba(255, 42, 26, 0.9)' : 'rgba(255, 255, 255, 0.25)';
  ctx.stroke(zonePath);
  ctx.setLineDash([]);
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.45)';
  ctx.fillText(variantCount > 1 ? `ZONE ${w.number} · VARIANT ${w.variant + 1}` : `ZONE ${w.number}`, 0, -10);
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!view) return;
  for (const w of walls) if (w !== active) drawWall(w, false);
  drawWall(active, true);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // the edited zone's corners: round handles, dragged to fit the outline to the wall's edges
  if (vertexEditable()) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ff2a1a';
    ctx.fillStyle = '#ffffff';
    view.zoneWall.forEach(([X, Y], i) => {
      const [x, y] = toScreen(X, Y);
      ctx.beginPath();
      ctx.arc(x, y, VERTEX, 0, Math.PI * 2);
      ctx.fillStyle = drag?.kind === 'vertex' && drag.vertex === i ? '#ff2a1a' : '#ffffff';
      ctx.fill();
      ctx.stroke();
    });
  }

  // the picked picture: its outline, corner handles and turning knob, its side handles (they reshape it); being
  // cropped, the whole picture faint round its window, so what the window leaves out shows
  const it = itemOf(selected);
  if (it && cropping === it.id) {
    const g = cropGeometry(it);
    if (g) {
      const { unit } = layout;
      const [fx, fy] = frontOf(it);
      const [cx, cy] = toScreen(it.x + fx, it.y + fy);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(it.rot);
      const k = g.k * unit; // screen px per image px
      const x0 = -g.ww * unit / 2 - g.sx * k, y0 = -g.wh * unit / 2 - g.sy * k;
      ctx.globalAlpha = 0.35;
      ctx.drawImage(g.img, x0, y0, g.iw * k, g.ih * k);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#1a6eff';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x0, y0, g.iw * k, g.ih * k);
      ctx.setLineDash([]);
      ctx.restore();
    }
  }
  if (it && !isGroup()) {
    const p = cornersOf(it);
    ctx.strokeStyle = '#1a6eff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    const k = knobOf(it);
    const mx = (p[0][0] + p[1][0]) / 2, my = (p[0][1] + p[1][1]) / 2;
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(...k); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (const [x, y] of p) { ctx.fillRect(x - HANDLE, y - HANDLE, HANDLE * 2, HANDLE * 2); ctx.strokeRect(x - HANDLE, y - HANDLE, HANDLE * 2, HANDLE * 2); }
    // the side handles: smaller, a bar along the side, turned with it
    for (const [i, [x, y]] of sidesOf(it).entries()) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(it.rot);
      const [bw, bh] = i % 2 === 0 ? [SIDE * 2, SIDE] : [SIDE, SIDE * 2]; // top and bottom lie flat, the sides stand
      ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(k[0], k[1], HANDLE, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  // several picked: each one's outline, and the box round them all, dashed, its corners sizing them together
  if (isGroup()) {
    ctx.strokeStyle = '#1a6eff';
    ctx.lineWidth = 1.5;
    for (const o of pickedItems()) {
      const p = cornersOf(o);
      ctx.beginPath();
      p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
    }
    const b = groupBox();
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5;
    ctx.fillStyle = '#ffffff';
    for (const [x, y] of groupCorners(b)) { ctx.fillRect(x - HANDLE, y - HANDLE, HANDLE * 2, HANDLE * 2); ctx.strokeRect(x - HANDLE, y - HANDLE, HANDLE * 2, HANDLE * 2); }
  }
}
// the box round every picked picture on screen (css px), and its corners: top left first, clockwise
function groupBox() {
  const pts = pickedItems().flatMap(cornersOf);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
const groupCorners = b => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];

// ---- keeping it: every change at once, so the main page follows; undo / redo by snapshots ----
// Every wall's composition is written each time (one that never held anything is left out), so a wall left behind
// by picking another before its timer ran is still kept.
// A zone's variants are kept in its own composition: the first is the composition itself, the rest in its variants
// list (compose.js), so a save from before variants is variant 1.
let storeTimer = 0;
function store() {
  if (active) active.comp = comp;
  clearTimeout(storeTimer);
  storeTimer = setTimeout(writeCompositions, 150);
}
function writeCompositions() {
  {
    const room = (compositions[roomName] ||= {});
    for (const id of new Set(walls.map(w => w.id))) {
      const rows = walls.filter(w => w.id === id).sort((a, b) => a.variant - b.variant).map(w => w.comp);
      const used = rows.some(c => c.items.length || c.background);
      // never held anything (an initial state picked, or a variant taken out of the pool, counts)
      if (!used && !room[id] && initialVariant < 0 && !outOfPool.size) continue;
      const { variants, ...first } = rows[0];
      room[id] = rows.length > 1 ? { ...first, variants: rows.slice(1).map(({ variants: _, initial: __, skip: ___, ...c }) => c) } : first;
      delete room[id].initial;
      delete room[id].skip;
      if (initialVariant >= 0 && initialVariant < rows.length) room[id].initial = initialVariant;
      const skip = [...outOfPool].filter(v => v < rows.length).sort((a, b) => a - b);
      if (skip.length) room[id].skip = skip;
    }
    if (!storeRoom(COMPOSITIONS_KEY, roomName, compositions[roomName])) say('This browser would not keep the wall'); // this room only
  }
}

// ---- variants: the room's walls again, a row each, the same zones (shape, padding, soft edge) with other pictures and
// backgrounds. The main page shows one of them at a time. ----
let variantCount = 1;
// The initial state (the checked row, always the first, or none: -1): the variant the main page shows when the room opens, never turned
// back to while painting. Kept with every zone of the room (initial: its row number, from 0).
let initialVariant = -1;
// The variants left out of the cycle (their row numbers, from 0): the main page never picks them, at the start
// or while painting. Every variant is in it unless taken out. Kept with every zone of the room (skip).
let outOfPool = new Set();
// variant v of a zone's stored composition (0: the composition itself), or nothing
function variantOf(stored, v) {
  if (!stored) return null;
  if (v === 0) { const { variants, initial, skip, ...first } = stored; return first; }
  return stored.variants?.[v - 1] ?? null;
}
function newWall(z, number, variant, comp) {
  return { zone: z, id: z.id, number, variant, comp, layout: { unit: 1, ox: 0, oy: 0 }, history: { past: [], future: [] } };
}

// the panel's list: a row per variant, the edited one picked
const variantList = panel.querySelector('.variant-list');
const variantArm = armTwice(() => showVariants()); // a variant's trashcan deletes on the second click
function showVariants() {
  variantList.replaceChildren();
  for (let v = 0; v < variantCount; v++) {
    const row = document.createElement('div');
    row.className = 'zone-row' + (active?.variant === v ? ' is-selected' : '') + (variantArm.armed === v ? ' is-armed' : '');
    row.setAttribute('role', 'listitem');
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'row-load';
    load.textContent = variantArm.armed === v ? 'click again to delete' : `variant ${v + 1}`;
    load.title = initialVariant === 0 && v === 0 ? `Edit variant ${v + 1}'s walls` : `Edit variant ${v + 1}'s walls; drag up or down to reorder (the main page runs them in this order)`;
    load.addEventListener('click', () => pickVariant(v));
    load.addEventListener('pointerdown', e => startVariantDrag(e, v));
    const dup = document.createElement('button');
    dup.type = 'button';
    dup.className = 'iconbtn row-tool';
    dup.dataset.mark = 'copy';
    dup.title = `Duplicate variant ${v + 1}: a new row with the same pictures and backgrounds, to change`;
    dup.setAttribute('aria-label', `Duplicate variant ${v + 1}`);
    dup.addEventListener('click', () => addVariant(v));
    // the checkmark: this row as the initial state, moved to the top of the list (a second click takes it off)
    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'iconbtn row-tool start-mark';
    check.dataset.mark = 'check';
    const on = initialVariant === v;
    check.setAttribute('aria-pressed', String(on));
    check.title = on ? 'The initial state: shown when the room opens, never again while painting. Click to take it off'
      : `Make variant ${v + 1} the initial state (it moves to the top): shown when the room opens, never again while painting`;
    check.setAttribute('aria-label', `Variant ${v + 1} as the initial state`);
    check.addEventListener('click', () => {
      if (on) { initialVariant = -1; showVariants(); store(); say('No initial state: each wall starts with its first variant'); return; }
      moveVariantFirst(v);
      initialVariant = 0;
      showVariants();
      store();
      say(v ? `Variant ${v + 1} is the initial state, now variant 1` : 'Variant 1 is the initial state');
    });
    // the pool box: this row in the cycle (a dice in it) or left out (empty). The initial state has none: it is
    // only ever shown first.
    const pool = document.createElement('button');
    pool.type = 'button';
    pool.className = 'iconbtn row-tool pool-mark';
    pool.dataset.mark = 'randomize';
    const inPool = !outOfPool.has(v);
    pool.setAttribute('aria-pressed', String(inPool));
    pool.hidden = on;
    pool.title = inPool ? `Variant ${v + 1} is in the cycle: painting turns the walls to it in turn. Click to leave it out`
      : `Variant ${v + 1} is left out of the cycle: never shown. Click to put it back`;
    pool.setAttribute('aria-label', `Variant ${v + 1} in the cycle`);
    pool.addEventListener('click', () => {
      if (inPool) outOfPool.add(v); else outOfPool.delete(v);
      showVariants();
      store();
      say(inPool ? `Variant ${v + 1} left out of the cycle` : `Variant ${v + 1} back in the cycle`);
    });
    row.append(load, pool, check, dup);
    if (variantCount > 1) {
      const trash = document.createElement('button');
      trash.type = 'button';
      trash.className = 'iconbtn row-action';
      trash.dataset.mark = 'trash';
      trash.title = `Delete variant ${v + 1}, every picture on its walls: click twice`;
      trash.setAttribute('aria-label', `Delete variant ${v + 1}`);
      trash.addEventListener('click', () => variantArm.press(v, () => removeVariant(v)));
      row.append(trash);
    }
    variantList.append(row);
  }
}
// edit a variant: the same zone in its row
function pickVariant(v) {
  activate(walls.find(w => w.id === active?.id && w.variant === v) ?? walls.find(w => w.variant === v));
}
// another row at the bottom: empty, or a copy of variant `from`
function addVariant(from = -1) {
  if (!walls.length) return;
  if (active) { commit(); active.comp = comp; }
  const v = variantCount++;
  for (const f of walls.filter(w => w.variant === 0)) {
    const source = from >= 0 ? walls.find(w => w.id === f.id && w.variant === from)?.comp : null;
    const w = newWall(f.zone, f.number, v, source ? structuredClone(source) : { items: [] });
    Object.assign(w, { view: f.view, photo: f.photo });
    walls.push(w);
  }
  resize();
  pickVariant(v);
  store();
  say(from >= 0 ? `Variant ${from + 1} copied as variant ${v + 1}` : `Variant ${v + 1} added: an empty row of the walls`);
}
// a row moved to the top: it becomes variant 1, the ones above it move down a number
const moveVariantFirst = v => moveVariant(v, 0);
// A row moved from place `from` to place `to`: the ones between shift a number, the walls' rows on the stage follow
// (they are laid out by number), and so do the initial state and the pool boxes. The main page runs them in this order.
function moveVariant(from, to) {
  if (from === to || from < 0 || to < 0 || from >= variantCount || to >= variantCount) return;
  if (active) { clearTimeout(restTimer); commit(); active.comp = comp; active.history = history; }
  const was = active;
  const move = n => (n === from ? to : from < to && n > from && n <= to ? n - 1 : from > to && n >= to && n < from ? n + 1 : n);
  for (const w of walls) w.variant = move(w.variant);
  outOfPool = new Set([...outOfPool].map(move));
  if (initialVariant >= 0) initialVariant = move(initialVariant);
  active = null; // activated afresh below: its number (and the URL's) changed
  resize();
  activate(was ?? walls[0], false);
}

// Rows dragged up or down by their names (a press that moves a few px; a plain click still edits the row). The
// initial state stays on top: it doesn't move, and nothing goes above it.
let variantDrag = null;
function startVariantDrag(e, v) {
  if (e.button !== 0 || variantCount < 2 || (initialVariant === 0 && v === 0)) return;
  variantDrag = { v, y: e.clientY, moved: false, to: v, id: e.pointerId };
}
addEventListener('pointermove', e => {
  const d = variantDrag;
  if (!d || e.pointerId !== d.id) return;
  if (!d.moved && Math.abs(e.clientY - d.y) < 5) return;
  d.moved = true;
  variantList.classList.add('is-sorting');
  const rows = [...variantList.children];
  // the place under the pointer: past a row's middle, after it
  let to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
  if (to < 0) to = rows.length - 1;
  else if (to > d.v) to--; // counted without the dragged row itself
  if (initialVariant === 0) to = Math.max(1, to);
  d.to = to;
  rows.forEach((r, i) => r.classList.toggle('is-dragged', i === d.v));
  rows.forEach(r => r.classList.remove('is-drop-above', 'is-drop-below'));
  if (to !== d.v) rows[to].classList.add(to < d.v ? 'is-drop-above' : 'is-drop-below');
});
addEventListener('pointerup', e => {
  const d = variantDrag;
  if (!d || e.pointerId !== d.id) return;
  variantDrag = null;
  variantList.classList.remove('is-sorting');
  if (!d.moved) return;
  // the click that ends the drag doesn't edit the row
  const swallow = ev => ev.stopPropagation();
  addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0); // no click came (let go elsewhere)
  if (d.to === d.v) { showVariants(); return; }
  moveVariant(d.v, d.to);
  showVariants();
  store();
  say(`Variant ${d.v + 1} moved to ${d.to + 1}`);
});
// a row taken away; the ones under it move up a number (one is always left)
function removeVariant(v) {
  if (variantCount < 2) return;
  if (active) { clearTimeout(restTimer); commit(); active.comp = comp; active.history = history; }
  const zoneOf = active?.id;
  walls = walls.filter(w => w.variant !== v);
  for (const w of walls) if (w.variant > v) w.variant--;
  variantCount--;
  if (initialVariant === v) initialVariant = -1; else if (initialVariant > v) initialVariant--;
  outOfPool = new Set([...outOfPool].filter(n => n !== v).map(n => (n > v ? n - 1 : n)));
  active = null; // kept above; activated afresh below, its number (and the URL's) may have changed
  resize();
  activate(walls.find(w => w.id === zoneOf && w.variant === Math.min(v, variantCount - 1)) ?? walls[0], false);
  showVariants();
  store();
  say(`Variant ${v + 1} deleted`);
}
document.getElementById('addVariant').addEventListener('click', () => addVariant());

let history = { past: [], future: [] }; // the active wall's undo steps: each wall keeps its own
let pending = null;
const snapshot = () => JSON.stringify(comp);
function begin() { if (pending === null) pending = snapshot(); }
function commit() {
  if (pending !== null && pending !== snapshot()) {
    history.past.push(pending);
    if (history.past.length > 100) history.past.shift();
    history.future = [];
  }
  pending = null;
  store();
}
function restore(state) {
  comp = JSON.parse(state);
  group = new Set([...group].filter(id => itemOf(id)));
  if (!itemOf(selected)) selected = group.size ? [...group].pop() : null;
  if (group.size < 2) group = new Set();
  showItem();
  showBackground();
  render();
  store();
}
function undo() { if (history.past.length) { history.future.push(snapshot()); restore(history.past.pop()); } }
function redo() { if (history.future.length) { history.past.push(snapshot()); restore(history.future.pop()); } }

// ---- adding pictures ----
let added = 0;
async function addPicture(src) {
  let img;
  try { img = await loadPicture(src); } catch { say('That picture would not load'); return; }
  images.set(src, img);
  const [mw, mh] = mediaSize(img);
  const aspect = mw / mh;
  // in the middle of the zone (its outline's box), each next one a little lower right
  const xs = view.zoneWall.map(p => p[0]), ys = view.zoneWall.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const step = (added++ % 6) * 0.04;
  begin();
  const it = newItem(src, aspect, cx + step, cy + step, 0.22);
  comp.items.push(it);
  pickOnly(it.id);
  commit();
  showItem();
  render();
}

// a tile for every picture in the art folder, as read when the page loads (catalog.js listArt)
async function buildPicker() {
  const picker = panel.querySelector('.picture-picker');
  const firstAction = picker.querySelector('.action-tile'); // the pictures come before the random and upload tiles
  for (const a of await listArt()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'image-tile';
    b.title = `Hang ${a.name}`;
    b.setAttribute('aria-label', `Hang ${a.name}`);
    b.style.backgroundImage = `url("${a.src}")`;
    b.addEventListener('click', () => addPicture(a.src));
    picker.insertBefore(b, firstAction);
  }
}

// a random photo: the tile dims while it is on its way (the design system's random tile)
const randomTile = document.getElementById('addRandom');
randomTile.addEventListener('click', async () => {
  if (randomTile.classList.contains('is-loading')) return;
  const seed = Math.random().toString(36).slice(2, 10);
  const [w, h] = [[1600, 1200], [1200, 1600], [1400, 1400], [1600, 1000]][Math.floor(Math.random() * 4)];
  randomTile.classList.add('is-loading');
  try { await addPicture(`https://picsum.photos/seed/${seed}/${w}/${h}`); } finally { randomTile.classList.remove('is-loading'); }
});

async function addFiles(files) {
  for (const file of files) {
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) continue;
    try { await addPicture(await storePicture(file)); } catch { say('This browser would not keep that picture'); }
  }
}
document.getElementById('upload').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('is-dropping'); });
stage.addEventListener('dragleave', () => stage.classList.remove('is-dropping'));
stage.addEventListener('drop', e => { e.preventDefault(); stage.classList.remove('is-dropping'); addFiles([...e.dataTransfer.files]); });

// ---- the picked picture's controls ----
const control = key => panel.querySelector(`[data-key="${key}"]`);
function setOutput(input, value) {
  const out = input.closest('.row')?.querySelector('output');
  if (out) out.textContent = value;
}
// a picture control's value as its row shows it
const shown = (key, v) => key === 'shadow' || key === 'zoom' ? Number(v).toFixed(2) : String(v);
function showItem() {
  const it = itemOf(selected);
  itemGroup.classList.toggle('has-item', !!it);
  if (!it) return;
  const st = STEPS; // the panel's steps per wall unit
  const n = comp.items.indexOf(it) + 1;
  // several picked: the panel shows the last one clicked, and a change there goes to all of them
  panel.querySelector('.item-title').textContent = isGroup() ? `${group.size} pictures picked` : `Picture ${n} of ${comp.items.length}`;
  const values = {
    frame: Math.round(it.frame.w * st * 2) / 2, mat: Math.round(it.mat.w * st * 2) / 2,
    shadow: it.shadow,
  };
  for (const [key, v] of Object.entries(values)) {
    const input = control(key);
    input.value = v;
    setOutput(input, shown(key, v));
  }
  control('shadow-dir').value = Math.round(it.shadowDir ?? SHADOW_DIR); // no row of its own: the dial shows it
  control('frame-color').value = it.frame.color;
  control('mat-color').value = it.mat.color;
  control('visible').checked = !!it.visible;
  control('multiply').checked = it.blend !== 'normal';
  const zoomInput = control('zoom');
  zoomInput.value = it.crop?.zoom ?? 1;
  setOutput(zoomInput, Number(zoomInput.value).toFixed(2));
  const img = images.get(it.src);
  picThumb.style.backgroundImage = img ? `url("${thumbOf(img)}")` : '';
  showMount(it);
}

// ---- the picked picture itself: replaced by a file of your own (its thumb) or a random photo (the dice), keeping
// its window's size on the wall; the new picture covers it, from the middle ----
const picThumb = panel.querySelector('.pic-thumb');
// a picture's address for its thumb; a video's: its frame now, as a small image
function thumbOf(img) {
  if (!isVideo(img)) return img.src;
  const [w, h] = mediaSize(img);
  if (!w || !h) return '';
  const c = document.createElement('canvas');
  c.width = 120; c.height = Math.max(1, Math.round((120 * h) / w));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}
const picRandom = document.getElementById('picRandom');
async function replacePicture(src) {
  const it = itemOf(selected);
  if (!it) return;
  const id = it.id;
  let img;
  try { img = await loadPicture(src); } catch { say('That picture would not load'); return; }
  const now = itemOf(id); // still there, after the wait
  if (!now) return;
  images.set(src, img);
  begin();
  now.src = src;
  delete now.crop;
  commit();
  showItem();
  render();
}
document.getElementById('picReplace').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file?.type.startsWith('image/') && !file?.type.startsWith('video/')) return;
  try { await replacePicture(await storePicture(file)); } catch { say('This browser would not keep that picture'); }
});
picRandom.addEventListener('click', async () => {
  const it = itemOf(selected);
  if (!it || picRandom.classList.contains('is-loading')) return;
  // a photo of about the window's proportions, so little of it is cropped away
  const { hw, hh } = windowOf(it);
  const w = 1600, h = Math.round(Math.min(3200, Math.max(400, (w * hh) / hw)));
  picRandom.classList.add('is-loading');
  try { await replacePicture(`https://picsum.photos/seed/${Math.random().toString(36).slice(2, 10)}/${w}/${h}`); } finally { picRandom.classList.remove('is-loading'); }
});

// ---- the picture's crop: how it sits in its window (compose.js cropRect). Double-click a picture to move it in its
// window (drag) and zoom it (the wheel, or zoom in the panel); Esc, a double-click or a press elsewhere ends it. ----
let cropping = null; // the id of the picture being cropped
const ZOOM_MAX = 4;
function cropGeometry(it) {
  const img = images.get(it.src);
  if (!img) return null;
  const [iw, ih] = mediaSize(img);
  if (!iw || !ih) return null;
  const { hw, hh } = windowOf(it);
  return { img, iw, ih, ww: hw * 2, wh: hh * 2, ...cropRect(it, iw, ih, hw * 2, hh * 2) };
}
// a crop position (-1 to 1) for where the shown part starts, in the room the picture has to move
const cropAt = (start, total, shown) => (total - shown > 1e-6 ? Math.max(-1, Math.min(1, start / ((total - shown) / 2) - 1)) : 0);
function setZoom(it, zoom) {
  it.crop = { ...(it.crop || {}), zoom: Math.max(1, Math.min(ZOOM_MAX, zoom)) };
}

// the mount: passe-partout, paper (its margin then labelled so, and its torn edge offered) or plain (straight on the
// wall: no frame, mat or shadow to set)
function showMount(it) {
  const paper = it.mount === 'paper';
  itemGroup.classList.toggle('is-paper', paper);
  itemGroup.classList.toggle('is-plain', it.mount === 'plain');
  control('mount').value = it.mount || 'mat';
  for (const r of panel.querySelectorAll('[data-key="edge"]')) r.checked = Number(r.value) === (it.edge || 1);
  panel.querySelector('.mat-label').textContent = paper ? 'paper margin' : 'passe-partout';
  control('mat').title = paper ? 'The white paper round the picture' : 'The mat round the picture; 0 for none';
  control('mat-color').title = paper ? "The paper's colour" : "The mat's colour";
}

// a control changed: the picture follows at once; one undo step once it rests
let restTimer = 0;
function applyControl(input) {
  // every picked picture, the one the panel shows last (so the rows end up showing it)
  const items = pickedItems().sort((a, b) => (a.id === selected) - (b.id === selected));
  if (!items.length) return;
  begin();
  for (const it of items) applyTo(it, input);
  if (input.type === 'range' && !input.hidden) setOutput(input, shown(input.dataset.key, parseFloat(input.value)));
  render();
  clearTimeout(restTimer);
  restTimer = setTimeout(commit, 500);
}
function applyTo(it, input) {
  const st = STEPS; // the panel's steps per wall unit
  const v = parseFloat(input.value);
  const border = () => it.frame.w + it.mat.w;
  // the frame or mat set to a width, the picture's window keeping its size (the whole grows outwards)
  const setBorder = (part, width) => {
    const { hw, hh } = windowOf(it);
    it[part].w = width;
    it.w = hw * 2 + border() * 2;
    it.h = hh * 2 + border() * 2;
  };
  switch (input.dataset.key) {
    case 'frame': case 'mat': setBorder(input.dataset.key, v / st); break;
    case 'shadow': it.shadow = v; break;
    case 'shadow-dir': it.shadowDir = v % 360; break;
    case 'frame-color': it.frame.color = input.value; break;
    case 'mat-color': it.mat.color = input.value; break;
    case 'mount': {
      // Paper hangs unframed: its frame goes (its width kept aside, frameW), white unless a colour was chosen, with a
      // torn edge (one of the four, at random the first time). Back to a passe-partout: the frame comes back, and the
      // paper's white goes back to the mat's cream.
      // Plain, straight on the wall: the frame and mat go (their widths kept aside, frameW / matW), the picture's
      // window keeping its size; leaving plain brings the mat back first.
      if (it.mount === 'plain') { setBorder('mat', it.matW ?? 0); delete it.matW; delete it.mount; }
      if (input.value === 'plain') {
        if (it.mat.w > 0) it.matW = it.mat.w;
        if (it.frame.w > 0) it.frameW = it.frame.w;
        setBorder('mat', 0);
        setBorder('frame', 0);
        it.mount = 'plain';
      } else if (input.value === 'paper') {
        it.mount = 'paper';
        if (it.frame.w > 0) it.frameW = it.frame.w;
        setBorder('frame', 0);
        if (it.mat.color.toLowerCase() === '#f4f1ea') it.mat.color = '#ffffff';
        it.edge ||= 1 + Math.floor(Math.random() * 4);
      } else {
        delete it.mount;
        setBorder('frame', it.frameW ?? windowOf(it).hh * 2 * 0.04);
        delete it.frameW;
        if (it.mat.color.toLowerCase() === '#ffffff') it.mat.color = '#f4f1ea';
      }
      for (const part of ['frame', 'mat']) {
        control(part).value = Math.round(it[part].w * st * 2) / 2;
        setOutput(control(part), control(part).value);
      }
      control('mat-color').value = it.mat.color;
      showMount(it);
      break;
    }
    case 'edge': it.edge = Number(input.value); break;
    case 'visible': if (input.checked) it.visible = true; else delete it.visible; break;
    case 'multiply': if (input.checked) delete it.blend; else it.blend = 'normal'; break;
    case 'zoom': setZoom(it, v); break;
  }
}
for (const input of panel.querySelectorAll('.item-controls [data-key]')) {
  input.addEventListener('input', () => applyControl(input));
  input.addEventListener('change', () => { clearTimeout(restTimer); commit(); });
}

function removeSelected() {
  const gone = new Set(pickedItems().map(it => it.id));
  if (!gone.size) return;
  begin();
  comp.items = comp.items.filter(it => !gone.has(it.id));
  pickOnly(null);
  commit();
  showItem();
  render();
}
document.getElementById('itemDelete').addEventListener('click', removeSelected);
function restack(dir) {
  const i = comp.items.findIndex(it => it.id === selected);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= comp.items.length) return;
  begin();
  [comp.items[i], comp.items[j]] = [comp.items[j], comp.items[i]];
  commit();
  showItem();
  render();
}
document.getElementById('itemBack').addEventListener('click', () => restack(-1));
document.getElementById('itemFront').addEventListener('click', () => restack(1));
document.getElementById('itemCopy').addEventListener('click', () => {
  const items = pickedItems();
  if (!items.length) return;
  begin();
  // several: copied together, the copies beside the group (to the right of it all), and picked in its place
  const shift = isGroup() ? Math.max(...items.map(o => o.x + o.w / 2)) - Math.min(...items.map(o => o.x - o.w / 2)) + items[0].w * 0.1 : items[0].w * 1.1;
  const copies = items.map(it => ({ ...structuredClone(it), id: Math.random().toString(36).slice(2, 10), x: it.x + shift }));
  comp.items.push(...copies);
  const primary = copies[items.findIndex(it => it.id === selected)] ?? copies[copies.length - 1];
  pickOnly(primary.id);
  if (copies.length > 1) group = new Set(copies.map(c => c.id));
  commit();
  showItem();
  render();
});

// ---- the wall's own controls ----

// The zone's edges: padding and soft edge, the same values as the main page's zone settings (saved with the zone, so
// the main page follows at once through the storage event). The preview's mask follows them as they move.
const zoneInputs = [
  { input: document.getElementById('zonePad'), key: 'pad', fallback: 0 },
  { input: document.getElementById('zoneSoft'), key: 'soft', fallback: 0.04 },
  // the wall's width correction: the wall is laid out anew (shapeWall), at most once a frame while it moves
  { input: document.getElementById('zoneStretch'), key: 'stretch', fallback: 1, digits: 2, reshape: true },
];
function showZoneEdges() {
  for (const { input, key, fallback, digits = 3 } of zoneInputs) {
    input.value = zone?.[key] ?? fallback;
    setOutput(input, Number(input.value).toFixed(digits));
  }
}
let zoneStoreTimer = 0;
function storeZones() {
  clearTimeout(zoneStoreTimer);
  zoneStoreTimer = setTimeout(writeZones, 300);
}
function writeZones() {
  if (!storeRoom(ZONES_KEY, roomName, zonesAll[roomName])) say('This browser would not keep the zone'); // this room only: the main page may have saved another
}

// ---- the rooms: the previous / next one in their own order (01, 02, ...), round the list, as on the main page: the
// panel header's stepper, or the left / right arrows with no picture picked. What is waiting to be kept is
// kept first. The room opens on its first wall. ----
function stepRoom(dir) {
  clearTimeout(restTimer);
  if (comp) commit();
  clearTimeout(storeTimer);
  if (walls.length) writeCompositions();
  if (zoneStoreTimer) { clearTimeout(zoneStoreTimer); writeZones(); }
  const n = ROOMS.length, at = Math.max(0, ROOMS.findIndex(r => r.name === roomName));
  const url = new URL(location.href);
  url.searchParams.set('room', ROOMS[(at + dir + n) % n].name);
  url.searchParams.delete('zone');
  url.searchParams.delete('variant');
  location.href = url;
}
document.getElementById('roomPrev').addEventListener('click', () => stepRoom(-1));
document.getElementById('roomNext').addEventListener('click', () => stepRoom(1));
document.querySelector('.room-stepper .room-number').textContent = roomName ?? '';
let reshapeFrame = 0;
for (const { input, key, digits = 3, reshape } of zoneInputs) {
  input.addEventListener('input', () => {
    if (!zone) return;
    zone[key] = parseFloat(input.value);
    if (key === 'stretch' && zone.stretch === 1) delete zone.stretch;
    setOutput(input, Number(input.value).toFixed(digits));
    if (reshape) {
      cancelAnimationFrame(reshapeFrame);
      reshapeFrame = requestAnimationFrame(() => { if (!active) return; shapeWall(active); view = active.view; resize(); });
    } else render();
    storeZones();
  });
}

// the Wall title's trashcan: every picture off, flashing inverted as it is done (as the main page's Brush trashcan)
const clearWallButton = document.getElementById('clearWall');
let clearWallTimer = 0;
clearWallButton.addEventListener('click', () => {
  if (!comp.items.length) return;
  begin();
  comp.items = [];
  pickOnly(null);
  commit();
  showItem();
  render();
  say('Wall cleared: Ctrl+Z brings it back');
  clearWallButton.classList.add('is-reset');
  clearTimeout(clearWallTimer);
  clearWallTimer = setTimeout(() => clearWallButton.classList.remove('is-reset'), 900);
});

// ---- the wall's background, covering the zone behind the pictures: a solid colour, or a photo of your own (kept in
// this browser). Either replaces the other; the opacity carries over. ----
const bgPick = document.getElementById('bgPick');
const bgThumb = bgPick.querySelector('.bg-thumb');
const bgRemove = document.getElementById('bgRemove');
const bgColor = document.getElementById('bgColor');
function showBackground() {
  const back = comp?.background;
  const img = back?.src && images.get(back.src);
  bgThumb.classList.toggle('has-image', !!(img || back?.color));
  bgThumb.style.backgroundImage = img ? `url("${img.src}")` : '';
  bgThumb.style.backgroundColor = !img && back?.color ? back.color : '';
  const now = img ? 'Now a photo' : back?.color ? `Now ${back.color}` : 'None yet: the wall as photographed';
  bgPick.title = `${now}. Choose a photo to cover this wall, behind its pictures: from art/wall-textures`;
  bgColor.value = back?.color ?? bgColor.defaultValue; // this wall's colour, or the default one: not the last wall's
  bgRemove.hidden = !back;
  for (const { input, key, photoOnly, check, def = 1, digits = 2 } of bgOptions) {
    input.closest('.row').hidden = !back || (photoOnly && !back.src);
    if (!back) continue;
    if (check) { input.checked = !!back[key]; continue; }
    input.value = back[key] ?? def;
    setOutput(input, Number(input.value).toFixed(digits));
  }
}
// its options, shown while it has one: scale and rotation, for a photo (1 covers the wall, smaller repeats it as
// tiles, larger zooms in; turned round the wall's middle, in degrees), and opacity (1 solid, lower lets the wall show through). Live; one undo step once a slider rests.
const bgOptions = [
  { input: document.getElementById('bgScale'), key: 'scale', photoOnly: true },
  { input: document.getElementById('bgRot'), key: 'rot', photoOnly: true, def: 0, digits: 0 },
  { input: document.getElementById('bgMirror'), key: 'mirror', photoOnly: true, check: true },
  // darker (below 0, towards black) or lighter (above 0, towards white), as far as the share says
  { input: document.getElementById('bgTone'), key: 'tone', photoOnly: true, def: 0 },
  { input: document.getElementById('bgOpacity'), key: 'opacity' },
];
// the colour: live while picked, one undo step once it rests; it replaces a photo
bgColor.addEventListener('input', () => {
  begin();
  comp.background = { color: bgColor.value, ...(comp.background?.opacity != null ? { opacity: comp.background.opacity } : {}) };
  showBackground();
  render();
  clearTimeout(restTimer);
  restTimer = setTimeout(commit, 500);
});
bgColor.addEventListener('change', () => { clearTimeout(restTimer); commit(); });
for (const { input, key, check, digits = 2 } of bgOptions) {
  if (check) {
    // a checkbox: one undo step a click; off, it leaves the record
    input.addEventListener('change', () => {
      if (!comp?.background) return;
      begin();
      if (input.checked) comp.background[key] = true; else delete comp.background[key];
      commit();
      render();
    });
    continue;
  }
  input.addEventListener('input', () => {
    if (!comp?.background) return;
    begin();
    comp.background[key] = parseFloat(input.value);
    setOutput(input, Number(input.value).toFixed(digits));
    render();
    clearTimeout(restTimer);
    restTimer = setTimeout(commit, 500);
  });
  input.addEventListener('change', () => { clearTimeout(restTimer); commit(); });
}
// path: where the photo is served from, when it was picked inside the art folder (art/wall-textures/...): it is
// referred to by that, as the shipped pictures are. Any other is kept in this browser (IndexedDB), as an upload.
async function setBackground(file, path = null) {
  if (!file?.type.startsWith('image/')) return;
  let src = null;
  if (path) { try { images.set(path, await loadPicture(path)); src = path; } catch {} }
  if (!src) {
    try { src = await storePicture(file); } catch { say('This browser would not keep that photo'); return; }
    try { images.set(src, await loadPicture(src)); } catch { say('That photo would not load'); return; }
  }
  begin();
  comp.background = { src, ...(comp.background?.opacity != null ? { opacity: comp.background.opacity } : {}) }; // replaces a colour
  commit();
  showBackground();
  render();
}
// Browsing starts in art/wall-textures. A page can only start a file picker in a folder it holds a handle to: the art
// folder's, kept once it was picked (when a copy saved its photos there, artFolder). Without it the picker opens
// where it was left the time before. A photo picked inside the art folder keeps its path there (resolve).
const bgUpload = document.getElementById('bgUpload');
async function texturesFolder() {
  const art = await storedFolder();
  if (!art) return { art: null, start: null };
  try {
    if ((await art.queryPermission({ mode: 'read' })) === 'granted') return { art, start: await art.getDirectoryHandle('wall-textures') };
  } catch {}
  return { art, start: art }; // no reading it yet: the art folder itself, one level up
}
bgPick.addEventListener('click', async e => {
  if (e.target === bgUpload) return;
  if (!window.showOpenFilePicker) { bgUpload.click(); return; } // no file picker here: the plain file dialog
  const { art, start } = await texturesFolder();
  let handle;
  try {
    [handle] = await window.showOpenFilePicker({
      ...(start ? { startIn: start } : { id: 'discovery-wall-textures', startIn: 'pictures' }),
      types: [{ description: 'Photos', accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'] } }],
    });
  } catch { return; } // closed
  const file = await handle.getFile();
  let path = null;
  try { path = art ? await art.resolve(handle) : null; } catch {}
  setBackground(file, path ? 'art/' + path.map(encodeURIComponent).join('/') : null);
});
bgUpload.addEventListener('change', e => { setBackground(e.target.files[0]); e.target.value = ''; });
bgRemove.addEventListener('click', () => {
  if (!comp.background) return;
  begin();
  delete comp.background;
  commit();
  showBackground();
  render();
});

// the wall straight on, with its pictures, at the photo's full detail
document.getElementById('saveImage').addEventListener('click', () => {
  const unit = Math.min(view.planePx, 8192 / Math.max(view.wall.w, view.wall.h));
  const w = Math.round(view.wall.w * unit), h = Math.round(view.wall.h * unit);
  const out = straighten(photoCanvas, view.q, w, h, view.f);
  drawComposition(out.getContext('2d'), comp, { unit, x0: view.wall.x0, y0: view.wall.y0, foot: view.foot, zone: view.zoneWall }, images);
  out.toBlob(blob => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `room-${roomName}-zone-${zoneNumber}${active.variant ? `-variant-${active.variant + 1}` : ''}-wall.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');
});

// every wall's composition as JSON: copied, or downloaded as rooms/compositions.json. Pictures and backgrounds
// uploaded here (idb:) live in this browser only: put in rooms/, they would not load for anyone else, so it says so.
const compositionsText = () => JSON.stringify(mergedNow(compositions, COMPOSITIONS_KEY, roomName), null, 2) + '\n';
function warnUploads(text) {
  const uploads = new Set(text.match(/"idb:[^"]*"/g) ?? []).size;
  if (uploads) say(`${uploads} uploaded ${uploads === 1 ? 'photo is' : 'photos are'} in this browser only: put ${uploads === 1 ? 'it' : 'them'} in art/ and use ${uploads === 1 ? 'it' : 'them'} from there for anyone else`);
}
const compositionsJson = () => { const text = compositionsText(); warnUploads(text); return text; };
document.getElementById('downloadJson').addEventListener('click', e => downloadText('compositions.json', compositionsJson(), e.currentTarget));

// The copy also takes the photos it uses that are not in the project: uploads (idb:) into art/uploads/, picsum photos
// into art/picsum/, each once (one already there is left as it is), and names them there in the JSON, so the JSON
// and art/ work for anyone. That needs the art folder picked once (remembered; the browser may ask again to allow
// it). The JSON is on the clipboard before the files are written, so a dev server that reloads on a new file can't
// lose it. Without the folder (no folder access in this browser, or the picker cancelled) it is copied as it is.
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv' };
const PICSUM = /^https:\/\/(fastly\.)?picsum\.photos\//;
function fileName(src, blob) {
  const own = /\.([a-z0-9]{2,5})$/i.exec(blob.name ?? '')?.[1]?.toLowerCase();
  const ext = own ?? EXT[blob.type] ?? 'jpg';
  if (src.startsWith('idb:')) return `${src.slice(4)}.${ext}`;
  const parts = src.replace(PICSUM, '').split(/[/?&=]+/).filter(Boolean); // seed/<seed>/<w>/<h>, or <w>/<h>, maybe ?grayscale
  const name = parts[0] === 'seed' ? `${parts[1]}-${parts.slice(2, 4).join('x')}${parts.length > 4 ? '-' + parts.slice(4).join('-') : ''}` : parts.join('-');
  return `${name.replace(/[^a-z0-9._-]+/gi, '-')}.${ext}`;
}
const sourceFile = src => (src.startsWith('idb:') ? uploadedFile(src) : fetch(src).then(r => (r.ok ? r.blob() : null), () => null));
async function artFolder() {
  if (!window.showDirectoryPicker) return null;
  let dir = await storedFolder();
  if (dir) {
    try {
      const mode = { mode: 'readwrite' };
      if ((await dir.queryPermission(mode)) !== 'granted' && (await dir.requestPermission(mode)) !== 'granted') return null;
      return dir;
    } catch { dir = null; }
  }
  say('Pick the art folder of discovery-museum: the photos the compositions use are saved there');
  try { dir = await window.showDirectoryPicker({ id: 'discovery-art', mode: 'readwrite' }); } catch { return null; }
  if (dir.name !== 'art') {
    try { dir = await dir.getDirectoryHandle('art'); } catch { say('That is not the art folder (nor a folder with art/ in it): copied as it is'); return null; }
  }
  await storeFolder(dir).catch(() => {});
  return dir;
}
async function saveFiles(art, files) {
  let saved = 0;
  for (const f of files) {
    const dir = await art.getDirectoryHandle(f.folder, { create: true });
    try { await dir.getFileHandle(f.name); continue; } catch {} // there already: the same photo
    const out = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
    await out.write(f.blob);
    await out.close();
    saved++;
  }
  return saved;
}
// Once copied, the files' paths are kept here too: every room's stored compositions, this tab's walls and the one
// being edited name art/uploads/... and art/picsum/... from then on, in place of the upload or the address, so the
// next copy or download has them already and the main page loads them from art/. (Undo may bring an older source back:
// the upload is still in this browser, so it still loads.)
function rememberPaths(files) {
  const paths = new Map(files.map(f => [f.src, `art/${f.folder}/${f.name}`]));
  const swap = o => {
    if (Array.isArray(o)) o.forEach(swap);
    else if (o && typeof o === 'object') for (const k of Object.keys(o)) {
      if (k === 'src' && paths.has(o[k])) o[k] = paths.get(o[k]);
      else swap(o[k]);
    }
  };
  for (const [from, to] of paths) if (images.has(from)) images.set(to, images.get(from)); // already loaded: shown at once
  swap(compositions);
  swap(walls.map(w => w.comp));
  swap(comp);
  const stored = storedNow(COMPOSITIONS_KEY);
  swap(stored);
  try { localStorage.setItem(COMPOSITIONS_KEY, JSON.stringify(stored)); } catch {}
  writeCompositions(); // this room, as its walls now have it
  if (comp) { showItem(); showBackground(); } // a wall open
  render();
}
// the JSON to copy, and the files it now names (none: the JSON as it is)
async function exportCompositions(plain) {
  const sources = [...new Set((plain.match(/"(idb:[^"]*|https:\/\/(fastly\.)?picsum\.photos\/[^"]*)"/g) ?? []).map(s => s.slice(1, -1)))];
  if (!sources.length) return { text: plain, files: [] };
  const art = await artFolder();
  if (!art) { warnUploads(plain); return { text: plain, files: [] }; }
  const files = (await Promise.all(sources.map(async src => {
    const blob = await sourceFile(src);
    return blob && { src, blob, folder: src.startsWith('idb:') ? 'uploads' : 'picsum', name: fileName(src, blob) };
  }))).filter(Boolean);
  let text = plain;
  for (const f of files) text = text.split(`"${f.src}"`).join(`"art/${f.folder}/${f.name}"`);
  return { text, art, files, missing: sources.length - files.length };
}
const copyButton = document.getElementById('copyJson');
let copiedTimer = 0;
copyButton.addEventListener('click', () => {
  // started inside the click (the clipboard and the folder picker both want it), finished when the photos are read
  const job = exportCompositions(compositionsText()).catch(() => ({ text: compositionsText(), files: [] }));
  const text = job.then(j => j.text);
  const copy = typeof ClipboardItem !== 'undefined'
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })])
    : text.then(t => navigator.clipboard.writeText(t));
  copy.then(async () => {
    copyButton.classList.add('is-copied');
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => copyButton.classList.remove('is-copied'), 900);
    const j = await job;
    if (!j.files.length) return;
    try {
      const saved = await saveFiles(j.art, j.files);
      try { rememberPaths(j.files); } catch {} // saved all the same: the next copy names them again
      const lost = j.missing ? `; ${j.missing} could not be read, left as ${j.missing === 1 ? 'it is' : 'they are'}` : '';
      say(`Copied, ${saved ? `with ${saved} new ${saved === 1 ? 'photo' : 'photos'} saved` : 'its photos already'} in art/uploads and art/picsum${lost}`);
    } catch { say('Copied, but the photos could not be saved in the art folder: pick it again next time'); storeFolder(null).catch(() => {}); }
  }, () => say('Could not copy: the browser refused the clipboard'));
});

// ---- pointer: pick, move, size, turn ----
let drag = null;
const snapOn = () => document.getElementById('c_snap').checked;

function hitHandle(x, y) {
  // several picked: only the group box's corners
  if (isGroup()) {
    const c = groupCorners(groupBox()).findIndex(([cx, cy]) => Math.abs(cx - x) <= HANDLE + 2 && Math.abs(cy - y) <= HANDLE + 2);
    return c >= 0 ? { kind: 'group-resize', corner: c, it: itemOf(selected) } : null;
  }
  const it = itemOf(selected);
  if (!it) return null;
  const k = knobOf(it);
  if (Math.hypot(k[0] - x, k[1] - y) <= HANDLE + 3) return { kind: 'rotate', it };
  const c = cornersOf(it).findIndex(([cx, cy]) => Math.abs(cx - x) <= HANDLE + 2 && Math.abs(cy - y) <= HANDLE + 2);
  if (c >= 0) return { kind: 'resize', it, corner: c };
  const s = sidesOf(it).findIndex(([sx, sy]) => Math.hypot(sx - x, sy - y) <= SIDE + 4);
  return s >= 0 ? { kind: 'side', it, side: s } : null;
}
// a side handle's cursor: across the side, as turned (a side of a picture turned past 45 degrees pulls the other way)
function sideCursor(it, side) {
  const across = (side % 2 === 1) !== (Math.abs(Math.sin(it.rot)) > Math.SQRT1_2);
  return across ? 'side-x' : 'side-y';
}
// The edited zone's corners, moved here to fit its outline to the wall's edges seen straight on: each one goes back
// through the plane onto the photo, and is kept with the zone at once (the main page follows). Only when every
// corner shows (one past the plane's horizon has no place in this view).
const vertexEditable = () => !!view && view.zoneWall.length === zone?.points.length;
function hitVertex(x, y) {
  if (!vertexEditable()) return -1;
  return view.zoneWall.findIndex(([X, Y]) => { const [vx, vy] = toScreen(X, Y); return Math.hypot(vx - x, vy - y) <= VERTEX + 4; });
}
function moveVertex(i, X, Y) {
  const s = X / view.aspect, t = Y;
  const [px, py] = apply(squareToQuad(view.q), s, t);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return;
  zone.points[i] = [round4(px / photo.naturalWidth), round4(py / photo.naturalHeight)];
  // the view's own outline follows at once; the frame and the straightened photo wait for the drag to end
  view.zoneWall[i] = [X, Y];
  view.zoneSquare[i] = [s, t];
  active.mask = null;
  storeZones();
}
function hitItem(x, y) {
  for (let i = comp.items.length - 1; i >= 0; i--) if (inside(comp.items[i], x, y)) return comp.items[i];
  return null;
}

// a centre snapped onto the plane's middle or another picture's centre or edge, if near
// (ignore: ids that are not snapped to, the pictures moving with it)
function snapCentre(it, X, Y, ignore = null) {
  if (!snapOn()) return [X, Y];
  const tol = SNAP_PX / layout.unit;
  const xs = [view.aspect / 2], ys = [0.5];
  for (const o of comp.items) {
    if (o === it || ignore?.has(o.id)) continue;
    xs.push(o.x, o.x - o.w / 2 - it.w / 2, o.x + o.w / 2 + it.w / 2, o.x - o.w / 2 + it.w / 2, o.x + o.w / 2 - it.w / 2);
    ys.push(o.y, o.y - o.h / 2 - it.h / 2, o.y + o.h / 2 + it.h / 2, o.y - o.h / 2 + it.h / 2, o.y + o.h / 2 - it.h / 2);
  }
  const near = (v, list) => list.reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), Infinity);
  const nx = near(X, xs), ny = near(Y, ys);
  return [Math.abs(nx - X) <= tol ? nx : X, Math.abs(ny - Y) <= tol ? ny : Y];
}

// the wall under a point, by its frame on screen
function wallAt(x, y) {
  return walls.find(w => {
    const { unit, ox, oy } = w.layout;
    return x >= ox && x <= ox + w.view.wall.w * unit && y >= oy && y <= oy + w.view.wall.h * unit;
  });
}

// Make a wall the one edited: what was going on finishes on the one before (its pending undo step kept), the panel
// shows the new one's background and edges, the URL and title follow, and (bringIntoView) the view moves to show it
// if it was out of sight.
function activate(w, bringIntoView = true) {
  if (!w || w === active) return;
  if (active) {
    clearTimeout(restTimer);
    commit();
    active.comp = comp;
    active.history = history;
  }
  active = w;
  ({ zone, view, comp, history, layout } = w);
  zoneId = w.id;
  zoneNumber = w.number;
  pickOnly(null);
  cropping = null;
  const url = new URL(location.href);
  url.searchParams.set('zone', zoneId);
  if (w.variant) url.searchParams.set('variant', w.variant + 1); else url.searchParams.delete('variant');
  window.history.replaceState(null, '', url);
  document.title = `Wall Composer: room ${roomName}, zone ${zoneNumber}${variantCount > 1 ? `, variant ${w.variant + 1}` : ''}`;
  showVariants();
  showItem();
  showBackground();
  showZoneEdges();
  if (bringIntoView && w.base) {
    const right = stage.clientWidth - (panel.offsetWidth || 0) - MARGIN;
    const { ox } = w.layout, ww = w.view.wall.w * w.layout.unit;
    if (ox < MARGIN || ox + ww > right) { cam.x += MARGIN - ox; placeWalls(); }
  }
  render();
}

// ---- a wall's settings, copied from one and pasted onto another (the design system's copy / paste, as the studio's
// type and texture kits and stop-motion-studio's colours do): Alt-click copies (an eyedropper), Ctrl+Alt-click
// (Cmd+Option) pastes (a syringe; not allowed with nothing copied). The settings are the wall's own, not its pictures:
// its background (photo or colour, scale, opacity) and its zone's padding and soft edge. ----
let copiedWall = null, altUsed = false, lastPointer = null;
// what a press would do with these keys held: Shift held is nobody's
const modeOf = e => (e.altKey && !e.shiftKey ? (e.ctrlKey || e.metaKey ? 'paste' : 'copy') : null);
function copyWall(w) {
  copiedWall = {
    background: w.comp.background ? structuredClone(w.comp.background) : null,
    pad: w.zone.pad ?? 0, soft: w.zone.soft ?? 0.04,
  };
  say(`Copied zone ${w.number}'s wall settings`);
}
// pasted onto a wall: it becomes the one edited, the background one undo step there; the edges are kept with the
// zone, as their sliders keep them
function pasteWall(w) {
  if (!copiedWall) { say('Nothing copied yet: Alt-click a wall first'); return; }
  activate(w); // and into sight, if the panel hid part of it
  begin();
  if (copiedWall.background) comp.background = structuredClone(copiedWall.background);
  else delete comp.background;
  commit();
  zone.pad = copiedWall.pad;
  zone.soft = copiedWall.soft;
  storeZones();
  showBackground();
  showZoneEdges();
  render();
  say(`Pasted onto zone ${w.number}`);
}
// the cursor says what a press would do, on the spot when a key goes down or up
function showHover(e, x, y) {
  const there = view && wallAt(x, y);
  let mode = modeOf(e);
  if (mode === 'paste' && !copiedWall) mode = 'blocked'; // nothing to inject yet
  if (!view) { stage.dataset.hover = ''; return; }
  if (spaceHeld || !there) { stage.dataset.hover = 'pan'; return; } // a drag moves the view
  if (mode && there) { stage.dataset.hover = mode; return; }
  if (there && there !== active) { stage.dataset.hover = 'wall'; return; }
  if ((e.ctrlKey || e.metaKey) && hitItem(x, y)) { stage.dataset.hover = 'add'; return; }
  const handle = hitHandle(x, y);
  if (!handle && hitVertex(x, y) >= 0) { stage.dataset.hover = 'vertex'; return; }
  const it = hitItem(x, y);
  stage.dataset.hover = handle ? (handle.kind === 'side' ? sideCursor(handle.it, handle.side) : handle.kind === 'group-resize' ? (handle.corner % 2 ? 'resize-ne' : 'resize') : handle.kind)
    : it && it.id === cropping ? 'crop' : it ? 'item' : onBackground(x, y) ? 'background' : '';
}
// The edited wall's background photo, under the pointer: inside the zone's outline, on a wall with a photo (not a
// colour). A drag there moves the photo across the wall (drag kind 'background'); a double-click puts it back in the
// middle.
function onBackground(x, y) {
  if (!comp?.background?.src || !view?.zoneWall?.length) return false;
  const [X, Y] = toWall(x, y);
  let hit = false;
  const p = view.zoneWall;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > Y) !== (yj > Y) && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
// the zone's box, in wall units: what the background's x, y are shares of
function zoneSize() {
  const xs = view.zoneWall.map(p => p[0]), ys = view.zoneWall.map(p => p[1]);
  return { w: Math.max(1e-6, Math.max(...xs) - Math.min(...xs)), h: Math.max(1e-6, Math.max(...ys) - Math.min(...ys)) };
}
for (const type of ['keydown', 'keyup']) {
  addEventListener(type, e => {
    if (!['Alt', 'Control', 'Meta', 'Shift'].includes(e.key)) return;
    // Alt let go after a copy or paste would hand the keyboard to the browser's menu bar
    if (type === 'keyup' && e.key === 'Alt' && altUsed) { e.preventDefault(); altUsed = false; }
    if (lastPointer && !drag) showHover(e, ...lastPointer);
  });
}
// Ctrl+Option-click on a Mac is a right-click: there it pastes from the menu event
stage.addEventListener('contextmenu', e => {
  if (!e.ctrlKey || !e.altKey || e.shiftKey) return;
  const w = wallAt(e.clientX, e.clientY);
  if (!w) return;
  e.preventDefault();
  pasteWall(w);
});

stage.addEventListener('pointerdown', e => {
  if (!view) return;
  const x = e.clientX, y = e.clientY;
  // the middle button, or Space held: the view moves
  if (e.button === 1 || (e.button === 0 && spaceHeld)) { startPan(e); return; }
  if (e.button !== 0) return;
  const mode = modeOf(e);
  if (mode) {
    const w = wallAt(x, y);
    if (!w) return;
    e.preventDefault();
    altUsed = true;
    if (mode === 'copy') copyWall(w); else pasteWall(w);
    showHover(e, x, y);
    return;
  }
  // a press on another wall picks that wall, and goes on there (a picture under it is picked too)
  const there = wallAt(x, y);
  if (there && there !== active) activate(there, false);
  const handle = hitHandle(x, y);
  // a corner of the edited zone (a picture's own handles come first)
  const vertex = handle ? -1 : hitVertex(x, y);
  if (vertex >= 0) {
    stage.setPointerCapture(e.pointerId);
    drag = { kind: 'vertex', vertex };
    render();
    return;
  }
  // Ctrl+click (Cmd): the picture under it added to the pick, or taken out of it; on bare ground the pick stays
  if ((e.ctrlKey || e.metaKey) && !handle) {
    const hit = hitItem(x, y);
    if (!hit) { startPan(e); return; }
    cropping = null;
    if (!group.size && selected) group.add(selected);
    if (group.has(hit.id) && group.size > 1) {
      group.delete(hit.id);
      if (selected === hit.id) selected = [...group].pop();
    } else { group.add(hit.id); selected = hit.id; }
    if (group.size < 2) { selected = [...group][0] ?? null; group = new Set(); }
    showItem();
    render();
    return;
  }
  // the group box's corners: every picked picture sized together, about the corner across from the one dragged
  if (handle?.kind === 'group-resize') {
    begin();
    stage.setPointerCapture(e.pointerId);
    const corners = groupCorners(groupBox());
    const across = (handle.corner + 2) % 4;
    drag = { kind: 'group-resize', start: toWall(x, y), anchor: toWall(...corners[across]), anchorCorner: across, anchorAt: corners[across], origs: pickedItems().map(o => [o, structuredClone(o)]) };
    render();
    return;
  }
  const it = handle?.it ?? hitItem(x, y);
  // a press anywhere but on the picture being cropped (or its handles) ends the cropping
  if (cropping && (!it || it.id !== cropping)) cropping = null;
  // bare ground (or a wall with no picture there): lets go of the picture, and a drag from there moves the view
  // the background photo, inside the zone: a drag moves it across the wall (one undo step)
  if (!it && onBackground(x, y)) {
    pickOnly(null);
    showItem();
    begin();
    stage.setPointerCapture(e.pointerId);
    drag = { kind: 'background', start: toWall(x, y), orig: { x: comp.background.x ?? 0, y: comp.background.y ?? 0 }, box: zoneSize() };
    render();
    return;
  }
  if (!it) { pickOnly(null); showItem(); render(); startPan(e); return; }
  // a press on one of several picked: they all move together (it the one snapped)
  if (isGroup() && group.has(it.id)) {
    selected = it.id;
    begin();
    stage.setPointerCapture(e.pointerId);
    drag = { kind: 'group-move', it, start: toWall(x, y), origs: pickedItems().map(o => [o, { x: o.x, y: o.y }]) };
    showItem();
    render();
    return;
  }
  pickOnly(it.id);
  begin();
  stage.setPointerCapture(e.pointerId);
  const [X, Y] = toWall(x, y);
  const kind = handle?.kind ?? (cropping === it.id ? 'crop' : 'move');
  drag = { kind, side: handle?.side, it, start: [X, Y], orig: structuredClone(it), geo: kind === 'crop' ? cropGeometry(it) : null };
  stage.classList.toggle('is-cropping', kind === 'crop');
  showItem();
  render();
});

stage.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); }); // not the browser's autoscroll
function startPan(e) {
  e.preventDefault();
  stage.setPointerCapture(e.pointerId);
  drag = { kind: 'pan', from: [e.clientX, e.clientY], cam: { ...cam } };
  stage.classList.add('is-panning');
}

// a double-click on a picture: its crop, to move it in its window and zoom it; again, back to moving it on the wall.
// On bare ground (off every wall): the view fits it all again.
stage.addEventListener('dblclick', e => {
  if (!wallAt(e.clientX, e.clientY)) { fitView(); return; }
  const it = hitItem(e.clientX, e.clientY);
  // on the background photo: back in the middle of the wall
  if (!it && onBackground(e.clientX, e.clientY)) {
    if (!comp.background.x && !comp.background.y) return;
    begin();
    delete comp.background.x;
    delete comp.background.y;
    commit();
    render();
    say('The background is back in the middle');
    return;
  }
  if (!it || !cropGeometry(it)) return;
  cropping = cropping === it.id ? null : it.id;
  pickOnly(it.id);
  if (cropping) say('Drag to move the picture in its window, the wheel zooms it; Esc when done');
  showItem();
  showHover(e, e.clientX, e.clientY);
  render();
});

// the wheel over the picture being cropped zooms it, about the picture's middle; one undo step once it rests
stage.addEventListener('wheel', e => {
  const it = cropping && itemOf(cropping);
  if (!it || hitItem(e.clientX, e.clientY) !== it) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  begin();
  setZoom(it, (it.crop?.zoom ?? 1) * Math.exp(-e.deltaY * 0.0015));
  showItem();
  render();
  clearTimeout(restTimer);
  restTimer = setTimeout(commit, 400);
}, { passive: false, capture: true });

stage.addEventListener('pointermove', e => {
  const x = e.clientX, y = e.clientY;
  lastPointer = [x, y];
  if (!drag) { showHover(e, x, y); return; }
  if (drag.kind === 'pan') {
    cam.x = drag.cam.x + x - drag.from[0];
    cam.y = drag.cam.y + y - drag.from[1];
    placeWalls();
    return;
  }
  const [X, Y] = toWall(x, y);
  if (drag.kind === 'vertex') { moveVertex(drag.vertex, X, Y); render(); return; }
  if (drag.kind === 'background') {
    comp.background.x = Math.round(((drag.orig.x + (X - drag.start[0]) / drag.box.w) * 1e4)) / 1e4;
    comp.background.y = Math.round(((drag.orig.y + (Y - drag.start[1]) / drag.box.h) * 1e4)) / 1e4;
    render();
    return;
  }
  if (drag.kind === 'group-move') {
    // the one pressed is snapped (to pictures outside the pick), the rest keep their places round it
    const lead = drag.origs.find(([o]) => o === drag.it)[1];
    const [sx, sy] = snapCentre(drag.it, lead.x + X - drag.start[0], lead.y + Y - drag.start[1], group);
    const dx = sx - lead.x, dy = sy - lead.y;
    for (const [o, p] of drag.origs) { o.x = p.x + dx; o.y = p.y + dy; }
    render();
    return;
  }
  if (drag.kind === 'group-resize') {
    // sized about the corner across: the pointer's distance from it, over the pressed corner's; each picture's place
    // and its window scale with it, its frame and mat keep their widths (as a single picture's corner does)
    const [ax, ay] = drag.anchor;
    const k = Math.max(0.05, Math.hypot(X - ax, Y - ay) / Math.max(1e-6, Math.hypot(drag.start[0] - ax, drag.start[1] - ay)));
    for (const [o, p] of drag.origs) {
      const b = p.frame.w + p.mat.w;
      o.x = ax + (p.x - ax) * k;
      o.y = ay + (p.y - ay) * k;
      o.w = Math.max(0.01, (p.w - b * 2) * k) + b * 2;
      o.h = Math.max(0.01, (p.h - b * 2) * k) + b * 2;
    }
    // the frames and mats keeping their widths leave the box's far corner a little off: all moved back onto it
    const [nx, ny] = groupCorners(groupBox())[drag.anchorCorner];
    const dx = (drag.anchorAt[0] - nx) / layout.unit, dy = (drag.anchorAt[1] - ny) / layout.unit;
    for (const [o] of drag.origs) { o.x += dx; o.y += dy; }
    render();
    return;
  }
  const { it, orig, start } = drag;
  if (drag.kind === 'move') {
    [it.x, it.y] = snapCentre(it, orig.x + X - start[0], orig.y + Y - start[1]);
  } else if (drag.kind === 'resize') {
    // proportions kept: the corner's distance from the centre sets the size; the frame and mat keep their widths
    const k = Math.max(0.05, Math.hypot(X - orig.x, Y - orig.y) / Math.max(1e-6, Math.hypot(start[0] - orig.x, start[1] - orig.y)));
    const b = orig.frame.w + orig.mat.w;
    const iw = Math.max(0.01, (orig.w - b * 2) * k), ih = Math.max(0.01, (orig.h - b * 2) * k);
    it.w = iw + b * 2;
    it.h = ih + b * 2;
  } else if (drag.kind === 'side') {
    // one side pulled out or in, the one across from it staying put: the picture's proportions change, the frame and
    // mat keep their widths (its crop follows: the picture still covers the window)
    const c = Math.cos(orig.rot), s = Math.sin(orig.rot);
    const local = toLocal(orig.rot, X - start[0], Y - start[1]);
    const along = local[drag.side % 2 === 1 ? 0 : 1]; // the drag across the side
    const sign = drag.side === 1 || drag.side === 2 ? 1 : -1; // right and bottom grow with it, left and top against
    const min = (orig.frame.w + orig.mat.w) * 2 + 0.01;
    if (drag.side % 2 === 1) {
      it.w = Math.max(min, orig.w + along * sign);
      const shift = ((it.w - orig.w) / 2) * sign;
      it.x = orig.x + shift * c;
      it.y = orig.y + shift * s;
    } else {
      it.h = Math.max(min, orig.h + along * sign);
      const shift = ((it.h - orig.h) / 2) * sign;
      it.x = orig.x - shift * s;
      it.y = orig.y + shift * c;
    }
  } else if (drag.kind === 'crop') {
    // the picture moved in its window: the drag in the picture's own axes, in image px, moves where the shown part starts
    const g = drag.geo;
    if (g) {
      const [lx, ly] = toLocal(orig.rot, X - start[0], Y - start[1]);
      it.crop = { ...(orig.crop || {}), zoom: orig.crop?.zoom ?? 1, x: cropAt(g.sx - lx / g.k, g.iw, g.sw), y: cropAt(g.sy - ly / g.k, g.ih, g.sh) };
    }
  } else if (drag.kind === 'rotate') {
    let a = orig.rot + Math.atan2(Y - orig.y, X - orig.x) - Math.atan2(start[1] - orig.y, start[0] - orig.x);
    const quarter = Math.PI / 2;
    const nearest = Math.round(a / quarter) * quarter;
    if (snapOn() && Math.abs(a - nearest) < (3 * Math.PI) / 180) a = nearest; // straight, within 3 degrees
    it.rot = a;
  }
  showItem();
  render();
});

const endDrag = e => {
  if (!drag) return;
  if (drag.kind === 'pan') {
    drag = null;
    stage.classList.remove('is-panning');
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    return;
  }
  if (drag.kind === 'vertex') {
    // let go: the wall's frame and straightened photo are worked out again round the new outline
    drag = null;
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    shapeWall(active);
    view = active.view;
    resize();
    return;
  }
  if (drag.kind === 'background') {
    drag = null;
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    commit();
    return;
  }
  const moved = drag.kind === 'move' ? drag.it : null;
  drag = null;
  stage.classList.remove('is-cropping');
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  // let go over another wall (another zone, or another variant's row): the picture goes onto that wall
  const target = moved && wallUnderItem(active, moved);
  if (target && target !== active) {
    const source = active;
    rehome(moved, source, target); // its place in the new wall's units, worked out while the old one's are known
    comp.items.splice(comp.items.indexOf(moved), 1);
    commit(); // one undo step here: the picture gone from this wall (Ctrl+Z on it brings it back)
    activate(target, false);
    begin();
    comp.items.push(moved);
    pickOnly(moved.id);
    commit(); // and one there: it arrived
    showItem();
    render();
    say(`Moved to zone ${target.number}${variantCount > 1 ? `, variant ${target.variant + 1}` : ''}`);
    return;
  }
  commit();
};
stage.addEventListener('pointerup', endDrag);

// ---- pictures between walls: each belongs to one wall, placed in that wall's units. One whose middle sits over
// another wall on screen goes there, staying where it is on screen and at its size (every wall has the same scale). ----
// where a picture's middle is on screen, on its wall w
const middleOnScreen = (w, it) => [w.layout.ox + (it.x - w.view.wall.x0) * w.layout.unit, w.layout.oy + (it.y - w.view.wall.y0) * w.layout.unit];
// the wall under a picture's middle; off every wall (in a gap, or past the ends), the nearest one
function wallUnderItem(w, it) {
  const [x, y] = middleOnScreen(w, it);
  const under = wallAt(x, y);
  if (under) return under;
  const away = o => {
    const { unit, ox, oy } = o.layout;
    const dx = Math.max(ox - x, 0, x - (ox + o.view.wall.w * unit)), dy = Math.max(oy - y, 0, y - (oy + o.view.wall.h * unit));
    return Math.hypot(dx, dy);
  };
  return walls.reduce((best, o) => (away(o) < away(best) ? o : best), walls[0]);
}
// a picture's place moved from wall `from`'s units to wall `to`'s, the same spot on screen
function rehome(it, from, to) {
  const [sx, sy] = middleOnScreen(from, it);
  it.x = to.view.wall.x0 + (sx - to.layout.ox) / to.layout.unit;
  it.y = to.view.wall.y0 + (sy - to.layout.oy) / to.layout.unit;
}
stage.addEventListener('pointercancel', endDrag);

addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea')) return;
  if (e.code === 'Space') { // held: a drag anywhere moves the view (not on a focused button, which Space presses)
    if (!e.target.closest?.('button')) { spaceHeld = true; stage.dataset.hover = 'pan'; e.preventDefault(); }
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.shiftKey ? redo() : undo(); e.preventDefault(); return; }
  if (mod && e.key.toLowerCase() === 'y') { redo(); e.preventDefault(); return; }
  if (e.key === '0' && !mod) { fitView(); return; }
  if (e.key === 'Escape') {
    if (cropping) cropping = null; // out of the crop first, the picture still picked
    else pickOnly(null);
    showItem(); render(); return;
  }
  const it = itemOf(selected);
  // nothing picked: the left / right arrows step the rooms
  if (!it && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod && !e.altKey) { stepRoom(e.key === 'ArrowRight' ? 1 : -1); e.preventDefault(); return; }
  if (!it) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { removeSelected(); e.preventDefault(); return; }
  const step = (e.shiftKey ? 10 : 1) / STEPS;
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (move) {
    begin();
    for (const o of pickedItems()) { o.x += move[0]; o.y += move[1]; }
    render();
    clearTimeout(restTimer);
    restTimer = setTimeout(commit, 500);
    e.preventDefault();
  }
});

// ---- the shadow dial: the shadow row's cog drops it down. The knob's angle round the ring is where the shadow
// falls (clockwise from up), its distance from the middle the shadow's strength. It sets the shadow slider and the
// hidden direction one, so the picture, the panel and undo follow as if they were dragged. Shift snaps to 15
// degrees. A click outside or Esc closes it (a popover). ----
const shadowPop = document.getElementById('shadowPop');
const shadowCog = document.getElementById('shadowDial');
const dial = shadowPop.querySelector('.dial');
const KNOB_INSET = 4; // the knob's reach stops this far inside the ring
function showDial() {
  const dir = Number(control('shadow-dir').value), strength = Number(control('shadow').value);
  const a = (dir * Math.PI) / 180, r = dial.clientWidth / 2 - KNOB_INSET;
  const dx = Math.sin(a), dy = -Math.cos(a);
  shadowPop.querySelector('.dial-knob').style.transform = `translate(${dx * r * strength}px, ${dy * r * strength}px)`;
  const sh = shadowPop.querySelector('.dial-shadow');
  sh.style.transform = `translate(${dx * 10 * strength}px, ${dy * 10 * strength}px)`;
  sh.style.opacity = Math.min(1, strength) * 0.6;
  shadowPop.querySelector('.dial-dir').textContent = `${Math.round(dir)}°`;
  shadowPop.querySelector('.dial-strength').textContent = strength.toFixed(2);
}
function setSlider(input, v) {
  input.value = v;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function dialTo(e) {
  const box = dial.getBoundingClientRect();
  const x = e.clientX - (box.left + box.width / 2), y = e.clientY - (box.top + box.height / 2);
  let dir = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
  if (e.shiftKey) dir = (Math.round(dir / 15) * 15) % 360;
  const strength = Math.min(1, Math.hypot(x, y) / (box.width / 2 - KNOB_INSET));
  setSlider(control('shadow-dir'), Math.round(dir));
  setSlider(control('shadow'), Math.round(strength / 0.05) * 0.05);
  showDial();
}
dial.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  dial.setPointerCapture(e.pointerId);
  dialTo(e);
});
dial.addEventListener('pointermove', e => { if (dial.hasPointerCapture(e.pointerId)) dialTo(e); });
dial.addEventListener('pointerup', () => control('shadow').dispatchEvent(new Event('change', { bubbles: true }))); // one undo step
// dropping down under the cog, its right edge on the cog's (in the top layer, so the panel's scroll can't clip it)
shadowPop.addEventListener('beforetoggle', e => {
  if (e.newState !== 'open') { shadowCog.classList.remove('is-open'); return; }
  const box = shadowCog.getBoundingClientRect();
  shadowPop.style.left = `${box.right}px`;
  const up = box.bottom + 160 > innerHeight; // no room below: it opens upwards
  shadowPop.style.top = `${up ? box.top - 4 : box.bottom + 4}px`;
  shadowPop.style.translate = up ? '-100% -100%' : '';
  shadowCog.classList.add('is-open');
});
// the knob placed once it is open: before, the dial has no size to place it by (it sat in the middle)
shadowPop.addEventListener('toggle', e => { if (e.newState === 'open') showDial(); });
shadowPop.addEventListener('keydown', e => e.stopPropagation()); // its keys stay its own (Esc closes it), not the wall's

// ---- start ----
loadEdges().then(render); // the torn edges, for pictures mounted on paper
fineTune(panel);
foldSections(panel);
buildPicker();
addEventListener('resize', resize);

(async () => {
  const [zonesLoaded, comps] = await Promise.all([
    loadMerged('rooms/zones.json', ZONES_KEY),
    loadMerged('rooms/compositions.json', COMPOSITIONS_KEY),
  ]);
  compositions = comps;
  zonesAll = zonesLoaded;
  const list = zonesAll[roomName] || [];
  for (const z of list) if (!z.plane && z.planeOff) z.plane = z.planeOff; // switched off under the old eye: still its plane
  const asked = list.find(z => z.id === zoneId);
  if (!list.some(z => z.plane)) {
    resize();
    say(list.length ? 'These zones have no perspective plane: add one on the main page' : 'No zones here: open the composer from the main page');
    return;
  }
  const room = ROOMS.find(r => r.name === roomName) ?? { src: `rooms/${roomName}.jpg` };
  try { photo = await loadImage(room.src); } catch { say(`Room ${roomName}'s photo would not load`); return; }
  const iw = photo.naturalWidth, ih = photo.naturalHeight;
  photoCanvas = document.createElement('canvas');
  photoCanvas.width = iw; photoCanvas.height = ih;
  photoCanvas.getContext('2d').drawImage(photo, 0, 0);

  // a wall for every zone with a plane, left to right by where its zone sits in the photo, a row of them per variant
  // (every zone has as many as the one with the most)
  const middle = z => z.points.reduce((s, p) => s + p[0], 0) / z.points.length;
  const planed = list.filter(z => z.plane).sort((a, b) => middle(a) - middle(b));
  variantCount = Math.max(1, ...planed.map(z => 1 + (compositions[roomName]?.[z.id]?.variants?.length ?? 0)));
  initialVariant = planed.map(z => compositions[roomName]?.[z.id]?.initial).find(v => Number.isInteger(v) && v < variantCount) ?? -1;
  outOfPool = new Set(planed.map(z => compositions[roomName]?.[z.id]?.skip).find(Array.isArray) ?? []);
  walls = [];
  for (let v = 0; v < variantCount; v++) {
    for (const z of planed) {
      const comp = structuredClone(variantOf(compositions[roomName]?.[z.id], v) ?? { items: [] });
      // Gone from the panel, so taken off what older saves carry: depth (a picture that had some lies flat now) and
      // the plane's real height (no real dimensions any more). Kept so at once (below).
      for (const it of comp.items) it.depth = 0;
      delete comp.planeHeight;
      const w = newWall(z, list.indexOf(z) + 1, v, comp);
      const sibling = walls.find(o => o.id === z.id); // the zone's first row: its shape is every row's
      if (sibling) Object.assign(w, { view: sibling.view, photo: sibling.photo }); else shapeWall(w);
      walls.push(w);
    }
  }
  const askedVariant = Math.min(variantCount - 1, Math.max(0, (parseInt(params.get('variant'), 10) || 1) - 1));
  activate(walls.find(w => w.id === zoneId && w.variant === askedVariant) ?? walls[0], false);
  if (asked && !asked.plane) say('That zone has no perspective plane: add one on the main page');
  resize();
  // the wall asked for, in the middle of what the panel leaves clear
  const clear = stage.clientWidth - (panel.offsetWidth || 0);
  cam.x = Math.min(0, Math.max(MARGIN, (clear - active.view.wall.w * active.layout.unit) / 2) - active.base.x);
  placeWalls();
  // pictures left over another wall (dragged there before pictures could change walls) go onto that wall
  let rehomed = 0;
  for (const w of walls) {
    for (const it of [...w.comp.items]) {
      const target = wallUnderItem(w, it);
      if (!target || target === w) continue;
      rehome(it, w, target);
      w.comp.items.splice(w.comp.items.indexOf(it), 1);
      target.comp.items.push(it);
      rehomed++;
    }
  }
  comp = active.comp;
  if (rehomed) { store(); say(`${rehomed === 1 ? 'A picture' : `${rehomed} pictures`} over another wall moved onto it`); }
  const old = list.some(z => (compositions[roomName]?.[z.id]?.items || []).some(it => it.depth) || 'planeHeight' in (compositions[roomName]?.[z.id] || {}));
  if (old) store();

  // the pictures they already hold
  const srcs = new Set(walls.flatMap(w => [...w.comp.items.map(it => it.src), ...(w.comp.background?.src ? [w.comp.background.src] : [])]));
  await Promise.all([...srcs].map(src => loadPicture(src).then(img => images.set(src, img), () => say('A picture of these walls would not load'))));
  showItem();
  showBackground();
  render();
})();

// a wall's view and its straightened photo, worked out from its zone (again, when the zone was reshaped): the same
// for every variant of that zone, so each of its rows takes them on
function shapeWall(w) {
  const view = viewOf(w.zone, photo.naturalWidth, photo.naturalHeight);
  const k = Math.min(1, BG_MAX_SIDE / (Math.max(view.wall.w, view.wall.h) * view.planePx));
  const straight = straighten(photoCanvas, view.q, Math.round(view.wall.w * view.planePx * k), Math.round(view.wall.h * view.planePx * k), view.f);
  for (const o of [w, ...walls.filter(o => o.id === w.id && o !== w)]) {
    o.zone = w.zone;
    o.view = view;
    o.photo = straight;
    o.mask = null;
  }
  return w;
}

// The main page changed the zones (saved as their corners move, a little behind the pointer): each wall follows its
// zone at once, its outline, plane, padding and soft edge, and the row is laid out again if a shape changed. Zones
// added or removed there show once this page is opened again.
function followZones(json) {
  let theirs;
  try { theirs = JSON.parse(json)?.[roomName]; } catch { return; }
  if (!Array.isArray(theirs) || !walls.length) return;
  zonesAll[roomName] = theirs;
  let reshaped = false;
  for (const w of walls) {
    const z = theirs.find(t => t.id === w.id);
    if (!z) continue;
    if (!z.plane && z.planeOff) z.plane = z.planeOff;
    if (!z.plane) continue; // its plane gone: the wall stays as it was
    const shape = JSON.stringify([w.zone.points, w.zone.plane]) !== JSON.stringify([z.points, z.plane]);
    w.zone = z;
    if (shape) { shapeWall(w); reshaped = true; }
  }
  zone = active.zone;
  view = active.view;
  showZoneEdges();
  if (reshaped) resize(); else render();
}

// another tab changed the zones (above), or the compositions (an older composer on the same room): follow it, unless
// mid-edit here
addEventListener('storage', e => {
  if (e.key === ZONES_KEY) { followZones(e.newValue); return; }
  if (e.key !== COMPOSITIONS_KEY || pending !== null || !comp) return;
  try { compositions = JSON.parse(e.newValue) || {}; } catch { return; }
  for (const w of walls) {
    const theirs = variantOf(compositions[roomName]?.[w.id], w.variant);
    if (theirs) w.comp = structuredClone(theirs);
  }
  comp = active.comp;
  if (!itemOf(selected)) pickOnly(null);
  showItem();
  render();
});
