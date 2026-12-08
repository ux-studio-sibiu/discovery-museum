/* warp: an artwork laid onto a perspective plane, drawn into a canvas the window's size.

   The plane is four corners on the screen standing for a rectangle on the wall (homography.js). The picture is
   fitted into the plane the way it would be fitted flat (cover, over the zone's extent measured in the plane), then
   every screen pixel looks back through the plane to the picture: a homography per pixel, which the 2D canvas can't
   do, so it's one WebGL pass. Pixels past the plane's horizon stay empty.

   warpArt({ img, plane, zone, W, H, fit, bare }) -> canvas (or null without WebGL)
     plane: the four corners, canvas px, top left / top right / bottom right / bottom left
     zone:  the zone's outline, canvas px (the picture covers it)
     fit:   optional: the picture's place in wall units [x, y, w, h] (plane-view.js), instead of covering the zone
     bare:  optional: nothing past the picture's edges, instead of its edge pixels carried on */

import { squareToQuad, invert, apply, aspectOf } from './homography.js';

let gl = null, glCanvas = null, program = null, locs = null;
const textures = new WeakMap(); // img -> texture, uploaded once
const MAX_SIDE = 4096; // pictures larger than this are scaled down before upload

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

// uInv: screen px -> unit square (any scale); uSign: the sign the projective w has in front of the horizon
// uFit: the picture's left / top and its width / height in plane units (the square's height is 1, width uAspect)
const FRAG = `
precision highp float;
uniform mat3 uInv;
uniform float uSign;
uniform vec2 uSize;
uniform float uAspect;
uniform vec4 uFit;
uniform float uBare;
uniform sampler2D uTex;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec3 q = uInv * vec3(p, 1.0);
  if (q.z * uSign <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 st = q.xy / q.z;
  vec2 uv = (vec2(st.x * uAspect, st.y) - uFit.xy) / uFit.zw;
  // bare: nothing past the picture's edges (a composition, the wall left as it is round it); else its edges carry on
  if (uBare > 0.5 && (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0)) { gl_FragColor = vec4(0.0); return; }
  gl_FragColor = texture2D(uTex, clamp(uv, 0.0, 1.0));
}`;

function setup() {
  glCanvas = document.createElement('canvas');
  gl = glCanvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return false;
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  gl.useProgram(program);
  // one triangle covering the whole canvas
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  locs = Object.fromEntries(['uInv', 'uSign', 'uSize', 'uAspect', 'uFit', 'uBare', 'uTex'].map(n => [n, gl.getUniformLocation(program, n)]));
  return true;
}

function textureOf(img) {
  let tex = textures.get(img);
  if (tex) return tex;
  let src = img;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const limit = Math.min(MAX_SIDE, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  if (Math.max(w, h) > limit) {
    const k = limit / Math.max(w, h);
    src = document.createElement('canvas');
    src.width = Math.round(w * k); src.height = Math.round(h * k);
    src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
  }
  tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  textures.set(img, tex);
  return tex;
}

// aspect: the plane's width over its height, as the zone's view has it (plane-view.js viewOf); without it, as the
// plane looks on the canvas
export function warpArt({ img, plane, zone, W, H, fit: givenFit, bare = false, aspect: givenAspect }) {
  if (!gl && !setup()) return null;
  if (glCanvas.width !== W || glCanvas.height !== H) { glCanvas.width = W; glCanvas.height = H; }
  gl.viewport(0, 0, W, H);

  const m = squareToQuad(plane);
  const inv = invert(m);
  const aspect = givenAspect ?? aspectOf(plane);
  // which side of the horizon the plane is on: w at the plane's centre
  const c = apply(m, 0.5, 0.5);
  const sign = Math.sign(inv[6] * c[0] + inv[7] * c[1] + inv[8]) || 1;

  // the zone's extent in plane units, for the picture to cover (corners past the horizon are left out)
  const xs = [], ys = [];
  for (const [x, y] of zone) {
    const w = inv[6] * x + inv[7] * y + inv[8];
    if (w * sign <= 0) continue;
    xs.push(((inv[0] * x + inv[1] * y + inv[2]) / w) * aspect);
    ys.push((inv[3] * x + inv[4] * y + inv[5]) / w);
  }
  if (!xs.length) { xs.push(0, aspect); ys.push(0, 1); }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.max((x1 - x0) / iw, (y1 - y0) / ih); // cover
  const fw = iw * k, fh = ih * k;
  // the picture's place in wall units: given (a composition knows its own), else the cover fit over the zone
  const fit = givenFit ?? [x0 + (x1 - x0 - fw) / 2, y0 + (y1 - y0 - fh) / 2, fw, fh];

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, textureOf(img));
  // GLSL matrices are column-major: the row-major inverse, transposed
  gl.uniformMatrix3fv(locs.uInv, false, [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]]);
  gl.uniform1f(locs.uSign, sign);
  gl.uniform2f(locs.uSize, W, H);
  gl.uniform1f(locs.uAspect, aspect);
  gl.uniform4f(locs.uFit, ...fit);
  gl.uniform1f(locs.uBare, bare ? 1 : 0);
  gl.uniform1i(locs.uTex, 0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return glCanvas;
}
