// App shell: router, navigation, booking board, celebrations.
import { api, state, t, L, tx, html, raw, icon, avatar, badge, num, modal, empty, errorBox, applyLocale, isAdmin, ApiError } from './core.js';
import * as P from './pages.js';
import { voteBox } from './votebox.js';
import { votePage, pollPage, revealPage } from './vote.js';
import { timerPage } from './timer.js';
import { adminPage } from './admin.js';
import { filesPanel } from './files.js';
import { sessionWidget, publicPage, finishIntent } from './session.js';
import { teamsPage } from './teams.js';
import { chime } from './fx.js';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');

// Exactly five destinations. Everything else is reached from one of them, and keeps the right one lit.
const NAV = [['#/', 'home', 'nav.home'], ['#/sessions', 'calendar', 'nav.sessions'], ['#/tools', 'tools', 'nav.tools'], ['#/community', 'users', 'nav.community'], ['#/profile', 'user', 'nav.profile']];
const UNDER = { '': '#/', sessions: '#/sessions', book: '#/sessions', history: '#/sessions', vote: '#/sessions', voting: '#/tools', tools: '#/tools', community: '#/community', u: '#/community', mountain: '#/community', invite: '#/community', profile: '#/profile', awards: '#/profile' };
// Addresses from before the redesign: in bookmarks and in older notifications.
const MOVED = { meetings: () => '#/sessions', bookings: () => '#/profile', members: () => '#/community/members', activity: () => '#/community/activity', leaderboard: p => '#/community/leaderboard' + (p[1] ? '/' + p[1] : ''), book: p => p[1] ? null : '#/sessions', history: p => p[1] ? null : '#/sessions/past' };

// ---------- boot ----------
async function boot() {
  applyLocale();
  try { state.setup = await api('/setup'); } catch (e) { app.innerHTML = String(errorBox(e)); return; }
  try { state.me = await api('/me'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) { app.innerHTML = String(errorBox(e)); return; } }
  if (state.me && state.me.lang && !localStorage.getItem('lang')) { state.lang = state.me.lang; applyLocale(); }
  window.addEventListener('hashchange', render);
  document.addEventListener('unread', paintBell);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state.mode === 'auto') applyLocale(); });
  const justBooked = await finishIntent();
  render();
  if (state.me && !justBooked) celebrate(state.me.celebrate);
  setInterval(refreshMe, 60000);
}
async function refreshMe() {
  if (!state.me || document.hidden) return;
  try { const me = await api('/me'); state.me = me; paintBell(); celebrate(me.celebrate); } catch {}
}

