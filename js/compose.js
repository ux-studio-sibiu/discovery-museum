/* A wall composition: pictures hung on one zone's wall, in wall units (plane-view.js), drawn the same way by the
   composer (straight on) and by the main page (into a canvas it then lays onto the wall through the plane).

   compositions[room][zoneId] = { items: [item, ...], background?, variants?, initial? }   (items in stacking order, last on top)
   variants = [{ items, background? }, ...]  // the wall's other variants (2, 3...): the same zone, other pictures; the
                                             // composition itself is variant 1. The main page shows one at a time.
   initial = the variant (0 for the composition itself) the wall starts with, never turned back to while painting
   background = { src, scale, rot?, x?, y?, mirror?, opacity }  // a photo over the zone behind the pictures (an upload: idb:<id>, this
                                // browser only); scale 1 covers it, smaller repeats it as tiles, larger zooms in; rot in
                                // degrees; x, y its middle moved off the zone's, in shares of the zone's box (dragged in the
                                // composer); mirror: every other tile flipped, so the tiles meet seamlessly;
                                // tone -1 to 1: darker towards black, or lighter towards white (0 or absent: as it is);
                                // saturation 0 to 2: 0 grey, 1 as it is (or absent), 2 twice as strong;
                                // opacity 0 to 1 (1 if absent)
              | { color, opacity }       // or a solid colour
   item = {
     id, src,                 // the picture: art/..., a picsum address, or idb:<id> (an upload, this browser only);
                              // or a video, the same ways (catalog.js loadPicture): muted, looping
     x, y,                    // its centre, wall units
     w, h,                    // its outer size, frame included, wall units
     rot,                     // its turn, radians
     frame: { w, color },     // the frame's width (wall units) and colour; w 0 for none
     mat: { w, color },       // what lies between frame and picture: its width and colour; w 0 for none
     mount,                   // how the picture is mounted: 'mat' (or absent), a passe-partout with a bevelled
                              // window; 'paper', a plain sheet (mat.color, white by default) with mat.w of margin,
                              // the picture on it with a torn edge; 'plain', straight on the wall: no frame, shadow
                              // or depth, only a paper margin if mat.w is set (0 at first: the frame's and mat's
                              // widths kept aside in frameW / matW), and a torn edge if edge is set; 'canvas', printed
                              // on a stretched canvas: no frame or mat, depth its thickness, its sides the picture's
                              // edge wrapped round (wrapSides), and its shadow
     edge,                    // which torn edge, 1 to 4 (masks/rough-edge-<n>.svg): always with 'paper', optional
                              // with 'plain' (absent: a straight edge)
     file,                    // an upload's original file name (src idb:<id>), as it was picked; backgrounds too
     text, textColor,         // a text instead of a picture (text-item.js; src text:...): its lines, drawn in the window
     textSize,                // centred in textColor, the letters textSize high (wall units), on the mat or paper
     brightness,              // -0.5 to 0.5, optional: the picture itself lighter (+) or darker (-), its frame, mat
                              // and paper as they are; absent: as it is
     contrast,                // -0.5 to 0.5, optional: the picture's contrast raised (+) or lowered (-), the same way
     saturation,              // -1 to 1, optional: its colour stronger (+) or greyer (-, -1 grey), the same way
     hue,                     // -180 to 180, optional: its colours turned round the colour wheel, degrees
     flip,                    // true: the picture mirrored left to right in its window (frame, mat and tear as they are)
     interactive,             // false: on the main page a click doesn't open it in the lightbox; absent: it does
     blend,                   // 'normal': on the main page laid on as it is; absent: multiplied onto the wall (its shade shows)
     depth,                   // how far the frame (or the canvas) stands off the wall (wall units): its sides show in
                              // perspective
     depthDir,                // which way its sides show, degrees clockwise from up (as shadowDir); absent: from the
                              // photographer's place (frontOffset)
     shadow,                  // 0 to 1: the drop shadow's strength
     crop,                    // { zoom, x, y }, optional: how the picture sits in its window (cropRect)
     shadowDir,               // where the shadow falls, degrees clockwise from up (180 straight down); absent: the
                              // first look, SHADOW_DIR (light from the upper left)
   } */

