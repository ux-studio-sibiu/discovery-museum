/* People: black silhouettes standing in a room, for scale (people/person-N.svg). Each is an <img> with its feet on a
   point of the photo, kept in shares of the photo (u, v) like the zones, so it stays put under any crop, and a height
   in shares of the photo's height. Their order is their number: 1 comes in first.

   Placing them (setEditing(true)): all show, each with its number; a press on one picks it and drags it by its feet;
   the two square handles at its top corners size it, its feet staying put; the wheel over the picked one sizes it too.
   Delete removes it, F (or the flip button over its head) mirrors it, the arrows nudge it (Shift: further), Esc lets go. A press on bare ground lets go
   too. Painting: they are hidden until the page lets them in (reveal), and fade in.

   createPeople({ layer, toPx, toUv, onChange, onPick }) -> {
     set(list)          // [{ id, shape, u, v, h, flip? }]: a room's people, replacing the last (none let in)
     list               // the current people, in order (the same objects; onChange(list) after each change)
     place()            // laid out again (the window or the photo changed)
     add(shape)         // one more, last, in the middle of the floor, picked
     pick(p)            // pick one (null: none); onPick(p) whenever the pick changes
     picked             // the one picked, or null
     move(from, to)     // reorder: the person at index from goes to index to
     remove(p)
     reveal(n)          // the first n let in (fading in); fewer fade out again
     show(list)         // exactly these let in, whichever they are; the others fade out
     isShown(p)
     setEditing(on)
     key(e)             // a key while placing: true if it was used
     clear()            // every person gone
   } */

// people/person-1.svg ... person-23.svg, traced from three sheets of silhouettes (tools/trace-people.mjs): 1-7 loose
// figures, 8-18 and 19-23 more lifelike
import { round4 as round } from './helpers.js';

export const SHAPES = 23;
export const shapeSrc = n => `people/person-${n}.svg`;

const MIN_H = 0.03, MAX_H = 1.2; // shares of the photo's height

