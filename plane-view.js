/* The wall seen straight on, through a zone's perspective plane: shared by the main page (to lay a composition back
   onto the wall) and the composer (to show the wall flat).

   Coordinates:
   - square (s, t): 0 to 1 across the plane's four corners, the homography's own (homography.js)
   - wall units (X, Y): the square stretched to the plane's proportions, X = s * aspect, Y = t. The plane is 1 unit
     high; a composition's pictures are placed and sized in these units.
   - the frame { s0, s1, t0, t1 }: the part of the square a view shows, the plane and the zone together */

import { squareToQuad, invert, apply, aspectOf } from './homography.js';

export { aspectOf };

// the square coordinates of points given in the source's pixels, those past the horizon left out
export function toSquare(q, points) {
  const m = squareToQuad(q), inv = invert(m);
  const c = apply(m, 0.5, 0.5);
  const sign = Math.sign(inv[6] * c[0] + inv[7] * c[1] + inv[8]) || 1;
  const out = [];
  for (const [X, Y] of points) {
    const w = inv[6] * X + inv[7] * Y + inv[8];
    if (w * sign <= 0) continue;
    out.push([(inv[0] * X + inv[1] * Y + inv[2]) / w, (inv[3] * X + inv[4] * Y + inv[5]) / w]);
  }
  return out;
}

const REACH = 4; // how far past the plane (in plane widths / heights) a view may reach for its zone

// the frame that holds the plane and the zone (its square coordinates), with a small margin
export function frameOf(zoneSquare) {
  const clamp = v => Math.max(-REACH, Math.min(1 + REACH, v));
  const ss = [0, 1, ...zoneSquare.map(p => p[0])], ts = [0, 1, ...zoneSquare.map(p => p[1])];
  const s0 = clamp(Math.min(...ss)), s1 = clamp(Math.max(...ss)), t0 = clamp(Math.min(...ts)), t1 = clamp(Math.max(...ts));
  const ms = (s1 - s0) * 0.03, mt = (t1 - t0) * 0.03;
  return { s0: s0 - ms, s1: s1 + ms, t0: t0 - mt, t1: t1 + mt };
}

// where the photographer stood, roughly, in wall units: the photo's centre seen through the plane. A frame's side
// faces show on the side facing it (compose.js).
export function footOf(q, iw, ih, a = aspectOf(q, iw, ih)) {
  const [p] = toSquare(q, [[iw / 2, ih / 2]]);
  return p ? [p[0] * a, p[1]] : [0.5 * a, 0.5];
}

// Straighten part of a source canvas seen through the plane q (its corners in the source's pixels: top left, top
// right, bottom right, bottom left) into a w x h canvas: the frame f. Bilinear; grey where it runs past the source.
export function straighten(source, q, w, h, f) {
  const sw = source.width, sh = source.height;
  const sd = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const octx = out.getContext('2d');
  const od = octx.createImageData(w, h);
  const o = od.data;
  const m = squareToQuad(q);
  const ds = (f.s1 - f.s0) / w, dt = (f.t1 - f.t0) / h;
  for (let y = 0; y < h; y++) {
    const t = f.t0 + (y + 0.5) * dt;
    for (let x = 0; x < w; x++) {
      const s = f.s0 + (x + 0.5) * ds;
      const den = m[6] * s + m[7] * t + m[8];
      const X = (m[0] * s + m[1] * t + m[2]) / den - 0.5, Y = (m[3] * s + m[4] * t + m[5]) / den - 0.5;
      const i = (y * w + x) * 4;
      if (!(X >= 0 && Y >= 0 && X <= sw - 1 && Y <= sh - 1)) {
        o[i] = o[i + 1] = o[i + 2] = 64; o[i + 3] = 255; // nothing there: a quiet grey
        continue;
      }
      const x0 = Math.floor(X), y0 = Math.floor(Y), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const fx = X - x0, fy = Y - y0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = sd[a + ch] + (sd[b + ch] - sd[a + ch]) * fx;
        const bottom = sd[c + ch] + (sd[d + ch] - sd[c + ch]) * fx;
        o[i + ch] = top + (bottom - top) * fy;
      }
      o[i + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

// everything a view of one zone needs, from the zone (u, v points and plane) and the photo's size
export function viewOf(zone, iw, ih) {
  const q = zone.plane.map(([u, v]) => [u * iw, v * ih]);
  const zoneSquare = toSquare(q, zone.points.map(([u, v]) => [u * iw, v * ih]));
  // its real proportions (homography.js), corrected by the zone's own width slider (stretch, 1 if absent)
  const aspect = aspectOf(q, iw, ih) * (zone.stretch ?? 1);
  const f = frameOf(zoneSquare);
  // the plane's height in photo pixels: how much detail the photo gives it
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const planePx = Math.max(len(q[0], q[3]), len(q[1], q[2]));
  return {
    q, aspect, f, zoneSquare, planePx,
    foot: footOf(q, iw, ih, aspect),
    // the frame in wall units
    wall: { x0: f.s0 * aspect, y0: f.t0, w: (f.s1 - f.s0) * aspect, h: f.t1 - f.t0 },
    // the zone's outline in wall units
    zoneWall: zoneSquare.map(([s, t]) => [s * aspect, t]),
  };
}