// where a shadow falls when a picture doesn't say: a little right of straight down, as it always fell
import { drawText, TEXT_COLOR, TEXT_SIZE } from './text-item.js';

export const SHADOW_DIR = 149;

// the panel's sizes (frame, mat, nudges): plain steps of 1/400 of the plane's height. No real dimensions.
export const STEPS = 400;

// ---- the torn edges: the raum project's hand-torn masks (copied into masks/, from demo-websites/raum): a white
// rectangle whose outline is displaced by noise at three scales, cut crisp. Stretched over the picture, they keep
// what is inside. 1 to 3 are finely torn, 4 gentler. ----
export const EDGES = [1, 2, 3, 4];
export const edgeUrl = n => `masks/rough-edge-${n}.svg`;
// which torn edge a picture has, 0 for none: paper always tears (1 if it has none set, an edge 0 kept as none), plain
// only if it has one set; a passe-partout and a canvas never
export const tornEdgeOf = it => (it.mount === 'paper' ? it.edge ?? 1 : it.mount === 'plain' ? it.edge || 0 : 0);
const edgeImages = new Map(); // n -> loaded svg image
let edgesReady = null;
export function loadEdges() {
  edgesReady ??= Promise.all(EDGES.map(n => new Promise(resolve => {
    const img = new Image();
    img.onload = () => { edgeImages.set(n, img); resolve(); };
    img.onerror = () => resolve(); // without it the picture is simply square
    img.src = edgeUrl(n);
  })));
  return edgesReady;
}

// one scratch canvas for the torn pictures, at least as big as asked
let scratch = null;
function scratchOf(w, h) {
  scratch ??= document.createElement('canvas');
  if (scratch.width < w || scratch.height < h) { scratch.width = Math.max(scratch.width, w); scratch.height = Math.max(scratch.height, h); }
  scratch.getContext('2d').clearRect(0, 0, scratch.width, scratch.height);
  return scratch;
}

// the mask at a given size, rasterised once (its filter is costly) and kept for the next draw
const edgeMasks = new Map();
function edgeMask(n, w, h) {
  const img = edgeImages.get(n);
  if (!img || w < 2 || h < 2) return null;
  const key = `${n}:${w}x${h}`;
  let c = edgeMasks.get(key);
  if (!c) {
    if (edgeMasks.size > 64) edgeMasks.clear();
    c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    edgeMasks.set(key, c);
  }
  return c;
}

// a new item for a picture of the given proportions, centred at (x, y), its picture `size` wall units high. Mounted
// plain, straight on the wall: no frame or mat, their usual widths kept aside (frameW / matW) for a passe-partout
// picked later (composer.js applyTo), and the margin's colour white, as plain and paper have it
export function newItem(src, aspect, x, y, size) {
  return {
    id: Math.random().toString(36).slice(2, 10), src,
    x, y, w: size * aspect, h: size, rot: 0,
    frame: { w: 0, color: '#1b1b1b' }, mat: { w: 0, color: '#ffffff' },
    mount: 'plain', frameW: size * 0.04, matW: size * 0.1,
    depth: 0, shadow: 0.5, // flat on the wall: no frame thickness; the shadow for a mount that has one
  };
}

/* The part of the picture its window shows (image px): the picture covers the window (cropping what overflows), at
   crop.zoom (1 just covers it, more zooms in), and sits where crop.x / crop.y put it in the room it has to move:
   -1 one edge, 0 the middle, 1 the other. So a crop keeps its meaning however the window is reshaped. No crop: the
   middle, just covering. */
export function cropRect(it, iw, ih, ww, wh) {
  const zoom = Math.max(1, it.crop?.zoom ?? 1);
  const k = Math.max(ww / iw, wh / ih) * zoom; // window px per image px
  const sw = Math.min(iw, ww / k), sh = Math.min(ih, wh / k);
  const at = v => Math.max(-1, Math.min(1, v ?? 0));
  return { sx: ((iw - sw) / 2) * (1 + at(it.crop?.x)), sy: ((ih - sh) / 2) * (1 + at(it.crop?.y)), sw, sh, k };
}

