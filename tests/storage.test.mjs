// What a browser has saved, carried forward: the rooms' renaming (09 -> 08, 10 -> 09, 12 -> 10) once, the moved
// uploads pointed at their kept copies, and the stored rooms laid over the shipped ones. With a stand-in localStorage
// and fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// a localStorage of our own, its writes counted
function fakeStorage(entries = {}) {
  const data = new Map(Object.entries(entries));
  const s = {
    writes: 0,
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { s.writes++; data.set(k, String(v)); },
    removeItem: k => data.delete(k),
  };
  return s;
}
const ZONES = 'discovery-museum:zones', COMPS = 'discovery-museum:compositions', PEOPLE = 'discovery-museum:people', FLAG = 'discovery-museum:room-names';
let fresh = 0;
// catalog.js renames the rooms as it loads: a fresh copy of it each time (a new query, a new module)
async function loadCatalog(storage) {
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return import(`../js/catalog.js?fresh=${++fresh}`);
}

test('rooms saved under the old names move to the new ones, once', async () => {
  const old = { '01': 'a', '09': 'nine', '10': 'ten', '12': 'twelve' };
  const storage = fakeStorage({ [ZONES]: JSON.stringify(old), [PEOPLE]: JSON.stringify({ '12': 'p' }) });
  await loadCatalog(storage);
  // both moves in turn: 09 -> 08 -> 09, 10 -> 09 -> 02, 12 -> 10 -> 04
  assert.deepEqual(JSON.parse(storage.getItem(ZONES)), { '01': 'a', '09': 'nine', '02': 'ten', '04': 'twelve' });
  assert.deepEqual(JSON.parse(storage.getItem(PEOPLE)), { '04': 'p' });
  assert.equal(storage.getItem(COMPS), null); // nothing saved, nothing written
  assert.equal(storage.getItem(FLAG), 'order-2');
  // a second load moves nothing again (09 would become 08 twice)
  const before = storage.getItem(ZONES);
  await loadCatalog(storage);
  assert.equal(storage.getItem(ZONES), before);
});

test('rooms saved after the first move take only the new order, eye levels too', async () => {
  const storage = fakeStorage({ [FLAG]: '1-10', [PEOPLE]: JSON.stringify({ '03': 'p3', '09': 'p9', eyeLevel: { '02': 'e2', '01': 'e1' } }) });
  await loadCatalog(storage);
  assert.deepEqual(JSON.parse(storage.getItem(PEOPLE)), { '10': 'p3', '02': 'p9', eyeLevel: { '05': 'e2', '01': 'e1' } });
  assert.equal(storage.getItem(FLAG), 'order-2');
});

test('no storage at all (a private window): the page still loads', async () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const catalog = await loadCatalog(broken);
  assert.deepEqual(catalog.storedNow(ZONES), {});
  assert.equal(catalog.storeRoom(ZONES, '01', []), false);
});

test('tidyUploads: walls naming a deleted art/uploads copy are pointed at the kept file, wherever they sit', async () => {
  const saved = {
    '03': {
      wall1: {
        items: [{ id: 'i', src: 'art/uploads/mxd8dioy-nhgg5.webp' }],
        background: { src: 'art/uploads/mxd1fknn-g1epk.jpg' },
        variants: [{ items: [{ id: 'j', src: 'art/raum/wee.jpg' }, { id: 'k', src: 'art/uploads/mxd9tyi6-f0xsc.mp4' }] }],
      },
    },
  };
  const storage = fakeStorage({ [FLAG]: 'order-2', [COMPS]: JSON.stringify(saved) });
  const catalog = await loadCatalog(storage);
  await catalog.tidyUploads(COMPS);
  const wall = JSON.parse(storage.getItem(COMPS))['03'].wall1;
  assert.equal(wall.items[0].src, 'art/raum/poarta-raum.webp');
  assert.equal(wall.background.src, 'art/wall-textures/weathered-brick-wall-texture.jpg');
  assert.deepEqual(wall.variants[0].items.map(i => i.src), ['art/raum/wee.jpg', 'art/raum/video/video-2.mp4']);
});

test('tidyUploads: nothing to change, nothing written', async () => {
  const storage = fakeStorage({ [FLAG]: 'order-2', [COMPS]: JSON.stringify({ '01': { w: { items: [{ src: 'art/raum.jpg' }] } } }) });
  const catalog = await loadCatalog(storage);
  storage.writes = 0;
  await catalog.tidyUploads(COMPS);
  assert.equal(storage.writes, 0);
});

test('loadMerged: the rooms saved here over the shipped ones, room by room', async () => {
  const storage = fakeStorage({ [FLAG]: 'order-2', [ZONES]: JSON.stringify({ '02': ['mine'] }) });
  const catalog = await loadCatalog(storage);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ '01': ['shipped'], '02': ['shipped'] }) });
  assert.deepEqual(await catalog.loadMerged('rooms/zones.json', ZONES), { '01': ['shipped'], '02': ['mine'] });
  // the shipped file unreachable, or the saved data broken: what there is
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.deepEqual(await catalog.loadMerged('rooms/zones.json', ZONES), { '02': ['mine'] });
  storage.setItem(ZONES, '{not json');
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ '01': ['shipped'] }) });
  assert.deepEqual(await catalog.loadMerged('rooms/zones.json', ZONES), { '01': ['shipped'] });
});

test('storeRoom: one room saved, the others as another tab left them', async () => {
  const storage = fakeStorage({ [FLAG]: 'order-2', [COMPS]: JSON.stringify({ '01': 'theirs', '02': 'old' }) });
  const catalog = await loadCatalog(storage);
  assert.equal(catalog.storeRoom(COMPS, '02', 'new'), true);
  assert.deepEqual(JSON.parse(storage.getItem(COMPS)), { '01': 'theirs', '02': 'new' });
});

test('mergedNow: what is stored over what was loaded, this tab\'s own room as it has it', async () => {
  const storage = fakeStorage({ [FLAG]: 'order-2', [COMPS]: JSON.stringify({ '01': 'stored', '02': 'stored' }) });
  const catalog = await loadCatalog(storage);
  const loaded = { '01': 'loaded', '02': 'loaded', '03': 'shipped' };
  assert.deepEqual(catalog.mergedNow(loaded, COMPS, '02'), { '01': 'stored', '02': 'loaded', '03': 'shipped' });
});
