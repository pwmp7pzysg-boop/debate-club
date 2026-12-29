// Admin dashboard. Each section is shown only to admins with that area; the super admin sees everything.
import { locale, api, state, t, L, tx, html, raw, icon, avatar, badge, num, fmtDate, ago, toast, modal, confirmBox, act, loading, empty, formData, can, esc } from './core.js';
import { mount } from './pages.js';
import { filesPanel, storageAdmin } from './files.js';
import { drawCert, tierColor, TIERS } from './cert.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const isSuper = () => state.me.role === 'super_admin';

const SECTIONS = [
  ['overview', 'chart', null],
  ['meetings', 'calendar', 'meetings'],
  ['bookings', 'ticket', 'bookings'],
  ['voting', 'vote', 'voting'],
  ['members', 'users', 'members'],
  ['points', 'star', 'points'],
  ['referrals', 'gift', 'points'],
  ['awards', 'award', 'awards'],
  ['certificates', 'award', 'awards'],
  ['announcements', 'megaphone', 'announcements'],
  ['reports', 'file', 'reports'],
  ['levels', 'mountain', 'super'],
  ['files', 'file', 'super'],
  ['settings', 'settings', 'super'],
  ['audit', 'clipboard', null],
];
// What an admin sees: one overview and six clear areas; each area opens the sections it holds.
const GROUPS = [['overview', 'chart', ['overview']], ['g_sessions', 'calendar', ['meetings']], ['g_bookings', 'ticket', ['bookings']], ['g_members', 'users', ['members', 'points', 'referrals', 'awards', 'certificates']],
  ['g_results', 'vote', ['voting', 'reports']], ['g_news', 'megaphone', ['announcements']], ['g_settings', 'settings', ['settings', 'levels', 'files', 'audit']]];
const allowed = area => area === null || (area === 'super' ? isSuper() : can(area));

export async function adminPage(el, parts) {
  const sec = parts[0] || 'overview';
  const entry = SECTIONS.find(s => s[0] === sec);
  const may = k => allowed(SECTIONS.find(x => x[0] === k)[2]), groups = GROUPS.map(([k, ic, list]) => [k, ic, list.filter(may)]).filter(g => g[2].length), cur = groups.find(g => g[2].includes(sec));
  const tabs = html`<nav class="adm-groups" aria-label="${t('nav.admin')}">${groups.map(g => html`<a href="#/admin/${g[2][0]}" class="${g === cur ? 'on' : ''}" ${g === cur ? raw('aria-current="page"') : ''}>${icon(g[1])}<span>${t('adm.' + g[0])}</span></a>`)}</nav>
    ${cur && cur[2].length > 1 ? html`<nav class="tabs" aria-label="${t('adm.' + cur[0])}">${cur[2].map(k => html`<a href="#/admin/${k}" class="${k === sec ? 'on' : ''}" ${k === sec ? raw('aria-current="page"') : ''}>${t('adm.' + k)}</a>`)}</nav>` : ''}`;
  mount(el, html`<header class="page-h"><h1>${t('nav.admin')}</h1>
    <p class="muted">${isSuper() ? t('adm.you_super') : t('adm.you_admin', { areas: state.me.areas.map(a => t('area.' + a)).join('، ') || '—' })}</p></header>
    ${tabs}<div id="admBody">${loading()}</div>`);
  const body = $('#admBody', el);
  if (!entry || !allowed(entry[2])) return mount(body, empty(t('err.forbidden')));
  const fn = { overview, meetings, bookings, voting, members, points, referrals, awards, certificates, announcements, reports, levels, files: storageAdmin, settings, audit }[sec];
  await fn(body, parts.slice(1));
}
const reload = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const stPill = s => html`<span class="pill st-${s}">${t('st.' + s)}</span>`;
let membersCache = null;
async function memberOptions(selected) {
  membersCache = membersCache || await api('/members');
  return html`<option value="">${t('adm.pick_member')}</option>${membersCache.map(m => html`<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${m.name}</option>`)}`;
}

// ---------- Overview ----------
function barChart(series, { label, color = 'brand' } = {}) {
  const W = 360, H = 150, pad = 22, max = Math.max(1, ...series.map(s => s.n));
  const bw = (W - pad) / series.length;
  const month = ym => new Intl.DateTimeFormat(locale(), { month: 'short' }).format(new Date(ym + '-15'));
  return html`<figure class="chart"><figcaption>${label}</figcaption>
    <svg viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="${label}: ${series.map(s => `${s.ym} ${s.n}`).join(', ')}">
      <line x1="0" x2="${W}" y1="${H}" y2="${H}" class="axis"/>
      ${raw(series.map((s, i) => {
        const h = Math.round((s.n / max) * (H - pad)), x = i * bw + 4;
        return `<g><rect class="bar c-${color}" x="${x}" y="${H - h}" width="${bw - 8}" height="${Math.max(h, s.n ? 2 : 0)}" rx="3"><title>${esc(s.ym)}: ${s.n}</title></rect>
          ${s.n ? `<text class="val" x="${x + (bw - 8) / 2}" y="${H - h - 4}" text-anchor="middle">${num(s.n)}</text>` : ''}
          ${i % 2 === 0 ? `<text class="lbl" x="${x + (bw - 8) / 2}" y="${H + 15}" text-anchor="middle">${esc(month(s.ym))}</text>` : ''}</g>`;
      }).join(''))}
    </svg></figure>`;
}
async function overview(el) {
  const d = await api('/admin/overview');
  const c = d.counts;
  const tile = (n, label, href, warn) => html`<a class="tile ${warn && n ? 'warn' : ''}" href="${href}"><b>${num(n)}</b><span>${label}</span></a>`;
  mount(el, html`<div class="tiles">
    ${tile(c.members, t('adm.t_members'), '#/admin/members')}
    ${tile(c.engaged_90d, t('adm.t_engaged'), '#/admin/members')}
    ${tile(c.upcoming_meetings, t('adm.t_upcoming'), '#/admin/meetings')}
    ${tile(c.unfilled_roles, t('adm.t_unfilled'), '#/admin/meetings', true)}
    ${tile(c.pending_bookings, t('adm.t_pending_bookings'), '#/admin/bookings', true)}
    ${tile(c.to_confirm, t('adm.t_to_confirm'), '#/admin/bookings', true)}
    ${tile(c.pending_invitations + c.pending_recruits, t('adm.t_referrals'), '#/admin/referrals', true)}
  </div>
  <div class="charts">
    ${barChart(d.charts.joined, { label: t('adm.c_joined'), color: 'accent' })}
    ${barChart(d.charts.roles, { label: t('adm.c_roles'), color: 'brand' })}
    ${barChart(d.charts.points, { label: t('adm.c_points'), color: 'gold' })}
    ${barChart(d.charts.recruits, { label: t('adm.c_recruits'), color: 'navy' })}
  </div>
  <section class="card"><h2>${t('adm.participation')}</h2>${d.participation.length ? html`<table class="tbl"><thead><tr><th>${t('adm.meeting')}</th><th>${t('date')}</th><th>${t('adm.roles_done')}</th></tr></thead><tbody>
    ${d.participation.map(p => html`<tr><td><a href="#/admin/meetings/${p.id}">${L(p.title_en, p.title_ar)}</a></td><td>${fmtDate(p.date)}</td><td><span class="mini-bar"><i style="width:${p.roles ? Math.round(p.completed / p.roles * 100) : 0}%"></i></span> ${num(p.completed)}/${num(p.roles)}</td></tr>`)}</tbody></table>` : empty(t('meet.none'))}</section>`);
}

