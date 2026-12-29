// ميدان الحجة — shared helpers: API, safe HTML, icons, toasts, modals, local settings, timer maths.
import { html, raw, esc } from '/app/core.js';
export { html, raw, esc };

export const S = { me: undefined, motions: null };

// ---------- API ----------
export class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
export async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') opts.headers['x-club'] = '1';
  if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch('/api' + path, opts); } catch { throw new ApiError(0, 'offline'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'server_error');
  return data;
}
export async function loadMe() {
  if (S.me !== undefined) return S.me;
  try { S.me = await api('/me'); } catch { S.me = null; }
  return S.me;
}
export const canModerate = () => !!S.me && (S.me.role === 'super_admin' || (S.me.role === 'admin' && (S.me.areas || []).includes('meetings')));
export async function loadMotions(force) {
  if (!S.motions || force) S.motions = await api('/arena/motions');
  return S.motions;
}

const ERR = {
  offline: 'لا يوجد اتصال بالخادم. تحقق من الشبكة.', not_found: 'لم نجد شيئاً بهذا الرمز. تأكد من الرقم.', locked: 'محاولات كثيرة. انتظر قليلاً ثم حاول.',
  not_controller: 'هذا الجهاز غير مربوط بالمناظرة. أدخل الرمز من جديد.', already_voted: 'سجّلت بطاقتك من هذا الجهاز مسبقاً.', room_closed: 'أُعلنت النتيجة وأُغلق التصويت.',
  score_mismatch: 'الفائز يجب أن يحصل على الدرجة الأعلى.', invalid_winner: 'اختر الفريق الفائز.', need_two_teams: 'أضف فريقين على الأقل.',
  round_unfinished: 'أكمل نتائج الجولة الحالية أولاً.', team_in_round: 'لا يمكن حذف فريق شارك في جولة.', duplicate_team: 'يوجد فريق بهذا الاسم.',
  only_last_round: 'يمكن حذف الجولة الأخيرة فقط.', too_many: 'العدد أكبر من المسموح.', unauthorized: 'سجّل الدخول بحساب النادي أولاً.', forbidden: 'ليست لديك صلاحية.',
  score_incomplete: 'أدخل درجتي الفريقين معاً، أو اتركهما فارغتين.', invalid_score: 'الدرجة خارج النطاق المسموح.', duplicate_judge: 'يوجد حكم بهذا الاسم. اكتب الاسم كاملاً.',
  match_decided: 'سُجّلت نتيجة هذه المباراة مسبقاً.', tournament_finished: 'البطولة منتهية. أعد فتحها أولاً.', same_team: 'اختر اسمين مختلفين للفريقين.',
  invalid_sec: 'مدة كل فقرة بين نصف دقيقة و60 دقيقة.',
  missing_text: 'اكتب نص القضية.', missing_name: 'اكتب الاسم.', missing_judge: 'اكتب اسم الحكم.', invalid_speeches: 'راجع فقرات المناظرة.', busy: 'كل الرموز مشغولة الآن. حاول بعد دقيقة.',
};
export function errText(e) {
  const c = e && e.code;
  if (ERR[c]) return ERR[c];
  if (e && e.status === 404) return ERR.not_found;
  if (e && e.status === 401) return ERR.unauthorized;
  if (/^(missing|invalid|too_long)_/.test(c || '')) return 'تحقق من الحقول المطلوبة.';
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
}

// ---------- icons (24px line icons) ----------
const P = {
  home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>',
  bank: '<path d="M4 5h11a3 3 0 0 1 3 3v12H7a3 3 0 0 1-3-3z"/><path d="M8 9h6M8 13h6M18 8h2v12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trophy: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
  book: '<path d="M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3zM21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>', pause: '<path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z"/>',
  next: '<path d="M17 19 7 12l10-7zM5 5v14"/>', prev: '<path d="m7 19 10-7L7 5zM19 5v14"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  gavel: '<path d="m14 13-7.5 7.5a2.1 2.1 0 0 1-3-3L11 10"/><path d="m16 16 6-6M8 8l6-6M9 7l8 8"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  coin: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><path d="m12 9.5.8 1.7 1.8.3-1.3 1.2.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.2 1.8-.3z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  sound: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6M21 9l-5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  arrow: '<path d="M19 12H5M11 18l-6-6 6-6"/>', back: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>', eye: '<path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  scale: '<path d="M12 3v18M7 21h10M4 7h16"/><path d="m7 7-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', chevron: '<path d="m15 18-6-6 6-6"/>',
};
export function icon(name, cls = '') {
  return raw(`<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.spark}</svg>`);
}

