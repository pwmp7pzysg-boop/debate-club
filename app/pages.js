// Member pages.
import { locale, api, state, t, L, tx, html, raw, esc, icon, avatar, badge, levelPill, userLink, num, fmtDate, fmtDay, ago,
  toast, modal, confirmBox, act, loading, empty, errorBox, formData, errorText, applyLocale, can } from './core.js';
import { renderMountain } from './mountain.js';
import { filesPanel } from './files.js';
import { certCards, wireCerts } from './cert.js';
import { sessionWidget, intent, dateBox, roleTool, toolCard, teamPill, poster, artCards } from './session.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const mount = (el, content) => { el.innerHTML = String(content); return el; };

// ======================= Auth =======================
export async function authPage(el, mode) {
  const s = state.setup;
  if (s.needsSetup && mode !== 'login') mode = 'setup';
  const joinOpen = s.needsSetup || s.registrationOpen;
  const ref = new URLSearchParams(location.hash.split('?')[1] || '').get('ref') || '';
  const title = mode === 'setup' ? t('auth.setup_title') : mode === 'register' ? t('auth.join_title') : t('auth.login_title');
  mount(el, html`<div class="auth">
    ${poster('', 'small')}
    <form class="card auth-card" novalidate>
      ${joinOpen ? html`<nav class="tabs" aria-label="${t('auth.login_title')}">
        <a href="#/login" class="${mode === 'login' ? 'on' : ''}" ${mode === 'login' ? raw('aria-current="page"') : ''}>${t('auth.login_title')}</a>
        <a href="#/register" class="${mode !== 'login' ? 'on' : ''}" ${mode !== 'login' ? raw('aria-current="page"') : ''}>${t('auth.join')}</a></nav>` : ''}
      <h2>${title}</h2>
      ${mode === 'setup' ? html`<p class="muted">${t('auth.setup_hint')}</p>` : intent.get() ? html`<p class="note ok">${t('s.finish', { role: tx(intent.get()) })}</p>` : ''}
      ${mode === 'login' && s.needsSetup ? html`<p class="muted">${t('auth.none_yet')} <a href="#/register">${t('auth.create_owner')}</a></p>` : ''}
      ${mode !== 'login' ? html`<label>${t('f.name')}<input name="name" required maxlength="80" autocomplete="name"></label>` : ''}
      <label>${t('f.email')}<input name="email" type="email" required autocomplete="email" dir="ltr"></label>
      <label>${t('f.password')}<input name="password" type="password" required minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" dir="ltr">
        ${mode !== 'login' ? html`<small class="muted">${t('auth.pw_hint')}</small>` : ''}</label>
      ${mode === 'register' ? html`<label>${t('f.referral')}<input name="referralCode" value="${ref}" maxlength="20" dir="ltr" placeholder="SH-XXXXXX"></label>` : ''}
      ${mode === 'setup' && s.needsCode ? html`<label>${t('f.setup_code')}<input name="setupCode" required maxlength="200" autocomplete="off" dir="ltr"><small class="muted">${t('auth.code_hint')}</small></label>` : ''}
      <p class="form-err" role="alert"></p>
      <button class="btn primary block">${mode === 'login' ? t('auth.sign_in') : mode === 'setup' ? t('auth.create_owner') : t('auth.join')}</button>
      ${mode === 'login' && !s.needsSetup ? html`<p class="center small muted">${t('auth.forgot')}</p>` : ''}
    </form>
    <p class="center small">${s.needsSetup ? '' : html`<a href="#/">${t('nav.sessions')}</a> · `}<a href="/arena/">${t('nav.arena')}</a> · <a href="#/timer">${t('nav.timer')}</a> · <a href="/session.html">${t('nav.guide')}</a></p>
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
  const first = state.me.name.trim().split(/\s+/)[0];
  mount(el, html`${poster(html`<p class="poster-hi">${t('home.hello', { name: first })}</p>`, 'small')}<div class="home-g">
    <div id="board"></div>
    <div id="news"></div></div>
    <h2 class="ruled">${t('nav.quick')}</h2>${artCards([['/session.html', 'talk', t('nav.guide'), t('tools.guide_d'), t('go.guide')], ['#/timer', 'mic', t('nav.timer'), t('tools.timer_d'), t('go.timer')], ['#/profile', 'trophy', t('home.my_bookings'), t('home.mine_d'), t('go.profile')]])}`);
  const board = sessionWidget($('#board', el), { mode: 'home' });
  // Announcements of the last month, two at most; the rest are under Activity.
  api('/feed?kind=announcement').then(list => {
    const fresh = list.filter(a => Date.now() - new Date(a.created_at) < 30 * 86400e3).slice(0, 2), box = $('#news', el);
    if (box && fresh.length) box.innerHTML = String(html`<section class="card"><h2>${t('home.news')}</h2><ul class="ann">${fresh.map(a => html`<li><b>${a.data.title}</b>${a.data.body ? html`<p>${a.data.body}</p>` : ''}<time>${ago(a.created_at)}</time></li>`)}</ul></section>`);
  }).catch(() => {});
  return board;
}

// ======================= Sessions =======================
export async function sessionsPage(el, tab) {
  const past = tab === 'past';
  mount(el, html`<div class="narrow"><header class="page-h"><h1>${t('nav.sessions')}</h1></header>
    <nav class="tabs" aria-label="${t('nav.sessions')}"><a href="#/sessions" class="${past ? '' : 'on'}" ${past ? '' : raw('aria-current="page"')}>${t('s.coming')}</a><a href="#/sessions/past" class="${past ? 'on' : ''}" ${past ? raw('aria-current="page"') : ''}>${t('s.past')}</a></nav><div id="board">${loading()}</div></div>`);
  if (!past) return sessionWidget($('#board', el));
  const list = await api('/meetings?scope=past');
  $('#board', el).innerHTML = String(list.length ? html`<div class="stack">${list.map(m => html`<a class="card hist-row" href="#/history/${m.id}">${dateBox(m)}<div><h3>${tx(m, 'title')}</h3><p class="muted">${fmtDate(m.date)}${m.topic ? ' · ' + m.topic : ''}</p>${m.my ? html`<p class="small">${t('s.your_role')}: ${tx(m.my)}</p>` : ''}</div>${icon('chevron', 'fwd')}</a>`)}</div>` : html`<section class="card">${empty(t('hist.none'))}</section>`);
}

// ======================= Debate tools =======================
export async function toolsPage(el) {
  mount(el, loading());
  const [coming, held] = await Promise.all([api('/meetings?scope=upcoming'), api('/meetings?scope=past')]);
  const mine = coming.find(m => m.my), yours = mine && roleTool(mine), next = coming[0] || held[0];
  const card = (href, ic, title, sub) => yours && yours[0] === href ? '' : toolCard([href, ic, title, sub]);
  mount(el, html`<header class="page-h"><h1>${t('nav.tools')}</h1></header>
    ${yours ? toolCard(yours, html`${t('tools.your_role', { role: tx(mine.my) })} · ${fmtDate(mine.date, { weekday: 'long', day: 'numeric', month: 'long' })}`) : ''}
    ${can('voting') || [...coming, ...held].some(m => m.can_count_votes) ? toolCard(['#/voting', 'calendar', t('vb.title'), t('vb.card')], t('vb.lead')) : ''}
    <div class="tools">
      ${card('#/timer', 'timer', t('nav.timer'), t('tools.timer_d'))}
      ${card(next ? '#/vote/' + next.id : '#/sessions', 'vote', t('vote.title'), next ? t('tools.vote_d') : t('tools.vote_none'))}
      ${card('/arena/#/join', 'gavel', t('tools.judging'), t('tools.judging_d'))}
      ${card('/arena/#/new?format=quick', 'zap', t('tools.quick'), t('tools.quick_d'))}
      ${card('/arena/', 'scale', t('nav.arena'), t('tools.arena_d'))}
      ${card('/session.html', 'book', t('nav.guide'), t('tools.guide_d'))}
    </div>`);
}

// ======================= Community =======================
export async function communityPage(el, tab = 'members', period) {
  if (!['members', 'activity', 'leaderboard'].includes(tab)) tab = 'members';
  mount(el, html`<header class="page-h"><h1>${t('nav.community')}</h1><a class="btn ghost sm" href="#/invite">${icon('gift')}${t('nav.invite')}</a></header>
    <nav class="tabs" aria-label="${t('nav.community')}">${['members', 'activity', 'leaderboard'].map(k => html`<a href="#/community/${k}" class="${k === tab ? 'on' : ''}" ${k === tab ? raw('aria-current="page"') : ''}>${t('com.' + k)}</a>`)}</nav><div id="com">${loading()}</div>`);
  const box = $('#com', el);
  return tab === 'members' ? membersPage(box) : tab === 'activity' ? activityPage(box) : leaderboardPage(box, period || 'all');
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
  const draw = () => mount(el, html`<section class="card narrow">${items.length ? feedList(items) : empty(t('feed.empty'))}
    ${items.length >= 30 ? html`<button class="btn ghost block" id="moreFeed">${t('load_more')}</button>` : ''}</section>`);
  draw();
  el.addEventListener('click', async e => {
    if (e.target.id !== 'moreFeed') return;
    const more = await api('/feed?before=' + items[items.length - 1].id);
    items = items.concat(more); draw();
  });
}

// ======================= Profile =======================
const THEMES = ['brand', 'navy', 'accent', 'gold', 'rose', 'forest'];

let profTab = { id: 0, tab: 'awards' }; // the open tab survives a refresh of the same profile, e.g. after editing it
export async function profilePage(el, id, tab) {
  const own = !id || Number(id) === state.me.id;
  id = own ? state.me.id : Number(id);
  mount(el, loading());
  const [p, awards] = await Promise.all([api('/members/' + id), api('/awards?user=' + id)]);
  const earned = awards.filter(a => a.earned), locked = awards.filter(a => !a.earned), M = p.mountain;
  const files = own || can('members');
  const tabs = [...(p.limited ? [] : [['awards', 'prof.awards'], ['certs', 'cert.title'], ['record', 'prof.record'], ['roles', 'prof.past_roles']]), ...(files ? [['files', 'prof.docs']] : [])];
  if (tabs.some(x => x[0] === tab)) profTab = { id, tab };
  if (tabs.length && (profTab.id !== id || !tabs.some(x => x[0] === profTab.tab))) profTab = { id, tab: tabs[0][0] };
  const next = M.levels[M.index + 1], onlyYou = html`<span class="private">${icon('lock')}${t('prof.private')}</span>`;
  const panel = (k, body) => html`<div class="p-panel" role="tabpanel" id="pp-${k}" aria-labelledby="pt-${k}" hidden>${body}</div>`;
  const byRole = p.limited ? [] : [...p.history.reduce((m, h) => { const k = tx(h), r = m.get(k) || { name: k, n: 0, last: h.date }; r.n++; if (h.date > r.last) r.last = h.date; return m.set(k, r); }, new Map()).values()].sort((a, b) => b.n - a.n);
  mount(el, html`<div class="narrow">${own ? '' : html`<a class="back" href="#/community">${icon('chevron', 'flip')}${t('nav.community')}</a>`}
  <section class="card">
    <div class="phead"><div class="p-avatar">${avatar(p, 84)}${own ? html`<button class="icon-btn cam" id="camBtn" aria-label="${t('prof.photo')}">${icon('camera')}</button>` : ''}</div>
      <div><h1>${p.name}</h1><p class="p-meta">${p.limited ? '' : html`<span class="pill st-active">${t('prof.member')}</span>`}${p.position && p.position !== 'member' ? html`<span class="pill st-fixed">${t('role.' + p.position)}</span>` : ''}${p.joined_at ? html`<span>${t('prof.joined')} ${fmtDate(p.joined_at, { month: 'long', year: 'numeric' })}</span>` : ''}</p></div>
      ${own ? html`<button class="btn ghost sm" id="editBtn">${icon('edit')}${t('prof.edit')}</button>` : ''}</div>
    ${p.bio ? html`<p class="bio" dir="auto">${p.bio}</p>` : own ? html`<button class="p-addbio" id="addBio">${icon('plus')}${t('prof.no_bio')}</button>` : ''}
    ${p.limited ? '' : html`<dl class="pstats"><div><dt>${t('prof.sessions')}</dt><dd>${num(p.counts.meetings)}</dd></div><div><dt>${t('prof.debates')}</dt><dd>${num(p.counts.speaker)}</dd></div><div><dt>${t('prof.achievements')}</dt><dd>${num(p.awards.length)}</dd></div></dl>`}
  </section>
  ${p.limited ? html`<p class="note">${icon('lock')}<span>${t('prof.limited')}</span></p>` : ''}
  <div class="p-cols"><div>${own ? html`<div id="nextup"></div>` : ''}
  <section class="card journey"><div class="h-row"><h2>${t('nav.mountain')}</h2><span class="muted">${num(p.points)} ${t('pts')}</span></div>
    <p><b>${tx(p.level)}</b> <span class="muted">— ${next ? t('home.to_next', { n: num(M.to_next), level: tx(next) }) : t('home.top')}</span></p>
    <div class="progress" role="img" aria-label="${Math.round(M.progress * 100)}%" style="--p:${next ? Math.round(M.progress * 100) : 100}%"><span></span></div>
    <ol class="jsteps">${M.levels.map((l, i) => html`<li class="${l.reached ? 'done' : ''} ${i === M.index ? 'cur' : ''}"><span>${tx(l)}</span></li>`)}</ol>
    <details id="mtnBox"><summary>${t('mtn.show')}</summary><div id="profMtn"></div><p><a class="linkish" href="#/mountain">${t('mtn.club')}</a></p></details></section></div>
  ${tabs.length ? html`<section class="card"><div class="tabs p-tabs" role="tablist" aria-label="${p.name}">${tabs.map(([k, l]) => html`<button role="tab" id="pt-${k}" aria-controls="pp-${k}" data-tab="${k}">${t(l)}</button>`)}</div>
  ${p.limited ? '' : html`${panel('awards', html`
    ${earned.length ? html`<div class="p-grid">${earned.map(a => html`<figure>${badge(a, { size: 60 })}<figcaption>${tx(a)}${a.times > 1 ? html` <small>×${num(a.times)}</small>` : ''}</figcaption></figure>`)}</div>` : empty(own ? t('prof.no_awards_own') : t('prof.no_awards'))}
    ${own && locked.length ? html`<details><summary class="linkish">${t('awards.locked')} (${num(locked.length)})</summary><div class="p-grid ph-body">${locked.map(a => html`<figure>${badge(a, { locked: true, size: 48 })}<figcaption>${tx(a)}<small>${tx(a, 'desc')}</small></figcaption></figure>`)}</div></details>` : ''}
    ${own ? html`<p><a class="linkish" href="#/awards">${t('awards.see_all')}</a></p>` : ''}`)}
  ${panel('certs', html`${p.certificates.length ? certCards(p.certificates) : empty(t(own ? 'cert.none_own' : 'cert.none'))}
    ${can('awards') ? html`<p><a class="btn ghost" href="#/admin/certificates/${id}">${icon('plus')}${t('cert.issue')}</a></p>` : ''}`)}
  ${panel('record', html`${p.history.length ? html`<ul class="timeline">${p.history.map(h => html`<li><div><b>${L(h.title_en, h.title_ar)}</b><p class="muted">${tx(h)} · ${fmtDate(h.date)}</p></div><a class="btn ghost sm" href="#/history/${h.meeting_id}">${t('meet.details')}</a></li>`)}</ul>` : empty(own ? t('prof.no_history_own') : t('prof.no_history'), own ? html`<a class="btn primary" href="#/sessions">${t('home.book')}</a>` : '')}
    ${own ? html`<details id="ptsHist"><summary class="linkish">${t('prof.points_history')} &nbsp; ${onlyYou}</summary><div class="ph-body">${loading()}</div></details>` : ''}`)}
  ${panel('roles', byRole.length ? html`<ul class="timeline">${byRole.map(r => html`<li><div><b>${r.name}</b><p class="muted">${t('prof.last_time')} ${fmtDate(r.last)}</p></div><span class="pill">${t('prof.times', { n: num(r.n) })}</span></li>`)}</ul>` : empty(t('prof.no_history')))}`}
  ${files ? panel('files', html`<p>${own ? onlyYou : ''}</p><div id="files"></div>`) : ''}</section>` : ''}</div></div>`);
  $('#mtnBox', el).addEventListener('toggle', e => { if (e.target.open && !$('svg', $('#profMtn', el))) renderMountain($('#profMtn', el), { levels: M.levels, index: M.index, progress: M.progress,
    climbers: [{ id: p.id, name: p.name, avatar: p.avatar, theme: p.theme, points: p.points, index: M.index, progress: M.progress, me: true }] }); });
  if (!p.limited) wireCerts(el, p.certificates, { save: own || can('awards') });
  if (files) filesPanel($('#files', el), { memberId: id }, { title: t('files.mine') });

  const show = (k, focus) => {
    profTab.tab = k;
    $$('[data-tab]', el).forEach(b => { const on = b.dataset.tab === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    $$('.p-panel', el).forEach(x => { x.hidden = x.id !== 'pp-' + k; });
  };
  if (tabs.length) {
    show(profTab.tab);
    $$('[data-tab]', el).forEach(b => b.onclick = () => show(b.dataset.tab));
    $('.p-tabs', el).onkeydown = e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!step) return;
      const keys = tabs.map(x => x[0]), dir = document.documentElement.dir === 'rtl' ? -step : step;
      e.preventDefault(); show(keys[(keys.indexOf(profTab.tab) + dir + keys.length) % keys.length], true);
    };
  }
  if (!own) return;
  const widget = sessionWidget($('#nextup', el), { mode: 'profile' });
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
  return widget;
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

export function editProfile(focus) {
  const me = state.me;
  const m = modal(html`<h2>${t('prof.edit')}</h2><form class="stack" novalidate>
    <label>${t('f.name')}<input name="name" value="${me.name}" maxlength="80" required></label>
    <label>${t('f.bio')}<textarea name="bio" maxlength="300" rows="3">${me.bio || ''}</textarea></label>
    <fieldset><legend>${t('prof.theme')}</legend><div class="swatches">${THEMES.map(c => html`<label class="sw t-${c}"><input type="radio" name="theme" value="${c}" ${me.theme === c ? 'checked' : ''}><span></span><i class="sr">${c}</i></label>`)}</div></fieldset>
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
  mount(el, html`<div class="com-bar"><input class="search" type="search" placeholder="${t('search')}" aria-label="${t('search')}"><a class="linkish" href="#/mountain">${t('mtn.club')}</a></div>
    <div class="people-grid">${list.map(memberTile)}</div><div class="none" hidden>${empty(t('com.no_match'))}</div>`);
  $('.search', el).oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('.person', el).forEach(c => { c.hidden = !!q && !c.dataset.name.includes(q); });
    $('.none', el).hidden = $$('.person', el).some(c => !c.hidden);
  };
}
const memberTile = u => html`<a class="person" href="#/u/${u.id}" data-name="${u.name.toLowerCase()}">${avatar(u, 44)}<span><b>${u.name}</b><small>${tx(u.level)}</small></span></a>`;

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
  mount(el, html`<a class="back" href="#/community">${icon('chevron', 'flip')}${t('nav.community')}</a><header class="page-h"><h1>${t('mtn.club')}</h1><p class="muted">${t('mtn.club_sub')}</p></header>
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
  mount(el, html`<a class="back" href="#/profile">${icon('chevron', 'flip')}${t('nav.profile')}</a><header class="page-h"><h1>${t('nav.awards')}</h1><p class="muted">${t('awards.count', { n: num(earned), total: num(list.length) })}</p></header>
    <div class="seg" role="tablist"><button class="on" data-f="all">${t('all')}</button><button data-f="earned">${t('awards.earned')}</button><button data-f="locked">${t('awards.locked')}</button></div>
    <div class="award-grid">${list.map(a => html`<article class="award card ${a.earned ? 'earned' : 'locked'}" data-e="${a.earned ? 1 : 0}">
      ${badge(a, { locked: !a.earned, size: 64 })}<h3>${tx(a)}</h3><p class="muted">${L(a.desc_en, a.desc_ar)}</p>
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
  const r = d.ranking, any = r.some(u => u.period_points > 0);
  const spot = (k, label) => d.spotlight[k] ? html`<a class="spot card" href="#/u/${d.spotlight[k].id}">${avatar(d.spotlight[k], 40)}<span><small>${label}</small><b>${d.spotlight[k].name}</b></span></a>` : '';
  mount(el, html`<div class="seg">${['all', 'month', 'year'].map(p => html`<a class="${p === period ? 'on' : ''}" href="#/community/leaderboard/${p}">${t('lb.' + p)}</a>`)}</div>
  ${any ? '' : html`<section class="card">${empty(t('lb.empty'))}</section>`}
  <div class="spots">${spot('most_active', t('lb.most_active'))}${spot('top_debater', t('lb.top_debater'))}${spot('top_judge', t('lb.top_judge'))}${spot('top_recruiter', t('lb.top_recruiter'))}</div>
  <div class="grid2 wide-first">
    <section class="card"><h2>${t('lb.ranking')}</h2><ol class="rank-list">${r.map((u, i) => html`<li class="${u.id === state.me.id ? 'me' : ''}">
      <span class="rank ${u.period_points > 0 ? 'r' + (i + 1) : ''}">${num(i + 1)}</span><a href="#/u/${u.id}" class="ulink">${avatar(u, 40)}<span><b>${u.name}</b><small>${tx(u.level)}</small></span></a><b class="num">${num(u.period_points)}</b></li>`)}</ol></section>
    <section class="card"><h2>${t('lb.recent')}</h2>${d.recent_awards.length ? html`<ul class="recent">${d.recent_awards.map(a => html`<li>${badge(a, { size: 40 })}<div><a href="#/u/${a.user_id}">${a.name}</a><p class="muted">${tx(a)} · ${ago(a.awarded_at)}</p></div></li>`)}</ul>` : empty(t('lb.no_recent'))}</section>
  </div>`);
}

// ======================= Invite =======================
export async function invitePage(el) {
  mount(el, loading());
  const d = await api('/my/referrals');
  const link = `${location.origin}/#/register?ref=${d.code}`;
  const st = s => html`<span class="pill st-${s}">${t('st.' + s)}</span>`;
  mount(el, html`<a class="back" href="#/community">${icon('chevron', 'flip')}${t('nav.community')}</a><header class="page-h"><h1>${t('nav.invite')}</h1><p class="muted">${t('inv.sub')}</p></header>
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
  const [m, polls] = await Promise.all([api('/meetings/' + id), api(`/meetings/${id}/polls`)]);
  const team = g => m.roles.filter(r => r.grp === g);
  const member = r => r.member ? userLink(r.member) : r.fixed_name ? html`<span>${r.fixed_name}</span>` : html`<span class="muted">—</span>`;
  const published = polls.filter(p => p.results && p.status === 'published');
  mount(el, html`<div class="narrow"><a class="back" href="#/sessions/past">${icon('chevron', 'flip')}${t('s.past')}</a>
  <header class="page-h"><h1>${tx(m, 'title')}</h1><p class="muted">${fmtDay(m.date)}${m.venue ? ' · ' + m.venue : ''}</p></header>
  <section class="card"><h2>${t('meet.topic')}</h2><p class="lead">${m.topic || t('meet.topic_tba')}</p>${m.results ? html`<h3>${t('hist.results')}</h3><p class="pre">${m.results}</p>` : ''}
    <p class="muted">${t('hist.points_awarded', { n: num(m.points_awarded) })}</p></section>
  ${m.verdict ? html`<section class="card verdict"><h2>${icon('gavel')}${t('ver.title')}</h2><dl><dt>${t('ver.winner')}</dt><dd>${teamPill(m.verdict.winner)}</dd>${m.verdict.best ? html`<dt>${t('ver.best')}</dt><dd><a href="#/u/${m.verdict.best.id}">${m.verdict.best.name}</a></dd>` : ''}<dt>${t('ver.reason')}</dt><dd>${m.verdict.reason}</dd></dl></section>` : ''}
  <div class="teams">
    <section class="card team prop"><h2>${t('grp.proposition')}</h2><ul>${team('proposition').map(r => html`<li><small>${tx(r)}</small>${member(r)}</li>`)}</ul></section>
    <section class="card team opp"><h2>${t('grp.opposition')}</h2><ul>${team('opposition').map(r => html`<li><small>${tx(r)}</small>${member(r)}</li>`)}</ul></section>
  </div>
  <section class="card"><h2>${t('hist.roles')}</h2><ul class="people">${m.roles.filter(r => !['proposition', 'opposition'].includes(r.grp)).map(r => html`<li><span>${tx(r)}</span>${member(r)}</li>`)}</ul></section>
  ${published.length ? html`<section class="card"><h2>${icon('vote')}${t('vote.results')}</h2><div class="poll-results">${published.map(pollResultBlock)}</div></section>` : ''}
  ${m.awards.length ? html`<section class="card"><h2>${icon('award')}${t('hist.recognitions')}</h2><ul class="recent">${m.awards.map(a => html`<li>${badge(a, { size: 44 })}<div><a href="#/u/${a.user_id}">${a.name}</a><p class="muted">${tx(a)}</p></div></li>`)}</ul></section>` : ''}
  ${m.photos.length ? html`<section class="card"><h2>${icon('image')}${t('hist.photos')}</h2><div class="photos">${m.photos.map(p => html`<figure><img src="${p.file}" alt="${p.caption}" loading="lazy">${p.caption ? html`<figcaption>${p.caption}</figcaption>` : ''}</figure>`)}</div></section>` : ''}
  ${m.can_decide ? html`<p><a class="btn primary" href="#/book/${m.id}">${t('ver.write')}</a></p>` : ''}<div id="files"></div></div>`);
  filesPanel($('#files', el), { meetingId: m.id }, { hideEmpty: true });
}
export function pollResultBlock(p) {
  const r = p.results, max = Math.max(1, ...r.options.map(o => o.votes));
  return html`<div class="pr"><h3>${tx(p, 'title')}</h3>${r.options.map(o => html`<div class="pr-row ${r.winners.includes(o.id) ? 'win' : ''}">
    <span class="pr-l">${r.winners.includes(o.id) ? icon('trophy') : ''}${o.label}</span><span class="bar"><i style="width:${Math.round(o.votes / max * 100)}%"></i></span><b>${num(o.votes)}</b></div>`)}
    <small class="muted">${t('vote.total', { n: num(r.total) })}</small></div>`;
}

// ======================= Notifications =======================
const NOTE_IC = { points: 'star', level: 'mountain', award: 'award', booking: 'ticket', reminder: 'calendar', referral: 'gift', announcement: 'megaphone', admin: 'shield' };
export async function notificationsPage(el) {
  mount(el, loading());
  const list = await api('/notifications');
  const read = async id => { const r = await api('/notifications/read', { method: 'POST', body: id ? { id } : {} }); state.me.unread = r.unread; document.dispatchEvent(new Event('unread')); };
  mount(el, html`<div class="narrow"><header class="page-h"><h1>${t('nav.notifications')}</h1>${list.some(n => !n.read) ? html`<button class="btn ghost sm" id="readAll">${icon('check')}${t('notes.read_all')}</button>` : ''}</header>
    <section class="card">${list.length ? html`<ul class="notes">${list.map(n => { const body = html`<span class="n-ic">${icon(NOTE_IC[n.kind] || 'bell')}</span><span>${L(n.text_en, n.text_ar)}${n.read ? '' : html`<span class="sr"> (${t('notes.new')})</span>`}<time>${ago(n.created_at)}</time></span>`;
      return html`<li class="k-${n.kind} ${n.read ? '' : 'unread'}">${n.link ? html`<a class="note-i" href="${n.link}" data-note="${n.id}">${body}</a>` : html`<button class="note-i" data-note="${n.id}">${body}</button>`}</li>`; })}</ul>` : empty(t('notes.none'))}</section></div>`);
  $$('[data-note]', el).forEach(b => b.onclick = () => { const li = b.closest('li'); if (!li.classList.contains('unread')) return; li.classList.remove('unread'); read(Number(b.dataset.note)).catch(() => {}); });
  const all = $('#readAll', el);
  if (all) all.onclick = async () => { await act(all, () => read()); all.remove(); $$('.unread', el).forEach(x => x.classList.remove('unread')); };
}
