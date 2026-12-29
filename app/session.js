// The session board: every role on one page, booked with one tap. The same component is the general page, the booking page
// and the profile section, and it re-reads the server every few seconds, so all three always show the same places.
import { api, state, t, L, tx, html, raw, icon, avatar, num, fmtDate, toast, modal, confirmBox, act, loading, empty, errorBox, errorText, can, formData } from './core.js';

const $ = (s, r) => r.querySelector(s);
const ICON = { president: 'user', moderator: 'flag', coordinator: 'timer', lightning_leader: 'zap', vote_counter: 'vote', debater: 'mic', chief_judge: 'gavel', judge: 'scale' };
const REFRESH_MS = 8000;

// ---------- booking started by a visitor: remembered until they have signed in ----------
export const intent = {
  set(v) { try { sessionStorage.setItem('book', JSON.stringify(Object.assign({ at: Date.now() }, v))); } catch {} },
  get() { try { const v = JSON.parse(sessionStorage.getItem('book')); return v && Date.now() - v.at < 30 * 60000 ? v : null; } catch { return null; } },
  clear() { try { sessionStorage.removeItem('book'); } catch {} },
};
export async function finishIntent() {
  const v = intent.get(); if (!v || !state.me) return false;
  intent.clear();
  try { await api(`/meetings/${v.meeting}/book`, { method: 'POST', body: { role: v.role } }); await booked(v.meeting); return true; }
  catch (e) { toast(errorText(e), 'err'); return false; }
}

export const teamPill = team => team ? html`<span class="team-pill ${team}">${t('team.' + team)}</span>` : '';
export const roleIcon = key => icon(ICON[key]);
const time = m => m.time ? html` · <span dir="ltr">${m.time}</span>` : '';
const shortDay = d => fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long', ...(d.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
export const when = m => html`${shortDay(m.date)}${time(m)}${m.venue ? html` · ${m.venue}` : ''}`;
export const dateBox = m => html`<span class="datebox" aria-hidden="true"><b>${fmtDate(m.date, { day: 'numeric' }).replace(/\D/g, '')}</b><span>${fmtDate(m.date, { month: 'short' })}</span></span>`;

const waits = r => ['moderator', 'coordinator'].includes(r.card) && r.status === 'confirmed' && !r.verified; // booked, but its tools open once an admin approves
async function booked(id) {
  const m = await api('/meetings/' + id); if (!m.my) return;
  // The booking also sent this member a notification.
  state.me.unread = (state.me.unread || 0) + 1; window.dispatchEvent(new Event('club:bell'));
  const box = modal(html`<div class="booked"><span class="booked-ic">${icon('check')}</span><h2>${t('s.booked')}</h2>
    <p class="booked-role">${tx(m.my)}</p><p class="muted">${tx(m, 'title')}<br>${when(m)}</p>
    ${m.my.team ? html`<p>${teamPill(m.my.team)}</p>` : m.my.card === 'debater' ? html`<p>${t('s.teams_later')}</p>` : ''}${waits(m.my) ? html`<p>${t('s.need_ok')}</p>` : ''}
    <button class="btn primary block" data-ok>${t('s.done')}</button></div>`);
  $('[data-ok]', box.el).onclick = box.close;
}

// ---------- shared pieces ----------
const link = p => html`<a href="#/u/${p.id}">${p.name}</a>`;
const names = list => list.map((p, i) => html`${i ? '، ' : ''}${link(p)}`);

