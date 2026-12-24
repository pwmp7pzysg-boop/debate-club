// QR codes, drawn on this device (nothing is sent to another service). Byte mode, error level M, versions 1–10: up to 213 bytes, plenty for a link.
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];            // error-correction bytes per block
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];  // all codewords
const ALIGN = [0, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
function remainder(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) { const next = Array(g.length + 1).fill(0); g.forEach((c, k) => { next[k] ^= c; next[k + 1] ^= mul(c, EXP[i]); }); g = next; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) for (let k = 0; k < g.length; k++) r[i + k] ^= mul(g[k], f); }
  return r.slice(data.length);
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1; const room = k => TOTAL[k] - EC[k] * BLOCKS[k];
  while (v <= 10 && bytes.length + (v > 9 ? 3 : 2) > room(v)) v++;
  if (v > 10) throw new Error('too long for a QR code');
  // data
  const bits = [], put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push(val >> i & 1); };
  put(4, 4); put(bytes.length, v > 9 ? 16 : 8); bytes.forEach(b => put(b, 8));
  const cap = room(v) * 8; put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; data.length < room(v); i++) data.push(i % 2 ? 0x11 : 0xec);
  // blocks, interleaved
  const nb = BLOCKS[v], short = Math.floor(room(v) / nb), long = room(v) % nb, blocks = []; let at = 0;
  for (let b = 0; b < nb; b++) { const n = short + (b >= nb - long ? 1 : 0); blocks.push(data.slice(at, at + n)); at += n; }
  const ecc = blocks.map(b => remainder(b, EC[v])), out = [];
  for (let i = 0; i <= short; i++) blocks.forEach(b => { if (i < b.length) out.push(b[i]); });
  for (let i = 0; i < EC[v]; i++) ecc.forEach(b => out.push(b[i]));
  // fixed patterns
  const n = 17 + 4 * v, m = Array.from({ length: n }, () => Array(n).fill(0)), fixed = m.map(r => r.map(() => false));
  const set = (r, c, on) => { if (r >= 0 && c >= 0 && r < n && c < n) { m[r][c] = on ? 1 : 0; fixed[r][c] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(r + y, c + x, d !== 2 && d !== 4); }
  const al = ALIGN[v], last = al.length - 1;
  al.forEach((r, i) => al.forEach((c, k) => { if ((i === 0 && k === 0) || (i === 0 && k === last) || (i === last && k === 0)) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(r + y, c + x, Math.max(Math.abs(x), Math.abs(y)) !== 1); }));
  const format = mask => {
    let d = mask, rem = d; for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >> 9) * 0x537; // level M is 00
    const f = (d << 10 | rem) ^ 0x5412, bit = i => f >> i & 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i)); set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8)); for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i)); for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i)); set(n - 8, 8, 1);
  };
  format(0);
  if (v >= 7) { let rem = v; for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >> 11) * 0x1f25; const w = v << 12 | rem; for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, b = Math.floor(i / 3); set(a, b, w >> i & 1); set(b, a, w >> i & 1); } }
  // data, in the zigzag order
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
    for (let s = 0; s < n; s++) for (let j = 0; j < 2; j++) { const c = right - j, r = (right + 1 & 2) === 0 ? n - 1 - s : s; if (!fixed[r][c] && k < out.length * 8) { m[r][c] = out[k >> 3] >> 7 - (k & 7) & 1; k++; } } }
  // the mask that is easiest to scan
  const MASK = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => r * c % 2 + r * c % 3, (r, c) => (r * c % 2 + r * c % 3) % 2, (r, c) => ((r + c) % 2 + r * c % 3) % 2];
  const flip = i => { for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fixed[r][c] && MASK[i](r, c) === 0) m[r][c] ^= 1; };
  const penalty = () => {
    let p = 0, dark = 0;
    for (const g of [m, m[0].map((_, c) => m.map(r => r[c]))]) for (const row of g) {
      const s = row.join(''); for (const x of s.match(/0{5,}|1{5,}/g) || []) p += x.length - 2;
      for (let i = 0; i + 11 <= n; i++) { const w = s.slice(i, i + 11); if (w === '10111010000' || w === '00001011101') p += 40; }
    }
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { dark += m[r][c]; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) p += 3; }
    return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  };
  let best = 0, low = Infinity;
  for (let i = 0; i < 8; i++) { flip(i); format(i); const p = penalty(); if (p < low) { low = p; best = i; } flip(i); }
  flip(best); format(best);
  return m;
}

export function qrSvg(text, label = '') {
  const m = qrMatrix(text), n = m.length + 8; let d = '';
  m.forEach((row, r) => row.forEach((on, c) => { if (on) d += `M${c + 4} ${r + 4}h1v1h-1z`; }));
  const safe = String(label).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${safe}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#0a2546" d="${d}"/></svg>`;
}
