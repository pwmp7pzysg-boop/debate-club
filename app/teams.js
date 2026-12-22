// The team reveal: names are announced one by one, on the hall's screen or on each member's phone.
import { api, state, t, tx, html, icon, avatar, num, loading, errorBox } from './core.js';
import { audio, chime } from './fx.js';

const $ = (s, r) => r.querySelector(s);

export async function teamsPage(el, id) {
  let m, order = [], shown = 0, dead = false, timer = null;
  document.documentElement.dataset.theme = 'stage';
  const cleanup = () => { dead = true; clearInterval(timer); document.removeEventListener('keydown', onKey); document.documentElement.dataset.theme = 'light'; };
  const frame = body => { el.innerHTML = String(html`<div class="reveal tr"><header class="rv-h"><a class="icon-btn" href="#/book/${id}" aria-label="${t('close')}">${icon('x')}</a><div><small>${m ? tx(m, 'title') : ''}</small><b>${t('tr.title')}</b></div><span class="rv-n" dir="ltr">${order.length ? `${num(shown)} / ${num(order.length)}` : ''}</span></header>${body}</div>`); };

  function draw(center) {
    const done = shown >= order.length, open = order.slice(0, shown), mine = order.find(p => p.id === state.me.id);
    const col = k => html`<section class="tr-col ${k}"><h2>${t('team.' + k)}</h2><ol>${open.filter(p => p.team === k).map(p => html`<li class="${p === mine ? 'me' : ''}">${avatar(p, 36)}<span>${p.name}</span>${p === mine ? html`<span class="pill">${t('tr.me')}</span>` : ''}</li>`)}${Array.from({ length: m.teams[k].length - open.filter(p => p.team === k).length }, () => html`<li class="wait"><span aria-label="${t('tr.hidden')}">—</span></li>`)}</ol></section>`;
    frame(html`<div class="tr-body"><div class="tr-stage" id="trStage" aria-live="polite">${center || (done ? html`<p class="tr-big">${mine ? t('tr.you', { team: t('team.' + mine.team) }) : t('tr.done')}</p>` : html`<p class="tr-big">${t('tr.start')}</p>`)}</div>
      <div class="rv-actions">${done ? html`<button class="btn ghost" id="trAgain">${icon('reset')}${t('tr.again')}</button><a class="btn primary" href="#/book/${id}">${t('s.done')}</a>` : html`<button class="btn primary big" id="trNext">${t('tr.next')}</button><button class="btn ghost" id="trAll">${t('tr.all')}</button>`}</div>
      <div class="tr-cols">${col('prop')}${col('opp')}</div></div>`);
    const on = (s, f) => { const b = $(s, el); if (b) b.onclick = f; };
    on('#trNext', next); on('#trAll', () => { shown = order.length; draw(); }); on('#trAgain', () => { shown = 0; draw(); $('#trNext', el).focus(); });
  }
  function next() {
    if (shown >= order.length) return;
    const p = order[shown++];
    audio(); chime();
    draw(html`<div class="tr-one ${p.team}">${avatar(p, 72)}<p class="tr-big">${p.name}</p><p class="tr-team">${t('team.' + p.team)}</p></div>`);
    if (shown < order.length) $('#trNext', el).focus();
  }
  const onKey = e => { if (e.key === ' ' && !e.target.closest('button, a')) { e.preventDefault(); next(); } };
  document.addEventListener('keydown', onKey);

  async function load() {
    m = await api('/meetings/' + id); if (dead) return;
    if (m.teams.status !== 'published') { frame(html`<div class="rv-body"><div class="rv-wait">${icon('users')}<p>${t('tr.wait')}</p><p class="muted">${t('tr.wait_hint')}</p></div></div>`); return; }
    clearInterval(timer);
    order = [...m.teams.prop.map(p => ({ ...p, team: 'prop' })), ...m.teams.opp.map(p => ({ ...p, team: 'opp' }))];
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    draw();
  }
  el.innerHTML = String(html`<div class="reveal">${loading()}</div>`);
  // Members who open this early see the reveal start by itself once the teams are announced.
  timer = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 4000);
  try { await load(); } catch (e) { cleanup(); el.innerHTML = String(errorBox(e)); }
  return { cleanup };
}