// One role, one line: title, places taken, and either a button or the state in words.
function roleRow(m, c) {
  if (c.key === 'president') return html`<li class="rrow fixed"><span class="rrow-ic">${roleIcon(c.key)}</span><div><h3>${tx(c)}</h3><p>${c.fixed_name || '—'}${m.acting ? html` · ${t('s.acting_now', { name: m.acting.name })}` : ''}</p></div>
    <span class="rrow-n"></span><div class="rrow-a"><span class="pill">${t('s.permanent')}</span></div></li>`;
  const open = m.upcoming && m.booking_open, who = c.members.length ? names(c.members) : c.free && c.taken === 0 ? html`<span class="duty">${L(c.duty_en, c.duty_ar)}</span>` : '';
  const action = c.mine ? html`<span class="pill st-confirmed">${icon('check')}${t('s.mine')}</span>`
    : !c.free ? html`<button class="btn ghost sm" disabled>${t('s.full')}</button>`
    : open && !m.my ? html`<button class="btn primary sm" data-book="${c.key}">${t('s.book')}<span class="sr"> ${tx(c)}</span></button>`
    : html`<span class="pill">${open ? t('st.available') : t('s.closed')}</span>`;
  return html`<li class="rrow ${c.mine ? 'mine' : ''} ${c.free ? '' : 'full'}" data-card="${c.key}"><span class="rrow-ic">${roleIcon(c.key)}</span>
    <div><h3>${tx(c)}</h3>${who ? html`<p>${who}</p>` : ''}</div>
    <span class="rrow-n"><b dir="ltr">${num(c.taken)}/${num(c.capacity)}</b>${c.free ? html`<span class="yes">${t('st.available')}</span>` : ''}</span>
    <div class="rrow-a">${action}</div></li>`;
}
const roleList = (m, free) => html`<ul class="rlist">${m.cards.filter(c => !free || (c.free && c.key !== 'president')).map(c => roleRow(m, c))}</ul>`;

const teamCards = m => html`<div class="teams2">${['prop', 'opp'].map(k => html`<div class="t-${k}"><h3>${t('team.' + k)}</h3><ul class="plist">${m.teams[k].map(p => html`<li>${avatar(p, 30)}<span>${link(p)}</span></li>`)}</ul></div>`)}</div>`;

// The member's own booking, wherever it is shown.
function myBooking(m, { title = true } = {}) {
  const r = m.my, state$ = r.status === 'completed' ? html`<span class="pill st-completed">${t('st.completed')}</span>` : r.status === 'pending' ? html`<span class="pill st-pending">${t('st.pending')}</span>` : html`<span class="pill st-confirmed">${icon('check')}${t('s.mine')}</span>`;
  return html`<div class="mybook"><span class="rrow-ic">${roleIcon(r.card)}</span>
    <div><h3>${tx(r)} ${state$} ${r.team ? teamPill(r.team) : r.card === 'debater' && m.upcoming ? html`<span class="pill">${t('s.teams_wait')}</span>` : ''}</h3>
      <p>${title ? html`<a href="#/book/${m.id}">${tx(m, 'title')}</a> · ` : ''}${when(m)}</p>
      ${m.upcoming && waits(r) ? html`<p>${t('s.need_ok')}</p>` : ''}
      ${m.upcoming && r.status !== 'completed' && !r.can_cancel ? html`<p>${t('s.too_late')}</p>` : ''}</div>
    <div class="row">${r.team ? html`<a class="btn ghost sm" href="#/teams/${m.id}">${t('s.see_teams')}</a>` : ''}${title ? html`<a class="btn ghost sm" href="#/book/${m.id}">${t('s.manage')}</a>` : ''}
      ${r.can_cancel && r.status !== 'completed' ? html`<button class="btn text sm" data-cancel="${r.booking_id}">${t('book.cancel')}</button>` : ''}</div></div>`;
}

// What this member's role gives them to do, in one place. The server checks every one of these again.
export function roleTool(m) {
  const k = m.my && m.my.card;
  if (k === 'moderator') return ['#/book/' + m.id, 'flag', t('run.title'), waits(m.my) ? t('s.need_ok') : t('tools.run_d')];
  if (k === 'coordinator') return ['#/timer', 'timer', t('nav.timer'), t('tools.timer_you')];
  if (k === 'vote_counter') return [(m.can_count_votes ? '#/voting/' : '#/vote/') + m.id, 'vote', t('vote.title'), m.can_count_votes ? t('tools.vote_you') : t('tools.vote_wait')];
  if (k === 'lightning_leader') return ['/arena/#/new?format=quick', 'zap', t('tools.quick'), t('tools.quick_you')];
  if (k === 'chief_judge' || k === 'judge') return ['/arena/#/join', 'gavel', t('tools.judge_form'), k === 'chief_judge' ? t('tools.chief_you') : t('tools.judge_you')];
  return null;
}
export const toolCard = ([href, ic, title, sub], yours = '') => html`<a class="tool ${yours ? 'yours' : ''}" href="${href}"><span class="rrow-ic">${icon(ic)}</span><b>${title}</b><small>${yours ? html`${yours}<br>` : ''}${sub}</small></a>`;