export function createPeople({ layer, toPx, toUv, onChange, onPick }) {
  const api = { list: [], get picked() { return picked; } };
  let editing = false;
  let picked = null; // the person picked, while placing
  let drag = null;
  let shown = new Set(); // the people let in while painting
  const els = new Map(); // person -> element

  // css px per share of the photo's height
  const photoH = () => toPx(0, 1)[1] - toPx(0, 0)[1];
  const changed = () => onChange?.(api.list);

  function elementFor(p) {
    const el = document.createElement('div');
    el.className = 'person';
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = shapeSrc(p.shape);
    const badge = document.createElement('span'); // its number, shown while placing
    badge.className = 'badge';
    el.append(img, badge);
    for (const side of ['left', 'right']) {
      const h = document.createElement('span');
      h.className = `handle ${side}`;
      h.dataset.handle = side;
      el.append(h);
    }
    // over its head, shown on the picked one: mirrors it, as F does
    const flipBtn = document.createElement('button');
    flipBtn.type = 'button';
    flipBtn.className = 'flip-btn';
    flipBtn.title = 'Flip horizontally (F)';
    flipBtn.setAttribute('aria-label', 'Flip horizontally');
    el.append(flipBtn);
    el.addEventListener('pointerdown', e => down(e, p));
    return el;
  }

  function placeOne(p) {
    const el = els.get(p);
    if (!el) return;
    const [x, y] = toPx(p.u, p.v);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.height = `${p.h * photoH()}px`;
    el.classList.toggle('is-flipped', !!p.flip);
    el.classList.toggle('is-picked', editing && p === picked);
    const i = api.list.indexOf(p);
    el.querySelector('.badge').textContent = i + 1;
    el.classList.toggle('is-shown', shown.has(p));
  }
  api.place = () => { for (const p of api.list) placeOne(p); };

  api.set = list => {
    layer.replaceChildren();
    els.clear();
    picked = null;
    shown = new Set();
    api.list = (list || []).map(p => ({ ...p }));
    for (const p of api.list) {
      const el = elementFor(p);
      els.set(p, el);
      layer.append(el);
    }
    api.place();
    onPick?.(null);
  };

  function pick(p) {
    const was = picked;
    picked = p;
    if (p) layer.append(els.get(p)); // in front of the others
    api.place();
    if (p !== was) onPick?.(p);
  }
  api.pick = pick;

  api.move = (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= api.list.length || to >= api.list.length) return;
    const [p] = api.list.splice(from, 1);
    api.list.splice(to, 0, p);
    api.place();
    changed();
  };

  api.reveal = n => api.show(api.list.slice(0, Math.max(0, n)));
  // exactly these let in (any of them, in any order): the others fade out
  api.show = list => {
    const next = new Set(list);
    if (next.size === shown.size && [...next].every(p => shown.has(p))) return;
    shown = next;
    api.place();
  };
  api.isShown = p => shown.has(p);

  api.add = shape => {
    const p = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, shape, u: 0.5, v: 0.88, h: 0.3 };
    // the middle of the window, on the floor: where the window shows the photo
    const [u] = toUv(innerWidth / 2, innerHeight / 2);
    p.u = round(Math.min(0.95, Math.max(0.05, u)));
    api.list.push(p);
    const el = elementFor(p);
    els.set(p, el);
    layer.append(el);
    pick(p);
    changed();
    return p;
  };

  api.clear = () => { api.set([]); changed(); };

  function remove(p) {
    api.list.splice(api.list.indexOf(p), 1);
    els.get(p)?.remove();
    els.delete(p);
    shown.delete(p);
    if (picked === p) pick(null);
    api.place(); // the others' numbers follow
    changed();
  }
  api.remove = remove;

  api.setEditing = on => {
    editing = on;
    layer.classList.toggle('is-placing', on);
    if (!on) pick(null);
    api.place();
  };

  // ---- the pointer: a person is dragged by its feet; a top handle sizes it about its feet ----
  function down(e, p) {
    if (!editing || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.target.closest('.flip-btn')) { flip(p); return; } // a press, not a drag
    pick(p);
    const handle = e.target.dataset.handle;
    const [fx, fy] = toPx(p.u, p.v);
    drag = { p, kind: handle ? 'size' : 'move', id: e.pointerId, from: [e.clientX, e.clientY], feet: [fx, fy], h: p.h };
    els.get(p).setPointerCapture(e.pointerId);
  }
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const { p } = drag;
    const dx = e.clientX - drag.from[0], dy = e.clientY - drag.from[1];
    if (drag.kind === 'move') {
      [p.u, p.v] = toUv(drag.feet[0] + dx, drag.feet[1] + dy).map(round);
    } else {
      // the top's height over the feet sets the size
      const top = drag.feet[1] - drag.h * photoH() + dy;
      p.h = round(Math.min(MAX_H, Math.max(MIN_H, (drag.feet[1] - top) / photoH())));
    }
    placeOne(p);
  });
  const up = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    changed();
  };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);

  // a press on bare ground while placing lets go of the picked one
  layer.parentElement.addEventListener('pointerdown', e => {
    if (editing && !e.target.closest('.person') && picked) pick(null);
  });

  // the wheel over the picked one sizes it, about its feet
  let wheelTimer = 0;
  layer.addEventListener('wheel', e => {
    const el = e.target.closest('.person');
    if (!editing || !picked || el !== els.get(picked)) return;
    e.preventDefault();
    e.stopPropagation();
    picked.h = round(Math.min(MAX_H, Math.max(MIN_H, picked.h * Math.exp(-e.deltaY * 0.0015))));
    placeOne(picked);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(changed, 300);
  }, { passive: false });

  // mirrored left to right; kept only while it is (flip: true), as the saved people have it
  function flip(p) {
    p.flip = !p.flip;
    if (!p.flip) delete p.flip;
    placeOne(p);
    changed();
  }

  api.key = e => {
    if (!editing || !picked) return false;
    if (e.key === 'Escape') { pick(null); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { remove(picked); return true; }
    if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) { flip(picked); return true; }
    const step = e.shiftKey ? 10 : 1; // css px
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!move) return false;
    const [x, y] = toPx(picked.u, picked.v);
    [picked.u, picked.v] = toUv(x + move[0] * step, y + move[1] * step).map(round);
    placeOne(picked);
    changed();
    return true;
  };

  return api;
}