// ---------- router ----------
const PUBLIC = new Set(['login', 'register', 'setup', 'timer', 'poll']);
let current = null;
async function render() {
  const [path] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const head = parts[0] || '';
  if (current && current.cleanup) { try { current.cleanup(); } catch {} }
  current = null;
  document.title = L(state.setup.club.en, state.setup.club.ar);

  // Full-screen pages without the shell.
  if (head === 'timer') { app.className = 'bare'; current = timerPage(app); return; }
  if (head === 'poll') { app.className = 'bare'; return guard(() => pollPage(app, parts[1])); }
  if (head === 'reveal') {
    if (!state.me) return go('#/login');
    app.className = 'bare'; current = await guard(() => revealPage(app, parts[1])); return;
  }

  if (head === 'teams' && state.me) { app.className = 'bare'; current = await guard(() => teamsPage(app, parts[1])); return; }

  const to = MOVED[head] && MOVED[head](parts);
  if (to && state.me) { location.replace(to); return; }

  if (!state.me) {
    app.className = 'bare';
    if (!state.setup.needsSetup && ['', 'book', 'sessions', 'meetings'].includes(head)) { current = publicPage(app); return; }
    const mode = state.setup.needsSetup ? (head === 'login' ? 'login' : 'setup') : head === 'register' && state.setup.registrationOpen ? 'register' : 'login';
    return P.authPage(app, mode);
  }
  if (PUBLIC.has(head) && head !== 'poll') return go('#/');

  app.className = 'shell';
  if (!$('#main', app)) paintShell();
  paintNav(head);
  $('#main').dataset.page = head || 'home';
  const main = $('#main');
  main.scrollTo?.(0, 0); window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  const page = await guard(async () => {
    switch (head) {
      case '': return P.homePage(main);
      case 'profile': return P.profilePage(main, undefined, parts[1]);
      case 'u': return P.profilePage(main, parts[1], parts[2]);
      case 'sessions': return P.sessionsPage(main, parts[1]);
      case 'book': return bookPage(main, parts[1]);
      case 'tools': return P.toolsPage(main);
      case 'community': return P.communityPage(main, parts[1], parts[2]);
      case 'mountain': return P.mountainPage(main);
      case 'awards': return P.awardsPage(main);
      case 'invite': return P.invitePage(main);
      case 'history': return P.historyPage(main, parts[1]);
      case 'notifications': return P.notificationsPage(main);
      case 'voting': return voteBox(main, parts[1]);
      case 'vote': return votePage(main, parts[1]);
      case 'admin': if (!isAdmin()) return go('#/'); return adminPage(main, parts.slice(1));
      default: main.innerHTML = String(empty(t('not_found'), html`<a class="btn primary" href="#/">${t('nav.home')}</a>`));
    }
  }, main);
  if (page && page.cleanup) { if (location.hash.replace(/^#/, '').split('?')[0] === path) current = page; else page.cleanup(); }
}
async function guard(fn, el = app) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ApiError && e.status === 401) { state.me = null; return go('#/login'); }
    console.error(e);
    el.innerHTML = String(errorBox(e));
  }
}
export function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