function verdictBlock(m) {
  const v = m.verdict;
  if (v) return html`<section class="card verdict"><div class="h-row"><h2>${icon('gavel')}${t('ver.title')}</h2>${m.can_reopen_verdict ? html`<button class="btn text sm" data-run="reopen">${t('ver.reopen')}</button>` : ''}</div>
    <dl><dt>${t('ver.winner')}</dt><dd>${teamPill(v.winner)}</dd>${v.best ? html`<dt>${t('ver.best')}</dt><dd>${link(v.best)}</dd>` : ''}<dt>${t('ver.reason')}</dt><dd>${v.reason}</dd></dl></section>`;
  if (m.can_decide) return html`<section class="card verdict"><h2>${icon('gavel')}${t('ver.title')}</h2><p class="muted">${t('ver.hint')}</p><button class="btn primary" data-verdict>${t('ver.write')}</button></section>`;
  if (m.my && m.my.card === 'chief_judge' && m.today) return html`<p class="note">${icon('gavel')}<span>${m.my.verified ? t('ver.after_teams') : t('ver.need_ok')}</span></p>`;
  return '';
}
function verdictForm(m, done) {
  const box = modal(html`<h2>${t('ver.title')}</h2><form class="stack"><fieldset><legend>${t('ver.winner')}</legend>${['prop', 'opp'].map(k => html`<label class="radio"><input type="radio" name="winner" value="${k}" required>${t('team.' + k)}</label>`)}</fieldset>
    <label>${t('ver.best')}<select name="bestUserId"><option value="">${t('ver.no_best')}</option>${[...m.teams.prop, ...m.teams.opp].map(p => html`<option value="${p.id}">${p.name}</option>`)}</select></label>
    <label>${t('ver.reason')}<textarea name="reason" rows="4" maxlength="1000" required></textarea></label><p class="muted small">${t('ver.final')}</p>
    <div class="row end"><button class="btn primary">${t('ver.announce')}</button></div></form>`);
  const f = $('form', box.el);
  f.onsubmit = async e => { e.preventDefault(); if (await act($('button', f), () => api(`/meetings/${m.id}/verdict`, { method: 'POST', body: formData(f) }), t('ver.done'))) { box.close(); done(); } };
}

