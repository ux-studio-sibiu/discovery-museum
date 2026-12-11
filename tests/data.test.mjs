// The shipped data (rooms/*.json, the built-in lists) holds together: every room has its photo, every composition
// sits on a zone that exists, every picture it names is a file in the project, and the files are laid out as the
// copy buttons write them. The bugs these catch (a blank wall, rooms out of step) don't show as errors in the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jsonText } from '../js/helpers.js';
import { variantOf } from '../js/variants.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const text = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n');
const json = path => JSON.parse(text(path));
const exists = src => existsSync(root + decodeURIComponent(src));

// catalog.js touches localStorage as it loads (the room renaming): an empty one is enough here
globalThis.localStorage = { getItem: () => '1-10', setItem() {}, removeItem() {} };
const { ROOMS, ART, ART_FOLDERS, WALL_TEXTURES } = await import('../js/catalog.js');
const names = new Set(ROOMS.map(r => r.name));

const zones = json('rooms/zones.json'), compositions = json('rooms/compositions.json'), people = json('rooms/people.json');

// every src in some data, with where it was found
function srcsOf(o, at = '', out = []) {
  if (Array.isArray(o)) o.forEach((v, i) => srcsOf(v, `${at}[${i}]`, out));
  else if (o && typeof o === 'object') {
    if (typeof o.src === 'string') out.push([o.src, at]);
    for (const [k, v] of Object.entries(o)) srcsOf(v, `${at}.${k}`, out);
  }
  return out;
}

test('the rooms run 01 to 10, each with its photo, and no other photo in rooms/', () => {
  assert.deepEqual([...names], ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
  for (const r of ROOMS) assert.ok(exists(r.src), `${r.src} is missing`);
  const photos = readdirSync(root + 'rooms').filter(f => /\.(jpe?g|png|webp|avif)$/i.test(f));
  assert.deepEqual(photos.sort(), ROOMS.map(r => r.src.slice('rooms/'.length)));
});

test('the shipped files are laid out as the copy buttons write them', () => {
  for (const f of ['zones', 'compositions', 'people']) {
    const t = text(`rooms/${f}.json`);
    assert.equal(jsonText(JSON.parse(t)), t, `rooms/${f}.json: a paste of the copy button would change its layout`);
  }
});

test('zones: only known rooms; ids unique; points and planes well formed', () => {
  const pair = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const ids = new Set();
  for (const [room, list] of Object.entries(zones)) {
    assert.ok(names.has(room), `zones.json: room ${room} is not one of the rooms`);
    assert.ok(Array.isArray(list), `zones.json ${room}: not a list`);
    for (const z of list) {
      const at = `zones.json ${room} ${z.id}`;
      assert.match(String(z.id), /^[a-z0-9]+$/, `${at}: no id`);
      assert.ok(!ids.has(z.id), `${at}: the id is used twice`);
      ids.add(z.id);
      assert.ok(Array.isArray(z.points) && z.points.length >= 3 && z.points.every(pair), `${at}: points`);
      if (z.plane) assert.ok(z.plane.length === 4 && z.plane.every(pair), `${at}: a plane has four corners`);
      for (const k of ['pad', 'soft']) if (k in z) assert.ok(Number.isFinite(z[k]), `${at}: ${k}`);
    }
  }
});

test('compositions: each on a zone of its room that has a plane; initial and skip within its variants', () => {
  for (const [room, walls] of Object.entries(compositions)) {
    assert.ok(names.has(room), `compositions.json: room ${room} is not one of the rooms`);
    for (const [id, stored] of Object.entries(walls)) {
      const at = `compositions.json ${room} ${id}`;
      const zone = (zones[room] ?? []).find(z => z.id === id);
      assert.ok(zone, `${at}: no zone with this id in room ${room} (its pictures would never show)`);
      assert.ok(zone.plane, `${at}: its zone has no plane (the composer can't open it)`);
      const count = 1 + (stored.variants?.length ?? 0);
      for (let v = 0; v < count; v++) assert.ok(Array.isArray(variantOf(stored, v)?.items), `${at} variant ${v + 1}: no items list`);
      if ('initial' in stored) assert.ok(Number.isInteger(stored.initial) && stored.initial < count, `${at}: initial ${stored.initial}`);
      for (const s of stored.skip ?? []) assert.ok(Number.isInteger(s) && s < count, `${at}: skip ${s}`);
    }
  }
});

test('compositions: every picture and background is a file in the project (no uploads)', () => {
  const missing = [];
  for (const [src, at] of srcsOf(compositions)) {
    assert.ok(!src.startsWith('idb:'), `compositions.json${at}: ${src} is an upload, in one browser only`);
    if (/^https?:/.test(src)) continue; // a picsum address
    if (src.startsWith('text:')) continue; // a text (text-item.js): drawn, no file
    if (!exists(src)) missing.push(`${src} (at${at})`);
  }
  assert.deepEqual(missing, [], 'pictures named that are not in the project');
});

test('people: only known rooms, every shape drawn', () => {
  const shapes = readdirSync(root + 'people').filter(f => /^person-\d+\.svg$/.test(f)).length;
  for (const [room, list] of Object.entries(people)) {
    if (room === 'opacity' || room === 'eyeLevel') continue; // the panel's setting and the dragged eye levels, kept with them
    assert.ok(names.has(room), `people.json: room ${room} is not one of the rooms`);
    for (const p of list) {
      assert.ok(Number.isInteger(p.shape) && p.shape >= 1 && p.shape <= shapes, `people.json ${room} ${p.id}: shape ${p.shape}`);
      assert.ok([p.u, p.v, p.h].every(Number.isFinite), `people.json ${room} ${p.id}: u, v, h`);
    }
  }
});

test('the built-in art lists name files that are there', () => {
  for (const name of ART) assert.ok(exists(`art/${name}`), `art/${name}`);
  for (const [folder, names] of Object.entries(ART_FOLDERS)) for (const name of names) assert.ok(exists(`${folder}/${name}`), `${folder}/${name}`);
  for (const name of WALL_TEXTURES) assert.ok(exists(`art/wall-textures/${name}`), `art/wall-textures/${name}`);
});

test('the moved uploads (catalog.js MOVED) point at files that are there', () => {
  const block = /const MOVED = (\{[\s\S]*?\n\});/.exec(text('js/catalog.js'));
  assert.ok(block, 'MOVED not found in catalog.js');
  const moved = JSON.parse(block[1]);
  assert.ok(Object.keys(moved).length > 0);
  for (const [from, to] of Object.entries(moved)) assert.ok(exists(to), `${from} -> ${to}: not there`);
});
