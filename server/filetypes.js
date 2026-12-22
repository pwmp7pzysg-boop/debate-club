// Decides what an uploaded file really is from its bytes. The name and the browser's claimed type are never trusted.
'use strict';
const fs = require('node:fs');

const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', srt: 'text/plain; charset=utf-8', vtt: 'text/vtt; charset=utf-8', csv: 'text/csv; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

// True when the file is a complete file of the type its extension claims.
function matches(file, ext) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const read = (pos, len) => { const b = Buffer.alloc(Math.max(0, Math.min(len, size - pos))); const n = b.length ? fs.readSync(fd, b, 0, b.length, pos) : 0; return b.subarray(0, n); };
    const head = read(0, 4096), tail = read(Math.max(0, size - 66000), 66000);
    const at = (pos, s) => head.toString('latin1', pos, pos + s.length) === s;
    switch (ext) {
      case 'pdf': return at(0, '%PDF-') && tail.includes('%%EOF');
      case 'png': return head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && tail.includes('IEND');
      case 'jpg': return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff && tail.includes(Buffer.from([0xff, 0xd9]));
      case 'webp': return at(0, 'RIFF') && at(8, 'WEBP') && head.readUInt32LE(4) + 8 <= size;
      case 'wav': { if (!at(0, 'RIFF') || !at(8, 'WAVE')) return false; const n = head.readUInt32LE(4); return n === 0xffffffff || n + 8 <= size; }
      case 'ogg': return at(0, 'OggS');
      case 'mp3': return at(0, 'ID3') || (head[0] === 0xff && (head[1] & 0xe6) === 0xe2);
      case 'webm': return head.readUInt32BE(0) === 0x1a45dfa3 && head.subarray(0, 64).includes('webm');
      case 'mp4': case 'mov': case 'm4a': return boxes(read, size);
      case 'docx': return office(read, size, tail, 'word/');
      case 'xlsx': return office(read, size, tail, 'xl/');
      case 'pptx': return office(read, size, tail, 'ppt/');
      case 'txt': case 'srt': case 'vtt': {
        const b = fs.readFileSync(file);
        if (b.includes(0)) return false;
        const s = new TextDecoder('utf-8', { fatal: true }).decode(b);
        return ext !== 'vtt' || s.startsWith('WEBVTT');
      }
      default: return false;
    }
  } catch { return false; } finally { fs.closeSync(fd); }
}
// MP4 family: the parts must add up to exactly the file's size, so a recording cut off half-way is caught.
function boxes(read, size) {
  const seen = new Set();
  for (let pos = 0, i = 0; pos < size; i++) {
    const h = read(pos, 16);
    if (h.length < 8 || i > 200000) return false;
    let len = h.readUInt32BE(0); const type = h.toString('latin1', 4, 8);
    if (i === 0 && type !== 'ftyp') return false;
    seen.add(type);
    if (len === 1) len = Number(h.readBigUInt64BE(8)); else if (len === 0) len = size - pos;
    if (len < 8) return false;
    pos += len;
    if (pos > size) return false;
  }
  return seen.has('moov');
}
// Office files are ZIP archives: look inside the index, and refuse macros.
function office(read, size, tail, folder) {
  const end = tail.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (end < 0 || read(0, 4).toString('latin1') !== 'PK\x03\x04') return false;
  const len = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
  if (len > 4 * 1024 * 1024 || start + len > size) return false;
  const index = read(start, len);
  return index.includes('[Content_Types].xml') && index.includes(folder) && !/vbaProject/i.test(index.toString('latin1'));
}

module.exports = { MIME, matches };
