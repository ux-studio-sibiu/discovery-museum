import { isTextSrc, textImage } from './text-item.js';
/* What both pages show: the room photos, the artworks, and one way to load any picture they refer to.

   A static server can't list a folder, so new files are added to these lists by hand. */

// the rooms painted in, rooms/01.jpg to 10.jpg in order (the photos left out are in rooms/not used/)
export const ROOMS = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, '0'))
  .map(name => ({ name, src: `rooms/${name}.jpg` }));
// the built-in lists of the art folder, its painters' folders and its wall textures: used only when the folder itself
// can't be read (listFolder)
export const ART = ['art.jpeg', 'gallery-wall.png'];
export const ART_FOLDERS = {
  'art/van-gogh': ['van_gogh_adv.gif', 'vg1.jpg'],
  'art/hundertwasser': ["218.webp","End-of-the-Waters.jpg","h.jpeg","h2.jpeg","images (1).jpeg","images.jpeg","The-30-Days-Fax-Painting.jpg","untitled-1952.jpg"],
  'art/brutalist': ["b.jpg","b1.avif","b1.jpg","b2.jpg","b3.jpg","b4.jpeg","b5.jpeg","b5.jpg","b6.jpg"],
  'art/kandinsky': ["1925.jpg","84.jpg","Munich-Schwabing.jpg","Wassily-Kandinsky.jpg","cHJpdmF0ZS9sci9pbWFnZXMvd2Vic2l0ZS8yMDI2LTA1L3BkMTQwLTExLWpqLXJtMzE1Ni1tcDFkbHJuMC5qcGc.jpg","images (1).jpeg","images.jpeg","img_1595.webp","k2.jpg","kan.jpg","kandi-crop.webp","s-l1200.jpg","s58.jpg"],
};
export const WALL_TEXTURES = ["360_F_127918575_dtXyKURRY5Ik8wZ6iKFo70WQHL7sfPJ8.jpg","360_F_47318993_OocX1bMGM5neV5KB6NvumwpQvbl6tcF7.jpg","695.jpg","9032.jpg","building-facade-with-repetitive-pattern-windows_23-2151966502.avif","e06f672346fb4b4976c20c9e76ddcf8f.jpg","graffiti.webp","images (2).jpeg","images (3).jpeg","istockphoto-1355531876-612x612.jpg","osb-60899ec6904aa-1200.jpg","res_a9de1a3a4f9fbd0d429bf466baceb9f8.avif","rough-wood-wall.jpg","texture-lines.png","weathered-brick-wall-texture.jpg"];

const PICTURE = /\.(jpe?g|png|webp|gif|avif)$/i;

/* Every picture in a folder (art/, art/wall-textures/), as [{ name, src }] with src relative to the page, sorted by
   name. Read once a page load, so a file dropped into the folder is there on the next load:
   1. the folder's own listing: a dev server (http-server, VS Code's Live Server) answers <folder>/ with an index page;
   2. else <folder>/index.json, a list of file names, for a host that doesn't list folders (keep it up to date there);
   3. else the built-in list given (ART, WALL_TEXTURES above). */
const folderLists = new Map();
// the pictures to hang: art/ itself, then each painter's folder (ART_FOLDERS), each in name order
export const listArt = async () => (await Promise.all([listFolder('art', ART), ...Object.entries(ART_FOLDERS).map(([folder, names]) => listFolder(folder, names))])).flat();
export const listWallTextures = () => listFolder('art/wall-textures', WALL_TEXTURES);
function listFolder(folder, builtIn) {
  if (!folderLists.has(folder)) folderLists.set(folder, (async () => {
    const tidy = names => [...new Set(names)].filter(n => PICTURE.test(n)).sort((a, b) => a.localeCompare(b)).map(name => ({ name, src: `${folder}/${encodeURIComponent(name)}` }));
    try {
      const res = await fetch(`${folder}/`, { cache: 'no-store' });
      if (res.ok && (res.headers.get('content-type') || '').includes('html')) {
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const base = new URL(`${folder}/`, location.href);
        const names = [...doc.querySelectorAll('a[href]')].map(a => {
          const url = new URL(a.getAttribute('href'), base);
          if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return '';
          const rest = decodeURIComponent(url.pathname.slice(base.pathname.length));
          return rest.includes('/') ? '' : rest; // files directly in the folder, not in folders below it
        });
        const list = tidy(names);
        if (list.length) return list;
      }
    } catch {}
    try {
      const res = await fetch(`${folder}/index.json`, { cache: 'no-store' });
      if (res.ok) {
        const list = tidy(await res.json());
        if (list.length) return list;
      }
    } catch {}
    return tidy(builtIn);
  })());
  return folderLists.get(folder);
}