// How far a picture's front sits from its place on the wall (wall units): its frame's depth pushes it away from where
// the photographer stood (foot), the more the farther from them, over their distance from the wall
// With a direction of its own (depthDir) the sides show that way, as if seen from the other side at a slant:
// SIDE_SLANT of the depth (about what a picture well off to one side gets from the photographer's place)
export const SIDE_SLANT = 0.5;
export const frontOffset = (it, foot, distance = 3) => {
  if (it.depthDir != null) {
    const a = (it.depthDir * Math.PI) / 180, len = (it.depth || 0) * SIDE_SLANT;
    return [-Math.sin(a) * len, Math.cos(a) * len]; // the front moves away from where its sides show
  }
  return [(it.x - foot[0]) * it.depth / distance, (it.y - foot[1]) * it.depth / distance];
};

// a drag (dx, dy, wall units) in a picture's own axes, turned by rot
export const toLocal = (rot, dx, dy) => {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [dx * c + dy * s, -dx * s + dy * c];
};

// a picture's four front corners (wall units), top left first, clockwise: the page maps them onto its screen, straight
// on (the composer) or through the zone's plane (the room)
export function pictureCorners(it, foot, distance = 3) {
  const [fx, fy] = frontOffset(it, foot, distance);
  const c = Math.cos(it.rot), s = Math.sin(it.rot);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const lx = (a * it.w) / 2, ly = (b * it.h) / 2;
    return [it.x + fx + lx * c - ly * s, it.y + fy + lx * s + ly * c];
  });
}

// the picture's window inside frame and mat, half sizes
export const windowOf = it => {
  const b = it.frame.w + it.mat.w;
  return { hw: Math.max(0.001, it.w / 2 - b), hh: Math.max(0.001, it.h / 2 - b) };
};

// a picture's own size, px: an image's, or a video's (drawn at its current frame)
const sizeOf = m => (m.videoWidth !== undefined ? [m.videoWidth, m.videoHeight] : [m.naturalWidth || m.width, m.naturalHeight || m.height]);

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * k));
  return `rgb(${c.join(',')})`;
};

/* Draw a composition into ctx.
   view: { unit (px per wall unit), x0, y0 (the wall point at the canvas's top left), foot (where the photographer
          stood, wall units), distance (how far, wall units), zone (the zone's outline, wall units: the background
          covers it) }
   images: Map src -> loaded image or video (pictures not loaded yet are skipped; a video draws its current frame) */
// the picture's own colour adjustments (item.brightness, contrast, saturation, hue) as a canvas filter; 'none' when none is set
export const pictureFilter = it => [
  it.brightness && `brightness(${1 + it.brightness})`,
  it.contrast && `contrast(${1 + it.contrast})`,
  it.saturation && `saturate(${1 + it.saturation})`,
  it.hue && `hue-rotate(${it.hue}deg)`,
].filter(Boolean).join(' ') || 'none';

