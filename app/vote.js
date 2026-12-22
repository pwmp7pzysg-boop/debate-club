// Live voting: members' ballot, a guest-friendly single poll page, and the admins' winner reveal screen.
import { api, state, t, L, tx, html, icon, avatar, num, fmtDay, toast, act, loading, empty, errorBox, isAdmin, can, ApiError } from './core.js';
import { mount, pollResultBlock } from './pages.js';
import { chime, audio } from './fx.js';

const $ = (s, r = document) => r.querySelector(s);
const pollLink = p => `${location.origin}/#/poll/${p.id}`;

function ballot(p, run, announce) {
  const voted = p.my_vote != null;
  const open = p.status === 'open';
  const showRes = p.results && (p.status === 'published' || isAdmin() || run);
  return html`<article class="card poll s-${p.status}" data-poll="${p.id}">
    <div class="card-h"><h2>${tx(p, 'title')}</h2><span class="pill st-${p.status}">${t('poll.' + p.status)}</span></div>
    ${open && !voted ? html`<div class="opts">${p.options.map(o => html`<button class="opt" data-vote="${o.id}">${o.user_id ? avatar({ name: o.label, avatar: o.avatar }, 36) : html`<span class="opt-ic">${icon('flag')}</span>`}<span>${o.label}</span></button>`)}</div>`
      : voted ? html`<p class="note ok">${icon('check')} ${t('vote.thanks', { choice: (p.options.find(o => o.id === p.my_vote) || {}).label || '' })}</p>`
      : p.status === 'closed' ? html`<p class="muted">${t('vote.closed_wait')}</p>` : ''}
    ${showRes ? html`${p.status !== 'published' ? html`<p class="eyebrow">${icon('eye')} ${t('vote.admin_live')}</p>` : ''}${pollResultBlock(p)}` : ''}
    ${open ? html`<div class="row"><button class="btn ghost sm" data-copy="${pollLink(p)}">${icon('share')}${t('vote.copy_link')}</button></div>` : ''}
    ${run && p.status !== 'published' ? html`<div class="row">${open ? html`<button class="btn ghost sm" data-poll-do="close">${t('vote.do_close')}</button>` : html`<button class="btn ghost sm" data-poll-do="open">${t('vote.do_open')}</button>`}${p.status === 'closed' && announce ? html`<button class="btn primary sm" data-poll-do="publish">${t('vote.publish')}</button>` : ''}</div>` : ''}
  </article>`;
}

export async function votePage(el, meetingId) {
  mount(el, loading());
  let m, polls;
  const load = async () => { [m, polls] = await Promise.all([api('/meetings/' + meetingId), api(`/meetings/${meetingId}/polls`)]); };
  await load();
  const draw = () => mount(el, html`<a class="back" href="#/book/${m.id}">${icon('chevron', 'flip')}${tx(m, 'title')}</a>
    <header class="page-h"><h1>${icon('vote')}${t('vote.title')}</h1><p class="muted">${tx(m, 'title')} · ${fmtDay(m.date)}</p></header>
    ${isAdmin() || m.can_run_votes ? html`<div class="row"><a class="btn primary" href="#/reveal/${m.id}">${icon('trophy')}${t('vote.reveal')}</a>${can('voting') ? html`<a class="btn ghost" href="#/admin/voting/${m.id}">${icon('settings')}${t('vote.manage')}</a>` : m.can_run_votes && !polls.length ? html`<button class="btn ghost" data-std>${t('vote.std')}</button>` : ''}</div>` : ''}
    ${polls.length ? html`<div class="polls">${polls.map(p => ballot(p, m.can_count_votes && !can('voting'), m.can_run_votes))}</div>` : empty(t('vote.none'))}`);
  draw();
  el.addEventListener('click', async e => {
    const v = e.target.closest('[data-vote]'), c = e.target.closest('[data-copy]');
    if (c) { navigator.clipboard.writeText(c.dataset.copy).then(() => toast(t('copied'))); return; }
    const d = e.target.closest('[data-poll-do]'), std = e.target.closest('[data-std]');
    if (d || std) { if (await act(d || std, () => api(d ? `/admin/polls/${d.closest('[data-poll]').dataset.poll}/${d.dataset.pollDo}` : `/admin/meetings/${meetingId}/polls/standard`, { method: 'POST' }), t('saved'))) { await load(); draw(); } return; }
    if (!v) return;
    const pid = v.closest('[data-poll]').dataset.poll;
    if (await act(v, () => api(`/polls/${pid}/vote`, { method: 'POST', body: { optionId: Number(v.dataset.vote) } }), t('vote.recorded'))) { await load(); draw(); }
  });
  // Keep statuses fresh while the page is open (polls open and close during the session).
  const timer = setInterval(async () => { if (!el.isConnected || location.hash !== `#/vote/${meetingId}`) return clearInterval(timer); if (document.hidden || el.querySelector(':focus')) return; try { await load(); draw(); } catch {} }, 8000);
}

