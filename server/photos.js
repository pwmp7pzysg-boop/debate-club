// Removes what cameras hide inside a photo (where it was taken, when, with which phone) before it is stored. The picture itself is not touched.
'use strict';

// JPEG: keep the picture, its colour profile and which way up it is; drop everything else, and anything glued on after the end.
function jpeg(b) {
  const out = [b.subarray(0, 2)]; let i = 2, turn = 0;
  const kept = [];
  while (i + 2 <= b.length) {
    if (b[i] !== 0xff) throw new Error('jpeg');
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) { kept.push(b.subarray(i, i + 2)); i = -1; break; }
    if (i + 4 > b.length) throw new Error('jpeg');
    const len = b.readUInt16BE(i + 2), end = i + 2 + len;
    if (len < 2 || end > b.length) throw new Error('jpeg');
    const seg = b.subarray(i, end), tag = seg.toString('latin1', 4, 18);
    if (m === 0xe1 && tag.startsWith('Exif\0\0')) turn ||= orientation(seg.subarray(10));
    const drop = m === 0xfe || (m >= 0xe1 && m <= 0xef && !(m === 0xe2 && tag.startsWith('ICC_PROFILE\0')) && !(m === 0xee && tag.startsWith('Adobe')));
    if (!drop) kept.push(seg);
    i = end;
    if (m === 0xda) { // the picture data: runs until the next real marker
      let j = i; while (j + 1 < b.length && !(b[j] === 0xff && b[j + 1] !== 0 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7) && b[j + 1] !== 0xff)) j++;
      if (j + 1 >= b.length) j = b.length;
      kept.push(b.subarray(i, j)); i = j;
    }
  }
  if (turn > 1) out.push(Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0'), 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]));
  return Buffer.concat([...out, ...kept]);
}
function orientation(t) {
  try {
    const le = t.toString('latin1', 0, 2) === 'II', u16 = o => le ? t.readUInt16LE(o) : t.readUInt16BE(o), u32 = o => le ? t.readUInt32LE(o) : t.readUInt32BE(o), at = u32(4);
    for (let k = 0, n = Math.min(u16(at), 200); k < n; k++) { const o = at + 2 + k * 12; if (u16(o) === 0x112) { const v = u16(o + 8); return v >= 1 && v <= 8 ? v : 0; } }
  } catch {} return 0;
}
function png(b) {
  const out = [b.subarray(0, 8)];
  for (let i = 8; i + 12 <= b.length;) {
    const end = i + 12 + b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8);
    if (end > b.length) throw new Error('png');
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) out.push(b.subarray(i, end));
    i = end; if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}
function webp(b) {
  const out = []; let i = 12;
  while (i + 8 <= b.length) {
    const type = b.toString('latin1', i, i + 4), end = i + 8 + b.readUInt32LE(i + 4), pad = end + (end & 1);
    if (end > b.length) throw new Error('webp');
    if (type === 'VP8X') { const x = Buffer.from(b.subarray(i, pad)); x[8] &= ~0x0c; out.push(x); } // it no longer announces EXIF or XMP
    else if (type !== 'EXIF' && type !== 'XMP ') out.push(b.subarray(i, pad));
    i = pad;
  }
  const body = Buffer.concat(out), head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'); head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body]);
}
// → the cleaned photo, or null when the file is damaged.
module.exports = (buf, ext) => { try { return { jpg: jpeg, png, webp }[ext](buf); } catch { return null; } };
