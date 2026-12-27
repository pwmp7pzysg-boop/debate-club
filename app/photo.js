// Turns any picture the member picks into a small square JPEG, so the server only ever stores ordinary photos.
import { ApiError } from './core.js';

export const PHOTO_TYPES = 'image/*,.heic,.heif,.avif';
const MAX = 40 * 1024 * 1024, SIDE = 512;
const problem = code => new ApiError(0, code);

const isHeic = head => String.fromCharCode(...head.subarray(4, 8)) === 'ftyp' && /hei|hev|mif1|msf1/.test(String.fromCharCode(...head.subarray(8, 32)));
const viaWorker = async file => {
  const buf = await file.arrayBuffer(), w = new Worker('/app/heic-worker.js');
  try {
    const r = await new Promise((ok, no) => { const late = setTimeout(() => no(new Error('late')), 60e3); w.onmessage = e => { clearTimeout(late); ok(e.data); }; w.onerror = e => { clearTimeout(late); no(e); }; w.postMessage(buf, [buf]); });
    if (r.error) throw new Error(r.error);
    return createImageBitmap(new ImageData(r.data, r.width, r.height));
  } finally { w.terminate(); }
};
// Drawings (SVG) only open as an <img>, where they cannot run anything.
const viaImg = file => new Promise((ok, no) => {
  const fr = new FileReader(); fr.onerror = no;
  fr.onload = () => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = fr.result; };
  fr.readAsDataURL(file);
});

export async function squarePhoto(file) {
  if (file.size > MAX) throw problem('photo_too_big');
  let img;
  try { img = await createImageBitmap(file); } catch {
    try { img = isHeic(new Uint8Array(await file.slice(0, 32).arrayBuffer())) ? await viaWorker(file) : await viaImg(file); } catch { throw problem('photo_unreadable'); }
  }
  const svg = file.type === 'image/svg+xml', w = img.naturalWidth ?? img.width, h = img.naturalHeight ?? img.height, s = Math.min(w, h);
  if (!s) throw problem('photo_unreadable');
  const size = svg ? SIDE : Math.min(SIDE, s), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = size;
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.imageSmoothingQuality = 'high'; // see-through pictures get a white background, not black
  const k = size / s; g.drawImage(img, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k); img.close?.();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw problem('photo_unreadable');
  return blob;
}

// Drag a picture from the computer onto `zone`. A file dropped just beside it does nothing, instead of the browser leaving the page.
export function dropPhoto(zone, onFile) {
  const files = e => [...(e.dataTransfer?.types || [])].includes('Files');
  const stop = new AbortController(), on = (type, f) => window.addEventListener(type, e => { if (!zone.isConnected) return stop.abort(); if (files(e) && !e.target.closest?.('input[type=file]')) f(e, zone.contains(e.target)); }, { signal: stop.signal });
  const mark = (near, over) => { zone.classList.toggle('drop', near); zone.classList.toggle('drop-over', over); };
  on('dragover', (e, over) => { e.preventDefault(); e.dataTransfer.dropEffect = over ? 'copy' : 'none'; mark(true, over); });
  on('dragleave', e => { if (!e.relatedTarget) mark(false, false); });
  on('drop', (e, over) => { e.preventDefault(); mark(false, false); const f = e.dataTransfer.files[0]; if (over && f) onFile(f); });
}
