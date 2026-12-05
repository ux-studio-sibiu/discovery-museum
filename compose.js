/* A wall composition: pictures hung on one zone's wall, in wall units (plane-view.js), drawn the same way by the
   composer (straight on) and by the main page (into a canvas it then lays onto the wall through the plane).

   compositions[room][zoneId] = { planeHeight, items: [item, ...] }   (items in stacking order, last on top)
   item = {
     id, src,                 // the picture: art/..., a picsum address, or idb:<id> (an upload, this browser only)
     x, y,                    // its centre, wall units
     w, h,                    // its outer size, frame included, wall units
     rot,                     // its turn, radians
     frame: { w, color },     // the frame's width (wall units) and colour; w 0 for none
     mat: { w, color },       // the passe-partout between frame and picture; w 0 for none
     depth,                   // how far the frame stands off the wall (wall units): its sides show in perspective
     shadow,                  // 0 to 1: the drop shadow's strength
   } */

export const DEFAULT_PLANE_HEIGHT = 2.8; // metres, the plane's real height, for sizes shown in cm

// a new item for a picture of the given proportions, centred at (x, y), its picture `size` wall units high
export function newItem(src, aspect, x, y, size) {
  const frame = { w: size * 0.04, color: '#1b1b1b' };
  const mat = { w: size * 0.1, color: '#f4f1ea' };
  const border = frame.w + mat.w;
  return {
    id: Math.random().toString(36).slice(2, 10), src,
    x, y, w: size * aspect + border * 2, h: size + border * 2, rot: 0,
    frame, mat, depth: size * 0.03, shadow: 0.5,
  };
}

// the picture's window inside frame and mat, half sizes
export const windowOf = it => {
  const b = it.frame.w + it.mat.w;
  return { hw: Math.max(0.001, it.w / 2 - b), hh: Math.max(0.001, it.h / 2 - b) };
};

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * k));
  return `rgb(${c.join(',')})`;
};

/* Draw a composition into ctx.
   view: { unit (px per wall unit), x0, y0 (the wall point at the canvas's top left), foot (where the photographer
          stood, wall units), distance (how far, wall units) }
   images: Map src -> loaded image (pictures not loaded yet are skipped) */
export function drawComposition(ctx, comp, view, images) {
  const { unit, x0, y0 } = view;
  const foot = view.foot ?? [0, 0.5];
  const distance = view.distance ?? 3;
  const px = (X, Y) => [(X - x0) * unit, (Y - y0) * unit];

  for (const it of comp.items) {
    const img = images.get(it.src);
    const [cx, cy] = px(it.x, it.y);
    const w = it.w * unit, h = it.h * unit;

    // the drop shadow, on the wall: light from the upper left, softer and further the more the frame stands off
    if (it.shadow > 0) {
      const off = (0.006 + it.depth * 0.6) * unit;
      ctx.save();
      ctx.filter = `blur(${Math.max(1, (0.004 + it.depth * 0.8) * unit)}px)`;
      ctx.globalAlpha = Math.min(1, it.shadow) * 0.6;
      ctx.translate(cx + off * 0.6, cy + off);
      ctx.rotate(it.rot);
      ctx.fillStyle = '#000';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.restore();
    }

    // The frame's thickness: its front stands `depth` off the wall, so seen from the photographer's place it is
    // displaced away from them (the farther from them, the more), and the sides between the wall and the front show
    // on the side facing them. Drawn as the outline swept from the wall to the front, in the side's colour.
    const v = [(it.x - foot[0]) * it.depth / distance, (it.y - foot[1]) * it.depth / distance];
    const vx = v[0] * unit, vy = v[1] * unit;
    const steps = Math.min(80, Math.ceil(Math.hypot(vx, vy)));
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

    // the front: frame, passe-partout, picture (covering its window)
    ctx.save();
    ctx.translate(cx + vx, cy + vy);
    ctx.rotate(it.rot);
    if (it.frame.w > 0) {
      ctx.fillStyle = it.frame.color;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    const fw = it.frame.w * unit;
    if (it.mat.w > 0) {
      ctx.fillStyle = it.mat.color;
      ctx.fillRect(-w / 2 + fw, -h / 2 + fw, w - fw * 2, h - fw * 2);
      // the bevel: a fine shadow where the passe-partout meets the frame
      if (fw > 0) {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.lineWidth = Math.max(1, unit * 0.002);
        ctx.strokeRect(-w / 2 + fw, -h / 2 + fw, w - fw * 2, h - fw * 2);
      }
    }
    const { hw, hh } = windowOf(it);
    const ww = hw * 2 * unit, wh = hh * 2 * unit;
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const k = Math.max(ww / iw, wh / ih); // cover the window, cropping the picture's overflow
      const sw = ww / k, sh = wh / k;
      ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, -ww / 2, -wh / 2, ww, wh);
    } else {
      ctx.fillStyle = '#cfcfcf';
      ctx.fillRect(-ww / 2, -wh / 2, ww, wh);
    }
    if (it.mat.w > 0) { // the window's own cut edge, lit from above
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = Math.max(1, unit * 0.0025);
      ctx.strokeRect(-ww / 2, -wh / 2, ww, wh);
    }
    ctx.restore();
  }
}

// every picture a list of compositions names, loaded (failures left out)
export async function loadImagesOf(comps, loadPicture) {
  const srcs = new Set(comps.flatMap(c => c?.items?.map(it => it.src) ?? []));
  const images = new Map();
  await Promise.all([...srcs].map(src => loadPicture(src).then(img => images.set(src, img), () => {})));
  return images;
}
