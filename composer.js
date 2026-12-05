/* Wall composer: one zone's wall seen straight on, with pictures hung on it.

   Opened from the main page (compose wall) as composer.html?room=<name>&zone=<id>. The room photo is straightened
   through the zone's perspective plane (plane-view.js), the zone lit and the rest dimmed. Pictures are added from the
   art folder, as a random photo or as an upload, then moved, sized, turned, framed and given a passe-partout, depth
   and a shadow. Every change is kept at once (localStorage, compose.js's format), and the main page, open in another
   tab, lays it onto the wall for its strokes to reveal.

   Pointer: drag a picture to move it; drag a corner to size it (its proportions kept); drag the knob above it to
   turn it (snaps to straight). Keys: Delete removes the picked picture, arrows nudge it (1 cm, Shift 10 cm),
   Ctrl+Z / Ctrl+Shift+Z undo and redo, Esc lets go of it. */

import { bindCopyButton } from './shared/copy-button.js';
import { fineTune } from './shared/fine-tune.js';
import { foldSections } from './shared/fold.js';
import { ROOMS, ART, ZONES_KEY, COMPOSITIONS_KEY, loadImage, loadPicture, storePicture, loadMerged } from './catalog.js';
import { viewOf, straighten } from './plane-view.js';
import { drawComposition, newItem, windowOf, DEFAULT_PLANE_HEIGHT } from './compose.js';

const params = new URLSearchParams(location.search);
const roomName = params.get('room');
const zoneId = params.get('zone');

const panel = document.getElementById('panel');
const stage = document.querySelector('.wall-stage');
const canvas = stage.querySelector('.wall');
const ctx = canvas.getContext('2d');
const badge = stage.querySelector('.stage-badge');
const itemGroup = panel.querySelector('.item-group');

const HANDLE = 7; // px: a corner handle's half size, and how near counts as on it
const KNOB = 26; // px: how far above the picture its turning knob sits
const SNAP_PX = 8; // px: how near a centre line pulls a picture onto it
const BG_MAX_SIDE = 2400; // the straightened photo shown here: plenty for a screen, quick to make

let compositions = {};
let comp = null; // { planeHeight, items }
let view = null; // viewOf(zone)
let zone = null, zoneNumber = 1;
let photo = null, photoCanvas = null, background = null;
const images = new Map(); // src -> loaded picture
let selected = null; // the picked item's id
let dpr = 1, layout = { unit: 1, ox: 0, oy: 0 }; // css px per wall unit, and where the frame's top left sits

let sayTimer = 0;
function say(text) {
  badge.textContent = text;
  badge.classList.add('is-shown');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => badge.classList.remove('is-shown'), 1800 + text.length * 40);
}

// ---- coordinates: css px on the stage <-> wall units ----
const toWall = (x, y) => [view.wall.x0 + (x - layout.ox) / layout.unit, view.wall.y0 + (y - layout.oy) / layout.unit];
const toScreen = (X, Y) => [layout.ox + (X - view.wall.x0) * layout.unit, layout.oy + (Y - view.wall.y0) * layout.unit];
const cmPerUnit = () => comp.planeHeight * 100;
const itemOf = id => comp.items.find(it => it.id === id);

// where a picture's front sits: its frame's depth pushes it off the wall, away from the photographer (compose.js)
const frontOffset = it => [(it.x - view.foot[0]) * it.depth / 3, (it.y - view.foot[1]) * it.depth / 3];

// the picture's four front corners in css px, top left first, clockwise
function cornersOf(it) {
  const [fx, fy] = frontOffset(it);
  const c = Math.cos(it.rot), s = Math.sin(it.rot);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const lx = (a * it.w) / 2, ly = (b * it.h) / 2;
    return toScreen(it.x + fx + lx * c - ly * s, it.y + fy + lx * s + ly * c);
  });
}
function knobOf(it) {
  const [p0, p1] = cornersOf(it);
  const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
  return [mx + Math.sin(it.rot) * KNOB, my - Math.cos(it.rot) * KNOB];
}
function inside(it, x, y) {
  const [fx, fy] = frontOffset(it);
  const [X, Y] = toWall(x, y);
  const dx = X - it.x - fx, dy = Y - it.y - fy;
  const c = Math.cos(-it.rot), s = Math.sin(-it.rot);
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  return Math.abs(lx) <= it.w / 2 && Math.abs(ly) <= it.h / 2;
}

// ---- drawing ----
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  if (!view) return;
  const m = 32;
  const unit = Math.min((innerWidth - m * 2) / view.wall.w, (innerHeight - m * 2) / view.wall.h);
  layout = { unit, ox: (innerWidth - view.wall.w * unit) / 2, oy: (innerHeight - view.wall.h * unit) / 2 };
  render();
}

