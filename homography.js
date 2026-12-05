/* Plane maths: the projective map (homography) between the unit square and a four-cornered plane drawn on the photo.

   squareToQuad(q) -> m, where q is the plane's corners in the order the square's are taken: (0,0) top left,
   (1,0) top right, (1,1) bottom right, (0,1) bottom left. m is a 3 x 3 matrix, row-major:
     x = (m0 s + m1 t + m2) / (m6 s + m7 t + m8),  y = (m3 s + m4 t + m5) / (m6 s + m7 t + m8)
   After Heckbert, "Fundamentals of Texture Mapping and Image Warping" (1989), section 2.2.3. */

export function squareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    // a parallelogram: the map is affine
    return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0, 1];
  }
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export function apply(m, s, t) {
  const w = m[6] * s + m[7] * t + m[8];
  return [(m[0] * s + m[1] * t + m[2]) / w, (m[3] * s + m[4] * t + m[5]) / w];
}

// the inverse map (any scale: a homography doesn't care), by the adjugate
export function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  return [
    e * i - f * h, c * h - b * i, b * f - c * e,
    f * g - d * i, a * i - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  ];
}

// the plane's corners sorted to top left, top right, bottom right, bottom left from any four points (screen px)
export function cornersOf(points) {
  const by = f => points.reduce((best, p) => (f(p) < f(best) ? p : best));
  return [by(p => p[0] + p[1]), by(p => -(p[0] - p[1])), by(p => -(p[0] + p[1])), by(p => p[0] - p[1])];
}

// the plane's width over its height, as the drawn plane suggests it (its opposite sides' mean lengths): the true
// shape of a wall can't be read from four corners alone, and this is near enough for fitting a picture
export function aspectOf([p0, p1, p2, p3]) {
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  return (len(p0, p1) + len(p3, p2)) / Math.max(1e-6, len(p0, p3) + len(p1, p2));
}