// Single poll, open to guests when the poll allows it (audience voting from a shared link).
export async function pollPage(el, id) {
  const club = L(state.setup.club.en, state.setup.club.ar);
  mount(el, html`<div class="poll-page">${loading()}</div>`);
  let p;
  const draw = () => mount(el, html`<div class="poll-page">
    <header class="pp-h"><img src="/_blob/38eb2fcc9b7da301b5838fcb67aa5538" alt=""><div><b>${club}</b>${p.meeting ? html`<small>${L(p.meeting.title_en, p.meeting.title_ar)}</small>` : ''}</div>
      <button class="icon-btn" id="ppLang">${state.lang === 'ar' ? 'EN' : 'ع'}</button></header>
    ${ballot(p)}
    ${state.me ? html`<p class="center"><a href="#/vote/${p.meeting_id}">${t('vote.all_polls')}</a></p>` : ''}</div>`);
  const load = async () => { p = await api('/polls/' + id); draw(); };
  try { await load(); } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.hash = '#/login'; return; }
    return mount(el, html`<div class="poll-page">${errorBox(e)}</div>`);
  }
  el.onclick = async e => {
    if (e.target.closest('#ppLang')) { state.lang = state.lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('lang', state.lang); document.documentElement.lang = state.lang; document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr'; return draw(); }
    const c = e.target.closest('[data-copy]'); if (c) { navigator.clipboard.writeText(c.dataset.copy).then(() => toast(t('copied'))); return; }
    const v = e.target.closest('[data-vote]'); if (!v) return;
    if (await act(v, () => api(`/polls/${id}/vote`, { method: 'POST', body: { optionId: Number(v.dataset.vote) } }), t('vote.recorded'))) await load();
  };
  const timer = setInterval(() => { if (!location.hash.startsWith('#/poll/')) return clearInterval(timer); if (!document.hidden) load().catch(() => {}); }, 6000);
}