// ---------- local settings & storage ----------
const SET_KEY = 'arena.settings';
const DEFAULTS = { sound: true, vibrate: true, theme: 'auto', bells: true, overtime: true };
// Saved data that got damaged must not stop a page from opening.
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
export const settings = () => Object.assign({}, DEFAULTS, stored(SET_KEY, {}));
export function saveSettings(patch) { localStorage.setItem(SET_KEY, JSON.stringify(Object.assign(settings(), patch))); applyTheme(); }
export function applyTheme() {
  const th = settings().theme;
  const dark = th === 'dark' || (th === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
export const tokenFor = code => localStorage.getItem('arena.tok.' + code);
export const setToken = (code, tok) => localStorage.setItem('arena.tok.' + code, tok);
export const dropToken = code => localStorage.removeItem('arena.tok.' + code);
export function device() {
  let d = localStorage.getItem('arena.device');
  if (!d) { d = crypto.getRandomValues(new Uint32Array(4)).join('-'); localStorage.setItem('arena.device', d); }
  return d;
}
export function recent() { const r = stored('arena.recent', []); return Array.isArray(r) ? r : []; }
export function addRecent(item) {
  const list = recent().filter(r => r.code !== item.code);
  list.unshift(Object.assign({ at: Date.now() }, item));
  localStorage.setItem('arena.recent', JSON.stringify(list.slice(0, 8)));
}

// ---------- formatting ----------
const AR = new Intl.NumberFormat('ar-EG-u-nu-latn');
export const n = x => AR.format(x || 0);
export function clock(sec) {
  const neg = sec < 0; const s = Math.abs(Math.round(sec));
  const m = Math.floor(s / 60), r = s % 60;
  return (neg ? '+' : '') + m + ':' + String(r).padStart(2, '0');
}
export const mins = s => (s % 60 ? (s / 60).toFixed(1).replace('.0', '') : s / 60);

export const CAT = {
  social: ['اجتماعية', 'users'], political: ['سياسية', 'flag'], economic: ['اقتصادية', 'coin'], environment: ['بيئية', 'spark'],
  history: ['تاريخية', 'clock'], sports: ['رياضية', 'trophy'], tech: ['تقنية', 'phone'], education: ['تعليمية', 'book'],
  health: ['صحية', 'shield'], ethics: ['أخلاقية', 'scale'], culture: ['ثقافية', 'mic'],
};
export const SIDE = { prep: 'تحضير', prop: 'الموالاة', opp: 'المعارضة', free: 'حرّة' };

// Timer maths shared by the stage, the phone remote and the quick timer.
// state = { i, running, startedAt, pausedTotal, pausedAt }; offset = server clock − local clock.
export function elapsedMs(st, offset = 0) {
  if (!st.startedAt) return 0;
  const t = st.running ? Date.now() + offset : st.pausedAt;
  return Math.max(0, t - st.startedAt - st.pausedTotal);
}

// ---------- UI ----------
export function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.setAttribute('role', kind === 'err' ? 'alert' : 'status'); el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  void el.offsetWidth; el.classList.add('show');
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3000);
}
export function modal(content, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="ibtn sheet-x" aria-label="إغلاق">${icon('x')}</button><div class="sheet-body"></div></div>`;
  const body = wrap.querySelector('.sheet-body'); body.innerHTML = String(content);
  const close = () => { wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 220); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('.sheet-x')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  void wrap.offsetWidth; wrap.classList.add('show');
  const first = body.querySelector('input, textarea, select'); if (first) first.focus();
  return { el: body, close };
}
export function confirmBox(msg, ok = 'تأكيد') {
  return new Promise(res => {
    let done = false;
    const m = modal(html`<p class="lead">${msg}</p><div class="row end"><button class="btn ghost" data-no>إلغاء</button><button class="btn primary" data-yes>${ok}</button></div>`, { onClose: () => { if (!done) res(false); } });
    m.el.querySelector('[data-yes]').onclick = () => { done = true; res(true); m.close(); };
    m.el.querySelector('[data-no]').onclick = () => { done = true; res(false); m.close(); };
  });
}
export async function act(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(errText(e), 'err'); return undefined; }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
}
export async function copy(text, msg = 'نُسخ النص') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(msg); } catch { toast('تعذّر النسخ', 'err'); }
    ta.remove();
  }
}
export const loading = () => html`<div class="skel" aria-busy="true"><span></span><span></span><span class="s"></span></div>`;
export const emptyState = (msg, extra) => html`<div class="empty">${icon('spark')}<p>${msg}</p>${extra || ''}</div>`;
document.addEventListener('click', e => { if (e.target.closest?.('[data-reload]')) location.reload(); });
export const errorState = e => html`<div class="empty err">${icon('x')}<p>${errText(e)}</p><button class="btn ghost" data-reload>إعادة المحاولة</button></div>`;
export const pageHead = (title, sub, extra) => html`<header class="phead"><div><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ''}</div>${extra || ''}</header>`;

// Code entry: four boxes that behave like one field (paste, backspace, arrow keys).
export function codeInput(name = 'code', len = 4) {
  return html`<div class="code-in" data-code-in data-len="${len}" dir="ltr">
    ${Array.from({ length: len }, (_, i) => html`<input inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="one-time-code" aria-label="الرقم ${i + 1}" data-i="${i}">`)}
    <input type="hidden" name="${name}"></div>`;
}
export function wireCode(root, onDone) {
  root.querySelectorAll('[data-code-in]').forEach(box => {
    const cells = [...box.querySelectorAll('input[data-i]')], hidden = box.querySelector('input[type=hidden]');
    const sync = () => { hidden.value = cells.map(c => c.value).join(''); if (hidden.value.length === cells.length) onDone && onDone(hidden.value); };
    cells.forEach((c, i) => {
      c.addEventListener('input', () => {
        const d = c.value.replace(/\D/g, '');
        if (d.length > 1) { d.split('').slice(0, cells.length - i).forEach((ch, k) => { cells[i + k].value = ch; }); cells[Math.min(cells.length - 1, i + d.length)].focus(); }
        else { c.value = d; if (d && cells[i + 1]) cells[i + 1].focus(); }
        sync();
      });
      c.addEventListener('keydown', e => {
        if (e.key === 'Backspace' && !c.value && cells[i - 1]) { cells[i - 1].value = ''; cells[i - 1].focus(); e.preventDefault(); sync(); }
      });
      c.addEventListener('paste', e => {
        const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, cells.length);
        if (!d) return; e.preventDefault(); d.split('').forEach((ch, k) => { cells[k].value = ch; }); cells[Math.min(d.length, cells.length - 1)].focus(); sync();
      });
    });
  });
}