// ---------- Meetings ----------
function meetingForm(m = {}) {
  return html`<form class="stack" novalidate>
    <div class="grid2"><label>${t('adm.title_ar')}<input name="title_ar" value="${m.title_ar || ''}" required maxlength="120"></label>
      <label>${t('adm.title_en')}<input name="title_en" value="${m.title_en || ''}" required maxlength="120" dir="ltr"></label></div>
    <div class="grid3"><label>${t('date')}<input type="date" name="date" value="${m.date || ''}" required dir="ltr"></label>
      <label>${t('adm.time')}<input type="time" name="time" value="${m.time || ''}" dir="ltr"></label>
      <label>${t('adm.venue')}<input name="venue" value="${m.venue || ''}" maxlength="160"></label></div>
    <label>${t('meet.topic')}<input name="topic" value="${m.topic || ''}" maxlength="300" placeholder="${t('meet.topic_tba')}"></label>
    <label>${t('adm.details')}<textarea name="details" rows="3" maxlength="2000">${m.details || ''}</textarea></label>
    ${m.id ? html`<label>${t('hist.results')}<textarea name="results" rows="3" maxlength="4000">${m.results || ''}</textarea></label>
      <label>${t('adm.president_name')}<input name="president_name" value="${(m.roles || []).find(r => r.role_key === 'president')?.fixed_name || ''}" maxlength="80"></label>` : ''}
    <label class="check"><input type="checkbox" name="booking_open" ${m.booking_open === 0 || m.booking_open === false ? '' : 'checked'}>${t('adm.booking_open')}</label>
    <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`;
}
async function meetings(el, [id]) {
  if (id) return meetingDetail(el, id);
  const list = await api('/meetings?scope=all');
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  mount(el, html`<div class="row between"><h2>${t('adm.meetings')}</h2><button class="btn primary" id="newM">${icon('plus')}${t('adm.new_meeting')}</button></div>
    <table class="tbl"><thead><tr><th>${t('adm.meeting')}</th><th>${t('date')}</th><th>${t('status')}</th><th>${t('adm.filled')}</th><th></th></tr></thead><tbody>
    ${list.map(m => html`<tr><td><a href="#/admin/meetings/${m.id}"><b>${tx(m, 'title')}</b></a><br><small class="muted">${m.topic || t('meet.topic_tba')}</small></td>
      <td>${fmtDate(m.date)}</td><td>${stPill(m.status === 'scheduled' && m.date < today ? 'held' : m.status)} ${m.status === 'scheduled' ? (m.booking_open ? html`<span class="pill st-confirmed">${t('adm.open')}</span>` : html`<span class="pill">${t('adm.closed')}</span>`) : ''}</td>
      <td>${num(m.bookable_roles - m.open_roles)}/${num(m.bookable_roles)}</td><td><a class="btn ghost sm" href="#/admin/meetings/${m.id}">${t('adm.manage')}</a></td></tr>`)}</tbody></table>`);
  $('#newM', el).onclick = () => {
    const md = modal(html`<h2>${t('adm.new_meeting')}</h2>${meetingForm()}`, { wide: true });
    const f = $('form', md.el);
    f.onsubmit = async e => { e.preventDefault(); const r = await act($('button.primary', f), () => api('/admin/meetings', { method: 'POST', body: formData(f) }), t('saved')); if (r) { md.close(); location.hash = '#/admin/meetings/' + r.id; } };
  };
}
// The session manager and the timekeeper get their tools with this approval; for every other role it opens the private files.
const keyRole = k => ['moderator', 'coordinator'].includes(k);
const allowBtn = (key, id) => html`<button class="btn ${keyRole(key) ? 'primary' : 'ghost'} sm" data-b="approve" data-id="${id}">${t(keyRole(key) ? 'adm.approve_role' : 'adm.allow_files')}</button>`;
const waitPill = (key, waiting) => waiting && keyRole(key) ? html` <span class="pill st-pending">${t('adm.needs_ok')}</span>` : '';
async function meetingDetail(el, id) {
  const [m, polls] = await Promise.all([api('/meetings/' + id), api(`/meetings/${id}/polls`)]);
  const held = m.date <= new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const opts = can('bookings') ? await memberOptions() : '';
  const row = r => {
    const acts = [];
    if (can('bookings') && r.booking_id) {
      if (r.state === 'pending') acts.push(html`<button class="btn primary sm" data-b="approve" data-id="${r.booking_id}">${t('adm.approve')}</button><button class="btn ghost sm" data-b="reject" data-id="${r.booking_id}">${t('adm.reject')}</button>`);
      if (r.state === 'confirmed' && r.verified === false) acts.push(allowBtn(r.role_key, r.booking_id));
      if (r.state === 'confirmed' && held) acts.push(html`<button class="btn primary sm" data-b="complete" data-id="${r.booking_id}">${icon('check')}${t('adm.complete')}</button><button class="btn ghost sm" data-b="no_show" data-id="${r.booking_id}">${t('adm.no_show')}</button>`);
      if (['pending', 'confirmed'].includes(r.state)) acts.push(html`<button class="btn ghost sm" data-b="cancel" data-id="${r.booking_id}">${t('adm.cancel_booking')}</button>`);
    }
    return html`<tr class="g-${r.grp}"><td><b>${tx(r)}</b>${/^(debater|judge|prop|opp)_\d$/.test(r.role_key) ? ' ' + num(r.role_key.slice(-1)) : ''}${r.points ? html` <small class="muted">+${num(r.points)}</small>` : ''}</td>
      <td>${r.state === 'fixed' ? html`<b>${r.fixed_name}</b>` : r.member ? html`<a class="ulink" href="#/u/${r.member.id}">${avatar(r.member, 26)}<span>${r.member.name}</span></a>` : html`<span class="muted">—</span>`}</td>
      <td>${r.state === 'fixed' ? html`<span class="pill">${t('st.fixed')}</span>` : stPill(r.state)}${waitPill(r.role_key, r.state === 'confirmed' && r.verified === false)}</td>
      <td class="acts">${acts}${can('bookings') && r.bookable && r.state !== 'completed' ? html`<select data-assign="${r.id}" aria-label="${t('adm.assign')}">${raw(String(opts).replace('>' + esc(t('adm.pick_member')) + '<', '>' + esc(r.member ? t('adm.reassign') : t('adm.assign')) + '<'))}</select>` : ''}</td></tr>`;
  };
  mount(el, html`<a class="back" href="#/admin/meetings">${icon('chevron', 'flip')}${t('adm.meetings')}</a>
  <div class="row between"><div><h2>${tx(m, 'title')}</h2><p class="muted">${fmtDate(m.date)}${m.time ? ' · ' + m.time : ''}${m.venue ? ' · ' + m.venue : ''} · ${stPill(m.status)}</p></div>
    <div class="row"><a class="btn primary" href="#/book/${m.id}">${icon('flag')}${t('run.title')}</a>${can('meetings') ? html`<button class="btn ghost" id="editM">${icon('edit')}${t('edit')}</button>
      <button class="btn ghost" id="toggleB">${m.booking_open ? icon('lock') : icon('ticket')}${m.booking_open ? t('adm.close_booking') : t('adm.open_booking')}</button>
      ${m.status === 'scheduled' ? html`<button class="btn ghost" data-st="completed">${t('adm.mark_completed')}</button>` : ''}
      ${m.status !== 'archived' ? html`<button class="btn ghost" data-st="archived">${t('adm.archive')}</button>` : html`<button class="btn ghost" data-st="scheduled">${t('adm.unarchive')}</button>`}` : ''}
      ${can('reports') ? html`<a class="btn ghost" href="/api/admin/export/meeting/${m.id}" download>${icon('download')}CSV</a>` : ''}</div></div>
  <section class="card"><h3>${t('adm.allocation')}</h3><p class="muted small">${held ? t('adm.complete_hint') : t('adm.complete_after')} ${t('adm.allow_files_hint')}</p>
    <div class="tbl-wrap"><table class="tbl alloc stackt"><thead><tr><th>${t('adm.role')}</th><th>${t('adm.member')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>${m.roles.map(row)}</tbody></table></div></section>
  <section class="card"><div class="row between"><h3>${icon('vote')}${t('vote.title')}</h3><div class="row">${can('voting') ? html`<a class="btn ghost sm" href="#/admin/voting/${m.id}">${t('vote.manage')}</a>` : ''}<a class="btn primary sm" href="#/reveal/${m.id}">${icon('trophy')}${t('vote.reveal')}</a></div></div>
    <p class="muted">${polls.length ? t('adm.polls_n', { n: num(polls.length) }) : t('vote.none')}</p></section>
  ${can('meetings') ? html`<section class="card"><div class="row between"><h3>${icon('image')}${t('hist.photos')}</h3><label class="btn ghost sm">${icon('camera')}${t('adm.add_photo')}<input type="file" id="photoIn" accept="image/png,image/jpeg,image/webp" hidden></label></div>
    ${m.photos.length ? html`<div class="photos">${m.photos.map(p => html`<figure><img src="${p.file}" alt="${p.caption}"><figcaption>${p.caption}<button class="icon-btn" data-delphoto="${p.id}" aria-label="${t('delete')}">${icon('x')}</button></figcaption></figure>`)}</div>` : html`<p class="muted">${t('adm.no_photos')}</p>`}</section>` : ''}
  ${can('awards') ? html`<section class="card"><div class="row between"><h3>${icon('award')}${t('hist.recognitions')}</h3><a class="btn ghost sm" href="#/admin/awards">${t('adm.grant_award')}</a></div>
    ${m.awards.length ? html`<ul class="recent">${m.awards.map(a => html`<li>${badge(a, { size: 36 })}<div><a href="#/u/${a.user_id}">${a.name}</a><p class="muted">${tx(a)}</p></div><button class="btn ghost sm" data-revoke-award="${a.id}">${t('adm.revoke')}</button></li>`)}</ul>` : html`<p class="muted">—</p>`}</section>` : ''}`);

  el.insertAdjacentHTML('beforeend', '<div id="files"></div>');
  filesPanel($('#files', el), { meetingId: m.id });
  const edit = $('#editM', el);
  if (edit) edit.onclick = () => {
    const md = modal(html`<h2>${t('edit')}</h2>${meetingForm(m)}`, { wide: true });
    const f = $('form', md.el);
    f.onsubmit = async e => { e.preventDefault(); if (await act($('button.primary', f), () => api('/admin/meetings/' + m.id, { method: 'PATCH', body: formData(f) }), t('saved'))) { md.close(); reload(); } };
  };
  const tb = $('#toggleB', el);
  if (tb) tb.onclick = async () => { if (await act(tb, () => api('/admin/meetings/' + m.id, { method: 'PATCH', body: { booking_open: !m.booking_open } }), t('saved'))) reload(); };
  $$('[data-st]', el).forEach(b => b.onclick = async () => {
    if (b.dataset.st === 'archived' && !(await confirmBox(t('adm.archive_confirm')))) return;
    if (await act(b, () => api('/admin/meetings/' + m.id, { method: 'PATCH', body: { status: b.dataset.st } }), t('saved'))) reload();
  });
  $$('[data-b]', el).forEach(b => b.onclick = async () => {
    const a = b.dataset.b;
    if (['reject', 'cancel', 'no_show'].includes(a) && !(await confirmBox(t('adm.sure_' + a)))) return;
    if (await act(b, () => api(`/admin/bookings/${b.dataset.id}/${a}`, { method: 'POST' }), t('adm.done_' + a))) reload();
  });
  $$('[data-assign]', el).forEach(s => s.onchange = async () => {
    if (!s.value) return;
    const name = s.selectedOptions[0].textContent;
    if (!(await confirmBox(t('adm.assign_confirm', { name })))) { s.value = ''; return; }
    if (await act(s, () => api(`/admin/meeting-roles/${s.dataset.assign}/assign`, { method: 'POST', body: { userId: Number(s.value) } }), t('saved'))) reload(); else s.value = '';
  });
  const pin = $('#photoIn', el);
  if (pin) pin.onchange = async () => {
    const f = pin.files[0]; if (!f) return;
    if (f.size > 3 * 1024 * 1024) return toast(t('err.too_large'), 'err');
    const cap = prompt(t('adm.caption')) || '';
    if (await act(null, () => api(`/admin/meetings/${m.id}/photos?caption=${encodeURIComponent(cap)}`, { method: 'POST', raw: f }), t('saved'))) reload();
  };
  $$('[data-delphoto]', el).forEach(b => b.onclick = async () => { if (await confirmBox(t('adm.delete_photo'))) if (await act(b, () => api('/admin/photos/' + b.dataset.delphoto, { method: 'DELETE' }))) reload(); });
  $$('[data-revoke-award]', el).forEach(b => b.onclick = async () => { if (await confirmBox(t('adm.revoke_award'))) if (await act(b, () => api(`/admin/user-awards/${b.dataset.revokeAward}/revoke`, { method: 'POST' }), t('saved'))) reload(); });
}

