/* Wall pictures: the places of a composed wall's pictures as page elements, set into the wall's perspective over the
   painted room. They show nothing of the picture: the paint does (the page fills a found one in). Hidden ones give
   nothing away; once found (the page says when: reveal) they shimmer under the pointer and open large on a click, or
   on Enter once focused.

   The page hands each picture's four front corners on screen (top left, top right, bottom right, bottom left, css
   px); the element, a rectangle BASE px wide in the picture's proportions, is mapped onto them by a matrix3d built
   from the same homography as the plane (homography.js). The elements never take the pointer (pointer-events: none):
   the page tests the pointer against their corners itself, so a press on a picture can still paint.

   A video (video: true) is drawn into a canvas in the picture's window, frame by frame, muted and looping (a canvas,
   not the <video> itself under a CSS mask: some GPUs stop repainting a masked video once the mask stops changing).
   Hidden, it is seen only where it is painted (the page hands its paint: paintMask), and plays once PLAY_FROM of it
   is painted, holding its frame before; found, it shows whole and plays. It opens large with its sound.

   createWallPictures({ layer }) -> {
     set(list)          // [{ key, item, src, label, video? }]: the pictures, replacing the last set (revealed ones stay so)
     place(cornersOf)   // cornersOf(entry) -> four corners, css px, or null to hide it
     hitTest(x, y)      // the topmost picture under a point, or null
     hint(entry)        // the shimmer on one found picture (null: none)
     reveal(key)        // one found: clickable and focusable from then on
     isRevealed(key)
     revealedKeys(), setReveals(keys)   // the found ones, read and set as a whole (the brush's undo)
     paintMask(entry, mask, share) // a hidden video seen through this canvas's alpha (its window's paint), share
                                   // of it painted (0 to 1)
     resetReveals()     // every picture hidden again (the paint was cleared, or another room)
     open(entry)        // the picture large
     entries            // the current set
   } */

import { squareToQuad } from './homography.js';
import { edgeUrl, cropRect } from './compose.js';

const PLAY_FROM = 0.2; // a hidden video plays once this share of it is painted; before, it holds its frame
import { pointInPolygon } from './zones.js';

const BASE = 600; // px: an element's own width; its height follows the picture's proportions