export function drawComposition(ctx, comp, view, images) {
  const { unit, x0, y0 } = view;
  const foot = view.foot ?? [0, 0.5];
  const distance = view.distance ?? 3;
  const px = (X, Y) => [(X - x0) * unit, (Y - y0) * unit];

  // The background, cut to the zone's outline, at its opacity: a solid colour, or a photo. At scale 1 the photo
  // covers the outline's box (cropped to cover); smaller, it repeats as tiles to fill it; larger, it zooms in. The
  // tiles are laid from the box's middle out (or from where the photo was dragged to: x, y).
  const back = comp.background;
  const bg = back?.src && images.get(back.src);
  if ((bg || back?.color) && view.zone?.length >= 3) {
    const pts = view.zone.map(([X, Y]) => px(X, Y));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const bx = Math.min(...xs), by = Math.min(...ys), bw = Math.max(...xs) - bx, bh = Math.max(...ys) - by;
    ctx.save();
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    ctx.globalAlpha = Math.min(1, Math.max(0, back.opacity ?? 1)); // below 1 the wall shows through
    if (bg) {
      const [iw, ih] = sizeOf(bg);
      const scale = Math.max(0.01, back.scale ?? 1);
      // turned by rot (degrees) round the box's middle: laid out in the turned frame, over the box as seen from it
      // (wider than the box when turned), so at scale 1 one photo still covers it all
      const a = ((back.rot ?? 0) * Math.PI) / 180, cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
      const rw = bw * cos + bh * sin, rh = bw * sin + bh * cos;
      const k = Math.max(rw / iw, rh / ih) * scale;
      const tw = iw * k, th = ih * k; // one tile
      const cx = bx + bw / 2 + (back.x ?? 0) * bw, cy = by + bh / 2 + (back.y ?? 0) * bh; // the photo's middle
      // the box as seen from there, in the turned frame: what the tiles must cover
      const ra = Math.cos(-a), rb = Math.sin(-a);
      const seen = [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]].map(([x, y]) => [(x - cx) * ra - (y - cy) * rb, (x - cx) * rb + (y - cy) * ra]);
      const lx0 = Math.min(...seen.map(p => p[0])), lx1 = Math.max(...seen.map(p => p[0]));
      const ly0 = Math.min(...seen.map(p => p[1])), ly1 = Math.max(...seen.map(p => p[1]));
      ctx.translate(cx, cy);
      ctx.rotate(a);
      // its saturation: 0 grey, 1 as it is, above 1 stronger (the tiles only, not the tone over them)
      const sat = Math.max(0, Math.min(2, back.saturation ?? 1));
      if (sat !== 1) ctx.filter = `saturate(${sat})`;
      // the first tile left / above the box, counted from the one centred on the photo's middle
      const x0 = -tw / 2 - Math.ceil((-tw / 2 - lx0) / tw) * tw;
      const y0 = -th / 2 - Math.ceil((-th / 2 - ly0) / th) * th;
      // tiles overlap by a hair, so no seam shows between them. Mirrored, every other one is flipped across (and every
      // other row upside down), counted from the middle tile, so each edge meets its own reflection
      for (let y = y0; y < ly1; y += th) for (let x = x0; x < lx1; x += tw) {
        const fx = back.mirror && Math.round((x + tw / 2) / tw) % 2 !== 0, fy = back.mirror && Math.round((y + th / 2) / th) % 2 !== 0;
        if (!fx && !fy) { ctx.drawImage(bg, x, y, tw + 0.5, th + 0.5); continue; }
        ctx.save();
        ctx.translate(x + tw / 2, y + th / 2);
        ctx.scale(fx ? -1 : 1, fy ? -1 : 1);
        ctx.drawImage(bg, -tw / 2, -th / 2, tw + 0.5, th + 0.5);
        ctx.restore();
      }
      ctx.filter = 'none';
      // its tone: darkened towards black (below 0) or lightened towards white (above 0), by that share
      const tone = Math.max(-1, Math.min(1, back.tone ?? 0));
      if (tone) {
        ctx.save();
        ctx.globalAlpha *= Math.abs(tone);
        ctx.fillStyle = tone < 0 ? '#000000' : '#ffffff';
        ctx.fillRect(lx0 - 1, ly0 - 1, lx1 - lx0 + 2, ly1 - ly0 + 2);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = back.color;
      ctx.fillRect(bx, by, bw, bh);
    }
    ctx.restore();
  }

  for (const it of comp.items) {
    const img = images.get(it.src);
    const [cx, cy] = px(it.x, it.y);
    const w = it.w * unit, h = it.h * unit;
    const plain = it.mount === 'plain'; // straight on the wall: no shadow, depth or frame
    const canvas = it.mount === 'canvas'; // on a stretched canvas: its sides the picture's own edge

    // the drop shadow, on the wall, falling its way (shadowDir), softer and further the more the frame stands off
    if (it.shadow > 0 && !plain) {
      const off = (0.006 + it.depth * 0.6) * unit * 1.166;
      const a = ((it.shadowDir ?? SHADOW_DIR) * Math.PI) / 180;
      ctx.save();
      ctx.filter = `blur(${Math.max(1, (0.004 + it.depth * 0.8) * unit)}px)`;
      ctx.globalAlpha = Math.min(1, it.shadow) * 0.6;
      ctx.translate(cx + Math.sin(a) * off, cy - Math.cos(a) * off);
      ctx.rotate(it.rot);
      ctx.fillStyle = '#000';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.restore();
    }

    // The frame's thickness: its front stands `depth` off the wall, so seen from the photographer's place it is
    // displaced away from them (the farther from them, the more), and the sides between the wall and the front show
    // on the side facing them. Drawn as the outline swept from the wall to the front, in the side's colour.
    const v = plain ? [0, 0] : frontOffset(it, foot, distance);
    const vx = v[0] * unit, vy = v[1] * unit;
    const { hw, hh } = windowOf(it);
    const ww = hw * 2 * unit, wh = hh * 2 * unit;
    // a text: its letters drawn at this size into a canvas the window's, on the mat's or paper's colour (none when it
    // hangs plain: straight on the wall), then laid in as a picture is, so a torn edge and a flip take it too
    const text = it.text != null ? textCanvas(it, ww, wh, unit, plain && !(it.mat.w > 0) ? null : it.mat.color) : null;
    const pic = text ?? (img && sizeOf(img)[0] > 0 ? img : null);
    const [iw, ih] = text ? [text.width, text.height] : pic ? sizeOf(img) : [0, 0];
    const crop = !pic ? null : text ? { sx: 0, sy: 0, sw: iw, sh: ih } : cropRect(it, iw, ih, ww, wh); // covering the window, as cropped
    const steps = canvas ? 0 : Math.min(80, Math.ceil(Math.hypot(vx, vy)));
    if (canvas && (vx || vy)) wrapSides(ctx, it, pic, crop, cx, cy, w, h, vx, vy);
    if (steps > 0) {
      ctx.fillStyle = it.frame.w > 0 ? shade(it.frame.color, 0.62) : '#4a4a4a';
      for (let k = 0; k < steps; k++) {
        ctx.save();
        ctx.translate(cx + (vx * k) / steps, cy + (vy * k) / steps);
        ctx.rotate(it.rot);
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.restore();
      }
    }

    // the front: frame, then a passe-partout or a sheet of paper, then the picture (in its window as cropped: cropRect)
    const paper = it.mount === 'paper';
    ctx.save();
    ctx.translate(cx + vx, cy + vy);
    ctx.rotate(it.rot);
    if (it.frame.w > 0 && !plain) {
      ctx.fillStyle = it.frame.color;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    const fw = it.frame.w * unit;
    if (plain) {
      // flat on the wall: only its paper margin, if it has one
      if (it.mat.w > 0) {
        ctx.fillStyle = it.mat.color;
        ctx.fillRect(-w / 2, -h / 2, w, h);
      }
    } else if (paper) {
      // a plain sheet, even with no margin: the picture lies on it, so its torn edge shows paper, not the wall. No
      // outline: only its shadow sets it off the wall.
      ctx.fillStyle = it.mat.color;
      ctx.fillRect(-w / 2 + fw, -h / 2 + fw, w - fw * 2, h - fw * 2);
    } else if (it.mat.w > 0) {
      ctx.fillStyle = it.mat.color;
      ctx.fillRect(-w / 2 + fw, -h / 2 + fw, w - fw * 2, h - fw * 2);
      // the bevel: a fine shadow where the passe-partout meets the frame
      if (fw > 0) {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.lineWidth = Math.max(1, unit * 0.002);
        ctx.strokeRect(-w / 2 + fw, -h / 2 + fw, w - fw * 2, h - fw * 2);
      }
    }
    if (pic) {
      const { sx, sy, sw, sh } = crop;
      const torn = tornEdgeOf(it);
      const mask = torn ? edgeMask(torn, Math.round(ww), Math.round(wh)) : null;
      if (mask) {
        // torn: the picture kept only inside the edge mask, drawn through a scratch canvas the window's size
        const c = scratchOf(mask.width, mask.height);
        const g = c.getContext('2d');
        g.globalCompositeOperation = 'copy';
        g.drawImage(mask, 0, 0);
        g.globalCompositeOperation = 'source-in';
        if (it.flip) g.setTransform(-1, 0, 0, 1, mask.width, 0); // the picture mirrored, its tear not
        g.filter = pictureFilter(it);
        g.drawImage(pic, sx, sy, sw, sh, 0, 0, mask.width, mask.height);
        g.filter = 'none';
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'source-over';
        ctx.drawImage(c, 0, 0, mask.width, mask.height, -ww / 2, -wh / 2, ww, wh);
      } else {
        ctx.save();
        if (it.flip) ctx.scale(-1, 1); // about the window's middle: it stays in place
        ctx.filter = pictureFilter(it); // the picture only, not its frame or mat
        ctx.drawImage(pic, sx, sy, sw, sh, -ww / 2, -wh / 2, ww, wh);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = '#cfcfcf';
      ctx.fillRect(-ww / 2, -wh / 2, ww, wh);
    }
    if (canvas) { // the canvas's front edge, where it turns to its sides: a hairline
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.lineWidth = Math.max(0.5, unit * 0.0012);
      ctx.strokeRect(-ww / 2, -wh / 2, ww, wh);
    }
    if (!paper && !plain && !canvas && it.mat.w > 0) { // the window's own cut edge, lit from above
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = Math.max(1, unit * 0.0025);
      ctx.strokeRect(-ww / 2, -wh / 2, ww, wh);
    }
    ctx.restore();
  }
}

// A stretched canvas's sides (mount 'canvas'): its front stands depth off the wall, so the sides between the wall and
// the front show on the side facing the photographer (v: the front's offset, px, as frontOffset gives it). Each side
// is a parallelogram, the picture's outermost column or row of pixels stretched across it (the print wrapped round
// the stretcher, as it is cropped and flipped), then shaded by how much it faces the light: the light comes from
// opposite where the shadow falls (shadowDir), so the side turned to it is lighter, the one turned away darker. All
// four are drawn; the front, laid after, covers the two hidden ones. No picture yet: a plain grey.
function wrapSides(ctx, it, pic, crop, cx, cy, w, h, vx, vy) {
  const c = Math.cos(it.rot), s = Math.sin(it.rot);
  const v = [vx * c + vy * s, -vx * s + vy * c]; // the offset in the picture's own axes
  const a = ((it.shadowDir ?? SHADOW_DIR) * Math.PI) / 180;
  const lx = -Math.sin(a), ly = Math.cos(a); // towards the light, on the wall
  const light = [lx * c + ly * s, -lx * s + ly * c]; // the same, in the picture's axes
  const L = -w / 2, T = -h / 2, R = w / 2, B = h / 2;
  const f = it.flip;
  const px = pic && crop ? { x0: Math.floor(crop.sx), y0: Math.floor(crop.sy), x1: Math.max(Math.floor(crop.sx), Math.ceil(crop.sx + crop.sw) - 1), y1: Math.max(Math.floor(crop.sy), Math.ceil(crop.sy + crop.sh) - 1) } : null;
  // each side: its origin and two axes (the unit square mapped onto it), the source strip, which way it faces
  const sides = [
    { o: [L, T], ax: v, ay: [0, h], src: px && [f ? px.x1 : px.x0, crop.sy, 1, crop.sh], n: [-1, 0] },
    { o: [R, T], ax: v, ay: [0, h], src: px && [f ? px.x0 : px.x1, crop.sy, 1, crop.sh], n: [1, 0] },
    { o: f ? [R, T] : [L, T], ax: [f ? -w : w, 0], ay: v, src: px && [crop.sx, px.y0, crop.sw, 1], n: [0, -1] },
    { o: f ? [R, B] : [L, B], ax: [f ? -w : w, 0], ay: v, src: px && [crop.sx, px.y1, crop.sw, 1], n: [0, 1] },
  ];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(it.rot);
  const base = ctx.getTransform();
  for (const side of sides) {
    ctx.setTransform(base);
    ctx.transform(side.ax[0], side.ax[1], side.ay[0], side.ay[1], side.o[0], side.o[1]);
    if (side.src) {
      ctx.filter = pictureFilter(it);
      ctx.drawImage(pic, ...side.src, 0, 0, 1, 1);
      ctx.filter = 'none';
    } else {
      ctx.fillStyle = '#cfcfcf';
      ctx.fillRect(0, 0, 1, 1);
    }
    const facing = side.n[0] * light[0] + side.n[1] * light[1]; // 1 full in the light, -1 turned away
    ctx.fillStyle = '#000000';
    ctx.globalAlpha = 0.28 - 0.2 * facing; // from 0.08 (lit) to 0.48 (in shade)
    ctx.fillRect(0, 0, 1, 1);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// a text item's window as a canvas (its own, kept for the next draw): its letters in it, on `ground` (a colour) or clear
const textCanvases = new Map();
function textCanvas(it, ww, wh, unit, ground) {
  const w = Math.max(1, Math.round(ww)), h = Math.max(1, Math.round(wh));
  let c = textCanvases.get(it.id);
  if (!c) { c = document.createElement('canvas'); textCanvases.set(it.id, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (ground) { g.fillStyle = ground; g.fillRect(0, 0, w, h); }
  drawText(g, it.text, it.textColor || TEXT_COLOR, (it.textSize || TEXT_SIZE) * unit * (w / ww), w, h);
  return c;
}

/* zoneMask: a zone's edge mask, as the main page builds it for painting: w x h, opaque inside the outline (path, in this
   canvas's pixels), nothing within `pad` px of it (a hard edge), then fading in over `soft` px. Made with a margin
   round the canvas as wide as the fade, so it fades only at the outline, never at the canvas's edge. */
export function zoneMask(w, h, path, pad, soft) {
  const m = document.createElement('canvas');
  m.width = w; m.height = h;
  const mctx = m.getContext('2d');
  const inset = ctx => {
    if (pad < 0.5) return;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = pad * 2;
    ctx.lineJoin = 'miter';
    ctx.stroke(path);
    ctx.globalCompositeOperation = 'source-over';
  };
  if (soft < 1) {
    mctx.fillStyle = '#000';
    mctx.fill(path);
    inset(mctx);
    return m;
  }
  const margin = Math.ceil((soft + pad) * 3);
  const a = document.createElement('canvas'), b = document.createElement('canvas');
  for (const c of [a, b]) { c.width = w + margin * 2; c.height = h + margin * 2; }
  const actx = a.getContext('2d'), bctx = b.getContext('2d');
  actx.setTransform(1, 0, 0, 1, margin, margin);
  actx.fillStyle = '#000';
  actx.fill(path);
  actx.globalCompositeOperation = 'destination-out';
  actx.lineWidth = (soft + pad) * 2;
  actx.lineJoin = 'round';
  actx.stroke(path);
  bctx.filter = `blur(${soft / 2}px)`;
  bctx.drawImage(a, 0, 0);
  bctx.filter = 'none';
  bctx.setTransform(1, 0, 0, 1, margin, margin);
  bctx.globalCompositeOperation = 'destination-in';
  bctx.fill(path);
  bctx.globalCompositeOperation = 'source-over';
  inset(bctx);
  mctx.drawImage(b, -margin, -margin);
  return m;
}

// every picture a list of compositions names, loaded (failures left out, each told to onFail), into a map of its own
// or the one given
export async function loadImagesOf(comps, loadPicture, { into = new Map(), onFail = () => {} } = {}) {
  const srcs = new Set(comps.flatMap(c => [...(c?.items?.map(it => it.src) ?? []), ...(c?.background?.src ? [c.background.src] : [])]));
  await Promise.all([...srcs].map(src => loadPicture(src).then(img => into.set(src, img), onFail)));
  return into;
}
