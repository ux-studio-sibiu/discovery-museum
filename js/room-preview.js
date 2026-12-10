/* The room as the main page shows it with every wall painted in: the photo, each wall's composition laid onto its
   plane (warp.js), cut by its zone's padding and soft edge, multiplied over the photo; pictures set to blend
   'normal' laid on as they are. The composer shows it above its walls for the variant being edited.

   drawRoomPreview(canvas, photo, walls, images, people): into canvas (its size the preview's), walls a list of
   { zone, comp }: a zone (u, v points and plane, pad, soft) and the composition to show on it (or none).
   images: src -> loaded picture (those not loaded yet are left out). people (optional): { list, shapes, opacity },
   the room's people as people.js keeps them ({ shape, u, v, h, flip }), shapes: shape -> loaded silhouette, drawn
   standing in front of the walls as on the main page. eye (optional): { v0, v1 }, the eye level (eye-level.js), drawn
   over it all. False when WebGL is missing: the photo alone. */

import { viewOf } from './plane-view.js';
import { warpArt } from './warp.js';
import { drawComposition, zoneMask } from './compose.js';

const ART_MAX_SIDE = 1600; // px: a wall's composition is drawn flat at most this large before it is laid on

const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// a composition drawn flat, as the main page draws it (main.js buildCompositionArt)
function flatArt(zone, comp, photo, images) {
  const v = viewOf(zone, photo.naturalWidth, photo.naturalHeight);
  const unit = Math.min(v.planePx, ART_MAX_SIDE / Math.max(v.wall.w, v.wall.h));
  const c = canvasOf(Math.max(1, Math.round(v.wall.w * unit)), Math.max(1, Math.round(v.wall.h * unit)));
  drawComposition(c.getContext('2d'), comp, { unit, x0: v.wall.x0, y0: v.wall.y0, foot: v.foot, zone: v.zoneWall }, images);
  return { img: c, fit: [v.wall.x0, v.wall.y0, v.wall.w, v.wall.h], aspect: v.aspect };
}

// a composition laid on its plane in a W x H canvas of its own, cut by the zone's edge mask, or null without WebGL
function laidOn(zone, comp, photo, images, W, H) {
  const art = flatArt(zone, comp, photo, images);
  const px = ([u, v]) => [u * W, v * H];
  const warped = warpArt({ img: art.img, plane: zone.plane.map(px), zone: zone.points.map(px), W, H, fit: art.fit, bare: true, aspect: art.aspect });
  if (!warped) return null;
  const c = canvasOf(W, H), g = c.getContext('2d');
  g.drawImage(warped, 0, 0); // warp.js draws into one canvas of its own: copied before the next wall
  const path = new Path2D();
  zone.points.forEach((p, i) => (i ? path.lineTo(...px(p)) : path.moveTo(...px(p))));
  path.closePath();
  // the padding and soft edge are shares of the photo's height, as the main page measures them
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(zoneMask(W, H, path, Math.max(0, zone.pad ?? 0) * H, Math.max(0, zone.soft ?? 0) * H), 0, 0);
  return c;
}

const hasSomething = comp => !!(comp?.items?.length || comp?.background);

// the people, standing with their feet on their point (u, v), their height a share of the photo's (people.js placeOne)
function drawPeople(g, W, H, { list = [], shapes, opacity = 1 }) {
  g.globalAlpha = opacity;
  for (const p of list) {
    const img = shapes?.get(p.shape);
    if (!img?.naturalHeight) continue;
    const h = p.h * H, w = h * img.naturalWidth / img.naturalHeight;
    g.save();
    g.translate(p.u * W, p.v * H);
    if (p.flip) g.scale(-1, 1);
    g.drawImage(img, -w / 2, -h, w, h);
    g.restore();
  }
  g.globalAlpha = 1;
}

// the eye level: a line across the photo from v0 at its left to v1 at its right (eye-level.js), white on a dark edge so
// it reads on light and dark walls, named at its left end
function drawEyeLevel(g, W, H, { v0, v1 }) {
  const k = W / 600;
  g.save();
  g.lineCap = 'butt';
  g.beginPath();
  g.moveTo(0, v0 * H);
  g.lineTo(W, v1 * H);
  g.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  g.lineWidth = 3 * k;
  g.stroke();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 1.2 * k;
  g.setLineDash([8 * k, 5 * k]);
  g.stroke();
  g.setLineDash([]);
  g.font = `700 ${Math.round(9 * k)}px "JetBrains Mono", monospace`;
  g.textBaseline = 'bottom';
  g.lineWidth = 3 * k;
  g.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  g.fillStyle = '#ffffff';
  const y = v0 * H - 4 * k, x = 6 * k;
  g.strokeText('EYE LEVEL', x, y);
  g.fillText('EYE LEVEL', x, y);
  g.restore();
}

export function drawRoomPreview(canvas, photo, walls, images, people = null, eye = null) {
  const W = canvas.width, H = canvas.height, g = canvas.getContext('2d');
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, W, H);
  g.drawImage(photo, 0, 0, W, H);
  const ok = drawWalls(g, W, H, photo, walls, images);
  if (people) drawPeople(g, W, H, people);
  if (eye) drawEyeLevel(g, W, H, eye);
  return ok;
}

function drawWalls(g, W, H, photo, walls, images) {
  const shown = walls.filter(w => w.zone?.plane && hasSomething(w.comp));
  if (!shown.length) return true;
  const paint = canvasOf(W, H), pg = paint.getContext('2d');
  let normal = null;
  for (const { zone, comp } of shown) {
    const laid = laidOn(zone, comp, photo, images, W, H);
    if (!laid) return false;
    pg.drawImage(laid, 0, 0);
    // its pictures laid on as they are: their shape alone (their shadows stay multiplied, as shade on the wall)
    const flat = comp.items.filter(it => it.blend === 'normal').map(it => ({ ...it, shadow: 0 }));
    if (flat.length) {
      normal ??= canvasOf(W, H);
      normal.getContext('2d').drawImage(laidOn(zone, { items: flat }, photo, images, W, H), 0, 0);
    }
  }
  g.globalCompositeOperation = 'multiply';
  g.drawImage(paint, 0, 0);
  g.globalCompositeOperation = 'source-over';
  if (normal) {
    pg.globalCompositeOperation = 'destination-in';
    pg.drawImage(normal, 0, 0);
    g.drawImage(paint, 0, 0);
  }
  return true;
}