// ---------- shell ----------
// Admins can look at the site as an ordinary member; the server applies it (see memberView there). Ends when the browser closes.
const setView = v => { document.cookie = `view=${v}; Path=/; SameSite=Strict${v ? '' : '; Max-Age=0'}`; };
function paintShell() {
  const club = L(state.setup.club.en, state.setup.club.ar);
  app.innerHTML = String(html`${state.me.member_view ? html`<div class="as-member" role="status">${icon('eye')}<span>${t('view.now')}</span><button class="btn sm" data-view="">${t('view.back')}</button></div>` : ''}
  <header class="top"><div class="top-in">
    <a class="brand" href="#/"><span class="wm" aria-hidden="true"></span><span class="sr">${club}</span></a>
    <nav class="mainnav" id="nav" aria-label="${t('nav.main')}"></nav>
    <div class="top-actions">
      <a class="icon-btn bell" id="bellBtn" href="#/notifications" aria-label="${t('nav.notifications')}">${icon('bell')}<span class="dotn" hidden></span></a>
      <button class="me-btn" id="meBtn" aria-haspopup="true" aria-expanded="false" aria-controls="meMenu" aria-label="${t('nav.account')}">${avatar(state.me, 34)}</button>
      <div class="menu" id="meMenu" hidden>
        <div class="menu-h"><b>${state.me.name}</b><small>${state.me.email}</small></div>
        ${isAdmin() ? html`<a href="#/admin">${icon('shield')}${t('nav.admin')}</a><button data-view="member">${icon('eye')}${t('view.member')}</button>` : state.me.member_view ? html`<button data-view="">${icon('shield')}${t('view.back')}</button>` : ''}
        <button id="editMe">${icon('edit')}${t('prof.edit')}</button>
        <button id="langBtn">${icon('globe')}${t('lang.switch')}</button>
        <button id="modeBtn"></button>
        <button id="logoutBtn">${icon('logout')}${t('auth.sign_out')}</button>
      </div>
    </div></div>
  </header>
  <main id="main" tabindex="-1"></main>`);
  const paintMode = () => { const dark = document.documentElement.dataset.mode === 'dark'; $('#modeBtn').innerHTML = String(html`${icon(dark ? 'sun' : 'moon')}${t(dark ? 'mode.light' : 'mode.dark')}`); };
  paintMode();
  $('#editMe').onclick = () => { menu.hidden = true; P.editProfile(); };
  $('#langBtn').onclick = () => {
    state.lang = state.lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('lang', state.lang); applyLocale();
    api('/me', { method: 'PATCH', body: { lang: state.lang } }).catch(() => {});
    app.innerHTML = ''; render();
  };
  $('#modeBtn').onclick = () => {
    const dark = document.documentElement.dataset.mode === 'dark';
    state.mode = dark ? 'light' : 'dark'; localStorage.setItem('mode', state.mode); applyLocale();
    paintMode();
  };
  app.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { setView(b.dataset.view); location.hash = '#/'; location.reload(); });
  const meBtn = $('#meBtn'), menu = $('#meMenu');
  meBtn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; meBtn.setAttribute('aria-expanded', String(!menu.hidden)); };
  const shut = back => { if (menu.hidden) return; menu.hidden = true; meBtn.setAttribute('aria-expanded', 'false'); if (back) meBtn.focus(); };
  document.addEventListener('click', e => { if (!menu.contains(e.target)) shut(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') shut(true); });
  $('#logoutBtn').onclick = async () => { setView(''); await api('/logout', { method: 'POST' }).catch(() => {}); state.me = null; location.hash = '#/login'; location.reload(); };
  paintBell();
}
function paintNav(head) {
  const own = head === 'u' && location.hash.endsWith('/' + state.me.id), at = own ? '#/profile' : UNDER[head];
  $('#nav').innerHTML = String(html`${NAV.map(([h, ic, key]) => html`<a href="${h}" class="${h === at ? 'on' : ''}" ${h === at ? raw('aria-current="page"') : ''}>${icon(ic)}<span>${t(key)}</span></a>`)}`);
  const menu = $('#meMenu'); if (menu) { menu.hidden = true; $('#meBtn').setAttribute('aria-expanded', 'false'); }
  paintBell();
}
window.addEventListener('club:bell', () => paintBell());
function paintBell() {
  const n = state.me ? state.me.unread : 0;
  const dot = $('#bellBtn .dotn');
  if (dot) { dot.hidden = !n; dot.textContent = n > 9 ? '9+' : num(n); }
}

// ---------- celebrations (new level / new award) ----------
let celebrating = false;
function celebrate(c) {
  if (!c || celebrating || (!c.awards.length && !c.level)) return;
  celebrating = true;
  const m = modal(html`<div class="celebrate">
    ${c.level ? html`<div class="cel-level">${icon('mountain')}<p class="eyebrow">${t('cel.level_up')}</p><h2>${tx(c.level)}</h2></div>` : ''}
    ${c.awards.length ? html`<p class="eyebrow">${t('cel.new_awards')}</p><div class="badge-row center">${c.awards.map(a => html`<figure class="bfig pop">${badge(a, { size: 96 })}<figcaption>${tx(a)}</figcaption></figure>`)}</div>` : ''}
    <p>${t('cel.keep_going')}</p>
    <div class="row center"><a class="btn primary" href="#/profile" data-close>${t('cel.see_mountain')}</a></div></div>`,
    { onClose: () => { celebrating = false; api('/me/celebrated', { method: 'POST' }).catch(() => {}); state.me.celebrate = { awards: [], level: null }; } });
  m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
  chime();
}

// ---------- one session ----------
async function bookPage(el, id) {
  P.mount(el, html`<div class="narrow"><a class="back" href="#/sessions">${icon('chevron', 'flip')}${t('nav.sessions')}</a><div id="board"></div><div id="files"></div></div>`);
  const w = sessionWidget($('#board', el), { id, extra: m => html`<div class="row">${m.my || isAdmin() || m.today ? html`<a class="btn ghost" href="#/vote/${m.id}">${icon('vote')}${t('vote.title')}</a>` : ''}
      ${m.upcoming ? '' : html`<a class="btn ghost" href="#/history/${m.id}">${icon('history')}${t('s.record')}</a>`}
      ${isAdmin() ? html`<a class="btn ghost" href="#/admin/meetings/${m.id}">${icon('shield')}${t('book.manage')}</a>` : ''}</div><br>` });
  await w.ready;
  if ($('#files', el)) filesPanel($('#files', el), { meetingId: Number(id) }, { hideEmpty: true });
  return w;
}

boot();
