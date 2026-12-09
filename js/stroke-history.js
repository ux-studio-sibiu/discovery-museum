// Undo and redo for brush strokes (the main page). A step is one stroke, from press to release, with what it set off:
// the pictures it filled in, a wall it turned to another variant, the people it let in. For each zone the stroke
// painted, the step keeps the zone's canvases (its paint layer, its touches, its base) as they were, cut to the part
// the stroke and its fills reached (the whole zone's box when the wall turned), and the page's own state (readState:
// the ink, the people, the found pictures, the variants). Undo puts that back; what it replaces is kept for redo,
// read at that moment (fills still running are finished first, so the redo has them whole).
//
//   const history = createStrokeHistory({ limit, layersOf, setBase, settle, readState, writeState, onChange });
//   history.begin()                 // a stroke starts
//   history.touch(id, box)          // before its first dab in zone id (box: the zone's box on the canvas)
//   history.grow(id, rect)          // a dab laid, or a fill started, there
//   history.end(turnedIds)          // the stroke done (its reveals and turns made): kept as a step, if it painted
//   history.undo() / redo()         // false when there is nothing to take back / bring back
//   history.reset()                 // gone: another room, the walls cleared, the window resized
//
// layersOf(id) -> { layer, touch, base? } the zone's canvases as they are; setBase(id, on) makes or drops its base;
// settle(id?) finishes the fills running (in that zone, or all); onChange() when undo / redo become (un)available.

const area = r => r.w > 0 && r.h > 0;
function cut(canvas, r) {
  const c = document.createElement('canvas');
  c.width = r.w; c.height = r.h;
  c.getContext('2d').drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}
function put(canvas, img, r) {
  const g = canvas.getContext('2d');
  g.clearRect(r.x, r.y, r.w, r.h);
  g.drawImage(img, r.x, r.y);
}
// a box { x0, y0, x1, y1 } as whole pixels { x, y, w, h }, inside the canvas
function pixels(b, W, H) {
  const x = Math.max(0, Math.floor(b.x0)), y = Math.max(0, Math.floor(b.y0));
  return { x, y, w: Math.min(W, Math.ceil(b.x1)) - x, h: Math.min(H, Math.ceil(b.y1)) - y };
}
const union = (a, b) => (a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : { ...b });

export function createStrokeHistory({ limit = 20, layersOf, setBase, settle, readState, writeState, onChange = () => {} }) {
  let past = [], future = [];
  let step = null; // the stroke under way: { state, zones: Map id -> { box, reach, before } }

  // the zone's canvases cut to r: { layer, touch, base (null: it has none) }
  const read = (id, r) => { const l = layersOf(id); return { layer: cut(l.layer, r), touch: cut(l.touch, r), base: l.base ? cut(l.base, r) : null }; };
  const apply = (s, which) => {
    for (const [id, z] of s.zones) {
      const imgs = z[which];
      if (!imgs) continue;
      const l = layersOf(id);
      if (!l) continue; // the zone was deleted since
      put(l.layer, imgs.layer, z.rect);
      put(l.touch, imgs.touch, z.rect);
      if (imgs.base) put(setBase(id, true), imgs.base, z.rect);
      else setBase(id, false);
    }
    writeState(which === 'before' ? s.state : s.stateAfter);
  };

  const api = {
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    begin() { step = { state: readState(), zones: new Map() }; },
    touch(id, box) {
      if (!step || step.zones.has(id) || !layersOf(id)) return;
      const { width: W, height: H } = layersOf(id).layer;
      const r = pixels(box, W, H);
      if (!area(r)) return;
      settle(id); // its pictures still filling in finish first: the step keeps them whole, not half laid
      step.zones.set(id, { box: r, reach: null, before: read(id, r) });
    },
    grow(id, rect) {
      const z = step?.zones.get(id);
      if (z) z.reach = union(z.reach, rect);
    },
    end(turned = []) {
      const s = step;
      step = null;
      if (!s) return;
      for (const [id, z] of [...s.zones]) {
        // the part it reached, inside the zone's box; all of it when the wall turned (its layers moved)
        const b = z.box;
        let r = b;
        if (!turned.includes(id)) {
          if (!z.reach) { s.zones.delete(id); continue; }
          const p = pixels(z.reach, b.x + b.w, b.y + b.h);
          r = { x: Math.max(p.x, b.x), y: Math.max(p.y, b.y) };
          r.w = Math.min(p.x + p.w, b.x + b.w) - r.x;
          r.h = Math.min(p.y + p.h, b.y + b.h) - r.y;
          if (!area(r)) { s.zones.delete(id); continue; }
        }
        const from = { x: r.x - b.x, y: r.y - b.y, w: r.w, h: r.h };
        const before = z.before;
        z.rect = r;
        z.before = { layer: cut(before.layer, from), touch: cut(before.touch, from), base: before.base ? cut(before.base, from) : null };
        delete z.box; delete z.reach;
      }
      if (!s.zones.size) return; // it painted nothing
      past.push(s);
      if (past.length > limit) past.shift();
      future = [];
      onChange();
    },
    undo() {
      if (step || !past.length) return false;
      settle();
      const s = past.pop();
      for (const [id, z] of s.zones) if (layersOf(id)) z.after = read(id, z.rect);
      s.stateAfter = readState();
      apply(s, 'before');
      future.push(s);
      onChange();
      return true;
    },
    redo() {
      if (step || !future.length) return false;
      settle();
      const s = future.pop();
      apply(s, 'after');
      past.push(s);
      onChange();
      return true;
    },
    reset() {
      const had = past.length || future.length;
      past = []; future = []; step = null;
      if (had) onChange();
    },
  };
  return api;
}
