// App shell: router, navigation, booking board, celebrations.
import { api, state, t, L, tx, html, icon, avatar, badge, levelPill, userLink, num, fmtDate, fmtDay, ago, toast, modal, confirmBox, act,
  loading, empty, errorBox, applyLocale, isAdmin, ApiError } from './core.js';
import * as P from './pages.js';
import { votePage, pollPage, revealPage } from './vote.js';
import { timerPage } from './timer.js';
import { adminPage } from './admin.js';
import { filesPanel } from './files.js';
import { confetti, chime } from './fx.js';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');

const NAV = [
  ['#/', 'home', 'nav.home'],
  ['#/profile', 'user', 'nav.profile'],
  ['#/meetings', 'calendar', 'nav.meetings'],
  ['#/book', 'ticket', 'nav.book'],
  ['#/mountain', 'mountain', 'nav.mountain'],
  ['#/awards', 'award', 'nav.awards'],
  ['#/leaderboard', 'trophy', 'nav.leaderboard'],
  ['#/members', 'users', 'nav.members'],
  ['#/activity', 'activity', 'nav.activity'],
  ['#/invite', 'gift', 'nav.invite'],
  ['#/history', 'history', 'nav.history'],
  ['#/notifications', 'bell', 'nav.notifications'],
];
const TOOLS = [['/arena/', 'scale', 'nav.arena'], ['#/timer', 'timer', 'nav.timer'], ['/session.html', 'book', 'nav.guide']];
const MOBILE = [['#/', 'home', 'nav.home'], ['#/book', 'ticket', 'nav.book'], ['#/mountain', 'mountain', 'nav.mountain'], ['#/leaderboard', 'trophy', 'nav.leaderboard'], ['#/profile', 'user', 'nav.profile']];