// ---------- Bookings queue ----------
async function bookings(el, [status = 'confirmed']) {
  const list = await api('/admin/bookings' + (status === 'all' ? '' : '?status=' + status));
  mount(el, html`<div class="seg">${['confirmed', 'pending', 'completed', 'cancelled', 'rejected', 'no_show', 'all'].map(s => html`<a href="#/admin/bookings/${s}" class="${s === status ? 'on' : ''}">${s === 'all' ? t('all') : t('st.' + s)}</a>`)}</div>
    ${list.length ? html`<div class="tbl-wrap"><table class="tbl stackt"><thead><tr><th>${t('adm.member')}</th><th>${t('adm.role')}</th><th>${t('adm.meeting')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
    ${list.map(b => html`<tr><td><a class="ulink" href="#/u/${b.user_id}">${avatar(b, 26)}<span>${b.name}</span></a></td><td>${tx(b)}</td><td><a href="#/admin/meetings/${b.meeting_id}">${L(b.title_en, b.title_ar)}</a><br><small class="muted">${fmtDate(b.date)}</small></td>
      <td>${stPill(b.status)}${waitPill(b.role_key, b.status === 'confirmed' && !b.verified)}<br><small class="muted">${ago(b.created_at)}</small></td>
      <td class="acts">${b.status === 'pending' ? html`<button class="btn primary sm" data-b="approve" data-id="${b.id}">${t('adm.approve')}</button><button class="btn ghost sm" data-b="reject" data-id="${b.id}">${t('adm.reject')}</button>` : ''}
        ${b.status === 'confirmed' && !b.verified ? allowBtn(b.role_key, b.id) : ''}
        ${b.status === 'confirmed' ? html`<button class="btn primary sm" data-b="complete" data-id="${b.id}">${t('adm.complete')}</button><button class="btn ghost sm" data-b="no_show" data-id="${b.id}">${t('adm.no_show')}</button><button class="btn ghost sm" data-b="cancel" data-id="${b.id}">${t('adm.cancel_booking')}</button>` : ''}</td></tr>`)}</tbody></table></div>` : empty(t('adm.no_bookings'))}`);
  $$('[data-b]', el).forEach(b => b.onclick = async () => {
    const a = b.dataset.b;
    if (['reject', 'cancel', 'no_show'].includes(a) && !(await confirmBox(t('adm.sure_' + a)))) return;
    if (await act(b, () => api(`/admin/bookings/${b.dataset.id}/${a}`, { method: 'POST' }), t('adm.done_' + a))) reload();
  });
}

// ---------- Voting ----------
async function voting(el, [mid]) {
  const list = await api('/meetings?scope=all');
  if (!mid) {
    const next = list.slice().reverse().find(m => m.status === 'scheduled') || list[0];
    if (next) { location.replace('#/admin/voting/' + next.id); return; }
    return mount(el, empty(t('meet.none')));
  }
  const [polls, aw] = await Promise.all([api(`/meetings/${mid}/polls`), can('awards') ? api('/admin/awards') : Promise.resolve([])]);
  const opts = await memberOptions();
  const pollCard = p => html`<article class="card poll-adm s-${p.status}">
    <div class="row between"><h3>${tx(p, 'title')}</h3><span class="pill st-${p.status}">${t('poll.' + p.status)}</span></div>
    <ul class="opt-list">${p.options.map(o => {
      const v = p.results ? p.results.options.find(x => x.id === o.id) : null;
      const win = p.results && p.results.winners.includes(o.id);
      return html`<li class="${win ? 'win' : ''}">${o.user_id ? avatar({ name: o.label, avatar: o.avatar }, 26) : icon('flag')}<span>${o.label}</span><b>${v ? num(v.votes) : ''}</b>${win ? icon('trophy') : ''}
        ${['draft', 'open'].includes(p.status) ? html`<button class="icon-btn sm" data-delopt="${o.id}" aria-label="${t('delete')}">${icon('x')}</button>` : ''}</li>`;
    })}</ul>
    ${['draft', 'open'].includes(p.status) ? html`<form class="row add-opt" data-addopt="${p.id}"><select name="userId">${raw(String(opts).replace('>' + esc(t('adm.pick_member')) + '<', '>' + esc(t('vote.add_member')) + '<'))}</select><input name="label" placeholder="${t('vote.or_label')}" maxlength="80"><button class="btn ghost sm">${icon('plus')}</button></form>` : ''}
    <p class="muted small">${p.results ? t('vote.total', { n: num(p.results.total) }) + ' · ' : ''}${p.allow_guests ? t('vote.guests_ok') : t('vote.members_only')}${p.award_id ? ' · ' + t('vote.linked_award') : ''}</p>
    <div class="row">
      ${p.status === 'draft' || p.status === 'closed' ? html`<button class="btn primary sm" data-pa="open" data-id="${p.id}">${icon('play')}${t('vote.open')}</button>` : ''}
      ${p.status === 'open' ? html`<button class="btn ghost sm" data-pa="close" data-id="${p.id}">${icon('pause')}${t('vote.close')}</button><button class="btn ghost sm" data-copy="${location.origin}/#/poll/${p.id}">${icon('share')}${t('vote.copy_link')}</button>` : ''}
      ${p.results && ['open', 'closed'].includes(p.status) ? html`<button class="btn ghost sm" data-pa="publish" data-id="${p.id}">${icon('megaphone')}${t('vote.publish')}</button>` : ''}
      ${p.status === 'published' && p.award_id && can('awards') ? html`<button class="btn ghost sm" data-pa="grant" data-id="${p.id}">${icon('award')}${t('vote.grant')}</button>` : ''}
      ${p.status === 'draft' || !(p.results && p.results.total) ? html`<button class="btn ghost sm danger" data-pa="delete" data-id="${p.id}">${t('delete')}</button>` : ''}
    </div></article>`;
  mount(el, html`<div class="row between"><label>${t('adm.meeting')} <select id="pickM">${list.map(m => html`<option value="${m.id}" ${String(m.id) === mid ? 'selected' : ''}>${tx(m, 'title')} · ${fmtDate(m.date)}</option>`)}</select></label>
    <div class="row"><a class="btn primary" href="#/voting/${mid}">${icon('calendar')}${t('vb.title')}</a><a class="btn ghost" href="#/vote/${mid}">${icon('eye')}${t('vote.member_view')}</a></div></div>
    <p class="muted">${t('vote.flow')}</p>
    <div class="row"><button class="btn ghost" id="newPoll">${icon('plus')}${t('vote.new')}</button></div>
    <div class="polls">${polls.map(pollCard)}</div>`);
  $('#pickM', el).onchange = e => location.hash = '#/admin/voting/' + e.target.value;
  $('#newPoll', el).onclick = () => {
    const md = modal(html`<h2>${t('vote.new')}</h2><form class="stack">
      <label>${t('adm.title_ar')}<input name="title_ar" required maxlength="120"></label><label>${t('adm.title_en')}<input name="title_en" required maxlength="120" dir="ltr"></label>
      <label>${t('vote.options_lines')}<textarea name="options" rows="4"></textarea></label>
      ${aw.length ? html`<label>${t('vote.link_award')}<select name="awardId"><option value="">—</option>${aw.map(a => html`<option value="${a.id}">${tx(a)}</option>`)}</select></label>` : ''}
      <label class="check"><input type="checkbox" name="allow_guests" checked>${t('vote.guests_ok')}</label>
      <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`);
    const f = $('form', md.el);
    f.onsubmit = async e => {
      e.preventDefault();
      const d = formData(f);
      const body = { title_ar: d.title_ar, title_en: d.title_en, allow_guests: d.allow_guests, awardId: d.awardId ? Number(d.awardId) : null,
        options: d.options.split('\n').map(s => s.trim()).filter(Boolean).map(label => ({ label })) };
      if (await act($('button.primary', f), () => api(`/admin/meetings/${mid}/polls`, { method: 'POST', body }), t('saved'))) { md.close(); reload(); }
    };
  };
  $$('[data-pa]', el).forEach(b => b.onclick = async () => {
    const a = b.dataset.pa;
    if (a === 'delete' && !(await confirmBox(t('vote.delete_confirm')))) return;
    if (a === 'publish' && !(await confirmBox(t('vote.publish_confirm')))) return;
    const r = await act(b, () => api(`/admin/polls/${b.dataset.id}/${a}`, { method: 'POST' }), t('saved'));
    if (r) { if (a === 'grant') toast(t('vote.granted', { n: num(r.granted.length) })); reload(); }
  });
  $$('[data-delopt]', el).forEach(b => b.onclick = async () => { if (await act(b, () => api('/admin/poll-options/' + b.dataset.delopt, { method: 'DELETE' }))) reload(); });
  $$('[data-addopt]', el).forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const d = formData(f);
    const body = d.userId ? { userId: Number(d.userId) } : { label: d.label };
    if (!d.userId && !d.label.trim()) return;
    if (await act($('button', f), () => api(`/admin/polls/${f.dataset.addopt}/options`, { method: 'POST', body }))) reload();
  });
  $$('[data-copy]', el).forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast(t('copied'))));
}

