/* Text hung on a wall like a picture: an item with `text` (lines split by line breaks), `textColor` and `textSize` (the
   letters' height, wall units). It mounts, frames and casts its shadow as a picture does; its letters are drawn into
   the picture's window, sharp at any size (compose.js), centred, on the mat or paper (or straight on the wall when it
   hangs plain with no margin).
   Its src is 'text:' and the text and colour, so everything that loads a picture by its src (thumbnails, the main
   page's found pictures) gets an image of it (catalog.js loadPicture: textImage). */

export const TEXT_FONT = '600 {px}px "Helvetica Neue", Helvetica, Arial, sans-serif';
export const TEXT_COLOR = '#1b1b1b';
export const TEXT_SIZE = 0.03; // wall units: a little under a picture's frame at hand height
const LEADING = 1.25; // line height, in letter heights
const PAD = 0.5; // the room round the text in its window, in letter heights (each side)

export const isTextSrc = src => typeof src === 'string' && src.startsWith('text:');
export const textSrc = (text, color) => 'text:' + encodeURIComponent(JSON.stringify({ t: text, c: color }));
export function textOfSrc(src) {
  try { const o = JSON.parse(decodeURIComponent(src.slice(5))); return { text: String(o.t ?? ''), color: o.c || TEXT_COLOR }; } catch { return { text: '', color: TEXT_COLOR }; }
}
const fontAt = px => TEXT_FONT.replace('{px}', px.toFixed(2));
const linesOf = text => String(text ?? '').split('\n');

let measurer = null;
// the text's own size at letter height `size` (any unit): its widest line and its lines' height, without the room
export function textBox(text, size) {
  measurer ??= document.createElement('canvas').getContext('2d');
  const k = 100 / size; // measured at 100px, scaled back
  measurer.font = fontAt(100);
  const lines = linesOf(text);
  const w = Math.max(...lines.map(l => measurer.measureText(l || ' ').width)) / k;
  return { w, h: lines.length * LEADING * size };
}
// the window that holds the text with its room round it (wall units, full sizes)
export function textWindow(text, size) {
  const b = textBox(text, size);
  return { w: b.w + PAD * 2 * size, h: b.h + PAD * 2 * size };
}

// the text drawn into g, centred in a ww x wh window from (0, 0), its letters `px` high. Centred by its capitals (from
// the first line's cap top to the last line's baseline), not by the font's em box, which sits the letters off the
// middle: so a line of capitals sits exactly midway in its frame, the descenders hanging below as they do in print
export function drawText(g, text, color, px, ww, wh) {
  const lines = linesOf(text);
  g.save();
  g.font = fontAt(px);
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const lh = px * LEADING;
  const cap = g.measureText('H').actualBoundingBoxAscent || px * 0.72;
  const block = (lines.length - 1) * lh + cap; // cap top of the first line to the baseline of the last
  const first = (wh - block) / 2 + cap; // the first line's baseline
  lines.forEach((l, i) => g.fillText(l, ww / 2, first + i * lh));
  g.restore();
}

// an image of the text, for what shows a picture by its address (a thumbnail, the main page's found picture)
export function textImage(src) {
  const { text, color } = textOfSrc(src);
  const px = 64;
  const win = textWindow(text, px);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(win.w));
  c.height = Math.max(1, Math.ceil(win.h));
  drawText(c.getContext('2d'), text, color, px, c.width, c.height);
  return c.toDataURL('image/png');
}
