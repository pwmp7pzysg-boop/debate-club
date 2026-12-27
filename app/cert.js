// Electronic certificates, drawn on this device in the club's poster style and saved as a picture or a PDF. Each level has its own colour.
import { t, tx, L, html, icon, modal, toast, fmtDate } from './core.js';

// One colour per level, in order; the rest are there for tracks and for clubs that add levels.
export const TIERS = ['#2f7fb3', '#b5491f', '#6d3b73', '#0a2e5d', '#7d1f35', '#a87408', '#1f7280', '#4b4a9c', '#6d4a2c', '#4f667f', '#9a3f63', '#2b2d38'];
export const tierColor = n => TIERS[((n % TIERS.length) + TIERS.length) % TIERS.length];

const W = 1754, H = 1240, FONT = 'Vazirmatn, Tahoma, sans-serif';
const pics = {};
const pic = name => pics[name] ||= new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { delete pics[name]; no(new Error('image')); }; i.src = `/app/art/${name}.webp`; });

export async function drawCert(canvas, c, width = W) {
  const text = `${c.name} ${c.title_ar} ${c.title_en} شهادة إنجاز ${c.signer} CERTIFICATE 0123456789`;
  const [art, mark] = await Promise.all([pic('debate'), pic('wordmark'), ...['400', '600', '800'].map(w => document.fonts.load(`${w} 40px Vazirmatn`, text).catch(() => {}))]);
  const k = width / W; canvas.width = Math.round(W * k); canvas.height = Math.round(H * k);
  const g = canvas.getContext('2d'), col = tierColor(c.tier); g.scale(k, k);
  g.fillStyle = '#fdf4e6'; g.fillRect(0, 0, W, H);
  // Poster band in the level's colour, with a curved lower edge and a golden line.
  const edge = d => { g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, 300 + d); g.quadraticCurveTo(W / 2, 420 + d, 0, 300 + d); g.closePath(); };
  g.fillStyle = '#f4b42b'; edge(16); g.fill();
  g.save(); edge(0); g.clip();
  g.drawImage(art, 0, 30, 1015, 225, 0, 0, W, 389);
  g.globalCompositeOperation = 'color'; g.fillStyle = col; g.fillRect(0, 0, W, 400);
  g.globalCompositeOperation = 'multiply'; g.globalAlpha = .55; g.fillRect(0, 0, W, 400);
  g.restore();
  // Frame
  g.strokeStyle = col; g.lineWidth = 22; g.strokeRect(11, 11, W - 22, H - 22);
  g.strokeStyle = '#f4b42b'; g.lineWidth = 4; g.strokeRect(34, 34, W - 68, H - 68);

  const line = (s, y, size, weight, color, { x = W / 2, max = 1420, align = 'center', dir } = {}) => {
    g.direction = dir || (/[\u0600-\u06ff]/.test(s) ? 'rtl' : 'ltr'); g.textAlign = align; g.fillStyle = color; g.textBaseline = 'alphabetic';
    do { g.font = `${weight} ${size}px ${FONT}`; size -= 2; } while (g.measureText(s).width > max && size > 24);
    g.fillText(s, x, y);
  };
  g.drawImage(mark, W / 2 - 170, 408, 340, 340 * mark.height / mark.width);
  line('شهادة إنجاز', 632, 82, 800, col);
  line('CERTIFICATE OF ACHIEVEMENT', 684, 25, 600, '#5a6580');
  line('تُمنح هذه الشهادة إلى', 742, 32, 400, '#33415f');
  line(c.name, 838, 86, 800, '#0a2e5d');
  g.fillStyle = '#f4b42b'; g.fillRect(W / 2 - 240, 872, 480, 5);
  line(c.kind === 'level' ? 'لإتمام مستوى' : 'لإتمام مسار', 930, 32, 400, '#33415f');
  // Level name on a ribbon of its colour
  let s = 52; g.font = `800 ${s}px ${FONT}`; while (g.measureText(c.title_ar).width > 1100 && s > 26) { s -= 2; g.font = `800 ${s}px ${FONT}`; }
  const w = Math.max(360, g.measureText(c.title_ar).width + 130);
  g.fillStyle = col; g.beginPath(); g.roundRect(W / 2 - w / 2, 952, w, 92, 46); g.fill();
  line(c.title_ar, 998 + s * .34, s, 800, '#ffffff', { max: 1100 });
  if (c.title_en && c.title_en !== c.title_ar) line(c.title_en, 1080, 26, 600, '#5a6580');
  // Date, number, president
  const foot = (x, a, b, dir) => { line(a, 1140, 34, 800, '#0a2e5d', { x, max: 440, dir }); line(b, 1180, 24, 400, '#5a6580', { x, max: 440 }); };
  const d = c.issued_at ? new Date(c.issued_at) : new Date(), day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuwait', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
  foot(W - 330, c.signer, 'رئيس النادي'); foot(330, day, 'التاريخ', 'ltr');
  if (c.code) line(c.code, 1180, 24, 600, '#5a6580', { dir: 'ltr', max: 400 });
  canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${t('cert.one')}: ${c.name} — ${tx(c, 'title')}`);
}

const blob = (cv, type, q) => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('canvas')), type, q));
// A one-page A4 PDF holding the picture.
async function pdf(cv) {
  const jpg = new Uint8Array(await (await blob(cv, 'image/jpeg', .93)).arrayBuffer()), enc = new TextEncoder(), parts = [], at = []; let n = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); n += b.length; }, obj = (i, x) => { at[i] = n; put(`${i} 0 obj\n${x}\nendobj\n`); };
  const draw = 'q 842 0 0 595 0 0 cm /I Do Q';
  put('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
  obj(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R>>');
  at[4] = n; put(`4 0 obj\n<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`); put(jpg); put('\nendstream\nendobj\n');
  obj(5, `<</Length ${draw.length}>>\nstream\n${draw}\nendstream`);
  const x = n; put(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(i => String(at[i]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
export async function saveCert(c, type) {
  const cv = document.createElement('canvas'); await drawCert(cv, c, type === 'pdf' ? 2480 : W);
  const url = URL.createObjectURL(type === 'pdf' ? await pdf(cv) : await blob(cv, 'image/png')), a = document.createElement('a');
  a.href = url; a.download = `${L('Certificate', 'شهادة')} - ${c.name} - ${tx(c, 'title')}`.replace(/[\\/:*?"<>|]/g, ' ') + (type === 'pdf' ? '.pdf' : '.png');
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// The cards on a profile: a small picture of each certificate; press one to open it large.
export const certCards = list => html`<div class="certs">${list.map((c, i) => html`<button class="cert" data-cert="${i}" style="--c:${tierColor(c.tier)}"><canvas width="600" height="424"></canvas><b>${tx(c, 'title')}</b><small>${fmtDate(c.issued_at)}</small></button>`)}</div>`;
export function wireCerts(root, list, { save = true } = {}) {
  root.querySelectorAll('[data-cert]').forEach(b => {
    const c = list[Number(b.dataset.cert)];
    drawCert(b.querySelector('canvas'), c, 600).catch(() => {});
    b.onclick = () => {
      const md = modal(html`<h2>${t('cert.one')} · ${tx(c, 'title')}</h2><canvas class="cert-big" width="1240" height="877"></canvas>
        ${save ? html`<div class="row center"><button class="btn primary" data-save="pdf">${icon('download')}${t('cert.pdf')}</button><button class="btn ghost" data-save="png">${icon('download')}${t('cert.png')}</button></div>` : ''}`, { wide: true });
      drawCert(md.el.querySelector('canvas'), c, 1240).catch(() => toast(t('err.server_error'), 'err'));
      md.el.querySelectorAll('[data-save]').forEach(s => s.onclick = async () => { s.disabled = true; try { await saveCert(c, s.dataset.save); } catch { toast(t('err.server_error'), 'err'); } s.disabled = false; });
    };
  });
}