// ---------- boot ----------
async function boot() {
  applyLocale();
  try { state.setup = await api('/setup'); } catch (e) { app.innerHTML = String(errorBox(e)); return; }
  try { state.me = await api('/me'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) { app.innerHTML = String(errorBox(e)); return; } }
  if (state.me && state.me.lang && !localStorage.getItem('lang')) { state.lang = state.me.lang; applyLocale(); }
  window.addEventListener('hashchange', render);
  document.addEventListener('unread', paintBell);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state.mode === 'auto') applyLocale(); });
  render();
  if (state.me) celebrate(state.me.celebrate);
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

  if (!state.me) {
    app.className = 'bare';
    const mode = state.setup.needsSetup ? 'setup' : head === 'register' && state.setup.registrationOpen ? 'register' : 'login';
    return P.authPage(app, mode);
  }
  if (PUBLIC.has(head) && head !== 'poll') return go('#/');

  app.className = 'shell';
  if (!$('#main', app)) paintShell();
  paintNav(head);
  const main = $('#main');
  main.scrollTo?.(0, 0); window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  await guard(async () => {
    switch (head) {
      case '': return P.homePage(main);
      case 'profile': return P.profilePage(main);
      case 'u': return P.profilePage(main, parts[1]);
      case 'meetings': return meetingsPage(main);
      case 'book': return bookPage(main, parts[1]);
      case 'mountain': return P.mountainPage(main);
      case 'awards': return P.awardsPage(main);
      case 'leaderboard': return P.leaderboardPage(main, parts[1] || 'all');
      case 'members': return P.membersPage(main);
      case 'activity': return P.activityPage(main);
      case 'invite': return P.invitePage(main);
      case 'history': return P.historyPage(main, parts[1]);
      case 'notifications': return P.notificationsPage(main);
      case 'vote': return votePage(main, parts[1]);
      case 'admin': if (!isAdmin()) return go('#/'); return adminPage(main, parts.slice(1));
      default: main.innerHTML = String(empty(t('not_found'), html`<a class="btn primary" href="#/">${t('nav.home')}</a>`));
    }
  }, main);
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
function paintShell() {
  const club = L(state.setup.club.en, state.setup.club.ar);
  app.innerHTML = String(html`
  <aside class="side" id="side">
    <a class="brand" href="#/"><img src="/_blob/38eb2fcc9b7da301b5838fcb67aa5538" alt=""><span>${club}</span></a>
    <nav aria-label="${t('nav.main')}"><ul class="nav" id="nav"></ul></nav>
  </aside>
  <div class="scrim" id="scrim"></div>
  <header class="top">
    <button class="icon-btn only-mobile" id="menuBtn" aria-label="${t('nav.menu')}">${icon('menu')}</button>
    <a class="brand only-mobile" href="#/"><img src="/_blob/38eb2fcc9b7da301b5838fcb67aa5538" alt=""><span>${club}</span></a>
    <div class="top-actions">
      <button class="icon-btn" id="langBtn" aria-label="${t('lang.switch')}" title="${t('lang.switch')}"><span class="lang-txt">${state.lang === 'ar' ? 'EN' : 'ع'}</span></button>
      <button class="icon-btn" id="modeBtn" aria-label="${t('mode.switch')}" title="${t('mode.switch')}">${icon(document.documentElement.dataset.mode === 'dark' ? 'sun' : 'moon')}</button>
      <a class="icon-btn bell" id="bellBtn" href="#/notifications" aria-label="${t('nav.notifications')}">${icon('bell')}<span class="dotn" hidden></span></a>
      <button class="me-btn" id="meBtn" aria-haspopup="menu" aria-expanded="false">${avatar(state.me, 34)}</button>
      <div class="menu" id="meMenu" role="menu" hidden>
        <div class="menu-h"><b>${state.me.name}</b><small>${state.me.email}</small></div>
        <a role="menuitem" href="#/profile">${icon('user')}${t('nav.profile')}</a>
        ${isAdmin() ? html`<a role="menuitem" href="#/admin">${icon('shield')}${t('nav.admin')}</a>` : ''}
        <button role="menuitem" id="logoutBtn">${icon('logout')}${t('auth.sign_out')}</button>
      </div>
    </div>
  </header>
  <main id="main" tabindex="-1"></main>
  <nav class="tabbar" aria-label="${t('nav.quick')}" id="tabbar"></nav>`);
  $('#menuBtn').onclick = () => document.body.classList.toggle('nav-open');
  $('#scrim').onclick = () => document.body.classList.remove('nav-open');
  $('#langBtn').onclick = () => {
    state.lang = state.lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('lang', state.lang); applyLocale();
    api('/me', { method: 'PATCH', body: { lang: state.lang } }).catch(() => {});
    app.innerHTML = ''; render();
  };
  $('#modeBtn').onclick = () => {
    const dark = document.documentElement.dataset.mode === 'dark';
    state.mode = dark ? 'light' : 'dark'; localStorage.setItem('mode', state.mode); applyLocale();
    $('#modeBtn').innerHTML = String(icon(dark ? 'moon' : 'sun'));
  };
  const meBtn = $('#meBtn'), menu = $('#meMenu');
  meBtn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; meBtn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; meBtn.setAttribute('aria-expanded', 'false'); } });
  $('#logoutBtn').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); state.me = null; location.hash = '#/login'; location.reload(); };
  paintBell();
}
function paintNav(head) {
  const active = h => {
    const k = h.replace('#/', '').split('/')[0];
    return k === head || (k === 'profile' && head === 'u' && location.hash.endsWith('/' + state.me.id));
  };
  const li = ([h, ic, key]) => html`<li><a href="${h}" class="${active(h) ? 'on' : ''}" ${active(h) ? html`aria-current="page"` : ''}>${icon(ic)}<span>${t(key)}</span>${key === 'nav.notifications' ? html`<span class="count" data-unread hidden></span>` : ''}</a></li>`;
  $('#nav').innerHTML = String(html`${NAV.map(li)}
    <li class="nav-sep">${t('nav.tools')}</li>${TOOLS.map(li)}
    ${isAdmin() ? html`<li class="nav-sep">${t('nav.manage')}</li>${li(['#/admin', 'shield', 'nav.admin'])}` : ''}`);
  $('#tabbar').innerHTML = String(html`${MOBILE.map(([h, ic, key]) => html`<a href="${h}" class="${active(h) ? 'on' : ''}">${icon(ic)}<span>${t(key)}</span></a>`)}`);
  document.body.classList.remove('nav-open');
  const menu = $('#meMenu'); if (menu) menu.hidden = true;
  paintBell();
}
function paintBell() {
  const n = state.me ? state.me.unread : 0;
  const dot = $('#bellBtn .dotn');
  if (dot) { dot.hidden = !n; dot.textContent = n > 9 ? '9+' : num(n); }
  document.querySelectorAll('[data-unread]').forEach(el => { el.hidden = !n; el.textContent = num(n); });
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
  confetti(); chime();
}