// ---------- Members ----------
const AREAS = ['members', 'meetings', 'bookings', 'voting', 'points', 'awards', 'reports', 'announcements'];
async function members(el) {
  const list = await api('/admin/members');
  mount(el, html`<div class="row between"><input class="search" type="search" placeholder="${t('search')}" id="mq" aria-label="${t('search')}">
    ${can('reports') ? html`<a class="btn ghost" href="/api/admin/export/members" download>${icon('download')}CSV</a>` : ''}</div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('adm.member')}</th><th>${t('adm.role_access')}</th><th>${t('pts_long')}</th><th>${t('adm.roles_done')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
    ${list.map(u => html`<tr data-q="${(u.name + ' ' + u.email).toLowerCase()}" class="${u.status !== 'active' ? 'dim' : ''}">
      <td><a class="ulink" href="#/u/${u.id}">${avatar(u, 30)}<span><b>${u.name}</b><br><small class="muted" dir="ltr">${u.email}</small></span></a></td>
      <td>${u.role === 'super_admin' ? html`<span class="pill pill-level">${icon('crown')}${t('role.super_admin')}</span>` : u.role === 'admin' ? html`<span class="pill st-confirmed">${t('role.admin')}</span><br><small class="muted">${u.areas.map(a => t('area.' + a)).join('، ')}</small>` : html`<span class="muted">${t('role.member')}</span>`}</td>
      <td class="num">${num(u.points)}</td><td class="num">${num(u.counts.meetings)}</td>
      <td>${u.status === 'active' ? html`<span class="pill st-confirmed">${t('st.active')}</span>` : html`<span class="pill st-rejected">${t('st.deactivated')}</span>`}</td>
      <td class="acts">${u.role !== 'super_admin' && u.id !== state.me.id && (u.role !== 'admin' || isSuper()) ? html`
        ${isSuper() ? html`<button class="btn ghost sm" data-access="${u.id}">${icon('shield')}${t('adm.access')}</button>` : ''}
        <button class="btn ghost sm" data-reset="${u.id}">${t('adm.reset_pw')}</button>
        ${u.avatar ? html`<button class="btn ghost sm" data-photo="${u.id}">${t('adm.reset_photo')}</button>` : ''}
        <button class="btn ghost sm ${u.status === 'active' ? 'danger' : ''}" data-status="${u.id}" data-to="${u.status === 'active' ? 'deactivated' : 'active'}">${u.status === 'active' ? t('adm.deactivate') : t('adm.activate')}</button>` : ''}</td></tr>`)}
    </tbody></table></div>
    ${isSuper() ? html`<section class="card danger-zone"><h3>${icon('crown')}${t('adm.transfer')}</h3><p class="muted">${t('adm.transfer_hint')}</p><button class="btn ghost" id="transfer">${t('adm.transfer')}</button></section>` : ''}`);
  $('#mq', el).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tr[data-q]', el).forEach(r => r.hidden = q && !r.dataset.q.includes(q)); };
  const byId = id => list.find(u => String(u.id) === String(id));
  $$('[data-status]', el).forEach(b => b.onclick = async () => {
    const u = byId(b.dataset.status);
    if (b.dataset.to === 'deactivated' && !(await confirmBox(t('adm.deactivate_confirm', { name: u.name })))) return;
    if (await act(b, () => api('/admin/members/' + u.id, { method: 'PATCH', body: { status: b.dataset.to } }), t('saved'))) reload();
  });
  $$('[data-reset]', el).forEach(b => b.onclick = async () => {
    const u = byId(b.dataset.reset);
    if (!(await confirmBox(t('adm.reset_confirm', { name: u.name })))) return;
    const r = await act(b, () => api(`/admin/members/${u.id}/reset-password`, { method: 'POST' }));
    if (r) modal(html`<h2>${t('adm.temp_pw')}</h2><p>${t('adm.temp_pw_hint', { name: u.name })}</p><p class="code-big" dir="ltr">${r.temporary_password}</p>`);
  });
  $$('[data-photo]', el).forEach(b => b.onclick = async () => { if (await act(b, () => api(`/admin/members/${b.dataset.photo}/reset-photo`, { method: 'POST' }), t('saved'))) reload(); });
  $$('[data-access]', el).forEach(b => b.onclick = () => {
    const u = byId(b.dataset.access);
    const md = modal(html`<h2>${t('adm.access')} — ${u.name}</h2><form class="stack">
      <label class="radio"><input type="radio" name="role" value="member" ${u.role === 'member' ? 'checked' : ''}>${t('role.member')}</label>
      <label class="radio"><input type="radio" name="role" value="admin" ${u.role === 'admin' ? 'checked' : ''}>${t('role.admin')}</label>
      <fieldset><legend>${t('adm.areas')}</legend><div class="check-grid">${AREAS.map(a => html`<label class="check"><input type="checkbox" name="areas" data-group value="${a}" ${u.areas.includes(a) ? 'checked' : ''}>${t('area.' + a)}</label>`)}</div></fieldset>
      <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`);
    const f = $('form', md.el);
    f.onsubmit = async e => { e.preventDefault(); if (await act($('button.primary', f), () => api(`/admin/members/${u.id}/role`, { method: 'POST', body: formData(f) }), t('saved'))) { md.close(); reload(); } };
  });
  const tr = $('#transfer', el);
  if (tr) tr.onclick = () => {
    const admins = list.filter(u => u.role === 'admin' && u.status === 'active');
    if (!admins.length) return toast(t('adm.transfer_need_admin'), 'err');
    const md = modal(html`<h2>${t('adm.transfer')}</h2><form class="stack"><p class="note">${t('adm.transfer_warn')}</p>
      <label>${t('adm.new_owner')}<select name="userId" required>${admins.map(a => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      <label>${t('f.current_pw')}<input type="password" name="password" required autocomplete="current-password" dir="ltr"></label>
      <div class="row end"><button class="btn primary">${t('adm.transfer')}</button></div></form>`);
    const f = $('form', md.el);
    f.onsubmit = async e => { e.preventDefault(); const d = formData(f); if (await act($('button.primary', f), () => api('/admin/transfer', { method: 'POST', body: { userId: Number(d.userId), password: d.password } }), t('saved'))) location.reload(); };
  };
}