export const ZONES_KEY = 'discovery-museum:zones';
export const COMPOSITIONS_KEY = 'discovery-museum:compositions';
export const PEOPLE_KEY = 'discovery-museum:people';

// The rooms were numbered by their photos' names, with gaps (01-07, 09, 10, 12); since 2026-12-09 the photos run 01
// to 10, so 09 is 08, 10 is 09 and 12 is 10. What this browser saved under the old names (zones, people, walls) is
// moved to the new ones once, before anything reads it (every browser and every address keeps its own storage:
// localhost and Live Server's 127.0.0.1:5500 each move theirs on their first load); a flag says it is done, so it never moves twice.
// Since 2026-12-11 they are shown in another order, renumbered so the numbers still run 01 to 10: 09 is 02, 05 is 03,
// 10 is 04, 02 is 05, 04 is 06, 06 is 07, 07 is 08, 08 is 09, 03 is 10 (01 stays). The same once-only move, after the
// first (the people's eye levels, kept by room inside the people, move with them).
const RENAMES = [['1-10', { 10: '09', 12: '10', '09': '08' }], ['order-2', { '09': '02', '05': '03', 10: '04', '02': '05', '04': '06', '06': '07', '07': '08', '08': '09', '03': '10' }]];
const ROOMS_FLAG = 'discovery-museum:room-names';
const renamed = (o, names) => Object.fromEntries(Object.entries(o).map(([room, value]) => [names[room] ?? room, room === 'eyeLevel' && value && typeof value === 'object' ? renamed(value, names) : value]));
try {
  const done = localStorage.getItem(ROOMS_FLAG);
  for (const [flag, names] of RENAMES.slice(RENAMES.findIndex(([f]) => f === done) + 1)) {
    for (const key of [ZONES_KEY, COMPOSITIONS_KEY, PEOPLE_KEY]) {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (saved && typeof saved === 'object') localStorage.setItem(key, JSON.stringify(renamed(saved, names)));
    }
    localStorage.setItem(ROOMS_FLAG, flag);
  }
} catch {} // no storage (a private window): nothing saved to move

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
// The project's own copy of a picked file, by its name: the photo of that name in art/wall-textures/ or art/, as its
// path there (src), or null. So a photo uploaded from the project is referred to by its path, as the shipped ones
// are, and loads for anyone.
export async function projectPath(name) {
  if (!name) return null;
  for (const list of [await listWallTextures(), await listArt()]) {
    const hit = list.find(p => p.name === name);
    if (hit) return hit.src;
  }
  return null;
}
// Photos that moved, each one's path then and its path now: copies in art/uploads/ of a file elsewhere in the project,
// deleted there, and the Hundertwasser pictures moved from art/ into art/hundertwasser/ (both 2026-12-09; the latter
// as the picker saved them too, a space as %20). Walls saved before that (in any browser, at any address: each keeps
// its own storage) are pointed at the file's place now on load, so they don't come up blank.
const MOVED = {
  "art/uploads/mxc8vg4e-vkqye.jpg": "art/wall-textures/9032.jpg",
  "art/uploads/mxcad41y-cfr7i.jpg": "art/wall-textures/695.jpg",
  "art/uploads/mxczfff9-mt5kq.jpg": "art/wall-textures/istockphoto-1355531876-612x612.jpg",
  "art/uploads/mxd1fknn-g1epk.jpg": "art/wall-textures/weathered-brick-wall-texture.jpg",
  "art/uploads/mxd3ziqb-zjs2f.jpg": "art/wall-textures/360_F_127918575_dtXyKURRY5Ik8wZ6iKFo70WQHL7sfPJ8.jpg",
  "art/uploads/mxd6ewga-6vmn4.jpg": "art/wall-textures/360_F_47318993_OocX1bMGM5neV5KB6NvumwpQvbl6tcF7.jpg",
  "art/uploads/mxd7nbxr-uofo7.jpg": "art/hundertwasser/The-30-Days-Fax-Painting.jpg",
  "art/uploads/mxd7qu02-8gy1o.jpg": "art/wall-textures/istockphoto-1355531876-612x612.jpg",
  "art/uploads/mxd7vmru-kgaoz.jpg": "art/wall-textures/istockphoto-1355531876-612x612.jpg",
  "art/uploads/mxd80yhw-vxl30.jpg": "art/wall-textures/e06f672346fb4b4976c20c9e76ddcf8f.jpg",
  "art/uploads/mxd81s2z-y3g4o.avif": "art/wall-textures/building-facade-with-repetitive-pattern-windows_23-2151966502.avif",
  "art/uploads/mxd83lfd-7z9g2.jpg": "art/wall-textures/e06f672346fb4b4976c20c9e76ddcf8f.jpg",
  "art/uploads/mxd8dioy-nhgg5.webp": "art/raum/poarta-raum.webp",
  "art/uploads/mxd8e0hb-schqx.webp": "art/raum/amfiteatru.webp",
  "art/uploads/mxd8emqe-y8wso.webp": "art/raum/cartierul-dealul-lomb.webp",
  "art/uploads/mxd8ex4a-vkwkb.webp": "art/raum/banca-roaba.webp",
  "art/uploads/mxd8fie8-w706o.webp": "art/raum/gradina-raum.webp",
  "art/uploads/mxd8gopa-etcyu.webp": "art/raum/casa-plescan.webp",
  "art/uploads/mxd8ij1e-4asri.webp": "art/raum/casa-garbau.webp",
  "art/uploads/mxd8jaia-jkgko.webp": "art/raum/restaurant-via.webp",
  "art/uploads/mxd9dv91-2r02w.webp": "art/raum/casa-din-gradina.webp",
  "art/uploads/mxd9rbtg-6lajm.webp": "art/raum/sediu-electrica.webp",
  "art/uploads/mxd9tyi6-f0xsc.mp4": "art/raum/video/video-2.mp4",
  "art/uploads/mxdafbbd-4dkuc.jpg": "art/raum/team/andrei-margin.jpg",
  "art/uploads/mxdafnld-f24j3.jpg": "art/raum/team/andrei-simon.jpg",
  "art/uploads/mxdafwpl-fbki1.jpg": "art/raum/team/cezar-cimpeanu.jpg",
  "art/uploads/mxdagjdo-8dzm1.jpg": "art/raum/team/crina-petca.jpg",
  "art/uploads/mxdaho4z-5rnj0.jpg": "art/raum/team/horatiu-racasan.jpg",
  "art/uploads/mxdahu1c-9trbq.jpg": "art/raum/team/teodora-pop.jpg",
  "art/uploads/mxdak3mr-cy6hg.jpg": "art/wall-textures/360_F_47318993_OocX1bMGM5neV5KB6NvumwpQvbl6tcF7.jpg",
  "art/uploads/mxdaofx2-9dlb5.webp": "art/raum/about/about-10.webp",
  "art/uploads/mxdap7s0-id7rk.webp": "art/raum/about/about-4.webp",
  "art/uploads/mxdapkya-3ox6v.webp": "art/raum/about/about-2.webp",
  "art/uploads/mxdaq98s-tggl0.webp": "art/raum/about/about-5.webp",
  "art/uploads/mxdaqp6h-bty0f.webp": "art/raum/about/about-3.webp",
  "art/uploads/mxdar7lq-svwlp.webp": "art/raum/about/about-8.webp",
  "art/uploads/mxdbluwd-ix39z.webp": "art/raum/about/about-2.webp",
  "art/uploads/mxdbm41v-1j964.webp": "art/raum/about/about-5.webp",
  "art/uploads/mxdbmtol-o5v8h.webp": "art/raum/about/about-4.webp",
  "art/uploads/mxdbndhm-frnxs.webp": "art/raum/about/about-1.webp",
  "art/uploads/mxdbvk9f-jcf6b.png": "art/wall-textures/texture-lines.png",
  "art/uploads/mxdduody-1lajp.webp": "art/raum/about/about-6.webp",
  "art/uploads/mxddv830-31yi7.webp": "art/raum/about/about-9.webp",
  "art/uploads/mxdfb3kn-dacd5.jpg": "art/raum/wee.jpg",
  "art/uploads/mxdfd2cm-9a87o.webp": "art/raum/poarta-raum.webp",
  "art/uploads/mxdfephn-pu43d.jpg": "art/wall-textures/istockphoto-1355531876-612x612.jpg",
  "art/uploads/mxdfod05-d1qqi.avif": "art/wall-textures/res_a9de1a3a4f9fbd0d429bf466baceb9f8.avif",
  "art/218.webp": "art/hundertwasser/218.webp",
  "art/End-of-the-Waters.jpg": "art/hundertwasser/End-of-the-Waters.jpg",
  "art/h.jpeg": "art/hundertwasser/h.jpeg",
  "art/h2.jpeg": "art/hundertwasser/h2.jpeg",
  "art/images (1).jpeg": "art/hundertwasser/images (1).jpeg",
  "art/images%20(1).jpeg": "art/hundertwasser/images%20(1).jpeg",
  "art/images.jpeg": "art/hundertwasser/images.jpeg",
  "art/The-30-Days-Fax-Painting.jpg": "art/hundertwasser/The-30-Days-Fax-Painting.jpg",
  "art/untitled-1952.jpg": "art/hundertwasser/untitled-1952.jpg"
};
// Every upload (src idb:<id>, pictures and backgrounds alike) that is a photo of the project's own (projectPath, by
// its original file name) is pointed at that file instead; any other keeps its original name next to its src as
// "file", so a copy says which file it came from. For uploads put on before this was done, from the file this browser
// holds (an upload made in another browser stays as it is). A photo that moved (MOVED) gets its new path.
// The stored compositions are saved back only if one changed.
export async function tidyUploads(key) {
  const stored = storedNow(key);
  const todo = [];
  let changed = 0;
  const walk = o => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') {
      if (typeof o.src === 'string' && MOVED[o.src]) { o.src = MOVED[o.src]; changed++; }
      if (typeof o.src === 'string' && o.src.startsWith('idb:')) todo.push(o);
      Object.values(o).forEach(walk);
    }
  };
  walk(stored);
  await Promise.all(todo.map(async o => {
    const name = o.file || (await uploadedFile(o.src))?.name;
    if (!name) return;
    const path = await projectPath(name);
    if (path) { o.src = path; delete o.file; changed++; } // the project's file: its path, no upload
    else if (!o.file) { o.file = name; changed++; }
  }));
  if (changed) try { localStorage.setItem(key, JSON.stringify(stored)); } catch {}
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
// same ways; or a text (text:..., an image of it: text-item.js). Loaded once.
const pictures = new Map();
export function loadPicture(src) {
  if (!pictures.has(src)) {
    pictures.set(src, (async () => {
      if (isTextSrc(src)) return loadImage(textImage(src));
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
