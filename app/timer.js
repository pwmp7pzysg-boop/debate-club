// Debate timer: the home page's cream and poster picture, lighter. The writing and the ring take the side's colour:
// blue = الموالاة (Proposition), brick = المعارضة (Opposition), navy and gold = preparation.
// Counts from timestamps so it stays exact when the tab sleeps; bells at 1:00 elapsed, 1:00 left and 0.
import { state, t, L, html, icon, num, applyLocale } from './core.js';
import { bell, audio } from './fx.js';

const KEY = 'timer.v3', OLD = 'timer.v2';
// Official running order (from the session guide): preparation, six constructive speeches, then replies (Opposition first).
const DEFAULT = [
  { id: 'prep', side: 'prep', en: 'Preparation', ar: 'التشاور', min: 10 },
  { id: 'p1', side: 'prop', en: 'Proposition 1', ar: 'الموالاة الأول', min: 3 },
  { id: 'o1', side: 'opp', en: 'Opposition 1', ar: 'المعارضة الأول', min: 3 },
  { id: 'p2', side: 'prop', en: 'Proposition 2', ar: 'الموالاة الثاني', min: 3 },
  { id: 'o2', side: 'opp', en: 'Opposition 2', ar: 'المعارضة الثاني', min: 3 },
  { id: 'p3', side: 'prop', en: 'Proposition 3', ar: 'الموالاة الثالث', min: 3 },
  { id: 'o3', side: 'opp', en: 'Opposition 3', ar: 'المعارضة الثالث', min: 3 },
  { id: 'or', side: 'opp', en: 'Opposition reply', ar: 'رد المعارضة', min: 1.5 },
  { id: 'pr', side: 'prop', en: 'Proposition reply', ar: 'رد الموالاة', min: 1.5 },
];
const SIDE = { prep: ['Preparation', 'التشاور'], prop: ['Proposition', 'الموالاة'], opp: ['Opposition', 'المعارضة'] };

function loadOrder() {
  try {
    let saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    // Durations somebody set before the club changed preparation and replies: keep their speeches, take the new times for those three.
    if (!saved) { const old = JSON.parse(localStorage.getItem(OLD) || 'null'); if (Array.isArray(old)) saved = old.map((v, i) => ['prep', 'or', 'pr'].includes(DEFAULT[i]?.id) ? DEFAULT[i].min : v); }
    if (Array.isArray(saved) && saved.length === DEFAULT.length) return DEFAULT.map((s, i) => ({ ...s, min: Math.max(0.5, Math.min(30, Number(saved[i]) || s.min)) }));
  } catch {}
  return DEFAULT.map(s => ({ ...s }));
}
const clockMin = m => `${Math.floor(m)}:${String(Math.round(m % 1 * 60)).padStart(2, '0')}`;
const fmt = ms => {
  const neg = ms < 0, s = Math.ceil(Math.abs(ms) / 1000);
  return (neg ? '+' : '') + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
};

