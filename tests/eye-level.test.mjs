// eye-level.js: the horizon found from the walls' perspective planes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eyeLevel } from '../js/eye-level.js';

// a box room seen from inside, the camera level at 0.4 of the photo's height: the left wall's level edges run to a
// point to the right on that line, the right wall's to a point to the left
const H = 0.4;
const wallTo = (vpU, near, far) => {
  // a wall from near (u) to far (u), top 0.1 and bottom 0.9 at the near side, its edges heading for (vpU, H)
  const at = (u, v) => [u, v + (H - v) * (u - near) / (vpU - near)];
  return [at(near, 0.1), at(far, 0.1), at(far, 0.9), at(near, 0.9)];
};

test('two walls at an angle: the horizon through both vanishing points', () => {
  const eye = eyeLevel([wallTo(1.6, 0, 0.45), wallTo(-0.6, 1, 0.55)], 1);
  assert.equal(eye.walls, 2);
  assert.ok(Math.abs(eye.v0 - H) < 1e-6 && Math.abs(eye.v1 - H) < 1e-6, JSON.stringify(eye));
});

test('one wall: level, through its vanishing point', () => {
  const eye = eyeLevel([wallTo(1.6, 0, 0.45)], 1.5);
  assert.equal(eye.walls, 1);
  assert.ok(Math.abs(eye.v0 - H) < 1e-6 && Math.abs(eye.v1 - H) < 1e-6, JSON.stringify(eye));
});

test('a wall seen straight on, or no plane: none to find', () => {
  assert.equal(eyeLevel([[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]], 1), null);
  assert.equal(eyeLevel([], 1), null);
});
