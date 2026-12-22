// Member pages.
import { api, state, t, L, tx, html, raw, esc, icon, avatar, badge, levelPill, userLink, num, fmtDate, fmtDay, ago,
  toast, modal, confirmBox, act, loading, empty, errorBox, formData, errorText, applyLocale, can } from './core.js';
import { renderMountain } from './mountain.js';
import { filesPanel } from './files.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const mount = (el, content) => { el.innerHTML = String(content); return el; };

// ======================= Auth =======================
export async function authPage(el, mode) {
  const s = state.setup;
  if (s.needsSetup) mode = 'setup';
  const ref = new URLSearchParams(location.hash.split('?')[1] || '').get('ref') || '';
  const title = mode === 'setup' ? t('auth.setup_title') : mode === 'register' ? t('auth.join_title') : t('auth.login_title');
  mount(el, html`<div class="auth">
    <div class="auth-brand"><img src="/_blob/38eb2fcc9b7da301b5838fcb67aa5538" alt=""><h1>${L(s.club.en, s.club.ar)}</h1><p>${t('tagline')}</p></div>
    <form class="card auth-card" novalidate>
      <h2>${title}</h2>
      ${mode === 'setup' ? html`<p class="muted">${t('auth.setup_hint')}</p>` : ''}
      ${mode !== 'login' ? html`<label>${t('f.name')}<input name="name" required maxlength="80" autocomplete="name"></label>` : ''}
      <label>${t('f.email')}<input name="email" type="email" required autocomplete="email" dir="ltr"></label>
      <label>${t('f.password')}<input name="password" type="password" required minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" dir="ltr">
        ${mode !== 'login' ? html`<small class="muted">${t('auth.pw_hint')}</small>` : ''}</label>
      ${mode === 'register' ? html`<label>${t('f.referral')}<input name="referralCode" value="${ref}" maxlength="20" dir="ltr" placeholder="SH-XXXXXX"></label>` : ''}
      ${mode === 'setup' && s.needsCode ? html`<label>${t('f.setup_code')}<input name="setupCode" required maxlength="200" autocomplete="off" dir="ltr"><small class="muted">${t('auth.code_hint')}</small></label>` : ''}
      <p class="form-err" role="alert"></p>
      <button class="btn primary block">${mode === 'login' ? t('auth.sign_in') : mode === 'setup' ? t('auth.create_owner') : t('auth.join')}</button>
      ${mode === 'login' && s.registrationOpen ? html`<p class="center muted">${t('auth.no_account')} <a href="#/register">${t('auth.join')}</a></p>` : ''}
      ${mode === 'register' ? html`<p class="center muted">${t('auth.have_account')} <a href="#/login">${t('auth.sign_in')}</a></p>` : ''}
    </form>
    <p class="center"><a href="/arena/">${icon('scale')} ${t('nav.arena')}</a> · <a href="#/timer">${icon('timer')} ${t('nav.timer')}</a> · <a href="/session.html">${t('nav.guide')}</a></p>
  </div>`);
  const form = $('form', el);
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = $('button', form), err = $('.form-err', form);
    err.textContent = '';
    const body = formData(form);
    if (mode === 'register') body.lang = state.lang;
    btn.disabled = true;
    try {
      await api(mode === 'setup' ? '/setup' : mode === 'register' ? '/register' : '/login', { method: 'POST', body });
      location.hash = '#/';
      location.reload();
    } catch (ex) { err.textContent = errorText(ex); btn.disabled = false; }
  };
}

// ======================= Home =======================
export async function homePage(el) {
  mount(el, loading());
  const me = state.me;
  const [meetings, feed, board] = await Promise.all([api('/meetings?scope=upcoming'), api('/feed'), api('/leaderboard?period=month')]);
  const next = meetings[0];
  mount(el, html`
  <section class="hero card t-${me.theme}">
    <div class="hero-text">
      <p class="eyebrow">${t('home.welcome')}</p>
      <h1>${me.name}</h1>
      <p>${levelPill(me.level)} <span class="muted">${num(me.points)} ${t('pts')}</span></p>
      ${me.next_level ? html`<div class="progress" style="--p:${Math.round(me.progress * 100)}%"><span></span></div>
        <p class="small">${t('home.to_next', { n: num(me.to_next), level: tx(me.next_level) })}</p>` : html`<p class="small">${t('home.top')}</p>`}
      <div class="row"><a class="btn primary" href="#/book">${icon('ticket')}${t('nav.book')}</a><a class="btn ghost" href="#/profile">${t('home.my_journey')}</a></div>
    </div>
    <div class="hero-mtn" id="homeMtn"></div>
  </section>
  <div class="grid2">
    <section class="card">
      <h2>${icon('calendar')}${t('home.next_meeting')}</h2>
      ${next ? meetingCard(next) : empty(t('meet.none'))}
    </section>
    <section class="card">
      <h2>${icon('trophy')}${t('home.month_top')}</h2>
      ${board.ranking.filter(r => r.period_points > 0).length ? html`<ol class="mini-rank">${board.ranking.filter(r => r.period_points > 0).slice(0, 5).map((r, i) => html`
        <li><span class="rank r${i + 1}">${i + 1}</span>${userLink(r)}<b>${num(r.period_points)}</b></li>`)}</ol>` : empty(t('lb.empty'))}
      <a class="more" href="#/leaderboard">${t('see_all')}</a>
    </section>
  </div>
  <section class="card">
    <h2>${icon('activity')}${t('nav.activity')}</h2>
    ${feed.length ? feedList(feed.slice(0, 6)) : empty(t('feed.empty'))}
    <a class="more" href="#/activity">${t('see_all')}</a>
  </section>`);
  const mtn = await api('/members/' + me.id);
  renderMountain($('#homeMtn', el), { levels: mtn.mountain.levels, index: mtn.mountain.index, progress: mtn.mountain.progress, compact: true,
    climbers: [{ id: me.id, name: me.name, avatar: me.avatar, theme: me.theme, points: me.points, index: mtn.mountain.index, progress: mtn.mountain.progress, me: true }] });
}

