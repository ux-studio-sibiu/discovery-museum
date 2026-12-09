/* Zones: polygons drawn by hand over a room photo, one per wall (up to MAX a room). A stroke paints every zone it
   passes over, each with its own artwork (main.js partFor).

   Points are kept as shares of the photo's own width and height (u, v), so a zone stays on its wall whatever the
   window's size and however the photo is cropped to cover it. The page hands over the two conversions.

   Editing, after cubism's node editing (itself after Archicad's 2D lines), kept to what drawing walls needs:
   - click on empty ground: start a zone, then click each corner; click the first corner, double-click or Enter closes it
   - Backspace takes the last corner back, Esc drops the draft
   - drag a corner to move it; drag inside a zone to move the whole zone
   - drag an edge to move it parallel to itself, its ends sliding along the neighbouring edges
   - drag the small handle halfway along an edge to pull a new corner out of it; double-click an edge adds one too
   - corners snap to the other zones' corners (shared wall edges) and to their own first corner
   - right-click (or Alt-click) a corner removes it (3 at least)
   - Delete removes the picked zone
   - a zone's perspective plane (togglePlane shows / hides it; always in use): drag its square corners to where a rectangle on
     that wall shows in the photo; corners snap to the zones' corners
   - drag a blue plane edge to move it parallel, as a zone's edge (it stops short of collapsing: a plane keeps four)

   createZoneEditor({ svg, toPx, toUv, onChange, onMessage }) -> { zones, setZones, setEditing, zoneAt,
   select, remove, down, move, up, dblclick, contextmenu, key, render } */

import { squareToQuad, apply, cornersOf } from './homography.js';

export const MAX = 5;
const NODE_HIT = 9; // px: how near a corner counts as on it
const EDGE_HIT = 7; // px: how near an edge counts as on it
const SNAP = 11; // px: how near another corner pulls a point onto it
const MERGE = 8; // px: neighbouring corners of a zone closer than this become one
const HISTORY = 100; // undo steps kept
export const DEFAULT_SOFT = 0.04; // a zone's soft edge: how far in from its outline the paint fades, as a share of the photo's height
// a zone's id: stable through edits and undo (the page keeps each zone's paint by it), made fresh on each load
const newId = () => Math.random().toString(36).slice(2, 10);

const SVG_NS = 'http://www.w3.org/2000/svg';