let queued = false;
function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); });
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!view) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { unit, ox, oy } = layout;
  const w = view.wall.w * unit, h = view.wall.h * unit;
  if (background) ctx.drawImage(background, ox, oy, w, h);

  // the zone lit, the rest of the frame dimmed, its outline in red
  const zonePath = new Path2D();
  view.zoneWall.forEach(([X, Y], i) => { const [x, y] = toScreen(X, Y); i ? zonePath.lineTo(x, y) : zonePath.moveTo(x, y); });
  zonePath.closePath();
  const dim = new Path2D();
  dim.rect(ox, oy, w, h);
  dim.addPath(zonePath);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.fill(dim, 'evenodd');

  drawComposition(ctx, comp, { unit, x0: view.wall.x0 - ox / unit, y0: view.wall.y0 - oy / unit, foot: view.foot }, images);

  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = 'rgba(255, 42, 26, 0.9)';
  ctx.stroke(zonePath);
  ctx.setLineDash([]);

  // the picked picture: its outline, corner handles and turning knob
  const it = itemOf(selected);
  if (it) {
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
    ctx.beginPath(); ctx.arc(k[0], k[1], HANDLE, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

// ---- keeping it: every change at once, so the main page follows; undo / redo by snapshots ----
let storeTimer = 0;
function store() {
  clearTimeout(storeTimer);
  storeTimer = setTimeout(() => {
    (compositions[roomName] ||= {})[zoneId] = comp;
    try { localStorage.setItem(COMPOSITIONS_KEY, JSON.stringify(compositions)); } catch { say('This browser would not keep the wall'); }
  }, 150);
}

const history = { past: [], future: [] };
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
  if (!itemOf(selected)) selected = null;
  showItem();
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
  const aspect = (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
  // in the middle of the zone (its outline's box), each next one a little lower right
  const xs = view.zoneWall.map(p => p[0]), ys = view.zoneWall.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const step = (added++ % 6) * 0.04;
  begin();
  const it = newItem(src, aspect, cx + step, cy + step, 0.22);
  comp.items.push(it);
  selected = it.id;
  commit();
  showItem();
  render();
}

function buildPicker() {
  const picker = panel.querySelector('.picture-picker');
  for (const a of ART) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = `Hang ${a.name}`;
    b.setAttribute('aria-label', `Hang ${a.name}`);
    b.style.backgroundImage = `url("${a.src}")`;
    b.addEventListener('click', () => addPicture(a.src));
    picker.append(b);
  }
}

document.getElementById('addRandom').addEventListener('click', () => {
  const seed = Math.random().toString(36).slice(2, 10);
  const [w, h] = [[1600, 1200], [1200, 1600], [1400, 1400], [1600, 1000]][Math.floor(Math.random() * 4)];
  addPicture(`https://picsum.photos/seed/${seed}/${w}/${h}`);
});

async function addFiles(files) {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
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
function showItem() {
  const it = itemOf(selected);
  itemGroup.classList.toggle('has-item', !!it);
  if (!it) return;
  const cm = cmPerUnit();
  const n = comp.items.indexOf(it) + 1;
  panel.querySelector('.item-title').textContent = `Picture ${n} of ${comp.items.length}`;
  const values = {
    width: Math.round(it.w * cm), rot: Math.round((it.rot * 180) / Math.PI * 2) / 2,
    frame: Math.round(it.frame.w * cm * 2) / 2, mat: Math.round(it.mat.w * cm * 2) / 2,
    depth: Math.round(it.depth * cm * 2) / 2, shadow: it.shadow,
  };
  for (const [key, v] of Object.entries(values)) {
    const input = control(key);
    input.value = v;
    setOutput(input, key === 'shadow' ? Number(v).toFixed(2) : input.value);
  }
  control('frame-color').value = it.frame.color;
  control('mat-color').value = it.mat.color;
}

// a control changed: the picture follows at once; one undo step once it rests
let restTimer = 0;
function applyControl(input) {
  const it = itemOf(selected);
  if (!it) return;
  begin();
  const cm = cmPerUnit();
  const v = parseFloat(input.value);
  const border = () => it.frame.w + it.mat.w;
  switch (input.dataset.key) {
    case 'width': {
      // the outer width, the picture keeping its proportions inside the frame
      const { hw, hh } = windowOf(it);
      const ratio = hw / hh;
      const inner = Math.max(0.01, v / cm - border() * 2);
      it.w = inner + border() * 2;
      it.h = inner / ratio + border() * 2;
      break;
    }
    case 'rot': it.rot = (v * Math.PI) / 180; break;
    case 'frame': case 'mat': {
      // the frame or mat grows outwards: the picture's window keeps its size
      const { hw, hh } = windowOf(it);
      it[input.dataset.key].w = v / cm;
      it.w = hw * 2 + border() * 2;
      it.h = hh * 2 + border() * 2;
      break;
    }
    case 'depth': it.depth = v / cm; break;
    case 'shadow': it.shadow = v; break;
    case 'frame-color': it.frame.color = input.value; break;
    case 'mat-color': it.mat.color = input.value; break;
  }
  if (input.type === 'range') setOutput(input, input.dataset.key === 'shadow' ? v.toFixed(2) : input.value);
  if (input.dataset.key !== 'width') { // a wider frame or mat makes the whole wider: the width shown follows
    control('width').value = Math.round(it.w * cm);
    setOutput(control('width'), control('width').value);
  }
  render();
  clearTimeout(restTimer);
  restTimer = setTimeout(commit, 500);
}
for (const input of panel.querySelectorAll('.item-controls [data-key]')) {
  input.addEventListener('input', () => applyControl(input));
  input.addEventListener('change', () => { clearTimeout(restTimer); commit(); });
}

function removeSelected() {
  const i = comp.items.findIndex(it => it.id === selected);
  if (i < 0) return;
  begin();
  comp.items.splice(i, 1);
  selected = null;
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
  const it = itemOf(selected);
  if (!it) return;
  begin();
  const copy = { ...structuredClone(it), id: Math.random().toString(36).slice(2, 10), x: it.x + it.w * 1.1 };
  comp.items.push(copy);
  selected = copy.id;
  commit();
  showItem();
  render();
});

// ---- the wall's own controls ----
const heightInput = document.getElementById('planeHeight');
heightInput.addEventListener('input', () => {
  begin();
  comp.planeHeight = parseFloat(heightInput.value);
  setOutput(heightInput, heightInput.value);
  showItem(); // the sizes shown in cm follow
  clearTimeout(restTimer);
  restTimer = setTimeout(commit, 500);
});
document.getElementById('clearWall').addEventListener('click', () => {
  if (!comp.items.length) return;
  begin();
  comp.items = [];
  selected = null;
  commit();
  showItem();
  render();
  say('Wall cleared: Ctrl+Z brings it back');
});

// the wall straight on, with its pictures, at the photo's full detail
document.getElementById('saveImage').addEventListener('click', () => {
  const unit = Math.min(view.planePx, 8192 / Math.max(view.wall.w, view.wall.h));
  const w = Math.round(view.wall.w * unit), h = Math.round(view.wall.h * unit);
  const out = straighten(photoCanvas, view.q, w, h, view.f);
  drawComposition(out.getContext('2d'), comp, { unit, x0: view.wall.x0, y0: view.wall.y0, foot: view.foot }, images);
  out.toBlob(blob => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `room-${roomName}-zone-${zoneNumber}-wall.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');
});

// every wall's composition as JSON: copied, or downloaded as rooms/compositions.json
const compositionsJson = () => JSON.stringify(compositions, null, 2) + '\n';
bindCopyButton(document.getElementById('copyJson'), compositionsJson);
document.getElementById('downloadJson').addEventListener('click', e => {
  const blob = new Blob([compositionsJson()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'compositions.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  e.currentTarget.classList.add('is-saved');
  setTimeout(() => document.getElementById('downloadJson').classList.remove('is-saved'), 900);
});

// ---- pointer: pick, move, size, turn ----
let drag = null;
const snapOn = () => document.getElementById('c_snap').checked;

function hitHandle(x, y) {
  const it = itemOf(selected);
  if (!it) return null;
  const k = knobOf(it);
  if (Math.hypot(k[0] - x, k[1] - y) <= HANDLE + 3) return { kind: 'rotate', it };
  const c = cornersOf(it).findIndex(([cx, cy]) => Math.abs(cx - x) <= HANDLE + 2 && Math.abs(cy - y) <= HANDLE + 2);
  return c >= 0 ? { kind: 'resize', it, corner: c } : null;
}
function hitItem(x, y) {
  for (let i = comp.items.length - 1; i >= 0; i--) if (inside(comp.items[i], x, y)) return comp.items[i];
  return null;
}

// a centre snapped onto the plane's middle or another picture's centre or edge, if near
function snapCentre(it, X, Y) {
  if (!snapOn()) return [X, Y];
  const tol = SNAP_PX / layout.unit;
  const xs = [view.aspect / 2], ys = [0.5];
  for (const o of comp.items) {
    if (o === it) continue;
    xs.push(o.x, o.x - o.w / 2 - it.w / 2, o.x + o.w / 2 + it.w / 2, o.x - o.w / 2 + it.w / 2, o.x + o.w / 2 - it.w / 2);
    ys.push(o.y, o.y - o.h / 2 - it.h / 2, o.y + o.h / 2 + it.h / 2, o.y - o.h / 2 + it.h / 2, o.y + o.h / 2 - it.h / 2);
  }
  const near = (v, list) => list.reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), Infinity);
  const nx = near(X, xs), ny = near(Y, ys);
  return [Math.abs(nx - X) <= tol ? nx : X, Math.abs(ny - Y) <= tol ? ny : Y];
}

stage.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !view) return;
  const x = e.clientX, y = e.clientY;
  const handle = hitHandle(x, y);
  const it = handle?.it ?? hitItem(x, y);
  if (!it) { selected = null; showItem(); render(); return; }
  selected = it.id;
  begin();
  stage.setPointerCapture(e.pointerId);
  const [X, Y] = toWall(x, y);
  drag = { kind: handle?.kind ?? 'move', it, start: [X, Y], orig: structuredClone(it) };
  showItem();
  render();
});

stage.addEventListener('pointermove', e => {
  const x = e.clientX, y = e.clientY;
  if (!drag) {
    stage.dataset.hover = !view ? '' : hitHandle(x, y)?.kind ?? (hitItem(x, y) ? 'item' : '');
    return;
  }
  const [X, Y] = toWall(x, y);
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
  drag = null;
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  commit();
};
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.shiftKey ? redo() : undo(); e.preventDefault(); return; }
  if (mod && e.key.toLowerCase() === 'y') { redo(); e.preventDefault(); return; }
  if (e.key === 'Escape') { selected = null; showItem(); render(); return; }
  const it = itemOf(selected);
  if (!it) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { removeSelected(); e.preventDefault(); return; }
  const step = (e.shiftKey ? 10 : 1) / cmPerUnit();
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (move) {
    begin();
    it.x += move[0];
    it.y += move[1];
    render();
    clearTimeout(restTimer);
    restTimer = setTimeout(commit, 500);
    e.preventDefault();
  }
});

// ---- start ----
fineTune(panel);
foldSections(panel);
buildPicker();
addEventListener('resize', resize);

(async () => {
  const [zonesAll, comps] = await Promise.all([
    loadMerged('rooms/zones.json', ZONES_KEY),
    loadMerged('rooms/compositions.json', COMPOSITIONS_KEY),
  ]);
  compositions = comps;
  const list = zonesAll[roomName] || [];
  zone = list.find(z => z.id === zoneId);
  if (zone && !zone.plane && zone.planeOff) zone.plane = zone.planeOff; // switched off under the old eye: still its plane
  if (!zone?.plane) {
    resize();
    say(zone ? 'This zone has no perspective plane: add one on the main page' : 'No such zone: open the composer from the main page');
    return;
  }
  zoneNumber = list.indexOf(zone) + 1;
  document.title = `Wall Composer: room ${roomName}, zone ${zoneNumber}`;
  const room = ROOMS.find(r => r.name === roomName) ?? { src: `rooms/${roomName}.jpg` };
  try { photo = await loadImage(room.src); } catch { say(`Room ${roomName}'s photo would not load`); return; }
  const iw = photo.naturalWidth, ih = photo.naturalHeight;
  view = viewOf(zone, iw, ih);
  comp = structuredClone(compositions[roomName]?.[zoneId] ?? { planeHeight: DEFAULT_PLANE_HEIGHT, items: [] });
  comp.planeHeight ??= DEFAULT_PLANE_HEIGHT;
  heightInput.value = comp.planeHeight;
  setOutput(heightInput, heightInput.value);

  photoCanvas = document.createElement('canvas');
  photoCanvas.width = iw; photoCanvas.height = ih;
  photoCanvas.getContext('2d').drawImage(photo, 0, 0);
  const k = Math.min(1, BG_MAX_SIDE / (Math.max(view.wall.w, view.wall.h) * view.planePx));
  background = straighten(photoCanvas, view.q, Math.round(view.wall.w * view.planePx * k), Math.round(view.wall.h * view.planePx * k), view.f);
  resize();

  // the pictures it already holds
  await Promise.all(comp.items.map(it => loadPicture(it.src).then(img => images.set(it.src, img), () => say('A picture of this wall would not load'))));
  showItem();
  render();
})();

// another tab changed the compositions (an older composer on the same wall): follow it, unless mid-edit here
addEventListener('storage', e => {
  if (e.key !== COMPOSITIONS_KEY || pending !== null || !comp) return;
  try { compositions = JSON.parse(e.newValue) || {}; } catch { return; }
  const theirs = compositions[roomName]?.[zoneId];
  if (theirs) { comp = structuredClone(theirs); if (!itemOf(selected)) selected = null; showItem(); render(); }
});
