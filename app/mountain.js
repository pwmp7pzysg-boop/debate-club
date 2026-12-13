// The Achievement Mountain: an SVG mountain with a winding path; levels are milestones on the path,
// members climb it by points. Used on every profile (one climber) and on the club mountain (everyone).
import { esc, tx, num, t, state } from './core.js';

const W = 800, H = 560;
// The trail from the foot of the mountain to the summit (drawn once; positions come from getPointAtLength).
const TRAIL = 'M150 520 C 300 505, 520 500, 600 470 S 560 410, 420 400 S 230 370, 270 330 S 470 300, 520 262 S 470 210, 380 200 S 300 160, 360 135 S 410 105, 400 92';

function fractionFor(levels, index, progress) {
  if (levels.length < 2) return 0;
  return Math.min(1, (index + (index >= levels.length - 1 ? 0 : progress)) / (levels.length - 1));
}

export function renderMountain(el, { levels, index = 0, progress = 0, climbers = [], compact = false }) {
  const uid = 'm' + Math.random().toString(36).slice(2, 8);
  el.classList.add('mountain-wrap');
  el.innerHTML = `
  <svg class="mountain" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('mountain.aria'))}">
    <defs>
      <linearGradient id="${uid}sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky-top"/><stop offset="1" class="sky-bot"/></linearGradient>
      <linearGradient id="${uid}lit" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="lit-a"/><stop offset="1" class="lit-b"/></linearGradient>
      <clipPath id="${uid}clip"><circle r="19"/></clipPath>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#${uid}sky)"/>
    <circle class="sun" cx="640" cy="120" r="54"/>
    <circle class="sun-glow" cx="640" cy="120" r="90"/>
    <path class="hill-back" d="M0 430 Q 120 330 250 400 T 520 380 T 800 360 V560 H0z"/>
    <path class="hill-mid" d="M0 470 Q 160 410 300 460 T 620 440 T 800 430 V560 H0z"/>
    <path class="m-lit" fill="url(#${uid}lit)" d="M400 70 L 455 150 L 430 260 L 520 330 L 470 420 L 560 520 L 40 520 Z"/>
    <path class="m-shade" d="M400 70 L 760 520 L 560 520 L 470 420 L 520 330 L 430 260 L 455 150 Z"/>
    <path class="m-snow" d="M400 70 L 455 150 L 432 160 L 412 140 L 392 165 L 372 142 L 350 150 Z"/>
    <path class="m-snow shade" d="M400 70 L 470 158 L 455 150 Z"/>
    <path class="hill-front" d="M0 520 Q 200 480 400 510 T 800 500 V560 H0z"/>
    <path id="${uid}trail" class="trail" d="${TRAIL}"/>
    <path class="trail-done" d="${TRAIL}"/>
    <g class="milestones"></g>
    <g class="flag" transform="translate(400 92)"><line x1="0" y1="0" x2="0" y2="-46"/><path d="M0 -46 L 34 -36 L 0 -26 Z"/></g>
    <g class="climbers"></g>
  </svg>`;
  const svg = el.querySelector('svg');
  const trail = svg.querySelector(`#${CSS.escape(uid)}trail`);
  const total = trail.getTotalLength();
  const at = f => trail.getPointAtLength(Math.max(0, Math.min(1, f)) * total);

  // Milestones: one per level, evenly along the trail.
  const n = levels.length;
  const ms = svg.querySelector('.milestones');
  let msHtml = '';
  levels.forEach((lv, i) => {
    const f = n > 1 ? i / (n - 1) : 0;
    const p = at(f);
    const reached = i <= index;
    const right = p.x < 400 ? false : true;
    const label = tx(lv);
    const pts = `${num(lv.min_points)} ${t('pts')}`;
    const lw = Math.max(label.length, pts.length) * 8 + 28;
    const bx = right ? p.x + 16 : p.x - 16 - lw;
    msHtml += `<g class="ms ${reached ? 'reached' : ''} ${i === index ? 'current' : ''}">
      <circle cx="${p.x}" cy="${p.y}" r="12"/><text class="ms-n" x="${p.x}" y="${p.y + 4.5}" text-anchor="middle">${i + 1}</text>
      ${compact ? '' : `<g class="banner"><rect x="${bx}" y="${p.y - 22}" width="${lw}" height="40" rx="9"/>
      <text x="${bx + lw / 2}" y="${p.y - 4}" text-anchor="middle" class="bn">${esc(label)}</text>
      <text x="${bx + lw / 2}" y="${p.y + 12}" text-anchor="middle" class="bp">${esc(pts)}</text></g>`}
    </g>`;
  });
  ms.innerHTML = msHtml;

  // Path walked so far (for a single climber, or "me" on the club mountain).
  const done = svg.querySelector('.trail-done');
  const meFrac = fractionFor(levels, index, progress);
  done.style.strokeDasharray = `${total}`;
  done.style.strokeDashoffset = `${total}`;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Climbers: avatars placed along the trail; neighbours fan out so faces don't stack.
  const g = svg.querySelector('.climbers');
  const placed = [];
  const items = climbers.map(c => ({ c, f: fractionFor(levels, c.index, c.progress) })).sort((a, b) => a.c.me - b.c.me);
  let out = '';
  for (const { c, f } of items) {
    let p = at(f), k = 0;
    let x = p.x, y = p.y;
    while (placed.some(q => Math.hypot(q.x - x, q.y - y) < 34) && k < 12) { k++; x = p.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 30; y = p.y - 6 * Math.ceil(k / 2); }
    placed.push({ x, y });
    const initials = esc(String(c.name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join(''));
    const inner = c.avatar
      ? `<image href="${esc(c.avatar)}" x="-19" y="-19" width="38" height="38" clip-path="url(#${uid}clip)" preserveAspectRatio="xMidYMid slice"/>`
      : `<circle r="19" class="ini-bg t-${esc(c.theme || 'brand')}"/><text y="5" text-anchor="middle" class="ini">${initials}</text>`;
    out += `<a href="#/u/${c.id}" class="climber ${c.me ? 'me' : ''}" data-f="${f}" transform="translate(${x} ${y - 26})">
      <title>${esc(c.name)} · ${num(c.points)} ${esc(t('pts'))}</title>
      <path class="pin" d="M0 26 L -8 14 A 22 22 0 1 1 8 14 Z"/>${inner}<circle r="19" class="ring"/></a>`;
  }
  g.innerHTML = out;

  // Animate: the walked path draws in, and a single climber walks up to their spot.
  const animate = () => {
    if (reduce) { done.style.strokeDashoffset = `${total * (1 - meFrac)}`; return; }
    const start = performance.now(), dur = 1400;
    const solo = climbers.length === 1 ? g.querySelector('.climber') : null;
    const step = now => {
      const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 3);
      done.style.strokeDashoffset = `${total * (1 - meFrac * e)}`;
      if (solo) { const p = at(meFrac * e); solo.setAttribute('transform', `translate(${p.x} ${p.y - 26})`); }
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); animate(); } });
    io.observe(svg);
  } else animate();
}