export function pointInPolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function createZoneEditor({ svg, toPx, toUv, onChange = () => {}, onMessage = () => {} }) {
  const ed = {
    zones: [], // [{ points: [[u, v], ...] }]
    editing: false,
    selected: -1,
    lastSoft: DEFAULT_SOFT, // what a new zone starts with: the value last set
    lastPad: 0, // likewise its padding
  };
  let draft = null; // [[u, v], ...] while a zone is being drawn
  let hover = null; // the pointer, px
  let drag = null; // { kind: 'node' | 'move', zone, i, start, orig }

  const px = zone => zone.points.map(([u, v]) => toPx(u, v));

  // every corner but those of zone `skip` (and corner `skipNode` of it), as px
  function corners(skip = -1, skipNode = -1) {
    const out = [];
    ed.zones.forEach((z, zi) => px(z).forEach((p, i) => { if (zi !== skip || (skipNode >= 0 && i !== skipNode)) out.push(p); }));
    return out;
  }

  function snap(p, skip = -1, skipNode = -1, extra = []) {
    let best = null, bestD = SNAP;
    for (const c of [...corners(skip, skipNode), ...extra]) {
      const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
      if (d < bestD) { best = c; bestD = d; }
    }
    return best ? [best[0], best[1]] : p;
  }

  function hitNode(p) {
    // the picked zone first, so its corners win where zones share one
    const order = ed.zones.map((_, i) => i).sort((a, b) => (b === ed.selected) - (a === ed.selected));
    for (const zi of order) {
      const pts = px(ed.zones[zi]);
      for (let i = 0; i < pts.length; i++) if (Math.hypot(pts[i][0] - p[0], pts[i][1] - p[1]) < NODE_HIT) return { zone: zi, i };
    }
    return null;
  }

  // the handle halfway along each edge: dragging it inserts a corner there
  function hitMid(p) {
    for (let zi = 0; zi < ed.zones.length; zi++) {
      const pts = px(ed.zones[zi]);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if (Math.hypot((a[0] + b[0]) / 2 - p[0], (a[1] + b[1]) / 2 - p[1]) < NODE_HIT) return { zone: zi, i };
      }
    }
    return null;
  }

  // what the pointer is over, for the cursor and the highlight
  ed.hoverKind = p => (draft ? 'draft' : hitPlane(p) >= 0 ? 'plane' : hitPlaneEdge(p) >= 0 ? 'edge' : hitNode(p) ? 'node' : hitMid(p) ? 'mid' : hitEdge(p) ? 'edge' : ed.zoneAt(p[0], p[1]) >= 0 ? 'zone' : 'empty');

  // ---- the perspective plane: four corners standing for a rectangle on the zone's wall (top left, top right,
  // bottom right, bottom left), shown and edited for the picked zone only. Strokes in the zone paint the picture
  // laid onto it (warp.js). ----
  const planePx = z => z.plane.map(([u, v]) => toPx(u, v));
  function hitPlane(p) {
    const z = ed.zones[ed.selected];
    if (!planeShown(z) || !ed.editing) return -1;
    const q = planePx(z);
    for (let i = 0; i < 4; i++) if (Math.hypot(q[i][0] - p[0], q[i][1] - p[1]) < NODE_HIT) return i;
    return -1;
  }
  // the picked zone's plane edge under a point (i: from corner i to corner i + 1), or -1
  function hitPlaneEdge(p) {
    const z = ed.zones[ed.selected];
    if (!planeShown(z) || !ed.editing) return -1;
    const q = planePx(z);
    for (let i = 0; i < 4; i++) if (segmentDistance(p[0], p[1], q[i], q[(i + 1) % 4]) < EDGE_HIT) return i;
    return -1;
  }
  // a new plane: the zone's own four corners where it has four, else its bounding box
  function planeFor(z) {
    const p = px(z);
    let q;
    if (p.length === 4) q = cornersOf(p);
    else {
      const xs = p.map(c => c[0]), ys = p.map(c => c[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      q = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    }
    return q.map(c => toUv(...c));
  }

  // the plane shown or hidden for zone i: only its blue outline and handles while drawing zones. Hidden or not, the
  // zone paints through it and its wall can be composed. A zone without one (from before every zone had one) gets
  // one now, shown.
  ed.togglePlane = i => {
    const z = ed.zones[i];
    if (!z) return;
    ed.selected = i;
    begin();
    if (!z.plane) { z.plane = planeFor(z); delete z.planeHidden; }
    else if (z.planeHidden) delete z.planeHidden;
    else z.planeHidden = true;
    commit();
  };
  const planeShown = z => !!z?.plane && !z.planeHidden;

  function hitEdge(p) {
    for (let zi = 0; zi < ed.zones.length; zi++) {
      const pts = px(ed.zones[zi]);
      for (let i = 0; i < pts.length; i++) {
        if (segmentDistance(p[0], p[1], pts[i], pts[(i + 1) % pts.length]) < EDGE_HIT) return { zone: zi, i };
      }
    }
    return null;
  }

  // the zone under a point, px; the picked one first where they overlap
  ed.zoneAt = (x, y) => {
    if (ed.selected >= 0 && pointInPolygon(px(ed.zones[ed.selected]), x, y)) return ed.selected;
    for (let zi = ed.zones.length - 1; zi >= 0; zi--) if (pointInPolygon(px(ed.zones[zi]), x, y)) return zi;
    return -1;
  };

  ed.setZones = list => {
    ed.zones = (list || []).map(z => ({
      id: z.id || newId(), points: z.points.map(p => [...p]), soft: z.soft ?? DEFAULT_SOFT, pad: z.pad ?? 0,
      // a plane switched off under the old eye (planeOff) comes back in use, hidden
      ...(z.plane || z.planeOff ? { plane: (z.plane || z.planeOff).map(p => [...p]) } : {}),
      ...(z.planeHidden || (!z.plane && z.planeOff) ? { planeHidden: true } : {}),
      ...(z.stretch && z.stretch !== 1 ? { stretch: z.stretch } : {}), // its wall's width correction (the composer)
    }));
    // every zone paints through a plane: one from before that rule gets one now, from its own corners
    for (const z of ed.zones) if (!z.plane) z.plane = planeFor(z);
    ed.selected = -1;
    draft = null;
    drag = null;
    history.past = []; // another room: its own history
    history.future = [];
    ed.render();
  };
  ed.setEditing = on => {
    ed.editing = on;
    if (!on) { draft = null; drag = null; }
    ed.render();
  };
  ed.select = i => { ed.selected = i; ed.render(); onChange('select'); };
  ed.remove = i => {
    begin();
    ed.zones.splice(i, 1);
    ed.selected = -1;
    commit();
  };

  // ---- every edit: begin() before it, commit() after. commit merges corners that ended up on top of each other and
  // keeps the zones as they were for undo (up to HISTORY steps; a room change starts a new history) ----

  const history = { past: [], future: [] };
  let pending = null; // the zones as they were when the edit began
  const snapshot = () => JSON.stringify(ed.zones);
  function begin() { pending = snapshot(); }

  // neighbouring corners closer than MERGE px become one (a zone keeps three at least); `keep` is the corner being
  // dragged, which stays where it was put
  function mergeClose(zi, keep = -1) {
    const z = ed.zones[zi];
    if (!z) return;
    for (let i = 0; i < z.points.length && z.points.length > 3; i++) {
      const j = (i + 1) % z.points.length;
      const a = toPx(...z.points[i]), b = toPx(...z.points[j]);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= MERGE) continue;
      const gone = j === keep ? i : j;
      z.points.splice(gone, 1);
      if (keep > gone) keep--;
      i = -1; // look again from the start: the merged corner may now sit on its other neighbour
    }
  }

  function commit(zone = -1, keep = -1) {
    if (zone >= 0) mergeClose(zone, keep);
    const now = snapshot();
    if (pending !== null && pending !== now) {
      history.past.push(pending);
      if (history.past.length > HISTORY) history.past.shift();
      history.future = [];
    }
    pending = null;
    ed.render();
    onChange('edit');
  }

  function restore(state) {
    ed.zones = JSON.parse(state);
    if (ed.selected >= ed.zones.length) ed.selected = -1;
    drag = null;
    ed.render();
    onChange('edit');
  }

  // undo takes back a corner of a zone still being drawn first, then the edits before it
  ed.undo = () => {
    if (draft) {
      draft.pop();
      if (!draft.length) draft = null;
      ed.render();
      onChange('select');
      return true;
    }
    if (!history.past.length) return false;
    history.future.push(snapshot());
    restore(history.past.pop());
    return true;
  };
  ed.redo = () => {
    if (!history.future.length) return false;
    history.past.push(snapshot());
    restore(history.future.pop());
    return true;
  };
  // soft edges: the picked zone's, or every zone's in the room when none is picked. Live while the slider moves
  // (onChange 'soft'), one undo step when it is let go (done)
  ed.setSoft = (value, done) => {
    if (pending === null) begin();
    ed.lastSoft = value;
    for (const [i, z] of ed.zones.entries()) if (ed.selected < 0 || i === ed.selected) z.soft = value;
    if (done) commit(); else onChange('soft');
  };
  ed.softOf = () => (ed.selected >= 0 ? ed.zones[ed.selected].soft : ed.zones[0]?.soft ?? ed.lastSoft);

  // padding: a hard edge set in from the outline (same units as the soft edge, which then starts from it). The
  // picked zone's, or every zone's when none is picked; live while it moves, one undo step once it rests.
  ed.setPad = (value, done) => {
    if (pending === null) begin();
    ed.lastPad = value;
    for (const [i, z] of ed.zones.entries()) if (ed.selected < 0 || i === ed.selected) z.pad = value;
    if (done) commit(); else onChange('soft');
  };
  ed.padOf = () => (ed.selected >= 0 ? ed.zones[ed.selected].pad ?? 0 : ed.zones[0]?.pad ?? ed.lastPad);

  ed.canUndo = () => !!draft || history.past.length > 0;
  ed.canRedo = () => history.future.length > 0;

  function close() {
    if (!draft || draft.length < 3) { onMessage('A zone needs three corners at least'); return; }
    begin();
    // every zone paints through a perspective plane: it starts on the zone's own corners, ready to be placed
    const z = { id: newId(), points: draft, soft: ed.lastSoft, pad: ed.lastPad };
    z.plane = planeFor(z);
    ed.zones.push(z);
    ed.selected = ed.zones.length - 1;
    draft = null;
    commit(ed.selected);
  }

  // ---- pointer (px, the stage's own coordinates) ----

  ed.down = (p, e) => {
    if (draft) {
      const first = toPx(...draft[0]);
      if (draft.length >= 3 && Math.hypot(first[0] - p[0], first[1] - p[1]) < NODE_HIT) { close(); return; }
      // a corner on top of the last one is the same corner: nothing to add
      const last = toPx(...draft[draft.length - 1]);
      if (Math.hypot(last[0] - p[0], last[1] - p[1]) < MERGE) return;
      draft.push(toUv(...snap(p, -1, -1, [first])));
      ed.render();
      onChange('select');
      return;
    }
    // the picked zone's plane corners come first: they may sit on the zone's own corners
    const pc = hitPlane(p);
    if (pc >= 0) {
      begin();
      drag = { kind: 'plane', zone: ed.selected, i: pc };
      ed.render();
      return;
    }
    // then its blue edges, moved parallel as a zone's are; drawn over the zone's, they take the press where the two
    // lie together (hide the plane to reach the zone's edge under it)
    const pe = hitPlaneEdge(p);
    if (pe >= 0) {
      begin();
      drag = { kind: 'plane-edge', zone: ed.selected, i: pe, start: p, orig: planePx(ed.zones[ed.selected]) };
      ed.render();
      return;
    }
    const node = hitNode(p);
    if (node) {
      ed.selected = node.zone;
      if (e.altKey) { removeNode(node); return; }
      begin();
      drag = { kind: 'node', ...node };
      ed.render();
      onChange('select');
      return;
    }
    const mid = hitMid(p);
    if (mid) {
      // a new corner halfway along the edge, already in hand
      begin();
      ed.zones[mid.zone].points.splice(mid.i + 1, 0, toUv(...p));
      ed.selected = mid.zone;
      drag = { kind: 'node', zone: mid.zone, i: mid.i + 1 };
      ed.render();
      onChange('select');
      return;
    }
    // on an edge: it moves parallel to itself, its two corners sliding along the neighbouring edges (a press just
    // outside the fill lands here too, so it never starts a new zone by accident)
    const edge = hitEdge(p);
    if (edge) {
      ed.selected = edge.zone;
      begin();
      drag = { kind: 'edge', zone: edge.zone, i: edge.i, start: p, orig: px(ed.zones[edge.zone]) };
      ed.render();
      onChange('select');
      return;
    }
    // inside a zone: the whole zone moves
    const zi = ed.zoneAt(p[0], p[1]);
    if (zi >= 0) {
      ed.selected = zi;
      begin();
      // its plane, if it has one, goes with it
      drag = { kind: 'move', zone: zi, start: p, orig: px(ed.zones[zi]), origPlane: ed.zones[zi].plane ? planePx(ed.zones[zi]) : null };
      ed.render();
      onChange('select');
      return;
    }
    const wasSelected = ed.selected;
    ed.selected = -1;
    if (ed.zones.length >= MAX) {
      onMessage(`${MAX} zones is the most a room has: delete one first`);
      ed.render();
      if (wasSelected >= 0) onChange('select');
      return;
    }
    draft = [toUv(...snap(p))];
    ed.render();
    if (wasSelected >= 0) onChange('select');
  };

  ed.move = p => {
    hover = p;
    if (drag?.kind === 'node') {
      ed.zones[drag.zone].points[drag.i] = toUv(...snap(p, drag.zone, drag.i));
    } else if (drag?.kind === 'move') {
      const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
      ed.zones[drag.zone].points = drag.orig.map(([x, y]) => toUv(x + dx, y + dy));
      if (drag.origPlane) ed.zones[drag.zone].plane = drag.origPlane.map(([x, y]) => toUv(x + dx, y + dy));
    } else if (drag?.kind === 'edge' || drag?.kind === 'plane-edge') {
      moveEdge(p);
    } else if (drag?.kind === 'plane') {
      // snapping to any zone's corners: a plane corner usually sits on a wall's corner
      ed.zones[drag.zone].plane[drag.i] = toUv(...snap(p));
    }
    if (ed.editing) ed.render();
    // mid-drag, a shape changed: what follows it live (the edge masks, the composer) can redraw; the undo step and
    // everything else wait for the drop ('edit')
    if (['node', 'move', 'edge', 'plane-edge', 'plane'].includes(drag?.kind)) onChange('drag');
  };

  // The dragged edge keeps its direction and moves only across itself (the pointer's travel along the edge's normal);
  // each end becomes where the moved line meets the edge before / after it, so the neighbours keep their direction
  // too. A neighbour parallel to the edge (no meeting point) lets that end simply shift with it.
  // The same for a zone's outline (drag.kind 'edge') and for its plane ('plane-edge'). Worked out each time from the
  // shape as it was when the drag began, so going back undoes what going on did.
  //
  // Nothing may hang off inside out. When the moved line passes the far corner of a neighbouring edge, that edge is
  // used up: its corner goes, and the end carries on along the next edge round the outline (a zone keeps three corners
  // at least). When the two ends cross, the edge has shrunk to nothing: both ends sit where the lines they slide on
  // meet, one corner (merged on release). A plane must keep its four corners, so its edge simply goes no further.
  function moveEdge(p) {
    const onPlane = drag.kind === 'plane-edge';
    const pts = drag.orig, n = pts.length, i = drag.i, j = (i + 1) % n;
    const a = pts[i], b = pts[j];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len; // the edge's normal
    const d = (p[0] - drag.start[0]) * nx + (p[1] - drag.start[1]) * ny;
    const a2 = [a[0] + nx * d, a[1] + ny * d], b2 = [b[0] + nx * d, b[1] + ny * d];
    const removed = new Set();

    // one end: from corner `start`, stepping round the outline (-1 back from a, +1 on from b), the first neighbouring
    // edge the moved line meets within or beyond its near part; corners it cuts off on the way are removed
    const endFrom = (start, step, other) => {
      let k = start;
      for (;;) {
        const far = (k + step + n) % n; // the neighbouring edge runs from `far` to corner k
        const canDrop = !onPlane && far !== other && !removed.has(far) && n - removed.size - 1 >= 3;
        const q = meet(a2, b2, pts[far], pts[k]);
        if (!q) {
          // parallel to the moved line: passed already (it lies between where the edge was and where it is now), it is
          // cut off too; else the end shifts across with the line
          const s = (pts[far][0] - a[0]) * nx + (pts[far][1] - a[1]) * ny;
          if (canDrop && Math.sign(s) === Math.sign(d) && Math.abs(s) < Math.abs(d)) { removed.add(far); k = far; continue; }
          const sk = (pts[k][0] - a[0]) * nx + (pts[k][1] - a[1]) * ny;
          return { q: [pts[k][0] + nx * (d - sk), pts[k][1] + ny * (d - sk)], line: [pts[far], pts[k]], t: 1 };
        }
        const ex = pts[k][0] - pts[far][0], ey = pts[k][1] - pts[far][1];
        const t = ((q[0] - pts[far][0]) * ex + (q[1] - pts[far][1]) * ey) / (ex * ex + ey * ey || 1); // 0 at far, 1 at k
        if (t >= 0 || !canDrop) return { q, line: [pts[far], pts[k]], t };
        removed.add(far); // passed: that corner is cut off
        k = far;
      }
    };
    const A = endFrom(i, -1, j);
    const B = endFrom(j, 1, i);
    if (onPlane && (A.t < 0.02 || B.t < 0.02)) return; // a plane would lose a corner: it goes no further

    let newA = A.q, newB = B.q;
    // the ends crossed: the edge has shrunk to nothing, both at the meeting of the lines they slide on
    if ((newB[0] - newA[0]) * (b[0] - a[0]) + (newB[1] - newA[1]) * (b[1] - a[1]) <= 0) {
      if (onPlane) return;
      const apex = meet(...A.line, ...B.line);
      if (apex) newA = newB = apex;
    }

    const out = [];
    for (let k = 0; k < n; k++) {
      if (removed.has(k)) continue;
      out.push(toUv(...(k === i ? newA : k === j ? newB : pts[k])));
    }
    const z = ed.zones[drag.zone];
    if (onPlane) z.plane = out; else z.points = out;
  }

  // where line p1-p2 meets line p3-p4, or null when they are (nearly) parallel or meet absurdly far away
  function meet(p1, p2, p3, p4) {
    const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1], d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-6 * Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) return null;
    const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / den;
    const q = [p1[0] + t * d1x, p1[1] + t * d1y];
    return Math.hypot(q[0] - p1[0], q[1] - p1[1]) > 20000 ? null : q;
  }

  ed.up = () => {
    if (!drag) return;
    const { zone, i, kind } = drag;
    drag = null;
    commit(zone, kind === 'node' ? i : -1); // a press that moved nothing leaves no undo step
  };

  ed.dblclick = p => {
    if (draft) {
      // the double-click's two presses each laid a corner on the same spot: keep one
      while (draft.length > 1) {
        const a = toPx(...draft[draft.length - 1]), b = toPx(...draft[draft.length - 2]);
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 3) break;
        draft.pop();
      }
      close();
      return;
    }
    if (hitNode(p)) return;
    const edge = hitEdge(p);
    if (!edge) return;
    begin();
    ed.zones[edge.zone].points.splice(edge.i + 1, 0, toUv(...p));
    ed.selected = edge.zone;
    commit(edge.zone, edge.i + 1);
  };

  function removeNode({ zone, i }) {
    const z = ed.zones[zone];
    if (z.points.length <= 3) { onMessage('A zone keeps three corners at least: Delete removes the whole zone'); return; }
    begin();
    z.points.splice(i, 1);
    commit();
  }

  ed.contextmenu = p => {
    const node = hitNode(p);
    if (node) { ed.selected = node.zone; removeNode(node); return true; }
    return false;
  };

  ed.key = e => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.shiftKey ? ed.redo() : ed.undo(); return true; }
    if (mod && e.key.toLowerCase() === 'y') { ed.redo(); return true; }
    if (e.key === 'Enter' && draft) { close(); return true; }
    if (e.key === 'Escape') {
      if (draft) draft = null; else ed.selected = -1;
      ed.render();
      onChange('select');
      return true;
    }
    if (e.key === 'Backspace' && draft) {
      draft.pop();
      if (!draft.length) draft = null;
      ed.render();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && ed.selected >= 0) { ed.remove(ed.selected); return true; }
    return false;
  };

  // ---- drawing: rebuilt whole on each change (a handful of elements) ----

  const el = (name, attrs) => {
    const n = document.createElementNS(SVG_NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };
  const pts = list => list.map(p => p.join(',')).join(' ');

  ed.render = () => {
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    svg.classList.toggle('is-editing', ed.editing);
    if (!ed.editing) return; // painting shows no outlines

    ed.zones.forEach((z, zi) => {
      const p = px(z);
      svg.append(el('polygon', { class: `zone${zi === ed.selected ? ' is-selected' : ''}`, points: pts(p) }));
      // its number at the centre of its corners
      const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length;
      const label = el('text', { class: 'zone-label', x: cx, y: cy });
      label.textContent = String(zi + 1);
      svg.append(label);
      if (!ed.editing) return;
      const near = q => hover && !drag && Math.hypot(q[0] - hover[0], q[1] - hover[1]) < NODE_HIT;
      // the edge handle, only on the edge under the pointer (not while a corner there is the nearer grab), drawn
      // before the corners so they draw over it
      const overCorner = hover && p.some(near);
      if (!draft && hover && !drag && !overCorner) p.forEach((a, i) => {
        const b = p[(i + 1) % p.length];
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < NODE_HIT * 3) return; // too short an edge to hold one
        if (segmentDistance(hover[0], hover[1], a, b) >= EDGE_HIT * 2 && !near(m)) return; // not this edge
        svg.append(el('circle', { class: `mid${near(m) ? ' is-hover' : ''}`, cx: m[0], cy: m[1], r: near(m) ? 5 : 3.5 }));
      });
      for (const q of p) svg.append(el('circle', { class: `node${zi === ed.selected ? ' is-selected' : ''}${near(q) ? ' is-hover' : ''}`, cx: q[0], cy: q[1], r: near(q) ? 6.5 : 4.5 }));
    });

    // the picked zone's plane: its outline, a 4 x 4 grid through it in perspective, and its corners as squares
    const pz = ed.zones[ed.selected];
    if (planeShown(pz) && !draft) {
      const q = planePx(pz);
      const m = squareToQuad(q);
      svg.append(el('polygon', { class: 'plane', points: pts(q) }));
      for (let k = 1; k < 4; k++) {
        svg.append(el('line', { class: 'plane-grid', x1: apply(m, k / 4, 0)[0], y1: apply(m, k / 4, 0)[1], x2: apply(m, k / 4, 1)[0], y2: apply(m, k / 4, 1)[1] }));
        svg.append(el('line', { class: 'plane-grid', x1: apply(m, 0, k / 4)[0], y1: apply(m, 0, k / 4)[1], x2: apply(m, 1, k / 4)[0], y2: apply(m, 1, k / 4)[1] }));
      }
      q.forEach((c, i) => {
        const on = hover && !drag && Math.hypot(c[0] - hover[0], c[1] - hover[1]) < NODE_HIT;
        const s = on ? 12 : 9;
        svg.append(el('rect', { class: `plane-node${on ? ' is-hover' : ''}`, x: c[0] - s / 2, y: c[1] - s / 2, width: s, height: s }));
        // which corner of the picture it holds, for the first two: top left and top right
        if (i < 2) {
          const t = el('text', { class: 'plane-label', x: c[0], y: c[1] - 10 });
          t.textContent = i ? 'top right' : 'top left';
          svg.append(t);
        }
      });
    }

    if (draft && ed.editing) {
      const p = draft.map(q => toPx(...q));
      const line = hover ? [...p, snap(hover, -1, -1, [p[0]])] : p;
      svg.append(el('polyline', { class: 'draft', points: pts(line) }));
      p.forEach((q, i) => {
        const closable = i === 0 && p.length >= 3 && hover && Math.hypot(q[0] - hover[0], q[1] - hover[1]) < NODE_HIT;
        svg.append(el('circle', { class: `node${closable ? ' is-closing' : ''}`, cx: q[0], cy: q[1], r: i === 0 ? 6 : 4.5 }));
      });
    }
  };

  return ed;
}