// What the session manager needs, in the order they need it.
function runPanel(m) {
  const pub = m.teams.status === 'published', deb = m.cards.find(c => c.key === 'debater'), jud = m.cards.filter(c => ['chief_judge', 'judge'].includes(c.key)).flatMap(c => c.members), n = deb.taken, d = m.draft;
  const side = (k, list) => html`<div class="t-${k}"><h3>${t('team.' + k)}</h3><ul class="plist">${list.map(p => html`<li>${avatar(p, 28)}<span>${p.name}</span></li>`)}</ul></div>`;
  return html`<section class="card runp"><h2>${icon('settings')}${t('run.title')}</h2>
    <div class="run-step"><h3>${t('run.teams')}</h3>
      ${pub ? html`<p>${t('run.published')}</p><div class="row"><a class="btn primary" href="#/teams/${m.id}">${icon('play')}${t('run.reveal')}</a>${can('bookings') ? html`<button class="btn ghost" data-run="reset">${t('run.reset')}</button>` : ''}</div>`
      : d && !d.stale ? html`<p>${t('run.check')}</p><div class="teams2">${side('prop', d.prop)}${side('opp', d.opp)}</div>
        <div class="row"><button class="btn primary" data-run="publish">${icon('check')}${t('run.publish')}</button><button class="btn ghost" data-run="draw">${t('run.redraw')}</button></div>`
      : html`${d ? html`<p class="note">${t('run.stale')}</p>` : ''}<p>${!m.today ? t('run.wait_day') : n < 6 ? t('run.wait_six', { n: num(n) }) : t('run.ready')}</p>
        ${m.today && n && !d ? html`<ul class="plist run-six">${deb.members.map(p => html`<li>${avatar(p, 28)}<span>${p.name}</span></li>`)}</ul>` : ''}<button class="btn primary" data-run="draw" ${!m.today || n < 6 ? 'disabled' : ''}>${icon('users')}${t('run.draw')}</button>`}</div>
    <div class="run-step"><h3>${t('run.judges')}</h3>${jud.length ? html`<ul class="plist">${jud.map(p => html`<li>${avatar(p, 28)}<span>${p.name}</span>${p.chief ? html`<span class="pill st-fixed">${t('s.chief')}</span>` : html`<button class="btn ghost sm" data-chief="${p.booking_id}">${t('run.make_chief')}</button>`}</li>`)}</ul>` : html`<p class="muted">${t('run.no_judges')}</p>`}</div>
    <div class="run-step"><h3>${t('run.booking')}</h3><div class="row"><span>${m.booking_open ? t('run.is_open') : t('run.is_closed')}</span><button class="btn ghost sm" data-run="${m.booking_open ? 'close' : 'open'}">${m.booking_open ? t('adm.close_booking') : t('adm.open_booking')}</button></div></div>
    ${m.is_manager || (m.acting && state.me.role === 'super_admin') ? html`<div class="run-step"><h3>${t('run.acting')}</h3><p class="muted">${t('run.acting_hint')}</p><div class="row">
      ${m.acting ? html`<button class="btn ghost" data-run="acting_off">${t('run.acting_off')}</button>` : html`<button class="btn ghost" data-run="acting_on" ${m.today ? '' : 'disabled'}>${icon('crown')}${t('run.acting_on')}</button>`}
      ${m.can_run_votes ? html`<a class="btn primary" href="#/voting/${m.id}">${icon('vote')}${t('run.votes')}</a>` : ''}</div></div>` : ''}</section>`;
}

const DO = {
  draw: m => ['/teams/draw'], publish: m => ['/teams/publish', { version: m.draft.version }], reset: () => ['/teams/reset'],
  open: () => ['/booking', { open: true }], close: () => ['/booking', { open: false }], acting_on: () => ['/acting', { on: true }], acting_off: () => ['/acting', { on: false }], reopen: () => ['/verdict/reopen'],
};
const ASK = { publish: 'run.publish_sure', reset: 'run.reset_sure', acting_on: 'run.acting_sure', reopen: 'ver.reopen_sure' };