// ---------- Points ----------
async function points(el) {
  const [rows, cat] = await Promise.all([api('/admin/points'), api('/catalog')]);
  const opts = await memberOptions();
  mount(el, html`<div class="grid2">
    <section class="card"><h3>${t('adm.adjust')}</h3><form class="stack" id="adj">
      <label>${t('adm.member')}<select name="userId" required>${opts}</select></label>
      <label>${t('pts_long')}<input type="number" name="amount" required min="-1000" max="1000" step="1" dir="ltr"><small class="muted">${t('adm.amount_hint')}</small></label>
      <label>${t('reason')}<input name="reason" required maxlength="200"></label>
      <button class="btn primary">${t('save')}</button></form></section>
    <section class="card"><h3>${t('adm.point_rules')}</h3>${isSuper() ? html`<form class="stack" id="rules">${cat.rules.map(r => html`<label class="row between"><span>${tx(r, 'label')}</span><input type="number" name="${r.key}" value="${r.points}" min="0" max="1000" dir="ltr" style="width:90px"></label>`)}<button class="btn primary">${t('save')}</button></form>`
      : html`<ul class="people">${cat.rules.map(r => html`<li><span>${tx(r, 'label')}</span><b>+${num(r.points)}</b></li>`)}</ul><p class="muted small">${t('adm.super_only')}</p>`}</section>
  </div>
  <section class="card"><div class="row between"><h3>${t('adm.ledger')}</h3>${can('reports') ? html`<a class="btn ghost sm" href="/api/admin/export/points" download>${icon('download')}CSV</a>` : ''}</div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('date')}</th><th>${t('adm.member')}</th><th>${t('reason')}</th><th>${t('pts_long')}</th><th>${t('adm.by')}</th><th></th></tr></thead><tbody>
    ${rows.map(p => html`<tr class="${p.status === 'revoked' ? 'revoked' : ''}"><td>${fmtDate(p.created_at)}</td><td><a href="#/u/${p.user_id}">${p.name}</a></td><td>${p.reason}${p.status === 'revoked' ? html` <span class="pill">${t('revoked')}</span>` : ''}</td>
      <td class="num ${p.amount < 0 ? 'neg' : 'pos'}">${p.amount > 0 ? '+' : ''}${num(p.amount)}</td><td class="muted">${p.by_name || t('adm.system')}</td>
      <td>${p.status === 'approved' ? html`<button class="btn ghost sm" data-revoke="${p.id}">${t('adm.revoke')}</button>` : ''}</td></tr>`)}</tbody></table></div></section>`);
  const adj = $('#adj', el);
  adj.onsubmit = async e => { e.preventDefault(); const d = formData(adj); if (await act($('button', adj), () => api('/admin/points', { method: 'POST', body: { userId: Number(d.userId), amount: Number(d.amount), reason: d.reason } }), t('saved'))) reload(); };
  const rf = $('#rules', el);
  if (rf) rf.onsubmit = async e => { e.preventDefault(); if (await act($('button', rf), () => api('/admin/point-rules', { method: 'PUT', body: formData(rf) }), t('saved'))) reload(); };
  $$('[data-revoke]', el).forEach(b => b.onclick = async () => { if (await confirmBox(t('adm.revoke_confirm'))) if (await act(b, () => api(`/admin/points/${b.dataset.revoke}/revoke`, { method: 'POST' }), t('saved'))) reload(); });
}