export function createWallPictures({ layer }) {
  const api = { entries: [] };
  const revealed = new Set();
  let hinted = null;

  // ---- the large view: a white page with the picture as large as fits (contained), the room's other revealed
  // pictures a step away left and right ----
  const box = document.createElement('div');
  box.className = 'picture-view';
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const big = document.createElement('img');
  const bigVideo = document.createElement('video'); // a video large: with its controls and its sound
  bigVideo.controls = true;
  bigVideo.loop = true;
  bigVideo.playsInline = true;
  bigVideo.hidden = true;
  const button = (mark, cls, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `iconbtn ${cls}`;
    b.dataset.mark = mark;
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  };
  const close = button('plus', 'picture-close', 'Close (Esc)'); // the plus turned a quarter: an x (style.css)
  const prev = button('prev', 'picture-prev', 'Previous picture (left arrow)');
  const next = button('next', 'picture-next', 'Next picture (right arrow)');
  const count = document.createElement('span');
  count.className = 'picture-count';
  box.append(big, bigVideo, prev, next, close, count);
  document.body.append(box);
  let returnFocus = null;
  let showing = null; // the entry in view

  // the pictures one can step through: the revealed ones, in the walls' order (found ones only: stepping must not
  // give away what is still hidden), each picture once (one hung twice, or on two walls, is one picture here)
  const found = () => {
    const seen = new Set();
    return api.entries.filter(e => revealed.has(e.key) && !seen.has(e.src) && seen.add(e.src));
  };
  const placeOf = (list, entry) => list.findIndex(e => e.src === entry.src);

  // The picture large, whole (never cropped: as big as fits the margins, in its own proportions), with a torn edge:
  // one of the four torn-edge masks (compose.js), the one its paper mount has, else one picked by the picture, so it
  // keeps it. The element is sized to the picture itself, so the mask follows its outline.
  const MARGIN = { top: 64, right: 88, bottom: 48, left: 88 };
  const edgeOf = entry => ['paper', 'plain'].includes(entry.item?.mount) && entry.item.edge ? entry.item.edge : 1 + ([...entry.src].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 4);
  function fitBig() {
    const el = showing?.video ? bigVideo : big;
    const iw = showing?.video ? bigVideo.videoWidth : big.naturalWidth, ih = showing?.video ? bigVideo.videoHeight : big.naturalHeight;
    if (!showing || !iw || !ih) { el.style.visibility = 'hidden'; return; }
    const aw = innerWidth - MARGIN.left - MARGIN.right, ah = innerHeight - MARGIN.top - MARGIN.bottom;
    const k = Math.min(aw / iw, ah / ih);
    const w = iw * k, h = ih * k;
    Object.assign(el.style, { width: `${w}px`, height: `${h}px`, left: `${MARGIN.left + (aw - w) / 2}px`, top: `${MARGIN.top + (ah - h) / 2}px`, visibility: '' });
  }
  big.addEventListener('load', fitBig);
  bigVideo.addEventListener('loadedmetadata', fitBig);
  addEventListener('resize', () => { if (!box.hidden) fitBig(); });

  function show(entry) {
    showing = entry;
    const mask = entry.item?.edge === 0 ? 'none' : `url("${edgeUrl(edgeOf(entry))}")`; // edge 0: not torn
    for (const el of [big, bigVideo]) {
      el.style.maskImage = el.style.webkitMaskImage = mask;
      el.style.visibility = 'hidden';
      el.style.transform = entry.item?.flip ? 'scaleX(-1)' : ''; // as it hangs: mirrored when flipped
    }
    big.hidden = !!entry.video;
    bigVideo.hidden = !entry.video;
    if (entry.video) {
      big.removeAttribute('src');
      bigVideo.src = entry.src;
      bigVideo.play().catch(() => {});
    } else {
      bigVideo.pause();
      bigVideo.removeAttribute('src');
      big.src = entry.src;
    }
    big.alt = entry.label;
    box.setAttribute('aria-label', entry.label);
    const list = found();
    const many = list.length > 1;
    prev.hidden = next.hidden = count.hidden = !many;
    count.textContent = many ? `${placeOf(list, entry) + 1} / ${list.length}` : '';
    if (!entry.video && big.complete && big.naturalWidth) fitBig(); // already loaded (the same picture again)
  }
  function step(dir) {
    const list = found();
    if (list.length < 2) return;
    const i = placeOf(list, showing);
    show(list[(i + dir + list.length) % list.length]);
  }
  const shut = () => {
    box.hidden = true;
    big.removeAttribute('src');
    bigVideo.pause();
    bigVideo.removeAttribute('src');
    showing = null;
    returnFocus?.focus?.();
  };
  close.addEventListener('click', shut);
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  box.addEventListener('pointerdown', e => { if (e.target === box) shut(); });
  // while it is open it has the keys: Esc closes it, the arrows step through the pictures, and nothing reaches the
  // page (its arrows would change room)
  addEventListener('keydown', e => {
    if (box.hidden) return;
    if (e.key === 'Escape') shut();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    if (e.key !== 'Tab' && e.key !== 'Enter' && e.key !== ' ') { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  api.open = entry => {
    returnFocus = document.activeElement;
    show(entry);
    box.hidden = false;
    close.focus();
  };

  // ---- the pictures: each an empty box over its place on the wall, in the picture's proportions. The picture itself
  // shows in the paint (main.js fills a found one in); the box carries the shimmer, the focus ring and the keys. ----
  function elementFor(entry) {
    const { item } = entry;
    const el = document.createElement('div');
    el.className = 'wall-picture';
    el.style.width = `${BASE}px`;
    el.style.height = `${Math.round((item.h * BASE) / item.w)}px`;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Open ${entry.label}`);
    // a video's window, inside its frame and mat (or its sheet of paper, torn), where it plays: seen through its
    // paint until found (paintMask), its torn edge (paper) always. win: the window as shares of the picture (main.js)
    if (entry.video) {
      const b = item.frame.w + item.mat.w; // plain: its paper margin, if any (no frame)
      entry.win = { l: b / item.w, t: b / item.h, ww: 1 - (2 * b) / item.w, wh: 1 - (2 * b) / item.h };
      const win = document.createElement('canvas');
      win.className = 'wp-video';
      Object.assign(win.style, { left: `${entry.win.l * 100}%`, top: `${entry.win.t * 100}%`, width: `${entry.win.ww * 100}%`, height: `${entry.win.wh * 100}%` });
      win.width = Math.max(2, Math.round(BASE * entry.win.ww));
      win.height = Math.max(2, Math.round(((item.h * BASE) / item.w) * entry.win.wh));
      const torn = item.mount === 'paper' ? item.edge ?? 1 : item.mount === 'plain' ? item.edge : 0;
      if (torn) { // its torn edge, cut each frame
        const edge = new Image();
        edge.onload = () => { entry.edge = edge; };
        edge.src = edgeUrl(torn);
      }
      entry.videoBox = win;
      entry.paint = null; // nothing painted yet: nothing shows
      entry.share = 0;
      el.append(win);
      playIn(entry, el);
    }
    const hintEl = document.createElement('div');
    hintEl.className = 'wp-hint';
    el.append(hintEl);
    el.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && revealed.has(entry.key)) { e.preventDefault(); api.open(entry); }
    });
    return el;
  }

  function showState(entry) {
    const on = revealed.has(entry.key);
    entry.el.classList.toggle('is-revealed', on);
    entry.el.tabIndex = on ? 0 : -1;
    entry.el.setAttribute('aria-hidden', String(!on));
    if (entry.videoBox) { syncPlay(entry); drawVideo(entry); }
  }
  api.paintMask = (entry, mask, share) => {
    if (!entry.videoBox || revealed.has(entry.key)) return;
    entry.paint = mask;
    entry.share = share;
    syncPlay(entry);
    drawVideo(entry); // the new paint shows at once, even on a held frame
  };
  // plays when found or painted past PLAY_FROM; holds its frame before
  function syncPlay(entry) {
    const v = entry.video$;
    if (!v) return;
    const go = revealed.has(entry.key) || entry.share >= PLAY_FROM;
    entry.wantPlay = go;
    if (go && v.paused) v.play().catch(() => {});
    else if (!go && !v.paused) v.pause();
  }
  // the video's current frame into its window (its crop as the composer set it: covering the window, moved and
  // zoomed), cut to its paint while hidden and to its torn edge on paper
  function drawVideo(entry) {
    const v = entry.video$, c = entry.videoBox;
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    const g = c.getContext('2d');
    const { sx, sy, sw, sh } = cropRect(entry.item, v.videoWidth, v.videoHeight, c.width, c.height);
    g.globalCompositeOperation = 'copy';
    if (entry.item.flip) g.setTransform(-1, 0, 0, 1, c.width, 0); // the picture mirrored; its paint and tear not
    g.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    if (!revealed.has(entry.key)) {
      if (entry.paint) g.drawImage(entry.paint, 0, 0, c.width, c.height);
      else g.clearRect(0, 0, c.width, c.height);
    }
    if (entry.edge) g.drawImage(entry.edge, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-over';
  }
  // every video drawn each frame while one plays (a held one only when its paint changes: paintMask)
  let drawing = 0;
  function drawLoop() {
    drawing = 0;
    let any = false;
    for (const e of api.entries) if (e.video$ && !e.video$.paused) { drawVideo(e); any = true; }
    if (any) drawing = requestAnimationFrame(drawLoop);
  }
  const wake = () => { if (!drawing) drawing = requestAnimationFrame(drawLoop); };
  // A video's <video>, loaded from the start; it starts playing once it may (syncPlay), and the window fades in once
  // its first frame is there, so nothing flashes. It is kept in the page, in the picture's element (el), a speck the
  // eye can't see: a browser pauses a muted video it takes for unseen (one off the page) and resumes it only when told,
  // so it would move only while each stroke told it to. Paused by the browser anyway (not by syncPlay), it is resumed.
  function playIn(entry, el) {
    if (entry.video$) return;
    const v = document.createElement('video');
    Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'auto' });
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.className = 'wp-source';
    v.addEventListener('loadeddata', () => { entry.videoBox.classList.add('is-playing'); syncPlay(entry); drawVideo(entry); }, { once: true });
    v.addEventListener('play', wake);
    v.addEventListener('pause', () => {
      if (entry.wantPlay && entry.video$ === v) setTimeout(() => { if (entry.wantPlay && v.paused && entry.video$ === v) v.play().catch(() => {}); }, 100);
    });
    v.src = entry.src;
    el.append(v);
    entry.video$ = v;
  }
  // and looked at every second: one stopped without a pause event (a stalled decoder) is nudged on
  setInterval(() => {
    for (const e of api.entries) if (e.wantPlay && e.video$?.paused) e.video$.play().catch(() => {});
  }, 1000);

  api.set = list => {
    for (const e of api.entries) if (e.video$) { e.video$.pause(); e.video$.removeAttribute('src'); e.video$.load(); }
    layer.replaceChildren();
    hinted = null;
    api.entries = list.map(e => ({ ...e, el: null, corners: null }));
    for (const entry of api.entries) {
      entry.el = elementFor(entry);
      showState(entry);
      layer.append(entry.el);
    }
  };

  // The rectangle (0, 0) - (BASE, h) onto the four corners: the unit square's homography to them, scaled by the
  // element's size, written as a CSS matrix3d (column-major, z untouched)
  api.place = cornersOf => {
    for (const entry of api.entries) {
      const c = cornersOf(entry);
      entry.corners = c;
      if (!c) { entry.el.style.display = 'none'; continue; }
      entry.el.style.display = '';
      const [a, b, cc, d, e, f, g, h, i] = squareToQuad(c);
      const w = BASE, hh = parseFloat(entry.el.style.height);
      entry.el.style.transform = `matrix3d(${a / w},${d / w},0,${g / w},${b / hh},${e / hh},0,${h / hh},0,0,1,0,${cc},${f},0,${i})`;
    }
  };

  api.hitTest = (x, y) => {
    for (let i = api.entries.length - 1; i >= 0; i--) {
      const entry = api.entries[i];
      if (entry.corners && pointInPolygon(entry.corners, x, y)) return entry;
    }
    return null;
  };

  api.hint = entry => {
    if (entry === hinted) return;
    hinted?.el.classList.remove('is-hinted');
    hinted = entry && revealed.has(entry.key) ? entry : null;
    hinted?.el.classList.add('is-hinted');
  };

  api.reveal = key => {
    if (revealed.has(key)) return;
    revealed.add(key);
    const entry = api.entries.find(e => e.key === key);
    if (entry) showState(entry);
  };
  api.isRevealed = key => revealed.has(key);
  // the found ones, as keys, and exactly those found (the brush's undo and redo)
  api.revealedKeys = () => [...revealed];
  api.setReveals = keys => {
    revealed.clear();
    for (const key of keys) revealed.add(key);
    for (const entry of api.entries) showState(entry);
  };
  api.resetReveals = () => {
    revealed.clear();
    for (const entry of api.entries) showState(entry);
  };

  return api;
}
