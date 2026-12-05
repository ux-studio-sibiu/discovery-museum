/* What both pages show: the room photos, the artworks, and one way to load any picture they refer to.

   A static server can't list a folder, so new files are added to these lists by hand. */

// the rooms painted in (the folder holds more: 10, 11, 13-17 and 529 are left out on purpose)
export const ROOMS = ['01', '02', '03', '04', '05', '06', '07', '09', '12']
  .map(name => ({ name, src: `rooms/${name}.jpg` }));
export const ART = ['art.jpeg', 'graffiti.webp', 'gallery-wall.png'].map(name => ({ name, src: `art/${name}` }));

export const ZONES_KEY = 'discovery-museum:zones';
export const COMPOSITIONS_KEY = 'discovery-museum:compositions';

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
async function storedPicture(id) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = d.transaction(STORE).objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// any picture a composition names: a path (art/...), an address (picsum), or an upload (idb:...). Loaded once.
const pictures = new Map();
export function loadPicture(src) {
  if (!pictures.has(src)) {
    pictures.set(src, (async () => {
      if (!src.startsWith('idb:')) return loadImage(src);
      const blob = await storedPicture(src.slice(4));
      if (!blob) throw new Error('An uploaded picture is not in this browser');
      return loadImage(URL.createObjectURL(blob));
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