export function meetingCard(m) {
  const filled = m.roles.filter(r => r.bookable && r.state !== 'available').length;
  const total = m.roles.filter(r => r.bookable).length;
  const d = new Date(m.date + 'T12:00:00+03:00');
  return html`<article class="meeting">
    <div class="datebox"><b>${new Intl.DateTimeFormat(state.lang === 'ar' ? 'ar-KW' : 'en-GB', { day: 'numeric', timeZone: 'Asia/Kuwait' }).format(d)}</b>
      <span>${new Intl.DateTimeFormat(state.lang === 'ar' ? 'ar-KW' : 'en-GB', { month: 'short', timeZone: 'Asia/Kuwait' }).format(d)}</span></div>
    <div class="m-body">
      <h3>${tx(m, 'title')}</h3>
      <p class="muted">${fmtDay(m.date)}${m.time ? html` · <span dir="ltr">${m.time}</span>` : ''}${m.venue ? html` · ${m.venue}` : ''}</p>
      <p>${m.topic ? html`${t('meet.topic')}: <b>${m.topic}</b>` : html`<span class="muted">${t('meet.topic_tba')}</span>`}</p>
      <div class="fill"><div class="progress" style="--p:${total ? Math.round(filled / total * 100) : 0}%"><span></span></div><small>${t('meet.filled', { n: num(filled), total: num(total) })}</small></div>
      <div class="row">
        ${m.upcoming ? html`<a class="btn primary" href="#/book/${m.id}">${icon('ticket')}${m.booking_open ? t('meet.book') : t('meet.view_roles')}</a>` : html`<a class="btn ghost" href="#/history/${m.id}">${t('meet.details')}</a>`}
        <a class="btn ghost" href="#/vote/${m.id}">${icon('vote')}${t('vote.title')}</a>
      </div>
    </div></article>`;
}

// ======================= Feed =======================
function feedItem(a) {
  const who = a.user_id ? html`<a href="#/u/${a.user_id}">${a.name}</a>` : '';
  const meeting = a.meeting_id ? html`<a href="#/book/${a.meeting_id}">${L(a.title_en, a.title_ar)}</a>` : '';
  let ic = 'sparkle', text;
  switch (a.kind) {
    case 'joined': ic = 'user'; text = html`${who} ${t('feed.joined')}`; break;
    case 'level_up': ic = 'mountain'; text = html`${who} ${t('feed.level')} <b>${L(a.data.name_en, a.data.name_ar)}</b>`; break;
    case 'award': ic = a.data.icon || 'award'; text = html`${who} ${t('feed.award')} <b>${L(a.data.name_en, a.data.name_ar)}</b>`; break;
    case 'role_completed': ic = 'check'; text = html`${who} ${t('feed.role')} <b>${L(a.data.name_en, a.data.name_ar)}</b> — ${meeting}`; break;
    case 'meeting_created': ic = 'calendar'; text = html`${t('feed.meeting')} ${meeting} · ${fmtDate(a.date)}`; break;
    case 'poll_winner': ic = 'trophy'; text = html`${L(a.data.title_en, a.data.title_ar)}: <b>${a.data.winner}</b> — ${meeting}`; break;
    case 'announcement': ic = 'megaphone'; text = html`<b>${a.data.title}</b>${a.data.body ? html`<br><span class="muted">${a.data.body}</span>` : ''}`; break;
    default: text = a.kind;
  }
  return html`<li class="feed-item k-${a.kind}">${a.user_id ? avatar(a, 36) : html`<span class="feed-ic">${icon(ic)}</span>`}<div><p>${text}</p><time>${ago(a.created_at)}</time></div></li>`;
}
export const feedList = items => html`<ul class="feed">${items.map(feedItem)}</ul>`;