// Admin reveal screen: full-screen stage, one poll at a time; the winner's name appears with a short chime.
export async function revealPage(el, meetingId) {
  document.documentElement.dataset.theme = 'stage';
  mount(el, html`<div class="reveal">${loading()}</div>`);
  const [m, all] = await Promise.all([api('/meetings/' + meetingId), api(`/meetings/${meetingId}/polls`)]);
  if (!isAdmin() && !m.can_run_votes) { document.documentElement.dataset.theme = 'light'; location.hash = '#/'; return; }
  const polls = all.filter(p => p.status !== 'draft');
  let i = 0, busy = false;
  const revealed = new Set();
  const stage = () => {
    const p = polls[i];
    mount(el, html`<div class="reveal">
      <header class="rv-h"><a class="icon-btn" href="#/vote/${m.id}" aria-label="${t('close')}">${icon('x')}</a>
        <div><small>${tx(m, 'title')}</small><b>${t('vote.reveal')}</b></div>
        <span class="rv-n" dir="ltr">${polls.length ? `${num(i + 1)} / ${num(polls.length)}` : ''}</span></header>
      ${!p ? html`<div class="rv-body">${empty(t('vote.none'))}</div>` : html`<div class="rv-body">
        <p class="rv-cat">${tx(p, 'title')}</p>
        <div class="rv-stage" id="rvStage">${revealed.has(p.id) ? winnerHtml(p) : html`<div class="rv-wait">${icon('trophy')}<p>${p.status === 'open' ? t('vote.still_open') : t('vote.ready')}</p><p class="muted">${t('vote.total', { n: num(p.results ? p.results.total : 0) })}</p></div>`}</div>
        <div class="rv-actions">
          <button class="btn ghost" id="rvPrev" ${i === 0 ? 'disabled' : ''}>${icon('prev')}${t('prev')}</button>
          ${revealed.has(p.id) ? '' : html`<button class="btn primary big" id="rvGo" ${!p.results || !p.results.total ? 'disabled' : ''}>${icon('trophy')}${t('vote.reveal_winner')}</button>`}
          <button class="btn ghost" id="rvNext" ${i >= polls.length - 1 ? 'disabled' : ''}>${t('next')}${icon('next')}</button>
        </div>
        ${revealed.has(p.id) && (can('voting') || m.can_run_votes) && p.status !== 'published' ? html`<p class="center"><button class="btn ghost sm" id="rvPublish">${icon('megaphone')}${t('vote.publish')}</button></p>` : ''}
      </div>`}</div>`);
    const go = id => $(id, el);
    go('#rvPrev') && (go('#rvPrev').onclick = () => { i--; stage(); });
    go('#rvNext') && (go('#rvNext').onclick = () => { i++; stage(); });
    go('#rvGo') && (go('#rvGo').onclick = () => reveal(p));
    go('#rvPublish') && (go('#rvPublish').onclick = async e => {
      const r = await act(e.currentTarget, () => api(`/admin/polls/${p.id}/publish`, { method: 'POST' }), t('vote.published'));
      if (r) { p.status = 'published'; stage(); }
    });
  };
  const winnerHtml = p => {
    const r = p.results, wins = r.options.filter(o => r.winners.includes(o.id)), max = Math.max(1, ...r.options.map(o => o.votes));
    return html`<div class="rv-winner">
      ${wins.length > 1 ? html`<p class="rv-tie">${t('vote.tie')}</p>` : ''}
      <div class="rv-names">${wins.map(o => html`<div class="rv-name">${o.user_id ? avatar({ name: o.label, avatar: o.avatar, theme: 'gold' }, 120, 'ring') : html`<span class="rv-team">${icon('flag')}</span>`}<h2>${o.label}</h2></div>`)}</div>
      <div class="rv-bars">${r.options.slice().sort((a, b) => b.votes - a.votes).map(o => html`<div class="rv-bar ${r.winners.includes(o.id) ? 'win' : ''}"><span>${o.label}</span><i style="--w:${Math.round(o.votes / max * 100)}%"></i><b>${num(o.votes)}</b></div>`)}</div>
      <p class="muted">${t('vote.total', { n: num(r.total) })}</p></div>`;
  };
  async function reveal(p) {
    if (busy) return; busy = true;
    // Fresh results right before the reveal.
    try { const fresh = await api(`/meetings/${meetingId}/polls`); const f = fresh.find(x => x.id === p.id); if (f) Object.assign(p, f); } catch {}
    const box = $('#rvStage', el), btn = $('#rvGo', el);
    if (btn) btn.disabled = true;
    audio();
    const names = p.options.map(o => o.label);
    box.innerHTML = '<div class="rv-shuffle"><span></span></div>';
    const span = box.querySelector('span');
    const t0 = performance.now();
    await new Promise(res => {
      const tick = () => {
        const k = (performance.now() - t0) / 900;
        if (k >= 1) return res();
        span.textContent = names[Math.floor(Math.random() * names.length)] || '…';
        setTimeout(tick, 60 + k * 180);
      };
      tick();
    });
    revealed.add(p.id);
    busy = false;
    stage();
    chime();
  }
  const onKey = e => {
    if (e.target.closest('input, textarea')) return;
    if (e.key === ' ' || e.key === 'Enter') { const b = $('#rvGo', el); if (b && !b.disabled) { e.preventDefault(); b.click(); } }
    const fwd = state.lang === 'ar' ? 'ArrowLeft' : 'ArrowRight', back = state.lang === 'ar' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === fwd && i < polls.length - 1) { i++; stage(); }
    if (e.key === back && i > 0) { i--; stage(); }
  };
  document.addEventListener('keydown', onKey);
  stage();
  return { cleanup() { document.removeEventListener('keydown', onKey); document.documentElement.dataset.theme = 'light'; } };
}