export function timerPage(el) {
  document.documentElement.dataset.theme = 'stage';
  const order = loadOrder();
  let i = 0, startedAt = 0, pausedTotal = 0, pausedAt = 0, running = false, raf = 0, wake = null, rung = new Set(), muted = false;
  const R = 96, C = 2 * Math.PI * R;

  const elapsed = () => !startedAt ? 0 : (running ? Date.now() : pausedAt) - startedAt - pausedTotal;
  const total = () => order[i].min * 60000;

  el.innerHTML = String(html`<div class="timer side-${order[0].side}" id="tm">
    <header class="tm-top">
      <a class="icon-btn" href="${state.me ? '#/' : '#/login'}" aria-label="${t('close')}">${icon('x')}</a>
      <span class="wm" aria-hidden="true"></span><b class="tm-title">${t('timer.title')}</b>
      <div class="tm-tools">
        <button class="icon-btn" id="tmLang" aria-label="${t('lang.switch')}">${state.lang === 'ar' ? 'EN' : 'ع'}</button>
        <button class="icon-btn" id="tmMute" aria-label="${t('timer.sound')}">${icon('volume')}</button>
        <button class="icon-btn" id="tmEdit" aria-label="${t('timer.edit')}">${icon('settings')}</button>
        <button class="icon-btn" id="tmFull" aria-label="${t('timer.full')}">${icon('expand')}</button>
      </div>
    </header>
    <div class="tm-body">
      <aside class="tm-order" aria-label="${t('timer.order')}"><p class="label">${t('timer.order')}</p><ol id="tmList"></ol></aside>
      <section class="tm-main">
        <span class="pill tm-side" id="tmSide"></span>
        <h1 class="tm-name" id="tmName"></h1>
        <div class="tm-ring">
          <svg viewBox="0 0 220 220" aria-hidden="true"><circle class="trk" cx="110" cy="110" r="${R}"/><circle class="arc" id="tmArc" cx="110" cy="110" r="${R}" stroke-dasharray="${C} ${C}"/></svg>
          <div class="tm-digits"><span id="tmTime" role="timer" aria-live="off">00:00</span><span class="tm-over" id="tmOver" hidden>${t('timer.over')}</span></div>
        </div>
        <div class="tm-bells" aria-hidden="true"><i data-b="1"></i><i data-b="2"></i><i data-b="3"></i></div>
        <p class="tm-signal" id="tmSignal"></p>
        <div class="tm-ctrl">
          <button class="btn tm-ghost" id="tmPrev" aria-label="${t('prev')}">${icon('prev')}</button>
          <button class="btn tm-main-btn" id="tmPlay"></button>
          <button class="btn tm-ghost" id="tmNext" aria-label="${t('next')}">${icon('next')}</button>
          <button class="btn tm-ghost" id="tmReset" aria-label="${t('timer.reset')}">${icon('reset')}</button>
        </div>
        <p class="tm-next" id="tmNextLbl"></p>
        <p class="tm-keys">${t('timer.keys')}</p>
      </section>
    </div>
  </div>`);
  const $ = s => el.querySelector(s);
  const root = $('#tm');

  function paintList() {
    $('#tmList').innerHTML = order.map((s, k) => `<li><button class="${k === i ? 'on' : ''} ${k < i ? 'done' : ''}" data-i="${k}"><i class="dot ${s.side}"></i><span>${L(s.en, s.ar)}</span><small dir="ltr">${clockMin(s.min)}</small></button></li>`).join('');
  }
  function paintStatic() {
    const s = order[i];
    root.className = `timer side-${s.side} ${running ? 'running' : ''}`;
    $('#tmSide').textContent = L(...SIDE[s.side]);
    $('#tmName').textContent = L(s.en, s.ar);
    const n = order[i + 1];
    $('#tmNextLbl').textContent = n ? `${t('timer.next')} ${L(n.en, n.ar)}` : t('timer.last');
    $('#tmPlay').innerHTML = running ? `${icon('pause')}<span>${t('timer.pause')}</span>` : `${icon('play')}<span>${startedAt ? t('timer.resume') : t('timer.start')}</span>`;
    $('#tmPrev').disabled = i === 0; $('#tmNext').disabled = i === order.length - 1;
    paintList();
  }
  function tick() {
    const e = elapsed(), left = total() - e;
    $('#tmTime').textContent = fmt(left);
    const frac = Math.max(0, Math.min(1, e / total()));
    $('#tmArc').style.strokeDashoffset = String(C * frac);
    const over = left <= 0;
    $('#tmOver').hidden = !over;
    root.classList.toggle('over', over);
    // Signals: green from 1:00 elapsed (protected time ends), yellow at 1:00 left, red at 0.
    const sig = over ? 'red' : left <= 60000 ? 'yellow' : e >= 60000 && order[i].side !== 'prep' ? 'green' : '';
    root.dataset.signal = sig;
    $('#tmSignal').textContent = sig ? t('timer.sig_' + sig) : '';
    el.querySelectorAll('.tm-bells i').forEach(b => b.classList.toggle('on', rung.has(Number(b.dataset.b))));
    if (running) {
      const ring = (k, n) => { if (!rung.has(k)) { rung.add(k); if (!muted) bell(n); } };
      if (order[i].side !== 'prep' && e >= 60000 && total() > 120000) ring(1, 1);
      if (left <= 60000 && left > 0 && total() > 60000) ring(2, 1);
      if (left <= 0) ring(3, 2);
      raf = requestAnimationFrame(tick);
    }
  }
  async function lock(on) {
    try {
      if (on && 'wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { await wake.release(); wake = null; }
    } catch {}
  }
  function play() {
    audio();
    if (running) { running = false; pausedAt = Date.now(); cancelAnimationFrame(raf); lock(false); }
    else {
      if (!startedAt) { startedAt = Date.now(); pausedTotal = 0; rung = new Set(); }
      else pausedTotal += Date.now() - pausedAt;
      running = true; lock(true);
    }
    paintStatic(); tick();
  }
  function jump(k) {
    running = false; cancelAnimationFrame(raf); lock(false);
    i = Math.max(0, Math.min(order.length - 1, k));
    startedAt = 0; pausedTotal = 0; pausedAt = 0; rung = new Set();
    paintStatic(); tick();
  }
  $('#tmPlay').onclick = play;
  $('#tmPrev').onclick = () => jump(i - 1);
  $('#tmNext').onclick = () => jump(i + 1);
  $('#tmReset').onclick = () => jump(i);
  $('#tmList').onclick = e => { const b = e.target.closest('[data-i]'); if (b) jump(Number(b.dataset.i)); };
  $('#tmMute').onclick = () => { muted = !muted; $('#tmMute').classList.toggle('off', muted); $('#tmMute').setAttribute('aria-pressed', String(muted)); };
  $('#tmFull').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root); };
  $('#tmLang').onclick = () => { state.lang = state.lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('lang', state.lang); applyLocale(); rebuild(); };
  $('#tmEdit').onclick = () => {
    const box = document.createElement('div');
    box.className = 'modal-wrap show';
    box.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-body"><h2>${t('timer.edit')}</h2><form class="stack">
      ${order.map((s, k) => `<label class="row between"><span>${L(s.en, s.ar)}</span><input type="number" name="d${k}" min="0.5" max="30" step="0.5" value="${s.min}" dir="ltr" style="width:90px"></label>`).join('')}
      <div class="row end"><button type="button" class="btn ghost" data-def>${t('timer.defaults')}</button><button class="btn primary">${t('save')}</button></div></form></div></div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.onclick = e => { if (e.target === box) close(); };
    box.querySelector('[data-def]').onclick = () => { localStorage.removeItem(KEY); localStorage.removeItem(OLD); close(); rebuild(); };
    box.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const vals = order.map((s, k) => Math.max(0.5, Math.min(30, Number(e.target['d' + k].value) || s.min)));
      localStorage.setItem(KEY, JSON.stringify(vals));
      close(); rebuild();
    };
  };
  const onKey = e => {
    if (document.querySelector('.modal-wrap')) return;
    if (e.key === ' ') { e.preventDefault(); play(); }
    else if (e.key.toLowerCase() === 'r') jump(i);
    else if (e.key === 'ArrowLeft') jump(state.lang === 'ar' ? i + 1 : i - 1);
    else if (e.key === 'ArrowRight') jump(state.lang === 'ar' ? i - 1 : i + 1);
    else if (e.key.toLowerCase() === 'f') $('#tmFull').click();
  };
  const onVis = () => { if (!document.hidden && running) { lock(true); tick(); } };
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVis);
  function cleanup() {
    cancelAnimationFrame(raf); lock(false);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVis);
    document.documentElement.dataset.theme = 'light';
  }
  const handle = { cleanup };
  function rebuild() { cleanup(); handle.cleanup = timerPage(el).cleanup; }
  paintStatic(); tick();
  return handle;
}
