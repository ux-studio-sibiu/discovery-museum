// Trace the dark shapes of a PNG (black silhouettes on white) into small SVGs for people/, one per separate figure,
// left to right. No dependencies: node tools/trace-people.mjs <in.png> people <first number> [epsilon] [--crop=x0,y0,x1,y1]
// [--dark=lum]. --crop keeps only that part of the image (borders, labels round a screenshot); --dark is how dark a
// pixel must be to count (0-255, default 100); shapes under 40% of the tallest one's height are dropped as specks.
// e.g. node tools/trace-people.mjs ~/Desktop/crowd.png people 24, then raise SHAPES in js/people.js.
// Each figure: its pixel outline (holes too), smoothed, simplified (Ramer-Douglas-Peucker, epsilon in source px,
// default 0.8: higher is coarser and smaller), scaled to 300 units tall with its feet on the bottom, written as a
// relative path with whole numbers. 8-bit, non-interlaced PNGs only.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = name => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const [file, outDir, first, epsArg] = args.filter(a => !a.startsWith('--'));
const CROP = flag('crop')?.split(',').map(Number);
const DARK = parseFloat(flag('dark') ?? '100');
const EPS = parseFloat(epsArg ?? '0.8');
const MIN_AREA = 300; // px: smaller specks are dropped

// ---- PNG: 8-bit grey / rgb / grey+alpha / rgba, non-interlaced ----
function decodePng(buf) {
  let p = 8, w, h, type, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || data[12] !== 0) throw new Error('only 8-bit, non-interlaced PNGs');
    } else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (!ch) throw new Error(`PNG colour type ${type} not handled`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[y * stride + x - ch] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  // dark and opaque: part of a figure
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * ch, lum = ch >= 3 ? (px[o] * 0.3 + px[o + 1] * 0.59 + px[o + 2] * 0.11) : px[o];
    const alpha = ch === 4 ? px[o + 3] : ch === 2 ? px[o + 1] : 255;
    const x = i % w, y = (i / w) | 0;
    const inCrop = !CROP || (x >= CROP[0] && y >= CROP[1] && x < CROP[2] && y < CROP[3]);
    ink[i] = inCrop && alpha > 128 && lum < DARK ? 1 : 0;
  }
  return { w, h, ink };
}

const { w, h, ink } = decodePng(readFileSync(file));

// ---- the figures: connected dark areas (8-neighbours), big enough ----
const label = new Int32Array(w * h).fill(-1);
const figures = [];
for (let i = 0; i < w * h; i++) {
  if (!ink[i] || label[i] >= 0) continue;
  const id = figures.length, stack = [i];
  let n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
  label[i] = id;
  while (stack.length) {
    const j = stack.pop(), x = j % w, y = (j / w) | 0;
    n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const k = Y * w + X;
      if (ink[k] && label[k] < 0) { label[k] = id; stack.push(k); }
    }
  }
  figures.push({ id, n, x0, y0, x1, y1 });
}
const tallest = Math.max(...figures.map(f => f.y1 - f.y0));
const kept = figures.filter(f => f.n >= MIN_AREA && f.y1 - f.y0 >= tallest * 0.4).sort((a, b) => a.x0 - b.x0);

// ---- a figure's outlines: every pixel edge between it and the rest, chained into loops (figure on the right) ----
function loopsOf(f) {
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === f.id;
  const next = new Map(); // "x,y" corner -> list of next corners
  const add = (a, b) => { const k = a.join(); (next.get(k) || next.set(k, []).get(k)).push(b); };
  for (let y = f.y0; y <= f.y1; y++) for (let x = f.x0; x <= f.x1; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) add([x, y], [x + 1, y]);
    if (!on(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
    if (!on(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
    if (!on(x - 1, y)) add([x, y + 1], [x, y]);
  }
  const loops = [];
  for (const [start] of next) {
    while (next.get(start)?.length) {
      const loop = [];
      let k = start;
      do {
        const list = next.get(k);
        const p = list.pop();
        if (!list.length) next.delete(k);
        loop.push(p);
        k = p.join();
      } while (k !== start && next.get(k)?.length);
      if (loop.length > 8) loops.push(loop);
    }
  }
  return loops;
}

// ---- Ramer-Douglas-Peucker on a closed loop ----
function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const d = len === 1 && dx === 0 && dy === 0 ? Math.hypot(x - a[0], y - a[1]) : Math.abs(dy * x - dx * y + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > far) { far = d; at = i; }
  }
  if (far <= eps) return [a, b];
  return [...rdp(pts.slice(0, at + 1), eps).slice(0, -1), ...rdp(pts.slice(at), eps)];
}
// the pixel staircase averaged away first (each corner the mean of its neighbours, R either side)
function smoothLoop(loop, R = 2) {
  const n = loop.length;
  return loop.map((_, i) => {
    let x = 0, y = 0;
    for (let k = -R; k <= R; k++) { const p = loop[(i + k + n) % n]; x += p[0]; y += p[1]; }
    return [x / (2 * R + 1), y / (2 * R + 1)];
  });
}
function simplifyLoop(loop, eps) {
  loop = smoothLoop(loop);
  // split at the point farthest from the first, simplify both halves
  let far = 0, at = 0;
  loop.forEach(([x, y], i) => { const d = Math.hypot(x - loop[0][0], y - loop[0][1]); if (d > far) { far = d; at = i; } });
  const one = rdp(loop.slice(0, at + 1), eps), two = rdp([...loop.slice(at), loop[0]], eps);
  return [...one.slice(0, -1), ...two.slice(0, -1)];
}

// ---- out ----
let n = parseInt(first, 10);
for (const f of kept) {
  const k = 300 / (f.y1 + 1 - f.y0);
  const width = Math.ceil((f.x1 + 1 - f.x0) * k);
  let d = '';
  for (const loop of loopsOf(f)) {
    const pts = simplifyLoop(loop, EPS).map(([x, y]) => [Math.round((x - f.x0) * k), Math.round((y - f.y0) * k)]);
    let [px, py] = pts[0];
    d += `M${px} ${py}`;
    for (const [x, y] of pts.slice(1)) {
      if (x === px && y === py) continue;
      d += `l${x - px} ${y - py}`.replace(/ -/g, '-');
      px = x; py = y;
    }
    d += 'z';
  }
  writeFileSync(join(outDir, `person-${n}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 300" width="${width}" height="300"><path fill-rule="evenodd" d="${d}"/></svg>\n`);
  console.log(`person-${n}.svg  ${width}x300  ${d.length} chars`);
  n++;
}
