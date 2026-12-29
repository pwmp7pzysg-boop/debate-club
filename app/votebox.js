// The session's votes on one page: pick the day on the calendar, then each part of the session has its own names and its own code, shown when that part ends.
// The count is shown only to the approved timekeeper for that session; the server sends it to nobody else.
import { api, state, t, tx, L, html, raw, icon, num, locale, fmtDay, toast, act, loading, empty, can, confirmBox } from './core.js';
import { mount, pollResultBlock } from './pages.js';
import { qrSvg } from './qr.js';

const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuwait' }).format(new Date());

export async function voteBox(el, id) {
  mount(el, loading());
  const [up, past, people] = await Promise.all([api('/meetings?scope=upcoming'), api('/meetings?scope=past'), api('/members')]);
  const list = [...new Map([...past, ...up].map(m => [m.id, m])).values()].filter(m => m.can_count_votes);
  if (!list.length && !can('voting')) return mount(el, html`<header class="page-h"><h1>${t('vb.title')}</h1></header><section class="card">${empty(t('vb.not_yours'))}</section>`);
  // On this Mac the address is "localhost", which a phone can't open: use the Mac's address on the network instead.
  let base = location.origin, local = false;
  if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) { local = true; try { base = (await api('/arena/host')).lan || base; } catch {} }
  const link = p => `${base}/#/poll/${p.id}`;

  const near = list.slice().sort((a, b) => a.date.localeCompare(b.date));
  let m = list.find(x => String(x.id) === String(id)) || near.find(x => x.date >= today()) || near[near.length - 1] || null;
  let day = m ? m.date : today(), [cy, cm] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1];
  let d = null, names = null, dirty = new Set(), dead = false, ready = false, sig = '';

  const fill = () => { names = {}; for (const v of d.votes) names[v.kind] = v.poll ? v.poll.options.map(o => o.label) : v.kind === 'best' ? [...d.booked] : v.kind === 'team' ? [L('Proposition', 'الموالاة'), L('Opposition', 'المعارضة')] : []; dirty = new Set(); };
  async function pick(x) {
    m = x; d = null;
    // Not while the page is opening: the router takes a changed address to mean the page was left.
    if (m) { if (ready) history.replaceState(null, '', '#/voting/' + m.id); d = await api(`/meetings/${m.id}/votes`); fill(); sig = JSON.stringify(d); }
    draw();
  }

  function calendar() {
    const first = new Date(Date.UTC(cy, cm, 1)), days = new Date(Date.UTC(cy, cm + 1, 0)).getUTCDate(), f = o => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...o });
    const wd = f({ weekday: 'short' }), full = f({ weekday: 'long', day: 'numeric', month: 'long' });
    return html`<div class="cal"><div class="cal-h"><button class="icon-btn" data-mo="-1" aria-label="${t('prev')}">${icon('prev')}</button><b aria-live="polite">${f({ month: 'long', year: 'numeric' }).format(first)}</b><button class="icon-btn" data-mo="1" aria-label="${t('next')}">${icon('next')}</button></div>
      <div class="cal-g">${[0, 1, 2, 3, 4, 5, 6].map(i => html`<span class="cal-w">${wd.format(new Date(Date.UTC(2023, 0, 1 + i)))}</span>`)}${Array.from({ length: first.getUTCDay() }, () => html`<span></span>`)}
      ${Array.from({ length: days }, (_, i) => { const k = iso(cy, cm, i + 1), has = list.some(x => x.date === k);
        return html`<button class="cal-d ${has ? 'has' : ''} ${k === day ? 'on' : ''} ${k === today() ? 'now' : ''}" data-day="${k}" aria-pressed="${k === day}" aria-label="${full.format(new Date(Date.UTC(cy, cm, i + 1)))}${has ? ' · ' + t('vb.has') : ''}">${i + 1}</button>`; })}</div>
      <p class="cal-key"><i></i>${t('vb.has')}</p></div>`;
  }
  const part = v => {
    const p = v.poll, st = p ? p.status : 'draft', open = d.can_set && ['draft', 'open'].includes(st), fixed = p && p.started ? p.options.map(o => o.label) : [], ready2 = names[v.kind].length >= 2;
    return html`<section class="vb-f s-${st}" data-part="${v.kind}"><div class="vb-fh"><h3>${tx(v, 'title')}</h3><span class="pill st-${st}">${t(st === 'draft' ? 'vb.waiting' : 'poll.' + st)}</span></div>
      <ul class="chips">${names[v.kind].map((n, i) => html`<li><span>${n}</span>${open && !fixed.includes(n) ? html`<button data-rm="${v.kind}" data-i="${i}" aria-label="${t('delete')}: ${n}">${icon('x')}</button>` : ''}</li>`)}</ul>
      ${open ? html`<form class="vb-add" data-add="${v.kind}"><input name="n" maxlength="80" autocomplete="off" ${v.kind === 'team' ? '' : raw('list="vbPeople"')} placeholder="${t(v.kind === 'team' ? 'vb.add_team' : 'vb.add_name')}" aria-label="${t(v.kind === 'team' ? 'vb.add_team' : 'vb.add_name')} — ${tx(v, 'title')}"><button class="btn ghost" aria-label="${t('vb.add')}">${icon('plus')}</button></form>` : ''}
      ${st === 'open' ? html`<div class="vb-code">${raw(qrSvg(link(p), t('vb.scan') + ': ' + tx(v, 'title')))}</div>` : ''}
      <div class="row vb-do">${st === 'draft' ? (d.can_set ? html`<button class="btn primary" data-start="${v.kind}">${icon('vote')}${t('vb.show')}</button>` : ready2 ? html`<button class="btn primary" data-do="open" data-id="${p.id}" data-kind="${v.kind}">${icon('vote')}${t('vb.show')}</button>` : html`<p class="muted">${t('vb.no_names')}</p>`)
        : st === 'open' ? html`<button class="btn primary" data-screen="${v.kind}">${icon('expand')}${t('vb.screen')}</button><button class="btn ghost" data-do="close" data-id="${p.id}">${icon('lock')}${t('vote.do_close')}</button><button class="btn ghost" data-copy="${link(p)}">${icon('share')}${t('vote.copy_link')}</button>`
        : st === 'closed' ? html`<button class="btn ghost" data-do="open" data-id="${p.id}" data-kind="${v.kind}">${t('vb.again')}</button>` : ''}
        ${open && dirty.has(v.kind) ? html`<button class="btn ghost" data-save>${icon('check')}${t('vb.save')}</button>` : ''}</div></section>`;
  };
  const results = () => { const live = d.votes.filter(v => v.poll && v.poll.status !== 'draft' && v.poll.results); if (!live.length) return '';
    return html`<section class="card vb-res"><h2>${icon('eye')}${t(d.can_see ? 'vb.results' : 'vote.results')}</h2>${d.can_see ? html`<p class="muted">${t('vb.only_you')}</p>` : ''}
      <div class="vb-codes">${live.map(v => html`<div>${pollResultBlock(v.poll)}${d.can_see && v.poll.status === 'closed' ? html`<button class="btn primary sm" data-do="publish" data-id="${v.poll.id}">${icon('megaphone')}${t('vote.publish')}</button>` : ''}</div>`)}</div>
      ${d.can_see ? html`<div class="row"><a class="btn ghost" href="#/reveal/${m.id}">${icon('trophy')}${t('vote.reveal')}</a></div>` : ''}</section>`; };

  function draw() {
    const same = list.filter(x => x.date === day), openNow = d && d.votes.some(v => v.poll?.status === 'open');
    mount(el, html`<header class="page-h"><h1>${t('vb.title')}</h1><p class="muted">${t('vb.sub')}</p></header>
      <div class="vb">
        <section class="card vb-day"><h2><span class="vb-n">1</span>${t('vb.step_day')}</h2>${calendar()}
          ${same.length > 1 ? html`<div class="stack">${same.map(x => html`<button class="btn ${m && x.id === m.id ? 'primary' : 'ghost'}" data-m="${x.id}">${tx(x, 'title')}</button>`)}</div>` : ''}
          ${m ? html`<p class="vb-pick">${icon('calendar')}<span><b>${tx(m, 'title')}</b><br>${fmtDay(m.date)}</span></p>` : html`<div class="note"><span>${t('vb.no_session')}</span></div>${can('meetings') ? html`<a class="btn ghost" href="#/admin/meetings">${icon('plus')}${t('adm.new_meeting')}</a>` : ''}`}</section>
        ${d ? html`<section class="card vb-names"><h2><span class="vb-n">2</span>${t('vb.step_names')}</h2>
          <p class="muted">${t('vb.how')}</p>${local && openNow ? html`<p class="note">${icon('lock')}<span>${t(base === location.origin ? 'vb.no_wifi' : 'vb.wifi')}</span></p>` : ''}
          <datalist id="vbPeople">${people.map(p => html`<option value="${p.name}"></option>`)}</datalist>${d.votes.map(part)}</section>` : ''}
      </div>
      ${d ? results() : ''}
      ${d && !d.can_see ? html`<p class="note">${icon('lock')}<span>${d.timekeeper ? t('vb.secret', { name: d.timekeeper }) : t(d.timekeeper_waiting ? 'vb.keeper_waits' : 'vb.no_keeper')}</span></p>` : ''}`);
  }

  // Full screen for the hall: the code of the part that has just ended, under its own title. No counts here.
  function screen(kind) {
    const v = d.votes.find(x => x.kind === kind); if (v?.poll?.status !== 'open') return; screen.close?.();
    const box = document.createElement('div'); box.className = 'qr-screen'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', tx(v, 'title'));
    const back = document.activeElement;
    const close = () => { box.remove(); document.removeEventListener('keydown', key); document.removeEventListener('fullscreenchange', left); if (document.fullscreenElement) document.exitFullscreen(); back?.focus?.(); };
    const left = () => { if (!document.fullscreenElement) close(); };
    const key = e => { if (e.key === 'Escape') close(); };
    box.innerHTML = String(html`<header><span class="wm" aria-hidden="true"></span><b>${t('vb.scan')}</b><button class="icon-btn" data-x aria-label="${t('close')}">${icon('x')}</button></header>
      <div class="qr-all one"><div><h2>${tx(v, 'title')}</h2>${raw(qrSvg(link(v.poll), tx(v, 'title')))}</div></div>`);
    box.onclick = e => { if (e.target.closest('[data-x]')) close(); };
    document.body.append(box); box.querySelector('[data-x]').focus(); document.addEventListener('keydown', key);
    box.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', left), () => {});
    screen.close = () => box.isConnected && close();
  }

  const add = f => { const k = f.dataset.add, got = f.n.value.split(/[\n,،]+/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean).filter(n => !names[k].includes(n)); f.n.value = ''; if (got.length) { names[k].push(...new Set(got)); dirty.add(k); } return got.length; };
  const onSubmit = e => { const f = e.target.closest('[data-add]'); if (!f) return; e.preventDefault(); const k = f.dataset.add; if (add(f)) { draw(); el.querySelector(`[data-add="${k}"] input`)?.focus(); } };
  const onClick = async e => {
    const q = s => e.target.closest(s); let b;
    if ((b = q('[data-mo]'))) { const n = new Date(Date.UTC(cy, cm + Number(b.dataset.mo), 1)); cy = n.getUTCFullYear(); cm = n.getUTCMonth(); const mo = b.dataset.mo; draw(); el.querySelector(`[data-mo="${mo}"]`)?.focus(); }
    else if ((b = q('[data-day]')) || (b = q('[data-m]'))) {
      const x = b.dataset.m ? list.find(y => String(y.id) === b.dataset.m) : list.find(y => y.date === b.dataset.day) || null;
      if (x && m && x.id === m.id && d) return;
      if (dirty.size && !(await confirmBox(t('vb.lose')))) return;
      if (b.dataset.day) day = b.dataset.day;
      dirty = new Set(); await act(b, () => pick(x));
    }
    else if ((b = q('[data-rm]'))) { names[b.dataset.rm].splice(Number(b.dataset.i), 1); dirty.add(b.dataset.rm); draw(); }
    else if ((b = q('[data-start]')) || (b = q('[data-save]'))) {
      const kind = b.dataset.start; el.querySelectorAll('[data-add]').forEach(add); // a name typed but not added yet
      if (kind && names[kind].length < 2) { draw(); return toast(t('err.need_two_options'), 'err'); }
      const body = kind ? { open: kind, [kind]: names[kind] } : {}; for (const k of dirty) body[k] = names[k];
      const r = await act(b, () => api(`/meetings/${m.id}/votes`, { method: 'POST', body }), t('saved'));
      if (r) { d = r; fill(); sig = JSON.stringify(d); } draw();
      if (r && kind) screen(kind);
    }
    else if ((b = q('[data-copy]'))) navigator.clipboard.writeText(b.dataset.copy).then(() => toast(t('copied')), () => toast(b.dataset.copy));
    else if ((b = q('[data-screen]'))) screen(b.dataset.screen);
    else if ((b = q('[data-do]'))) {
      if (b.dataset.do === 'publish' && !(await confirmBox(t('vote.publish_confirm')))) return;
      if (await act(b, () => api(`/admin/polls/${b.dataset.id}/${b.dataset.do}`, { method: 'POST' }), t('saved'))) { const keep = names, was = dirty, kind = b.dataset.kind; d = await api(`/meetings/${m.id}/votes`); fill(); for (const k of was) { names[k] = keep[k]; dirty.add(k); } sig = JSON.stringify(d); draw(); if (kind) screen(kind); }
    }
  };
  el.addEventListener('click', onClick); el.addEventListener('submit', onSubmit);
  const timer = setInterval(async () => {
    if (dead || !m || !d || dirty.size || document.hidden || [...el.querySelectorAll('.vb-add input')].some(i => i.value || i === document.activeElement)) return;
    const mid = m.id; try { const n = await api(`/meetings/${mid}/votes`), s = JSON.stringify(n); if (!dead && !dirty.size && m && m.id === mid && s !== sig) { d = n; sig = s; fill(); draw(); } } catch {}
  }, 5000);
  await pick(m); ready = true;
  return { cleanup() { dead = true; clearInterval(timer); screen.close?.(); el.removeEventListener('click', onClick); el.removeEventListener('submit', onSubmit); } };
}