async function referrals(el) {
  const d = await api('/admin/referrals');
  mount(el, html`<p class="muted">${t('adm.ref_hint')}</p>
  <section class="card"><h3>${t('inv.invitations')}</h3>${d.invitations.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('adm.inviter')}</th><th>${t('inv.person')}</th><th>${t('inv.date')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
    ${d.invitations.map(i => html`<tr><td><a href="#/u/${i.inviter_id}">${i.inviter_name}</a></td><td>${i.invitee_name}<br><small class="muted" dir="ltr">${i.contact}</small></td><td>${fmtDate(i.invited_on)}</td>
      <td>${stPill(i.status)}${i.verified_same ? html`<br><small class="muted">${t('adm.verified_same', { n: num(i.verified_same) })}</small>` : ''}</td>
      <td class="acts">${i.status === 'pending' ? html`<button class="btn primary sm" data-inv="verify" data-id="${i.id}">${t('adm.verify')}</button><button class="btn ghost sm" data-inv="reject" data-id="${i.id}">${t('adm.reject')}</button>` : ''}</td></tr>`)}</tbody></table></div>` : empty(t('inv.none'))}</section>
  <section class="card"><h3>${t('inv.recruits')}</h3>${d.recruits.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('adm.new_member')}</th><th>${t('adm.referrer')}</th><th>${t('prof.joined')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
    ${d.recruits.map(r => html`<tr><td><a href="#/u/${r.id}">${r.name}</a><br><small class="muted" dir="ltr">${r.email}</small></td><td><a href="#/u/${r.referrer_id}">${r.referrer_name}</a></td><td>${fmtDate(r.joined_at)}</td><td>${stPill(r.recruit_status)}</td>
      <td class="acts">${r.recruit_status === 'pending' ? html`<button class="btn primary sm" data-rec="verify" data-id="${r.id}">${t('adm.verify')}</button><button class="btn ghost sm" data-rec="reject" data-id="${r.id}">${t('adm.reject')}</button>` : ''}</td></tr>`)}</tbody></table></div>` : empty(t('inv.no_recruits'))}</section>`);
  $$('[data-inv]', el).forEach(b => b.onclick = async () => { const r = await act(b, () => api(`/admin/invitations/${b.dataset.id}/${b.dataset.inv}`, { method: 'POST' }), t('saved')); if (r) { if (r.rewarded) toast(t('adm.invite_rewarded')); reload(); } });
  $$('[data-rec]', el).forEach(b => b.onclick = async () => { if (await act(b, () => api(`/admin/recruits/${b.dataset.id}/${b.dataset.rec}`, { method: 'POST' }), t('saved'))) reload(); });
}

// ---------- Awards ----------
const ICONS = ['star', 'mic', 'gavel', 'crown', 'shield', 'zap', 'scale', 'users', 'sparkle', 'calendar', 'flag', 'trophy', 'book', 'heart', 'medal'];
const COLORS = ['brand', 'navy', 'accent', 'gold', 'rose', 'forest'];
const AUTO = ['speaker_roles', 'judge_roles', 'leadership_roles', 'recruits', 'meetings', 'points', 'top_level'];
async function awards(el) {
  const [list, ms] = await Promise.all([api('/admin/awards'), api('/meetings?scope=all')]);
  const opts = await memberOptions();
  mount(el, html`<div class="row between"><p class="muted">${t('adm.awards_hint')}</p><button class="btn primary" id="newA">${icon('plus')}${t('adm.new_award')}</button></div>
  <div class="award-grid">${list.map(a => html`<article class="award card ${a.active ? '' : 'dim'}">${badge(a, { size: 72 })}<h3>${tx(a)}</h3><p class="muted small">${L(a.desc_en, a.desc_ar)}</p>
    <p class="small">${a.auto_type ? t('awards.auto_' + a.auto_type, { n: num(a.auto_n) }) : t('awards.manual')}</p><p class="small muted">${t('adm.given', { n: num(a.given) })}</p>
    <div class="row center"><button class="btn primary sm" data-grant="${a.id}">${t('adm.grant')}</button><button class="btn ghost sm" data-edit="${a.id}">${t('edit')}</button></div></article>`)}</div>`);
  const form = (a = {}) => html`<form class="stack">
    <div class="grid2"><label>${t('adm.name_ar')}<input name="name_ar" value="${a.name_ar || ''}" required maxlength="60"></label><label>${t('adm.name_en')}<input name="name_en" value="${a.name_en || ''}" required maxlength="60" dir="ltr"></label></div>
    <div class="grid2"><label>${t('adm.desc_ar')}<input name="desc_ar" value="${a.desc_ar || ''}" maxlength="200"></label><label>${t('adm.desc_en')}<input name="desc_en" value="${a.desc_en || ''}" maxlength="200" dir="ltr"></label></div>
    <fieldset><legend>${t('adm.icon')}</legend><div class="icon-pick">${ICONS.map(i => html`<label><input type="radio" name="icon" value="${i}" ${(a.icon || 'star') === i ? 'checked' : ''}><span>${icon(i)}</span></label>`)}</div></fieldset>
    <fieldset><legend>${t('prof.theme')}</legend><div class="swatches">${COLORS.map(c => html`<label class="sw t-${c}"><input type="radio" name="color" value="${c}" ${(a.color || 'brand') === c ? 'checked' : ''}><span></span></label>`)}</div></fieldset>
    <div class="grid2"><label>${t('adm.unlock')}<select name="auto_type"><option value="">${t('awards.manual')}</option>${AUTO.map(k => html`<option value="${k}" ${a.auto_type === k ? 'selected' : ''}>${t('adm.auto_' + k)}</option>`)}</select></label>
      <label>${t('adm.threshold')}<input type="number" name="auto_n" min="1" value="${a.auto_n || ''}" dir="ltr"></label></div>
    <label class="check"><input type="checkbox" name="active" ${a.active === 0 ? '' : 'checked'}>${t('adm.active')}</label>
    <div class="row end"><button class="btn primary">${t('save')}</button></div></form>`;
  const save = (md, f, id) => async e => {
    e.preventDefault();
    const d = formData(f);
    if (d.auto_type && !d.auto_n && d.auto_type !== 'top_level') return toast(t('adm.threshold_needed'), 'err');
    d.auto_n = d.auto_n ? Number(d.auto_n) : null;
    if (await act($('button.primary', f), () => api(id ? '/admin/awards/' + id : '/admin/awards', { method: id ? 'PATCH' : 'POST', body: d }), t('saved'))) { md.close(); reload(); }
  };
  $('#newA', el).onclick = () => { const md = modal(html`<h2>${t('adm.new_award')}</h2>${form()}`, { wide: true }); const f = $('form', md.el); f.onsubmit = save(md, f); };
  $$('[data-edit]', el).forEach(b => b.onclick = () => { const a = list.find(x => String(x.id) === b.dataset.edit); const md = modal(html`<h2>${tx(a)}</h2>${form(a)}`, { wide: true }); const f = $('form', md.el); f.onsubmit = save(md, f, a.id); });
  $$('[data-grant]', el).forEach(b => b.onclick = () => {
    const a = list.find(x => String(x.id) === b.dataset.grant);
    const md = modal(html`<h2>${t('adm.grant')}: ${tx(a)}</h2><form class="stack">
      <label>${t('adm.member')}<select name="userId" required>${opts}</select></label>
      <label>${t('adm.meeting')}<select name="meetingId"><option value="">—</option>${ms.map(m => html`<option value="${m.id}">${tx(m, 'title')} · ${fmtDate(m.date)}</option>`)}</select></label>
      <label>${t('adm.note')}<input name="note" maxlength="200"></label>
      <div class="row end"><button class="btn primary">${t('adm.grant')}</button></div></form>`);
    const f = $('form', md.el);
    f.onsubmit = async e => { e.preventDefault(); const d = formData(f); if (await act($('button.primary', f), () => api(`/admin/awards/${a.id}/grant`, { method: 'POST', body: { userId: Number(d.userId), meetingId: d.meetingId ? Number(d.meetingId) : null, note: d.note } }), t('adm.granted'))) { md.close(); reload(); } };
  });
}