// ---------- meetings & booking ----------
async function meetingsPage(el) {
  P.mount(el, loading());
  const [list, mine] = await Promise.all([api('/meetings?scope=upcoming'), api('/my/bookings')]);
  const live = mine.filter(b => ['pending', 'confirmed'].includes(b.status));
  P.mount(el, html`<header class="page-h"><h1>${icon('calendar')}${t('nav.meetings')}</h1></header>
    ${live.length ? html`<section class="card"><h2>${icon('ticket')}${t('book.my_upcoming')}</h2><ul class="people">${live.map(b => html`<li><a href="#/book/${b.meeting_id}"><b>${tx(b)}</b> — ${L(b.title_en, b.title_ar)}</a><span class="muted">${fmtDate(b.date)}</span><span class="pill st-${b.status}">${t('st.' + b.status)}</span></li>`)}</ul></section>` : ''}
    ${list.length ? html`<div class="stack">${list.map(m => html`<section class="card">${P.meetingCard(m)}</section>`)}</div>` : empty(t('meet.none'))}
    <p class="center"><a href="#/history">${icon('history')} ${t('nav.history')}</a></p>`);
}

const KIND_ICON = { president: 'crown', leadership: 'flag', judge: 'gavel', speaker: 'mic', coordination: 'clipboard' };
const ROLE_ICON = { lightning_leader: 'zap', moderator: 'flag', chief_judge: 'scale', judge_evaluator: 'gavel' };
const GROUPS = ['leadership', 'proposition', 'opposition', 'judging'];

function meetingStart(m) { return new Date(`${m.date}T${m.time || '18:00'}:00+03:00`).getTime(); }