// ---------- the component ----------
// mode: 'list' = every coming session with its roles, 'one' = a single session with its workspace, 'home' and 'profile' = short forms.
// All of them read and write the same bookings, and re-read the server every few seconds.
export function sessionWidget(el, { id = null, mode = id ? 'one' : 'list', extra = null } = {}) {
  let list = null, sig = '', timer = null, dead = false, busy = false, showRoles = false;
  const opened = new Map();
  const load = async () => id ? [await api('/meetings/' + id)] : api(state.me ? '/meetings?scope=upcoming' : '/public/sessions');
  const left = m => m.cards.reduce((n, c) => n + c.free, 0);
  const topic = m => m.topic ? html`<p class="topic">${t('meet.topic')}: <b>${m.topic}</b></p>` : '';
  const shut = m => m.upcoming && !m.booking_open ? html`<p class="note">${icon('lock')}<span>${t('book.closed')}</span></p>` : '';

  function session(m, i) {
    const on = opened.has(m.id) ? opened.get(m.id) : i === 0, n = left(m);
    return html`<section class="card sess"><button class="sess-h" data-open="${m.id}" aria-expanded="${on}" aria-controls="sess-${m.id}">${dateBox(m)}<div><h2>${tx(m, 'title')}</h2><p>${when(m)}</p></div>
        ${m.my ? html`<span class="pill st-confirmed">${icon('check')}${t('s.mine')}</span>` : html`<span class="sess-left"><b>${num(n)}</b>${t('s.places_left')}</span>`}${icon('chevron', 'turn')}</button>
      <div class="sess-b" id="sess-${m.id}" ${on ? '' : raw('hidden')}>${topic(m)}${shut(m)}${m.my ? html`<p class="note ok">${icon('check')}<span>${t('s.your_role_in')}: <b>${tx(m.my)}</b> ${teamPill(m.my.team)}</span>${m.my.can_cancel ? html`<button class="btn text sm" data-cancel="${m.my.booking_id}">${t('book.cancel')}</button>` : ''}</p>` : ''}
        ${roleList(m)}${state.me ? html`<p class="center"><a class="linkish" href="#/book/${m.id}">${t('s.open')}</a></p>` : ''}</div></section>`;
  }
  const bookings = () => list.filter(m => m.my);

  function draw() {
    const m = list[0];
    if (mode === 'profile') {
      const mine = bookings(), next = list.find(x => !x.my && x.booking_open && left(x));
      el.innerHTML = String(html`<section class="card"><div class="h-row"><h2>${t('home.my_booking')}</h2><span class="private">${icon('lock')}${t('prof.private')}</span></div>
        ${mine.map(x => myBooking(x))}
        ${mine.length ? '' : html`<div class="invite-line"><p>${next ? t('s.none_yet') : t(list.length ? 's.all_full' : 'meet.none')}</p>${next ? html`<button class="btn primary" data-show aria-expanded="${showRoles}">${t('home.book')}</button>` : ''}</div>`}
        ${showRoles && next && !mine.length ? html`<p class="muted" style="margin-top:12px">${tx(next, 'title')} · ${when(next)}</p>${roleList(next, true)}` : ''}</section>`);
      return;
    }
    if (!m) { el.innerHTML = String(mode === 'home' ? html`<section class="next"><p class="over">${t('home.next_meeting')}</p><h2>${t('meet.none')}</h2><div class="next-foot"><p>${t('home.none_hint')}</p>${can('meetings') ? html`<a class="btn primary" href="#/admin/meetings">${icon('plus')}${t('adm.new_meeting')}</a>` : ''}</div></section>` : html`<section class="card">${empty(t('meet.none'), can('meetings') ? html`<a class="btn primary" href="#/admin/meetings">${t('adm.new_meeting')}</a>` : '')}</section>`); return; }
    if (mode === 'home') {
      const n = left(m), canBook = m.booking_open && !m.my && n;
      el.innerHTML = String(html`<section class="next"><p class="over">${m.today ? t('home.today') : t('home.next_meeting')}</p><h2>${tx(m, 'title')}</h2>${m.topic ? html`<p class="next-topic">${m.topic}</p>` : ''}
          <ul class="facts"><li>${icon('calendar')}${shortDay(m.date)}</li>${m.time ? html`<li>${icon('timer')}<span dir="ltr">${m.time}</span></li>` : ''}${m.venue ? html`<li>${icon('pin')}${m.venue}</li>` : ''}</ul>
          <div class="next-foot">${canBook ? html`<button class="btn primary big" data-show aria-expanded="${showRoles}">${t('home.book')}</button>` : m.my ? html`<a class="btn primary big" href="#/book/${m.id}">${t('s.open')}</a>` : html`<a class="btn ghost" href="#/book/${m.id}">${t('s.open')}</a>`}
            <p>${m.my ? html`${icon('check')} ${t('s.mine')}: ${tx(m.my)}` : !m.booking_open ? t('book.closed') : n ? html`<b>${num(n)}</b> ${t('home.roles_free')}` : t('s.all_full')}</p></div></section>
        ${showRoles && canBook ? html`<section class="card sess rlist-wrap"><div class="sess-b">${roleList(m, true)}</div></section>` : ''}
        ${(x => x ? toolCard(['#/voting/' + x.id, 'vote', t('vb.title'), t('vb.card')], x.date === m.date ? tx(x, 'title') : `${tx(x, 'title')} · ${shortDay(x.date)}`) : '')(list.find(x => x.can_count_votes))}
        <section class="card"><h2>${t('home.my_booking')}</h2>${bookings().length ? bookings().map(x => myBooking(x)) : html`<p class="muted">${t('home.no_booking')}</p>`}</section>`);
      return;
    }
    if (mode === 'one') {
      const tool = m.upcoming && m.my && roleTool(m);
      el.innerHTML = String(html`<section class="card sess"><header class="sess-h">${dateBox(m)}<div><h1>${tx(m, 'title')}</h1><p>${when(m)}</p></div>${m.upcoming ? html`<span class="sess-left"><b>${num(left(m))}</b>${t('s.places_left')}</span>` : html`<span class="pill">${t('st.held')}</span>`}</header>
          <div class="sess-b">${topic(m)}${m.details ? html`<p class="pre muted">${m.details}</p>` : ''}${m.my ? myBooking(m, { title: false }) : ''}</div></section>
        ${tool && m.my.card !== 'moderator' ? toolCard(tool, t('tools.your_role', { role: tx(m.my) })) : ''}
        ${m.can_count_votes ? toolCard(['#/voting/' + m.id, 'vote', t('vb.title'), t('vb.card')]) : ''}
        ${verdictBlock(m)}
        ${m.can_run && m.upcoming ? runPanel(m) : ''}
        ${m.teams.status === 'published' ? html`<section class="card"><div class="h-row"><h2>${t('run.teams')}</h2><a class="btn ghost sm" href="#/teams/${m.id}">${t('run.reveal')}</a></div>${teamCards(m)}</section>` : ''}
        <section class="card"><h2>${t('hist.roles')}</h2>${shut(m)}${roleList(m)}</section>
        ${extra ? extra(m) : ''}`);
      return;
    }
    el.innerHTML = String(list.map(session).join(''));
  }
  async function refresh(force) {
    if (dead || (busy && !force)) return;
    try {
      const next = await load(); if (dead) return;
      const s = JSON.stringify(next); if (s === sig && !force) return;
      list = next; sig = s;
      // Redrawing keeps the keyboard where it was.
      const at = document.activeElement, key = el.contains(at) && ['book', 'cancel', 'open', 'show', 'run'].find(k => at.dataset[k] !== undefined), val = key && at.dataset[key];
      draw(); if (key) el.querySelector(`[data-${key}="${val}"]`)?.focus({ preventScroll: true });
    } catch (e) { if (!list && !dead) el.innerHTML = String(errorBox(e)); }
  }
  el.onclick = async e => {
    const q = x => e.target.closest(`[data-${x}]`), book = q('book'), cancel = q('cancel'), run = q('run'), chief = q('chief'), open = q('open');
    if (!list || !list.length) return;
    if (open) { const k = Number(open.dataset.open), on = open.getAttribute('aria-expanded') !== 'true'; opened.set(k, on); open.setAttribute('aria-expanded', on); $('#sess-' + k, el).hidden = !on; return; }
    if (q('show')) { showRoles = !showRoles; draw(); $('[data-show]', el)?.focus({ preventScroll: true }); return; }
    if (q('verdict')) return verdictForm(list[0], () => refresh(true));
    if (!book && !cancel && !run && !chief) return;
    // The button belongs to one session: the one it is drawn in.
    const box = e.target.closest('.sess')?.querySelector('[data-open]');
    const m = mode === 'list' ? list.find(x => String(x.id) === box?.dataset.open) : mode === 'profile' && book ? list.find(x => !x.my && x.booking_open && left(x)) : list[0];
    if (book && !state.me) { const c = m.cards.find(x => x.key === book.dataset.book); intent.set({ meeting: m.id, role: c.key, name_en: c.name_en, name_ar: c.name_ar }); location.hash = '#/login'; return; }
    busy = true;
    try {
      if (book) {
        // Two taps, or a place taken a moment ago: the server decides, and the board shows what is true now.
        const ok = await act(book, () => api(`/meetings/${m.id}/book`, { method: 'POST', body: { role: book.dataset.book } }));
        if (ok) showRoles = false; await refresh(true); if (ok) await booked(m.id);
      } else if (cancel) {
        if (await confirmBox(t('book.cancel_confirm'), t('book.cancel'))) { await act(cancel, () => api(`/bookings/${cancel.dataset.cancel}/cancel`, { method: 'POST' }), t('book.cancelled')); await refresh(true); }
      } else if (chief) { await act(chief, () => api(`/meetings/${m.id}/chief`, { method: 'POST', body: { bookingId: Number(chief.dataset.chief) } }), t('saved')); await refresh(true); }
      else {
        const k = run.dataset.run, [path, body] = DO[k](m);
        if (ASK[k] && !(await confirmBox(t(ASK[k])))) return;
        const ok = await act(run, () => api(`/meetings/${m.id}${path}`, { method: 'POST', body: body || {} }), k === 'draw' ? null : t('saved'));
        if (ok && k === 'publish') { location.hash = '#/teams/' + m.id; return; }
        await refresh(true);
      }
    } finally { busy = false; }
  };
  el.innerHTML = String(loading());
  const wake = () => { if (!document.hidden) refresh(); };
  document.addEventListener('visibilitychange', wake);
  timer = setInterval(() => { if (!el.isConnected) return stop(); if (!document.hidden && !document.querySelector('.modal-wrap')) refresh(); }, REFRESH_MS);
  function stop() { dead = true; clearInterval(timer); document.removeEventListener('visibilitychange', wake); }
  const ready = refresh();
  return { cleanup: stop, ready };
}

