/* The camera's eye level (the horizon) found from a room's perspective planes. Every wall is upright, so lines level
   along it (its plane's top and bottom edges) meet at a vanishing point on the horizon, and the horizon is the line
   through those points: two walls at an angle give it exactly. With one wall (or walls all parallel) the camera is
   taken as level, so the horizon is flat through that wall's vanishing point. A wall seen straight on gives no point
   (its edges never meet), only the horizon's slope.

   eyeLevel(planes, aspect): planes the zones' planes (four corners, in shares of the photo: u across, v down, the
   corners in order round the plane), aspect the photo's width / height. Returns { v0, v1, walls }: the horizon's
   height (a share of the photo's height) at its left edge and its right edge, and how many vanishing points set it;
   or null when there is none to find (no plane, or every wall seen straight on). The horizon may lie above or
   below the photo (v outside 0 to 1). */

import { squareToQuad } from './homography.js';

const FAR = 60; // photo heights: a vanishing point further off than this counts as one at infinity (a straight-on wall)

export function eyeLevel(planes, aspect = 1) {
  const points = [], slopes = [];
  for (const plane of planes) {
    if (!Array.isArray(plane) || plane.length !== 4) continue;
    const q = plane.map(([u, v]) => [u * aspect, v]); // in photo heights, so distances are true
    // the plane's level direction: the axis whose edges run more across the photo than down it
    const across = (a, b) => Math.abs(q[b][0] - q[a][0]) - Math.abs(q[b][1] - q[a][1]);
    const sLevel = across(0, 1) + across(3, 2) >= across(0, 3) + across(1, 2);
    const m = squareToQuad(q);
    // the vanishing point of that axis: where the square's direction (1, 0) or (0, 1) lands, homogeneous
    const [X, Y, W] = sLevel ? [m[0], m[3], m[6]] : [m[1], m[4], m[7]];
    const far = Math.hypot(X, Y) >= FAR * Math.abs(W);
    if (!far) points.push([X / W, Y / W]);
    else if (Math.abs(X) > 1e-9) slopes.push(Y / X);
  }
  if (!points.length) return null; // no point to put it through

  let x0, y0, slope;
  const spread = points.length > 1 && Math.max(...points.map(p => Math.hypot(p[0] - points[0][0], p[1] - points[0][1]))) > 0.05;
  if (spread) {
    // the line closest to every point (total least squares: through their centre, along their main direction)
    x0 = points.reduce((s, p) => s + p[0], 0) / points.length;
    y0 = points.reduce((s, p) => s + p[1], 0) / points.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const [x, y] of points) { sxx += (x - x0) ** 2; sxy += (x - x0) * (y - y0); syy += (y - y0) ** 2; }
    const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    if (Math.abs(Math.cos(a)) < 1e-6) return null; // upright: not a horizon
    slope = Math.tan(a);
  } else {
    // one point (or several in one place): level, or as tilted as a straight-on wall's edges say
    [x0, y0] = points[0];
    slope = slopes.length ? slopes.reduce((s, k) => s + k, 0) / slopes.length : 0;
  }
  return { v0: y0 + (0 - x0) * slope, v1: y0 + (aspect - x0) * slope, walls: points.length };
}
