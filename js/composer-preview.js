/* The composer's room preview: the photo with the edited variant's compositions on every wall, as the main page shows
   them painted in (room-preview.js), on a lighter band above the rows, named "ROOM xx · VARIANT n"; the photo alone
   where the variant has none. Its two checkboxes on the name's line (eye level, people) add the camera's eye level
   (eye-level.js) and the room's people (rooms/people.json under what this browser placed), each kept for the tab.
   Drawn again a moment after a change (WAIT), at the size it shows (at most MAX_PX across).

   createRoomPreview({ byId, ctx, images, render, signal, state }) -> {
     heightFor(H)       // its height in css px for a stage H tall (0 without a photo)
     spaceFor(h)        // the room it takes above the rows, at that height
     place(cx, h)       // centred on cx, at that height (null h: none)
     draw()             // onto ctx, under the camera; built again first if it changed
     setPeople(all)     // the people of every room (people.json's shape), this room's shown
     destroy()
   }
   state() gives the composer's live values: { photo, dpr, cam, walls, variant, variantCount, roomName, zones } (zones:
   every room's, as loaded). */

import { drawRoomPreview } from './room-preview.js';
import { eyeLevel } from './eye-level.js';
import { shapeSrc } from './people.js';
import { loadImage } from './catalog.js';
import { keepForTab } from './helpers.js';

// its height a share of the stage's, within these, css px; its lighter band PAD round it; TOP above the band, room
// for its name
const SHARE = 0.26, MIN = 110, MAX = 280, PAD = 10, TOP = 30;
const WAIT = 150, MAX_PX = 1600; // ms after a change before it is drawn again; px across at most
const PEOPLE_SHOWN_KEY = 'discovery-museum:preview-people', EYE_SHOWN_KEY = 'discovery-museum:preview-eye';

export function createRoomPreview({ byId, ctx, images, render, signal, state }) {
  const preview = { base: null, canvas: null, key: '', timer: 0 };

  // the checkboxes, on the name's line: a click on them, not a press on the walls
  const peopleBox = byId('previewPeople'), eyeBox = byId('previewEye');
  const toggles = peopleBox.closest('.preview-toggles');
  keepForTab(peopleBox, PEOPLE_SHOWN_KEY);
  keepForTab(eyeBox, EYE_SHOWN_KEY);
  peopleBox.addEventListener('change', render);
  eyeBox.addEventListener('change', render);
  toggles.addEventListener('pointerdown', e => e.stopPropagation());
  toggles.addEventListener('dblclick', e => e.stopPropagation());

  function size() {
    const { dpr, cam } = state();
    const k = dpr * Math.min(cam.zoom, 2);
    const s = Math.min(1, MAX_PX / (preview.base.w * k));
    return [Math.max(1, Math.round(preview.base.w * k * s)), Math.max(1, Math.round(preview.base.h * k * s))];
  }
  const shownWalls = () => { const { walls, variant } = state(); return walls.filter(w => w.variant === variant).map(w => ({ zone: w.zone, comp: w.comp })); };

  // the camera's eye level, from every zone's plane; the checkbox's title says how it was found, or why there is none
  const eyeLabel = eyeBox.closest('label');
  const EYE_TITLE = eyeLabel.title;
  function eye() {
    const { photo, zones, roomName } = state();
    if (!photo) return null;
    const planes = (zones?.[roomName] || []).filter(z => z.plane).map(z => z.plane);
    const kept = eyeLevels[roomName]; // dragged on the main page (people.json's eyeLevel): it wins
    const found = kept && Number.isFinite(kept.v0) && Number.isFinite(kept.v1) ? { ...kept, walls: -1 } : eyeLevel(planes, (photo.naturalWidth || 1) / (photo.naturalHeight || 1));
    eyeLabel.title = !found ? `${EYE_TITLE}. None here: it needs a zone with a perspective plane on a wall seen at an angle`
      : found.walls < 0 ? `${EYE_TITLE}. Placed by hand`
      : found.walls > 1 ? `${EYE_TITLE}. Found from ${found.walls} walls`
      : `${EYE_TITLE}. Found from one wall, taking the camera as level`;
    return eyeBox.checked && found ? { v0: +found.v0.toFixed(4), v1: +found.v1.toFixed(4) } : null;
  }

  // the room's people; their silhouettes load once
  let roomPeople = [], peopleOpacity = 1, eyeLevels = {};
  const shapes = new Map(); // shape -> its silhouette, loaded (null while on its way)
  function setPeople(all) {
    roomPeople = Array.isArray(all?.[state().roomName]) ? all[state().roomName] : [];
    if (typeof all?.opacity === 'number') peopleOpacity = all.opacity;
    eyeLevels = all?.eyeLevel && typeof all.eyeLevel === 'object' ? all.eyeLevel : {};
    for (const n of new Set(roomPeople.map(p => p.shape))) {
      if (shapes.has(n)) continue;
      shapes.set(n, null);
      loadImage(shapeSrc(n)).then(img => { shapes.set(n, img); render(); }, () => {});
    }
    render();
  }
  const people = () => (peopleBox.checked ? { list: roomPeople, shapes, opacity: peopleOpacity, loaded: [...shapes.values()].filter(Boolean).length } : null);

  function keyNow() {
    const p = people();
    return JSON.stringify([size(), images.size, shownWalls().map(({ zone, comp }) => [zone.points, zone.plane, zone.pad, zone.soft, comp]), p && [p.list, p.opacity, p.loaded], eye()]);
  }
  function build() {
    preview.timer = 0;
    if (signal.aborted || !preview.base) return;
    const key = keyNow();
    const [pw, ph] = size();
    const c = preview.canvas?.width === pw && preview.canvas.height === ph ? preview.canvas : Object.assign(document.createElement('canvas'), { width: pw, height: ph });
    drawRoomPreview(c, state().photo, shownWalls(), images, people(), eye());
    preview.canvas = c;
    preview.key = key;
    render();
  }

  function draw() {
    const { photo, dpr, cam, variant, variantCount, roomName } = state();
    if (!preview.base || !photo) return;
    if (!preview.timer && keyNow() !== preview.key) preview.timer = setTimeout(build, preview.canvas ? WAIT : 0);
    const z = cam.zoom, b = preview.base;
    const x = b.x * z + cam.x, y = b.y * z + cam.y, w = b.w * z, h = b.h * z, pad = PAD * z;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#3a3a3a'; // lighter than the stage
    ctx.fillRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
    ctx.drawImage(preview.canvas ?? photo, x, y, w, h);
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillText(variantCount > 1 ? `ROOM ${roomName} · VARIANT ${variant + 1}` : `ROOM ${roomName}`, x - pad, y - pad - 6);
    // the checkboxes on the name's line, their right edge on the picture's band
    toggles.hidden = false;
    toggles.style.left = `${x + w + pad - toggles.offsetWidth}px`;
    toggles.style.top = `${y - pad - 11 - toggles.offsetHeight / 2}px`;
  }

  return {
    heightFor: H => (state().photo ? Math.round(Math.min(MAX, Math.max(MIN, H * SHARE))) : 0),
    spaceFor: h => (h ? TOP + h + PAD * 2 : 0),
    place(cx, h) {
      const { photo } = state();
      const w = h * photo?.naturalWidth / (photo?.naturalHeight || 1);
      preview.base = h ? { x: cx - w / 2, y: TOP + PAD, w, h } : null;
    },
    draw,
    setPeople,
    destroy() { clearTimeout(preview.timer); },
  };
}