// ---------- the club's poster: the debaters, the lettering, and whatever the page adds under it ----------
export const poster = (inner = '', cls = '') => html`<section class="poster ${cls}"><div class="poster-art" aria-hidden="true"></div><div class="poster-in">
  <h1><span class="poster-club" aria-hidden="true">${L('Club', 'نادي')}</span><img src="/app/art/wordmark-light.webp" width="1155" height="410" alt="${L(state.setup.club.en, state.setup.club.ar)}"></h1><p class="poster-tag">${t('slogan')}</p>${inner}</div></section>`;
// Illustrated links, as on the poster.
export const artCards = list => html`<nav class="acards" aria-label="${t('nav.quick')}">${list.map(([href, art, title, text, go]) => html`<a class="acard" href="${href}"><div><b>${title}</b><p>${text}</p><span class="btn ghost sm">${go}</span></div><img src="/app/art/${art}.webp" width="400" height="400" alt="" loading="lazy"></a>`)}</nav>`;

// ---------- the general page for visitors: what is on, what is free, one button to sign in ----------
export function publicPage(app) {
  const club = L(state.setup.club.en, state.setup.club.ar);
  app.innerHTML = String(html`<header class="top"><div class="top-in"><a class="brand" href="#/"><span class="wm" aria-hidden="true"></span><span class="sr">${club}</span></a>
      <div class="top-actions"><button class="icon-btn" data-lang aria-label="${t('lang.switch')}">${state.lang === 'ar' ? 'EN' : 'ع'}</button>
      <a class="btn primary sm" href="#/login">${t('auth.login_title')}</a></div></div></header>
    <main id="main">${poster(html`<div class="poster-a">${state.setup.registrationOpen ? html`<a class="btn primary big" href="#/register">${t('pub.join')}</a>` : html`<a class="btn primary big" href="#/login">${t('auth.login_title')}</a>`}<button class="btn ghost big" data-explore>${t('pub.explore')}</button></div>`)}
      <div class="pub"><h2 class="ruled" id="coming" tabindex="-1">${t('s.coming')}</h2><div id="board"></div>
      <h2 class="ruled">${t('nav.tools')}</h2>${artCards([['/session.html', 'talk', t('nav.guide'), t('tools.guide_d'), t('go.guide')], ['#/timer', 'mic', t('nav.timer'), t('tools.timer_d'), t('go.timer')], ['/arena/', 'trophy', t('nav.arena'), t('tools.arena_d'), t('go.arena')]])}</div></main>`);
  $('[data-explore]', app).onclick = () => { const h = $('#coming', app); h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); h.focus({ preventScroll: true }); };
  $('[data-lang]', app).onclick = () => { state.lang = state.lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('lang', state.lang); document.documentElement.lang = state.lang; document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr'; window.dispatchEvent(new Event('hashchange')); };
  return sessionWidget($('#board', app));
}