async function bookPage(el, id) {
  P.mount(el, loading());
  if (!id) {
    const list = await api('/meetings?scope=upcoming');
    const open = list.find(m => m.booking_open) || list[0];
    if (open && list.length === 1) return go('#/book/' + open.id);
    return P.mount(el, html`<header class="page-h"><h1>${icon('ticket')}${t('nav.book')}</h1><p class="muted">${t('book.pick')}</p></header>
      ${list.length ? html`<div class="stack">${list.map(m => html`<section class="card">${P.meetingCard(m)}</section>`)}</div>` : empty(t('meet.none'))}`);
  }
  const m = await api('/meetings/' + id);
  const myRole = m.roles.find(r => r.mine);
  const late = meetingStart(m) - Date.now() < m.cancel_cutoff_hours * 3600e3;
  const canBook = m.upcoming && m.booking_open && !myRole;
  const filled = m.roles.filter(r => r.bookable && ['confirmed', 'completed'].includes(r.state)).length;
  const total = m.roles.filter(r => r.bookable).length;

  const card = r => {
    const ic = ROLE_ICON[r.role_key] || KIND_ICON[r.kind] || 'star';
    let action = '';
    if (r.mine && ['pending', 'confirmed'].includes(r.state)) {
      action = r.state === 'confirmed' && late
        ? html`<small class="muted">${t('book.too_late', { h: num(m.cancel_cutoff_hours) })}</small>`
        : html`<button class="btn ghost sm" data-cancel="${r.booking_id}">${t('book.cancel')}</button>`;
    } else if (r.state === 'available' && canBook) action = html`<button class="btn primary sm" data-book="${r.id}">${t('book.book')}</button>`;
    const who = r.state === 'fixed'
      ? html`<span class="who">${avatar({ name: r.fixed_name || tx(r), theme: 'gold' }, 32)}<b>${r.fixed_name || '—'}</b></span>`
      : r.member ? html`<a class="who" href="#/u/${r.member.id}">${avatar(r.member, 32)}<b>${r.member.name}</b></a>` : '';
    return html`<article class="role k-${r.kind} g-${r.grp} s-${r.state} ${r.mine ? 'mine' : ''}">
      <div class="role-top"><span class="role-ic">${icon(ic)}</span><div class="role-t"><h3>${tx(r)}</h3>${r.points ? html`<span class="pill pill-pts">+${num(r.points)} ${t('pts')}</span>` : ''}</div>
        <span class="pill st-${r.state}">${r.state === 'fixed' ? t('st.fixed') : t('st.' + r.state)}</span></div>
      <p class="duty">${L(r.duty_en, r.duty_ar)}</p>
      <div class="role-bot">${who}${action}</div></article>`;
  };

  P.mount(el, html`<a class="back" href="#/meetings">${icon('chevron', 'flip')}${t('nav.meetings')}</a>
  <header class="page-h book-h">
    <div><p class="eyebrow">${t('nav.book')}</p><h1>${tx(m, 'title')}</h1>
      <p class="muted">${icon('calendar')} ${fmtDay(m.date)}${m.time ? html` · <span dir="ltr">${m.time}</span>` : ''}${m.venue ? html` · ${m.venue}` : ''}</p>
      <p>${m.topic ? html`${t('meet.topic')}: <b>${m.topic}</b>` : html`<span class="muted">${t('meet.topic_tba')}</span>`}</p></div>
    <div class="fill-ring" style="--p:${total ? filled / total : 0}"><b>${num(filled)}/${num(total)}</b><small>${t('book.confirmed')}</small></div>
  </header>
  ${!m.upcoming ? html`<p class="note">${t('book.past')}</p>` : !m.booking_open ? html`<p class="note">${icon('lock')} ${t('book.closed')}</p>`
    : myRole ? html`<p class="note ok">${icon('check')} ${t('book.you_have', { role: tx(myRole), state: t('st.' + myRole.state) })}</p>` : html`<p class="note">${t('book.rules', { h: num(m.cancel_cutoff_hours) })}</p>`}
  ${m.details ? html`<section class="card"><p class="pre">${m.details}</p></section>` : ''}
  ${GROUPS.map(g => {
    const rs = m.roles.filter(r => r.grp === g);
    return rs.length ? html`<section class="role-group g-${g}"><h2>${t('grp.' + g)}</h2><div class="roles">${rs.map(card)}</div></section>` : '';
  })}
  <div class="row center">${isAdmin() ? html`<a class="btn ghost" href="#/admin/meetings/${m.id}">${icon('shield')}${t('book.manage')}</a>` : ''}
    <a class="btn ghost" href="#/vote/${m.id}">${icon('vote')}${t('vote.title')}</a></div>
  <div id="files"></div>`);
  filesPanel($('#files', el), { meetingId: m.id }, { hideEmpty: true });

  el.querySelectorAll('[data-book]').forEach(b => b.onclick = async () => {
    const r = m.roles.find(x => String(x.id) === b.dataset.book);
    if (!(await confirmBox(t('book.confirm', { role: tx(r), meeting: tx(m, 'title') }), t('book.book')))) return;
    if (await act(b, () => api(`/meetings/${m.id}/roles/${r.id}/book`, { method: 'POST' }), t('book.sent'))) bookPage(el, id);
  });
  el.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
    if (!(await confirmBox(t('book.cancel_confirm'), t('book.cancel')))) return;
    if (await act(b, () => api(`/bookings/${b.dataset.cancel}/cancel`, { method: 'POST' }), t('book.cancelled'))) bookPage(el, id);
  });
}

boot();