export async function activityPage(el) {
  mount(el, loading());
  let items = await api('/feed');
  const draw = () => mount(el, html`<header class="page-h"><h1>${icon('activity')}${t('nav.activity')}</h1></header>
    <section class="card">${items.length ? feedList(items) : empty(t('feed.empty'))}
    ${items.length >= 30 ? html`<button class="btn ghost block" id="moreFeed">${t('load_more')}</button>` : ''}</section>`);
  draw();
  el.addEventListener('click', async e => {
    if (e.target.id !== 'moreFeed') return;
    const more = await api('/feed?before=' + items[items.length - 1].id);
    items = items.concat(more); draw();
  });
}

// ======================= Profile =======================
const COVERS = ['dawn', 'summit', 'night', 'sand', 'sea', 'plain'];
const THEMES = ['brand', 'navy', 'accent', 'gold', 'rose', 'forest'];

let profTab = { id: 0, tab: 'awards' }; // the open tab survives a refresh of the same profile, e.g. after editing it
export async function profilePage(el, id) {
  const own = !id || Number(id) === state.me.id;
  id = own ? state.me.id : Number(id);
  mount(el, loading());
  const [p, awards] = await Promise.all([api('/members/' + id), api('/awards?user=' + id)]);
  const earned = awards.filter(a => a.earned), locked = awards.filter(a => !a.earned);
  const files = own || can('members');
  const tabs = [...(p.limited ? [] : [['awards', 'award', 'prof.achievements'], ['roles', 'mic', 'prof.roles_done']]), ['level', 'mountain', 'prof.level'], ...(files ? [['files', 'file', 'prof.docs']] : [])];
  if (profTab.id !== id || !tabs.some(x => x[0] === profTab.tab)) profTab = { id, tab: tabs[0][0] };
  const next = p.mountain.levels[p.mountain.index + 1];
  const stat = (n, label, tab) => html`<button data-go="${tab}"><b>${num(n)}</b><span>${t(label)}</span></button>`;
  const panel = (k, body) => html`<div class="p-panel" role="tabpanel" id="pp-${k}" aria-labelledby="pt-${k}" hidden>${body}</div>`;
  mount(el, html`<div class="p-page">
  <section class="profile t-${p.theme}">
    <div class="cover cv-${p.cover || 'dawn'}"></div>
    <div class="p-top">
      <div class="p-avatar">${avatar(p, 112, 'ring')}${own ? html`<button class="icon-btn cam" id="camBtn" aria-label="${t('prof.photo')}">${icon('camera')}</button>` : ''}</div>
      ${own ? html`<button class="btn ghost sm" id="editBtn">${t('prof.edit')}</button>` : ''}
    </div>
    <div class="p-info">
      <h1>${p.name}</h1>
      <p class="p-meta">${levelPill(p.level)}${p.joined_at ? html`<span>${icon('calendar')}${t('prof.joined')} ${fmtDate(p.joined_at, { month: 'long', year: 'numeric' })}</span>` : ''}</p>
      ${p.bio ? html`<p class="bio" dir="auto">${p.bio}</p>` : own ? html`<button class="p-addbio" id="addBio">${icon('plus')}${t('prof.no_bio')}</button>` : ''}
    </div>
    <div class="stats">${stat(p.points, 'pts_long', 'level')}${p.limited ? '' : html`${stat(p.history.length, 'prof.roles_done', 'roles')}${stat(p.awards.length, 'prof.awards', 'awards')}<div><b>${num(p.counts.recruits)}</b><span>${t('prof.recruits')}</span></div>`}</div>
    <div class="p-tabs" role="tablist" aria-label="${p.name}">${tabs.map(([k, ic, l]) => html`<button role="tab" id="pt-${k}" aria-controls="pp-${k}" data-tab="${k}">${icon(ic)}<span>${t(l)}</span></button>`)}</div>
  </section>
  ${p.limited ? html`<p class="note">${icon('lock')} ${t('prof.limited')}</p>` : html`${panel('awards', html`
    ${earned.length ? html`<div class="p-grid">${earned.map(a => html`<figure>${badge(a, { size: 84 })}<figcaption>${tx(a)}${a.times > 1 ? html` <small>×${num(a.times)}</small>` : ''}</figcaption></figure>`)}</div>`
      : empty(own ? t('prof.no_awards_own') : t('prof.no_awards'))}
    ${own && locked.length ? html`<h2 class="p-sub">${t('awards.locked')}</h2><div class="p-grid dim">${locked.map(a => html`<figure>${badge(a, { locked: true, size: 64 })}<figcaption>${tx(a)}<small>${tx(a, 'desc')}</small></figcaption></figure>`)}</div>` : ''}`)}
  ${panel('roles', p.history.length ? html`<ul class="timeline">${p.history.map(h => html`<li class="g-${h.grp}"><span class="dot"></span><div>
      <b>${tx(h)}</b><p class="muted"><a href="#/history/${h.meeting_id}">${L(h.title_en, h.title_ar)}</a> · ${fmtDate(h.date)}</p></div>
      ${h.points ? html`<span class="pill pill-pts">+${num(h.points)}</span>` : ''}</li>`)}</ul>` : empty(own ? t('prof.no_history_own') : t('prof.no_history'), own ? html`<a class="btn primary" href="#/book">${t('nav.book')}</a>` : ''))}`}
  ${panel('level', html`<p class="muted">${next ? t('home.to_next', { n: num(p.mountain.to_next), level: tx(next) }) : t('home.top')}</p>
    <div id="profMtn"></div>
    <ol class="lv-steps">${p.mountain.levels.map((l, i) => html`<li class="${l.reached ? 'done' : ''} ${i === p.mountain.index ? 'cur' : ''}"><b>${tx(l)}</b><small>${num(l.min_points)} ${t('pts')}</small></li>`)}</ol>
    ${own ? html`<details id="ptsHist"><summary><h2>${t('prof.points_history')}</h2></summary><div class="ph-body">${loading()}</div></details>` : ''}`)}
  ${files ? panel('files', html`<div id="files"></div>`) : ''}</div>`);
  renderMountain($('#profMtn', el), { levels: p.mountain.levels, index: p.mountain.index, progress: p.mountain.progress,
    climbers: [{ id: p.id, name: p.name, avatar: p.avatar, theme: p.theme, points: p.points, index: p.mountain.index, progress: p.mountain.progress, me: true }] });
  if (files) filesPanel($('#files', el), { memberId: id }, { title: t('files.mine') });

  const show = (k, focus) => {
    profTab.tab = k;
    $$('[data-tab]', el).forEach(b => { const on = b.dataset.tab === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    $$('.p-panel', el).forEach(x => { x.hidden = x.id !== 'pp-' + k; });
  };
  show(profTab.tab);
  $$('[data-tab]', el).forEach(b => b.onclick = () => show(b.dataset.tab));
  $$('[data-go]', el).forEach(b => b.onclick = () => show(b.dataset.go));
  $('.p-tabs', el).onkeydown = e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!step) return;
    const keys = tabs.map(x => x[0]), dir = document.documentElement.dir === 'rtl' ? -step : step;
    e.preventDefault(); show(keys[(keys.indexOf(profTab.tab) + dir + keys.length) % keys.length], true);
  };
  if (!own) return;
  $('#editBtn', el).onclick = () => editProfile();
  $('#camBtn', el).onclick = () => uploadAvatar();
  if ($('#addBio', el)) $('#addBio', el).onclick = () => editProfile('bio');
  $('#ptsHist', el).addEventListener('toggle', async e => {
    if (!e.target.open || e.target.dataset.loaded) return;
    e.target.dataset.loaded = 1;
    const rows = await api('/my/points');
    $('.ph-body', el).innerHTML = String(rows.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('date')}</th><th>${t('reason')}</th><th>${t('pts_long')}</th></tr></thead><tbody>
      ${rows.map(r => html`<tr class="${r.status === 'revoked' ? 'revoked' : ''}"><td>${fmtDate(r.created_at)}</td><td>${r.reason}${r.status === 'revoked' ? html` <span class="pill">${t('revoked')}</span>` : ''}</td>
      <td class="num ${r.amount < 0 ? 'neg' : 'pos'}">${r.amount > 0 ? '+' : ''}${num(r.amount)}</td></tr>`)}</tbody></table></div>` : empty(t('prof.no_points')));
  });
}

function uploadAvatar() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
  input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    if (f.size > 3 * 1024 * 1024) return toast(t('err.too_large'), 'err');
    const blob = await shrink(f);
    const r = await act(null, () => api('/me/avatar', { method: 'POST', raw: blob }), t('prof.photo_saved'));
    if (r) { state.me.avatar = r.avatar; window.dispatchEvent(new Event('hashchange')); }
  };
  input.click();
}
// Resize big photos in the browser before upload (square crop, 512px, JPEG).
async function shrink(file) {
  try {
    const img = await createImageBitmap(file);
    const s = Math.min(img.width, img.height), size = Math.min(512, s);
    const c = document.createElement('canvas'); c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    return await new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.88));
  } catch { return file; }
}

function editProfile(focus) {
  const me = state.me;
  const m = modal(html`<h2>${t('prof.edit')}</h2><form class="stack" novalidate>
    <label>${t('f.name')}<input name="name" value="${me.name}" maxlength="80" required></label>
    <label>${t('f.bio')}<textarea name="bio" maxlength="300" rows="3">${me.bio || ''}</textarea></label>
    <fieldset><legend>${t('prof.theme')}</legend><div class="swatches">${THEMES.map(c => html`<label class="sw t-${c}"><input type="radio" name="theme" value="${c}" ${me.theme === c ? 'checked' : ''}><span></span><i class="sr">${c}</i></label>`)}</div></fieldset>
    <fieldset><legend>${t('prof.cover')}</legend><div class="covers">${COVERS.map(c => html`<label class="cv cv-${c}"><input type="radio" name="cover" value="${c}" ${me.cover === c ? 'checked' : ''}><span></span><i class="sr">${c}</i></label>`)}</div></fieldset>
    <fieldset><legend>${t('prof.visibility')}</legend>
      <label class="radio"><input type="radio" name="visibility" value="members" ${me.visibility === 'members' ? 'checked' : ''}>${t('prof.vis_members')}</label>
      <label class="radio"><input type="radio" name="visibility" value="limited" ${me.visibility === 'limited' ? 'checked' : ''}>${t('prof.vis_limited')}</label></fieldset>
    <div class="row"><button type="button" class="btn ghost" id="pwBtn">${icon('lock')}${t('prof.change_pw')}</button>${me.avatar ? html`<button type="button" class="btn ghost" id="rmPhoto">${t('prof.remove_photo')}</button>` : ''}</div>
    <p class="form-err" role="alert"></p>
    <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`);
  const form = $('form', m.el);
  if (focus) form.elements[focus].focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const r = await act($('button.primary', form), () => api('/me', { method: 'PATCH', body: formData(form) }), t('saved'));
    if (r) { Object.assign(state.me, r); m.close(); window.dispatchEvent(new Event('hashchange')); }
  };
  $('#pwBtn', m.el).onclick = () => { m.close(); changePassword(); };
  const rm = $('#rmPhoto', m.el);
  if (rm) rm.onclick = async () => { if (await act(rm, () => api('/me/avatar', { method: 'DELETE' }))) { state.me.avatar = null; m.close(); window.dispatchEvent(new Event('hashchange')); } };
}
function changePassword() {
  const m = modal(html`<h2>${t('prof.change_pw')}</h2><form class="stack">
    <label>${t('f.current_pw')}<input type="password" name="current" required autocomplete="current-password" dir="ltr"></label>
    <label>${t('f.new_pw')}<input type="password" name="password" required minlength="8" autocomplete="new-password" dir="ltr"></label>
    <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`);
  const form = $('form', m.el);
  form.onsubmit = async e => { e.preventDefault(); if (await act($('button', form), () => api('/me/password', { method: 'POST', body: formData(form) }), t('saved'))) m.close(); };
}

// ======================= Members =======================
export async function membersPage(el) {
  mount(el, loading());
  const list = await api('/members');
  mount(el, html`<header class="page-h"><h1>${icon('users')}${t('nav.members')}</h1><input class="search" type="search" placeholder="${t('search')}" aria-label="${t('search')}"></header>
    <div class="member-grid">${list.map(memberTile)}</div>`);
  $('.search', el).oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('.mtile', el).forEach(c => c.hidden = q && !c.dataset.name.includes(q));
  };
}
const memberTile = u => html`<a class="mtile card t-${u.theme}" href="#/u/${u.id}" data-name="${u.name.toLowerCase()}">
  ${avatar(u, 72, 'ring')}<b>${u.name}</b>${levelPill(u.level)}<span class="muted">${num(u.points)} ${t('pts')}</span>
  ${u.badges && u.badges.length ? html`<span class="mini-badges">${u.badges.map(b => badge(b, { size: 26 }))}</span>` : ''}</a>`;

// ======================= Club mountain =======================
export async function mountainPage(el) {
  mount(el, loading());
  const [list, cat] = await Promise.all([api('/members'), api('/catalog')]);
  const lvls = cat.levels;
  const climbers = list.map(u => {
    const i = u.level.index, cur = lvls[i], nxt = lvls[i + 1];
    return { id: u.id, name: u.name, avatar: u.avatar, theme: u.theme, points: u.points, index: i,
      progress: nxt ? (u.points - cur.min_points) / (nxt.min_points - cur.min_points) : 1, me: u.id === state.me.id };
  });
  mount(el, html`<header class="page-h"><h1>${icon('mountain')}${t('nav.mountain')}</h1><p class="muted">${t('mtn.club_sub')}</p></header>
  <section class="card mtn-card big"><div id="clubMtn"></div></section>
  <section class="card"><h2>${t('mtn.levels')}</h2><div class="lv-table">${lvls.map((l, i) => {
    const here = list.filter(u => u.level.index === i);
    return html`<div class="lv-row ${i === state.me.level.index ? 'me' : ''}"><span class="lv-n">${i + 1}</span><div><b>${tx(l)}</b><small class="muted">${num(l.min_points)}+ ${t('pts')}</small></div>
      <div class="stack-av">${here.slice(0, 8).map(u => html`<a href="#/u/${u.id}" title="${u.name}">${avatar(u, 30)}</a>`)}${here.length > 8 ? html`<span class="more-n">+${num(here.length - 8)}</span>` : ''}</div>
      <span class="muted">${num(here.length)}</span></div>`;
  })}</div>
  <h3 class="sub">${t('mtn.how_points')}</h3>
  <div class="rule-chips">${cat.rules.map(r => html`<span class="chip"><b>+${num(r.points)}</b>${tx(r, 'label')}</span>`)}</div></section>`);
  renderMountain($('#clubMtn', el), { levels: lvls, index: state.me.level.index, progress: state.me.progress, climbers });
}

// ======================= Awards =======================
export async function awardsPage(el) {
  mount(el, loading());
  const list = await api('/awards');
  const earned = list.filter(a => a.earned).length;
  const how = a => a.auto_type ? t('awards.auto_' + a.auto_type, { n: num(a.auto_n) }) : t('awards.manual');
  mount(el, html`<header class="page-h"><h1>${icon('award')}${t('nav.awards')}</h1><p class="muted">${t('awards.count', { n: num(earned), total: num(list.length) })}</p></header>
    <div class="seg" role="tablist"><button class="on" data-f="all">${t('all')}</button><button data-f="earned">${t('awards.earned')}</button><button data-f="locked">${t('awards.locked')}</button></div>
    <div class="award-grid">${list.map(a => html`<article class="award card ${a.earned ? 'earned' : 'locked'}" data-e="${a.earned ? 1 : 0}">
      ${badge(a, { locked: !a.earned, size: 96 })}<h3>${tx(a)}</h3><p class="muted">${L(a.desc_en, a.desc_ar)}</p>
      <p class="small">${a.earned ? html`${icon('check')} ${t('awards.earned_on')} ${fmtDate(a.last)}${a.times > 1 ? html` · ×${num(a.times)}` : ''}` : how(a)}</p>
      <p class="small muted">${t('awards.holders', { n: num(a.holders) })}</p></article>`)}</div>`);
  $$('.seg button', el).forEach(b => b.onclick = () => {
    $$('.seg button', el).forEach(x => x.classList.toggle('on', x === b));
    $$('.award', el).forEach(c => c.hidden = b.dataset.f === 'earned' ? c.dataset.e !== '1' : b.dataset.f === 'locked' ? c.dataset.e === '1' : false);
  });
}

// ======================= Leaderboard =======================
export async function leaderboardPage(el, period = 'all') {
  mount(el, loading());
  const d = await api('/leaderboard?period=' + period);
  const r = d.ranking, podium = r.filter(u => u.period_points > 0).slice(0, 3);
  const spot = (k, ic, label) => d.spotlight[k] ? html`<a class="spot card" href="#/u/${d.spotlight[k].id}">${icon(ic)}<small>${label}</small>${avatar(d.spotlight[k], 48)}<b>${d.spotlight[k].name}</b><span class="muted">${num(d.spotlight[k].count)}</span></a>`
    : html`<div class="spot card dim">${icon(ic)}<small>${label}</small><span class="muted">—</span></div>`;
  mount(el, html`<header class="page-h"><h1>${icon('trophy')}${t('nav.leaderboard')}</h1></header>
  <div class="seg">${['all', 'month', 'year'].map(p => html`<a class="${p === period ? 'on' : ''}" href="#/leaderboard/${p}">${t('lb.' + p)}</a>`)}</div>
  <section class="podium-wrap">${r.length && r[0].period_points > 0 ? html`<div class="podium">${[1, 0, 2].map(i => podium[i] ? html`<a class="pod p${i + 1}" href="#/u/${podium[i].id}">
      ${i === 0 ? html`<span class="crown">${icon('crown')}</span>` : ''}${avatar(podium[i], i === 0 ? 96 : 72, 'ring')}<b>${podium[i].name}</b><span>${num(podium[i].period_points)} ${t('pts')}</span>
      <div class="step"><i>${i + 1}</i></div></a>` : html`<div class="pod p${i + 1} emptyp"><div class="step"><i>${i + 1}</i></div></div>`)}</div>` : empty(t('lb.empty'))}</section>
  <div class="spots">${spot('most_active', 'activity', t('lb.most_active'))}${spot('top_debater', 'mic', t('lb.top_debater'))}${spot('top_judge', 'gavel', t('lb.top_judge'))}${spot('top_recruiter', 'gift', t('lb.top_recruiter'))}</div>
  <div class="grid2 wide-first">
    <section class="card"><h2>${t('lb.ranking')}</h2><ol class="rank-list">${r.map((u, i) => html`<li class="${u.id === state.me.id ? 'me' : ''}">
      <span class="rank r${i + 1}">${num(i + 1)}</span><a href="#/u/${u.id}" class="ulink">${avatar(u, 40)}<span><b>${u.name}</b><small>${tx(u.level)}</small></span></a>
      <span class="mini-badges">${(u.badges || []).map(b => badge(b, { size: 24 }))}</span><b class="num">${num(u.period_points)}</b></li>`)}</ol></section>
    <section class="card"><h2>${icon('sparkle')}${t('lb.recent')}</h2>${d.recent_awards.length ? html`<ul class="recent">${d.recent_awards.map(a => html`<li>${badge(a, { size: 40 })}<div><a href="#/u/${a.user_id}">${a.name}</a><p class="muted">${tx(a)} · ${ago(a.awarded_at)}</p></div></li>`)}</ul>` : empty(t('lb.no_recent'))}</section>
  </div>`);
}

// ======================= Invite =======================
export async function invitePage(el) {
  mount(el, loading());
  const d = await api('/my/referrals');
  const link = `${location.origin}/#/register?ref=${d.code}`;
  const st = s => html`<span class="pill st-${s}">${t('st.' + s)}</span>`;
  mount(el, html`<header class="page-h"><h1>${icon('gift')}${t('nav.invite')}</h1><p class="muted">${t('inv.sub')}</p></header>
  <div class="grid2">
    <section class="card invite-card">
      <h2>${t('inv.your_code')}</h2>
      <p class="code-big" dir="ltr">${d.code}</p>
      <div class="copyline"><input readonly value="${link}" dir="ltr" aria-label="${t('inv.link')}"><button class="btn primary" id="copyLink">${icon('copy')}${t('copy')}</button>
        ${navigator.share ? html`<button class="btn ghost" id="shareLink">${icon('share')}${t('share')}</button>` : ''}</div>
      <div class="pts-pair"><div><b>${num(d.approved_points)}</b><span>${t('inv.approved')}</span></div><div><b>${num(d.pending_points)}</b><span>${t('inv.pending')}</span></div></div>
      <ul class="rules-list"><li>${raw(t('inv.rule_invite', { n: '<b>+' + num(d.rules.invite_twice) + '</b>' }))}</li><li>${raw(t('inv.rule_recruit', { n: '<b>+' + num(d.rules.recruit) + '</b>' }))}</li><li>${t('inv.rule_no_clicks')}</li></ul>
    </section>
    <section class="card">
      <h2>${t('inv.record')}</h2>
      <form class="stack" id="invForm" novalidate>
        <label>${t('inv.person')}<input name="name" required maxlength="80"></label>
        <label>${t('inv.contact')}<input name="contact" required maxlength="120" dir="ltr" placeholder="name@email.com / +965…"></label>
        <label>${t('inv.date')}<input name="date" type="date" max="${new Date().toISOString().slice(0, 10)}" dir="ltr"></label>
        <button class="btn primary">${t('inv.save')}</button>
      </form>
    </section>
  </div>
  <section class="card"><h2>${t('inv.invitations')}</h2>${d.invitations.length ? html`<table class="tbl"><thead><tr><th>${t('inv.person')}</th><th>${t('inv.date')}</th><th>${t('status')}</th></tr></thead>
    <tbody>${d.invitations.map(i => html`<tr><td>${i.invitee_name}<br><small class="muted" dir="ltr">${i.contact}</small></td><td>${fmtDate(i.invited_on)}</td><td>${st(i.status)}</td></tr>`)}</tbody></table>` : empty(t('inv.none'))}</section>
  <section class="card"><h2>${t('inv.recruits')}</h2>${d.recruits.length ? html`<ul class="people">${d.recruits.map(r => html`<li>${userLink(r)}<span class="muted">${fmtDate(r.joined_at)}</span>${st(r.recruit_status)}</li>`)}</ul>` : empty(t('inv.no_recruits'))}</section>`);
  $('#copyLink', el).onclick = () => navigator.clipboard.writeText(link).then(() => toast(t('copied')));
  const sh = $('#shareLink', el);
  if (sh) sh.onclick = () => navigator.share({ title: L(state.setup.club.en, state.setup.club.ar), text: t('inv.share_text'), url: link }).catch(() => {});
  const f = $('#invForm', el);
  f.onsubmit = async e => {
    e.preventDefault();
    if (await act($('button', f), () => api('/my/invitations', { method: 'POST', body: formData(f) }), t('inv.saved'))) invitePage(el);
  };
}

// ======================= History =======================
export async function historyPage(el, id) {
  mount(el, loading());
  if (!id) {
    const list = await api('/meetings?scope=past');
    return mount(el, html`<header class="page-h"><h1>${icon('history')}${t('nav.history')}</h1></header>
      ${list.length ? html`<div class="stack">${list.map(m => html`<a class="card hist-row" href="#/history/${m.id}"><span class="datebox small"><b>${fmtDate(m.date, { day: 'numeric' })}</b><span>${fmtDate(m.date, { month: 'short', year: 'numeric' })}</span></span>
        <div><h3>${tx(m, 'title')}</h3><p class="muted">${m.topic || t('meet.topic_tba')}</p></div>${icon('chevron', 'flip')}</a>`)}</div>` : empty(t('hist.none'))}`);
  }
  const [m, polls] = await Promise.all([api('/meetings/' + id), api(`/meetings/${id}/polls`)]);
  const team = g => m.roles.filter(r => r.grp === g);
  const member = r => r.member ? userLink(r.member) : r.fixed_name ? html`<span>${r.fixed_name}</span>` : html`<span class="muted">—</span>`;
  const published = polls.filter(p => p.results && p.status === 'published');
  mount(el, html`<a class="back" href="#/history">${icon('chevron', 'flip')}${t('nav.history')}</a>
  <header class="page-h"><h1>${tx(m, 'title')}</h1><p class="muted">${fmtDay(m.date)}${m.venue ? ' · ' + m.venue : ''}</p></header>
  <section class="card"><h2>${t('meet.topic')}</h2><p class="lead">${m.topic || t('meet.topic_tba')}</p>${m.results ? html`<h3>${t('hist.results')}</h3><p class="pre">${m.results}</p>` : ''}
    <p class="muted">${t('hist.points_awarded', { n: num(m.points_awarded) })}</p></section>
  <div class="teams">
    <section class="card team prop"><h2>${t('grp.proposition')}</h2><ul>${team('proposition').map(r => html`<li><small>${tx(r)}</small>${member(r)}</li>`)}</ul></section>
    <section class="card team opp"><h2>${t('grp.opposition')}</h2><ul>${team('opposition').map(r => html`<li><small>${tx(r)}</small>${member(r)}</li>`)}</ul></section>
  </div>
  <section class="card"><h2>${t('hist.roles')}</h2><ul class="people">${m.roles.filter(r => !['proposition', 'opposition'].includes(r.grp)).map(r => html`<li><span>${tx(r)}</span>${member(r)}</li>`)}</ul></section>
  ${published.length ? html`<section class="card"><h2>${icon('vote')}${t('vote.results')}</h2><div class="poll-results">${published.map(pollResultBlock)}</div></section>` : ''}
  ${m.awards.length ? html`<section class="card"><h2>${icon('award')}${t('hist.recognitions')}</h2><ul class="recent">${m.awards.map(a => html`<li>${badge(a, { size: 44 })}<div><a href="#/u/${a.user_id}">${a.name}</a><p class="muted">${tx(a)}</p></div></li>`)}</ul></section>` : ''}
  ${m.photos.length ? html`<section class="card"><h2>${icon('image')}${t('hist.photos')}</h2><div class="photos">${m.photos.map(p => html`<figure><img src="${p.file}" alt="${p.caption}" loading="lazy">${p.caption ? html`<figcaption>${p.caption}</figcaption>` : ''}</figure>`)}</div></section>` : ''}
  <div id="files"></div>`);
  filesPanel($('#files', el), { meetingId: m.id }, { hideEmpty: true });
}
export function pollResultBlock(p) {
  const r = p.results, max = Math.max(1, ...r.options.map(o => o.votes));
  return html`<div class="pr"><h3>${tx(p, 'title')}</h3>${r.options.map(o => html`<div class="pr-row ${r.winners.includes(o.id) ? 'win' : ''}">
    <span class="pr-l">${r.winners.includes(o.id) ? icon('trophy') : ''}${o.label}</span><span class="bar"><i style="width:${Math.round(o.votes / max * 100)}%"></i></span><b>${num(o.votes)}</b></div>`)}
    <small class="muted">${t('vote.total', { n: num(r.total) })}</small></div>`;
}

// ======================= Notifications =======================
export async function notificationsPage(el) {
  mount(el, loading());
  const list = await api('/notifications');
  mount(el, html`<header class="page-h"><h1>${icon('bell')}${t('nav.notifications')}</h1></header>
    <section class="card">${list.length ? html`<ul class="notes">${list.map(n => html`<li class="${n.read ? '' : 'unread'}"><span class="n-ic k-${n.kind}">${icon({ points: 'star', level: 'mountain', award: 'award', booking: 'ticket', reminder: 'bell', referral: 'gift', announcement: 'megaphone', admin: 'shield' }[n.kind] || 'bell')}</span>
      <div>${n.link ? html`<a href="${n.link}">${L(n.text_en, n.text_ar)}</a>` : html`<span>${L(n.text_en, n.text_ar)}</span>`}<time>${ago(n.created_at)}</time></div></li>`)}</ul>` : empty(t('notes.none'))}</section>`);
  if (list.some(n => !n.read)) { await api('/notifications/read', { method: 'POST' }); state.me.unread = 0; document.dispatchEvent(new Event('unread')); }
}