// ---------- Certificates ----------
// Write the member's name, choose the level: the certificate is drawn as you go and lands on their profile.
async function certificates(el, parts) {
  const d = await api('/admin/certificates');
  let who = d.members.find(m => String(m.id) === parts[0]) || null, pick = who ? who.level : 0, track = '', color = 6, seq = 0;
  const cert = () => ({ kind: pick === 'track' ? 'track' : 'level', tier: pick === 'track' ? color : pick, title_ar: pick === 'track' ? track || t('cert.track') : d.levels[pick].name_ar, title_en: pick === 'track' ? track || t('cert.track') : d.levels[pick].name_en,
    name: $('#cName', el)?.value.trim() || who?.name || t('cert.name'), signer: d.signer });
  mount(el, html`<div class="cert-new"><section class="card"><h2>${t('cert.issue')}</h2><form class="stack" id="cf">
      <label>${t('cert.name')}<input id="cName" maxlength="80" autocomplete="off" value="${who ? who.name : ''}" placeholder="${t('cert.name_ph')}" required></label><div id="cWho" class="cert-who" aria-live="polite"></div>
      <fieldset><legend>${t('cert.which')}</legend><div class="cert-lv">${d.levels.map((l, i) => html`<label style="--c:${tierColor(i)}"><input type="radio" name="lv" value="${i}" ${pick === i ? 'checked' : ''}><span><i></i>${tx(l)}</span></label>`)}<label style="--c:#5a6580"><input type="radio" name="lv" value="track"><span><i></i>${t('cert.track')}</span></label></div></fieldset>
      <div id="cTrack" class="stack" hidden><label>${t('cert.track_name')}<input id="cT" maxlength="60" placeholder="${t('cert.track_ph')}"></label>
        <fieldset><legend>${t('prof.theme')}</legend><div class="cert-cols">${TIERS.map((c, i) => html`<label style="--c:${c}"><input type="radio" name="col" value="${i}" ${i === color ? 'checked' : ''} aria-label="${t('prof.theme')} ${i + 1}"><span></span></label>`)}</div></fieldset></div>
      <p class="note" id="cWarn" hidden></p><button class="btn primary big block" id="cGo">${icon('award')}${t('cert.go')}</button></form></section>
    <section class="card"><h2>${t('cert.preview')}</h2><canvas class="cert-big" id="cPrev" width="1000" height="707"></canvas></section></div>
    <section class="card"><h2>${t('cert.issued')}</h2>${d.issued.length ? html`<ul class="cert-list">${d.issued.map(c => html`<li style="--c:${tierColor(c.tier)}"><i></i><div><b>${c.name}</b><p class="muted">${tx(c, 'title')} · ${fmtDate(c.issued_at)}</p></div><a class="btn ghost sm" href="#/u/${c.user_id}/certs">${t('cert.open')}</a><button class="btn ghost sm" data-rev="${c.id}">${t('cert.revoke')}</button></li>`)}</ul>` : empty(t('cert.none'))}</section>`);
  const paint = () => {
    const off = document.createElement('canvas'), n = ++seq; drawCert(off, cert(), 1000).then(() => { if (n !== seq) return; const c = $('#cPrev', el); if (!c) return; c.width = off.width; c.height = off.height; c.getContext('2d').drawImage(off, 0, 0); }).catch(() => {});
    const w = $('#cWarn', el), early = who && pick !== 'track' && pick > who.level; w.hidden = !early; if (early) w.textContent = t('cert.early', { name: who.name, level: tx(d.levels[who.level]) });
    $('#cTrack', el).hidden = pick !== 'track'; $('#cT', el).required = pick === 'track';
  };
  const matches = q => { const f = s => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\u064b-\u0652]/g, ''); return q ? d.members.filter(m => f(m.name).includes(f(q))) : []; };
  const whoBox = () => { const q = $('#cName', el).value.trim(), found = matches(q).slice(0, 6);
    $('#cWho', el).innerHTML = String(who ? html`<p class="cert-ok">${avatar(who, 34)}<span>${t('cert.goes_to')} <b>${who.name}</b></span><button type="button" class="btn ghost sm" id="cChange">${t('cert.change')}</button></p>`
      : q ? found.length ? html`${found.map(m => html`<button type="button" class="cert-m" data-m="${m.id}">${avatar(m, 34)}<span>${m.name}<small>${tx(d.levels[m.level])}</small></span></button>`)}` : html`<p class="muted">${t('cert.no_member')}</p>` : ''); };
  const choose = m => { who = m; $('#cName', el).value = m.name; pick = pick === 'track' ? pick : m.level; if (pick !== 'track') $(`[name=lv][value="${pick}"]`, el).checked = true; whoBox(); paint(); };
  const f = $('#cf', el);
  $('#cName', el).oninput = () => { if (!who) whoBox(); paint(); };
  $('#cWho', el).onclick = e => { const b = e.target.closest('[data-m]'); if (b) choose(d.members.find(m => String(m.id) === b.dataset.m)); else if (e.target.closest('#cChange')) { who = null; $('#cName', el).value = ''; whoBox(); paint(); $('#cName', el).focus(); } };
  $('#cT', el).oninput = e => { track = e.target.value.trim(); paint(); };
  f.onchange = e => { if (e.target.name === 'lv') { pick = e.target.value === 'track' ? 'track' : Number(e.target.value); paint(); } else if (e.target.name === 'col') { color = Number(e.target.value); paint(); } };
  f.onsubmit = async e => {
    e.preventDefault();
    if (!who) { const m = matches($('#cName', el).value.trim()); if (m.length === 1) choose(m[0]); else return toast(t(m.length ? 'cert.pick_one' : 'cert.no_member'), 'err'); }
    if (!$('#cWarn', el).hidden && !(await confirmBox($('#cWarn', el).textContent + ' ' + t('cert.anyway')))) return;
    const body = { userId: who.id, name: $('#cName', el).value.trim(), kind: pick === 'track' ? 'track' : 'level', ...(pick === 'track' ? { title: track, color } : { level: pick }) };
    if (await act($('#cGo', el), () => api('/admin/certificates', { method: 'POST', body }), t('cert.done'))) location.hash = `#/${who.id === state.me.id ? 'profile' : 'u/' + who.id}/certs`;
  };
  $$('[data-rev]', el).forEach(b => b.onclick = async () => { if (await confirmBox(t('cert.revoke_q')) && await act(b, () => api(`/admin/certificates/${b.dataset.rev}/revoke`, { method: 'POST' }), t('saved'))) reload(); });
  whoBox(); paint();
}

