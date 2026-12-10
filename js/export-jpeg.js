/* A canvas saved as a JPEG of about a given size, and handed to the browser as a download (the composer's
   "Export img").

   fitJpeg(canvas, { bytes, quality, minQuality, shrink }) -> Promise<Blob | null>: at quality first; while too big,
     the quality lowered 0.05 at a time down to minQuality, then the picture made smaller (shrink of its size a step,
     each step drawn from the full canvas, so it is resampled once), until it is at most bytes. null: the browser
     would not make a JPEG.
   downloadBlob(blob, name): saved as name. */

const jpegOf = (c, q) => new Promise(resolve => c.toBlob(resolve, 'image/jpeg', q));
const TRIES = 12; // quality and size steps at most

export async function fitJpeg(canvas, { bytes = 300 * 1024, quality = 0.93, minQuality = 0.8, shrink = 0.85 } = {}) {
  let out = canvas, q = quality, blob = await jpegOf(out, q);
  for (let tries = 0; blob && blob.size > bytes && tries < TRIES; tries++) {
    if (q > minQuality) q = Math.max(minQuality, q - 0.05);
    else {
      const s = document.createElement('canvas'); // a step smaller, drawn from the full one
      s.width = Math.max(1, Math.round(out.width * shrink));
      s.height = Math.max(1, Math.round(out.height * shrink));
      const g = s.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(canvas, 0, 0, s.width, s.height);
      out = s;
    }
    blob = await jpegOf(out, q);
  }
  return blob;
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
