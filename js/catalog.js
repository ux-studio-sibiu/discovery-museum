/* What both pages show: the room photos, the artworks, and one way to load any picture they refer to.

   A static server can't list a folder, so new files are added to these lists by hand. */

// the rooms painted in (the folder holds more: 10, 11, 13-17 and 529 are left out on purpose)
export const ROOMS = ['01', '02', '03', '04', '05', '06', '07', '09', '12']
  .map(name => ({ name, src: `rooms/${name}.jpg` }));
// the built-in list of the art folder: used only when the folder itself can't be read (see listArt)
export const ART = ['art.jpeg', 'gallery-wall.png'].map(name => ({ name, src: `art/${name}` }));

const PICTURE = /\.(jpe?g|png|webp|gif|avif)$/i;

/* Every picture in the art folder, as [{ name, src }], sorted by name. Read when the page loads, so a file dropped
   into art/ is there on the next load:
   1. the folder's own listing: a dev server (http-server, VS Code's Live Server) answers art/ with an index page;
   2. else art/index.json, a list of file names, for a host that doesn't list folders (keep it up to date there);
   3. else the built-in ART list above. */
let artList = null;
export function listArt() {
  artList ??= (async () => {
    const tidy = names => [...new Set(names)].filter(n => PICTURE.test(n)).sort((a, b) => a.localeCompare(b)).map(name => ({ name, src: `art/${encodeURIComponent(name)}` }));
    try {
      const res = await fetch('art/', { cache: 'no-store' });
      if (res.ok && (res.headers.get('content-type') || '').includes('html')) {
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const base = new URL('art/', location.href);
        const names = [...doc.querySelectorAll('a[href]')].map(a => {
          const url = new URL(a.getAttribute('href'), base);
          if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return '';
          const rest = decodeURIComponent(url.pathname.slice(base.pathname.length));
          return rest.includes('/') ? '' : rest; // files directly in art/, not in folders below it
        });
        const list = tidy(names);
        if (list.length) return list;
      }
    } catch {}
    try {
      const res = await fetch('art/index.json', { cache: 'no-store' });
      if (res.ok) {
        const list = tidy(await res.json());
        if (list.length) return list;
      }
    } catch {}
    return ART;
  })();
  return artList;
}

export const ZONES_KEY = 'discovery-museum:zones';
export const COMPOSITIONS_KEY = 'discovery-museum:compositions';
export const PEOPLE_KEY = 'discovery-museum:people';

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

// ---- uploads: kept in this browser (IndexedDB), the original file, referred to as "idb:<id>" ----
const DB = 'discovery-museum', STORE = 'pictures';
function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function storePicture(file) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(file, id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  return `idb:${id}`;
}
// an upload's file as it was put in, by its "idb:<id>" (null if it is not in this browser)
export const uploadedFile = src => storedPicture(src.slice(4)).then(f => f ?? null, () => null);
// the project's art folder, as picked for saving the composition's photos into, kept with the uploads (a folder
// handle may be stored); null until it is picked
const FOLDER = 'folder:art';
export const storedFolder = () => storedPicture(FOLDER).then(h => h ?? null, () => null);
export async function storeFolder(handle) {
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(handle, FOLDER);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function storedPicture(id) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = d.transaction(STORE).objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---- videos: hung like pictures. Loaded as a <video>, muted (so it may play by itself), looping, playing from the
// start; drawn like an image (its current frame). A path is a video by its extension, an upload by its file's type. ----
export const VIDEO = /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i;
export const isVideo = m => typeof HTMLVideoElement !== 'undefined' && m instanceof HTMLVideoElement;
// a loaded picture's or video's own size, px
export const mediaSize = m => (isVideo(m) ? [m.videoWidth, m.videoHeight] : [m.naturalWidth || m.width, m.naturalHeight || m.height]);
export function loadVideo(src) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.autoplay = true;
    v.preload = 'auto';
    v.onloadeddata = () => { v.play().catch(() => {}); resolve(v); };
    v.onerror = () => reject(new Error(`Could not load ${src}`));
    v.src = src;
  });
}

// any picture a composition names: a path (art/...), an address (picsum), or an upload (idb:...); or a video, the
// same ways. Loaded once.
const pictures = new Map();
export function loadPicture(src) {
  if (!pictures.has(src)) {
    pictures.set(src, (async () => {
      if (!src.startsWith('idb:')) return VIDEO.test(src) ? loadVideo(src) : loadImage(src);
      const blob = await storedPicture(src.slice(4));
      if (!blob) throw new Error('An uploaded picture is not in this browser');
      const url = URL.createObjectURL(blob);
      return blob.type?.startsWith('video/') ? loadVideo(url) : loadImage(url);
    })());
    pictures.get(src).catch(() => pictures.delete(src)); // a failure may be retried later
  }
  return pictures.get(src);
}

// stored JSON, merged over the shipped file of the same data (rooms/<file>), room by room
export async function loadMerged(file, key) {
  const shipped = await fetch(file, { cache: 'no-store' }).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  return { ...shipped, ...stored };
}

// The stored JSON as it is now (another tab may have saved since this one loaded), or {}
export function storedNow(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
// One room's data saved, over what is stored now: the other rooms stay as the last tab to touch them left them, so two
// tabs (the main page and the composer) never write back each other's older copy. False if the browser refused it.
export function storeRoom(key, room, value) {
  const all = storedNow(key);
  all[room] = value;
  try { localStorage.setItem(key, JSON.stringify(all)); return true; } catch { return false; }
}
// Every room's data for copying or downloading (the defaults to put in rooms/): what is stored now over what this
// tab loaded (the shipped file's rooms with it), the room this tab is editing as it has it here
export function mergedNow(loaded, key, room) {
  const all = { ...loaded, ...storedNow(key) };
  if (room && loaded[room] !== undefined) all[room] = loaded[room];
  return all;
}