// ---------- Announcements ----------
async function announcements(el) {
  mount(el, html`<section class="card"><h3>${icon('megaphone')}${t('adm.announce')}</h3><form class="stack" id="ann">
    <label>${t('adm.ann_title')}<input name="title" required maxlength="120"></label>
    <label>${t('adm.ann_body')}<textarea name="body" rows="4" maxlength="1000"></textarea></label>
    <p class="muted small">${t('adm.ann_hint')}</p><button class="btn primary">${t('adm.send')}</button></form></section>`);
  const f = $('#ann', el);
  f.onsubmit = async e => { e.preventDefault(); if (!(await confirmBox(t('adm.ann_confirm')))) return; if (await act($('button', f), () => api('/admin/announcements', { method: 'POST', body: formData(f) }), t('adm.sent'))) f.reset(); };
}

// ---------- Reports ----------
async function reports(el) {
  const ms = await api('/meetings?scope=all');
  mount(el, html`<div class="grid2">
    <section class="card"><h3>${icon('download')}${t('adm.exports')}</h3><ul class="people">
      <li><span>${t('adm.exp_members')}</span><a class="btn ghost sm" href="/api/admin/export/members" download>CSV</a></li>
      <li><span>${t('adm.exp_points')}</span><a class="btn ghost sm" href="/api/admin/export/points" download>CSV</a></li></ul></section>
    <section class="card"><h3>${t('adm.exp_meeting')}</h3><ul class="people">${ms.map(m => html`<li><span>${tx(m, 'title')} · ${fmtDate(m.date)}</span><a class="btn ghost sm" href="/api/admin/export/meeting/${m.id}" download>CSV</a></li>`)}</ul></section></div>`);
}

// ---------- Levels (super admin) ----------
async function levels(el) {
  const cat = await api('/catalog');
  let lv = cat.levels.map(l => ({ ...l }));
  const draw = () => {
    mount(el, html`<section class="card"><h3>${icon('mountain')}${t('adm.levels')}</h3><p class="muted">${t('adm.levels_hint')}</p><form class="stack" id="lvf">
      ${lv.map((l, i) => html`<div class="lv-edit"><span class="lv-n">${i + 1}</span><input type="number" name="min" value="${l.min_points}" min="0" dir="ltr" ${i === 0 ? 'readonly' : ''} aria-label="${t('adm.min_points')}">
        <input name="ar" value="${l.name_ar}" required maxlength="60" aria-label="${t('adm.name_ar')}"><input name="en" value="${l.name_en}" required maxlength="60" dir="ltr" aria-label="${t('adm.name_en')}">
        ${i > 0 && lv.length > 2 ? html`<button type="button" class="icon-btn" data-rm="${i}" aria-label="${t('delete')}">${icon('x')}</button>` : html`<span></span>`}</div>`)}
      <div class="row between"><button type="button" class="btn ghost" id="addLv" ${lv.length >= 12 ? 'disabled' : ''}>${icon('plus')}${t('adm.add_level')}</button><button class="btn primary">${t('save')}</button></div></form></section>`);
    const f = $('#lvf', el);
    const read = () => { lv = $$('.lv-edit', f).map(r => ({ min_points: Number($('[name=min]', r).value), name_ar: $('[name=ar]', r).value, name_en: $('[name=en]', r).value })); };
    $$('[data-rm]', f).forEach(b => b.onclick = () => { read(); lv.splice(Number(b.dataset.rm), 1); draw(); });
    $('#addLv', f).onclick = () => { read(); lv.push({ min_points: (lv[lv.length - 1].min_points || 0) + 500, name_ar: '', name_en: '' }); draw(); };
    f.onsubmit = async e => { e.preventDefault(); read(); if (await act($('button.primary', f), () => api('/admin/levels', { method: 'PUT', body: lv }), t('saved'))) reload(); };
  };
  draw();
}

// ---------- Settings (super admin) ----------
async function settings(el) {
  const s = await api('/admin/settings');
  mount(el, html`<section class="card"><h3>${icon('settings')}${t('adm.settings')}</h3><form class="stack" id="sf">
    <div class="grid2"><label>${t('adm.club_ar')}<input name="club_name_ar" value="${s.club_name_ar}" maxlength="120"></label><label>${t('adm.club_en')}<input name="club_name_en" value="${s.club_name_en}" maxlength="120" dir="ltr"></label></div>
    <div class="grid2"><label>${t('adm.president_ar')}<input name="president_name" value="${s.president_name}" maxlength="80"></label><label>${t('adm.president_en')}<input name="president_name_en" value="${s.president_name_en || ''}" maxlength="80" dir="ltr"></label></div>
    <div class="grid2"><label>${t('adm.cutoff')}<input type="number" name="cancel_cutoff_hours" value="${s.cancel_cutoff_hours}" min="0" max="720" dir="ltr"></label><label>${t('adm.reminder')}<input type="number" name="reminder_hours" value="${s.reminder_hours}" min="0" max="720" dir="ltr"></label></div>
    <label class="check"><input type="checkbox" name="registration_open" ${s.registration_open === '1' ? 'checked' : ''}>${t('adm.reg_open')}</label>
    <div class="row end"><button class="btn primary">${t('save')}</button></div></form></section>`);
  const f = $('#sf', el);
  f.onsubmit = async e => { e.preventDefault(); if (await act($('button', f), () => api('/admin/settings', { method: 'PATCH', body: formData(f) }), t('saved'))) location.reload(); };
}

// ---------- Audit ----------
async function audit(el) {
  const rows = await api('/admin/audit');
  mount(el, html`<p class="muted">${isSuper() ? t('adm.audit_all') : t('adm.audit_own')}</p>
    ${rows.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('date')}</th><th>${t('adm.by')}</th><th>${t('adm.action')}</th><th>${t('adm.target')}</th><th>${t('adm.details')}</th></tr></thead><tbody>
    ${rows.map(r => html`<tr><td>${new Date(r.created_at).toLocaleString(locale(), { timeZone: 'Asia/Kuwait', dateStyle: 'medium', timeStyle: 'short' })}</td><td>${r.actor_name || '—'}</td><td><code>${r.action}</code></td><td><code>${r.target || ''}</code></td><td><small class="muted mono">${(r.details || '').slice(0, 160)}</small></td></tr>`)}</tbody></table></div>` : empty(t('adm.no_audit'))}`);
}
