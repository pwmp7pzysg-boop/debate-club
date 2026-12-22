// ميدان الحجة — tournaments: teams, judges, rounds with automatic pairing, results, standings, live rooms per match.
import { html, icon, api, S, n, toast, act, modal, confirmBox, copy, setToken, addRecent, pageHead, emptyState, errorState, errText, loadMotions } from './lib.js';
import { pickMotion } from './motions.js';
import { FORMATS, scoreError } from './debate.js';
import { filesPanel, arabicOnly } from '/app/files.js';

export async function tournamentsPage(view) {
  const publicForm = html`<form class="card tc-form" data-tc><h2 class="h3">${icon('eye')}متابعة بطولة برمزها</h2>
    <div class="row"><input name="tc" inputmode="numeric" maxlength="6" placeholder="000000" dir="ltr" aria-label="رمز البطولة"><button class="btn soft">عرض</button></div></form>`;
  if (!S.me) {
    view.innerHTML = String(html`${pageHead('البطولات', 'نظّم بطولة كاملة: فرق، جولات، حكام وترتيب.')}
      <section class="clubcard"><div><h2>إنشاء البطولات لأعضاء النادي</h2><p>سجّل في نادي صناع الحجة لتنشئ بطولاتك وتدير جولاتها. يمكن لأي شخص متابعة بطولة برمزها.</p></div>
        <div class="row"><a class="btn gold" href="/#/register">سجّل في النادي</a><a class="btn ghost-light" href="/#/login">تسجيل الدخول</a></div></section>
      ${publicForm}`);
  } else {
    const list = await api('/arena/tournaments');
    view.innerHTML = String(html`${pageHead('البطولات', 'نظّم بطولة كاملة: فرق، جولات، حكام وترتيب.')}
      <form class="card newt" data-new><label class="field grow"><span>بطولة جديدة</span><input name="name" maxlength="100" placeholder="مثال: بطولة الربيع للمناظرة" required></label>
        <button class="btn primary">${icon('plus')}إنشاء</button></form>
      ${list.length ? html`<ul class="tlist">${list.map(t => html`<li><a href="#/t/${t.id}">${icon('trophy')}<span><b>${t.name}</b>
        <small>${n(t.teams)} فرق · ${n(t.rounds)} جولات · ${t.status === 'finished' ? 'منتهية' : 'جارية'}</small></span>${icon('chevron')}</a></li>`)}</ul>`
        : emptyState('لا توجد بطولات بعد. أنشئ أول بطولة من الأعلى.')}
      ${publicForm}`);
    view.querySelector('[data-new]').onsubmit = async e => {
      e.preventDefault();
      const r = await act(e.target.querySelector('button'), () => api('/arena/tournaments', { method: 'POST', body: { name: e.target.name.value } }));
      if (r) location.hash = '#/t/' + r.id;
    };
  }
  view.querySelector('[data-tc]').onsubmit = e => { e.preventDefault(); const c = e.target.tc.value.trim(); if (/^\d{6}$/.test(c)) location.hash = '#/tc/' + c; else toast('رمز البطولة من 6 أرقام', 'err'); };
}

const teamName = (t, id) => (t.teams.find(x => x.id === id) || {}).name || '—';
const judgeName = (t, id) => (t.judges.find(x => x.id === id) || {}).name || '';

function standingsTable(t) {
  if (!t.standings.length) return emptyState('أضف الفرق لتظهر في الترتيب.');
  return html`<div class="tablewrap"><table class="standings"><thead><tr><th>#</th><th>الفريق</th><th>لعب</th><th>فوز</th><th>النقاط</th><th>الفارق</th></tr></thead>
    <tbody>${t.standings.map((s, i) => html`<tr class="${i < 3 && s.wins ? 'top' + (i + 1) : ''}"><td>${n(i + 1)}</td><td><b>${s.name}</b>${s.members ? html`<small>${s.members}</small>` : ''}</td>
      <td>${n(s.played)}</td><td><b>${n(s.wins)}</b></td><td>${n(s.points)}</td><td dir="ltr">${s.margin > 0 ? '+' : ''}${s.margin}</td></tr>`)}</tbody></table></div>`;
}

function matchRow(t, m, edit) {
  if (m.bye) return html`<li class="match bye"><span class="mt s-prop">${teamName(t, m.prop_team)}</span><span class="muted">استراحة هذه الجولة</span></li>`;
  const res = m.winner ? html`<span class="mres">${icon('trophy')}${teamName(t, m.winner === 'prop' ? m.prop_team : m.opp_team)}${m.prop_score != null ? html` <small dir="ltr">${m.prop_score}–${m.opp_score}</small>` : ''}</span>` : html`<span class="mres pending">بانتظار النتيجة</span>`;
  return html`<li class="match" data-mid="${m.id}">
    <div class="mteams"><span class="mt s-prop ${m.winner === 'prop' ? 'win' : ''}"><small>الموالاة</small>${teamName(t, m.prop_team)}</span><i>×</i>
      <span class="mt s-opp ${m.winner === 'opp' ? 'win' : ''}"><small>المعارضة</small>${teamName(t, m.opp_team)}</span></div>
    <div class="mfoot">${res}${judgeName(t, m.judge_id) ? html`<small class="muted">${icon('gavel')}${judgeName(t, m.judge_id)}</small>` : ''}
      ${m.live_code ? html`<a class="chip live" href="#/room/${m.live_code}"><span class="live-dot"></span>مباشرة <b dir="ltr">${m.live_code}</b></a>` : ''}
      ${edit ? html`<span class="row"><button class="btn ghost sm" data-result>${icon('edit')}النتيجة</button>${!m.winner ? html`<button class="btn soft sm" data-room>${icon('timer')}غرفة مباشرة</button>` : ''}</span>` : ''}</div></li>`;
}

function roundsView(t, edit) {
  const last = t.rounds[t.rounds.length - 1];
  const open = last && last.matches.some(m => !m.bye && !m.winner);
  return html`${edit && t.status !== 'finished' && open ? html`<p class="card muted small">${icon('clock')} سجّل نتائج الجولة ${n(last.number)} لتتمكن من إنشاء الجولة التالية. الترتيب يُحدّث تلقائياً.</p>` : ''}
    ${edit && t.status !== 'finished' && !open ? html`<form class="card stack" data-round><h2 class="h3">${icon('plus')}الجولة ${n(t.rounds.length + 1)}</h2>
      <p class="muted small">${t.rounds.length ? 'تُزاوج الفرق حسب الترتيب الحالي، مع تجنّب تكرار المواجهات وموازنة الجهات.' : 'الجولة الأولى تُزاوج الفرق عشوائياً.'} ${t.teams.length % 2 ? 'عدد الفرق فردي، فيستريح فريق واحد.' : ''}</p>
      <textarea name="motion" rows="2" maxlength="300" placeholder="قضية الجولة…" aria-label="قضية الجولة"></textarea>
      <div class="row wrap between"><span class="row"><button type="button" class="btn ghost sm" data-pick>${icon('bank')}من البنك</button><button type="button" class="btn ghost sm" data-rand>${icon('shuffle')}عشوائية</button></span>
        <button class="btn primary">${icon('shuffle')}أنشئ الجولة والمزاوجات</button></div></form>` : ''}
    ${t.rounds.length ? [...t.rounds].reverse().map((r, idx) => html`<section class="round"><header><h2 class="h3">الجولة ${n(r.number)}</h2>
        ${edit && idx === 0 ? html`<button class="ibtn sm" data-delround="${r.id}" aria-label="حذف الجولة">${icon('trash')}</button>` : ''}</header>
      ${r.motion ? html`<blockquote class="quote">${r.motion}</blockquote>` : ''}
      <ul class="matches">${r.matches.map(m => matchRow(t, m, edit))}</ul></section>`) : emptyState(t.teams.length < 2 ? 'أضف فريقين على الأقل، ثم أنشئ الجولة الأولى.' : 'لا توجد جولات بعد.')}`;
}

function listView(t, edit, kind) {
  const items = kind === 'teams' ? t.teams : t.judges;
  return html`${edit ? html`<form class="card row wrap" data-add="${kind}">
      <input name="name" maxlength="60" placeholder="${kind === 'teams' ? 'اسم الفريق' : 'اسم الحكم'}" aria-label="الاسم" required class="grow">
      ${kind === 'teams' ? html`<input name="members" maxlength="200" placeholder="الأعضاء (اختياري)" aria-label="الأعضاء" class="grow">` : ''}
      <button class="btn primary">${icon('plus')}إضافة</button></form>` : ''}
    ${items.length ? html`<ul class="plain">${items.map(x => html`<li><span>${icon(kind === 'teams' ? 'users' : 'gavel')}<b>${x.name}</b>${x.members ? html`<small class="muted"> — ${x.members}</small>` : ''}</span>
      ${edit ? html`<button class="ibtn sm" data-del="${kind}:${x.id}" aria-label="حذف ${x.name}">${icon('trash')}</button>` : ''}</li>`)}</ul>`
      : emptyState(kind === 'teams' ? 'لا توجد فرق بعد.' : 'لا يوجد حكام بعد. الحكام يُوزّعون على المباريات تلقائياً.')}`;
}

export async function tournamentPage(view, id) {
  if (!S.me) { location.hash = '#/tournaments'; return; }
  let t, tab = 'rounds';
  const load = async () => { t = await api('/arena/tournaments/' + id); draw(); };
  const draw = () => {
    const edit = t.can_edit;
    view.innerHTML = String(html`<a class="back" href="#/tournaments">${icon('back')}البطولات</a>
      ${pageHead(t.name, html`${t.status === 'finished' ? 'بطولة منتهية' : 'بطولة جارية'} · ${n(t.teams.length)} فرق · ${n(t.rounds.length)} جولات`,
        edit ? html`<div class="row"><button class="ibtn" data-rename aria-label="تعديل الاسم">${icon('edit')}</button>
          <button class="btn ghost sm" data-status>${t.status === 'finished' ? 'إعادة فتح' : 'إنهاء البطولة'}</button><button class="ibtn" data-deltour aria-label="حذف البطولة">${icon('trash')}</button></div>` : '')}
      <div class="sharebar"><span>${icon('share')}رمز المتابعة <b dir="ltr">${t.code}</b></span><button class="btn soft sm" data-share>${icon('copy')}نسخ رابط المتابعة</button></div>
      <div class="tabs" role="tablist">${[['rounds', 'الجولات'], ['standings', 'الترتيب'], ['teams', `الفرق (${n(t.teams.length)})`], ['judges', `الحكام (${n(t.judges.length)})`], ...(edit ? [['files', 'الملفات']] : [])].map(([k, l]) =>
        html`<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`)}</div>
      <div class="tabpanel">${tab === 'rounds' ? roundsView(t, edit) : tab === 'standings' ? standingsTable(t) : tab === 'files' ? '' : listView(t, edit, tab)}</div>`);
    if (tab === 'files') { arabicOnly(); filesPanel(view.querySelector('.tabpanel'), { tournamentId: t.id }, { confirm: confirmBox }); }
  };
  await load();
  // After a change is saved, a failed refresh only needs a notice: the page on screen stays usable.
  const reload = () => load().catch(e => toast(errText(e), 'err'));

  view.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; return draw(); }
    if (e.target.closest('[data-share]')) return copy(`${location.origin}/arena/#/tc/${t.code}`, 'نُسخ رابط المتابعة');
    if (e.target.closest('[data-rename]')) {
      const s = modal(html`<h2 class="h2">اسم البطولة</h2><form class="stack" data-f><input name="name" maxlength="100" value="${t.name}" required aria-label="الاسم"><button class="btn primary">حفظ</button></form>`);
      s.el.querySelector('[data-f]').onsubmit = async ev => { ev.preventDefault(); if (await act(ev.target.querySelector('button'), () => api('/arena/tournaments/' + id, { method: 'PATCH', body: { name: ev.target.name.value } }))) { s.close(); reload(); } };
      return;
    }
    const st = e.target.closest('[data-status]');
    if (st) { if (await act(st, () => api('/arena/tournaments/' + id, { method: 'PATCH', body: { status: t.status === 'finished' ? 'open' : 'finished' } }))) reload(); return; }
    if (e.target.closest('[data-deltour]')) {
      if (await confirmBox('حذف البطولة بكل فرقها وجولاتها ونتائجها؟ لا يمكن التراجع.', 'حذف')) { if (await act(null, () => api('/arena/tournaments/' + id, { method: 'DELETE' }))) location.hash = '#/tournaments'; }
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) { const [k, x] = del.dataset.del.split(':'); if (await act(del, () => api(`/arena/tournaments/${id}/${k}/${x}`, { method: 'DELETE' }))) reload(); return; }
    const dr = e.target.closest('[data-delround]');
    if (dr) { if (await confirmBox('حذف الجولة الأخيرة ومزاوجاتها ونتائجها؟', 'حذف')) { if (await act(dr, () => api(`/arena/tournaments/${id}/rounds/${dr.dataset.delround}`, { method: 'DELETE' }))) reload(); } return; }
    if (e.target.closest('[data-pick]')) { const m = await pickMotion(); if (m) view.querySelector('[data-round] textarea').value = m; return; }
    if (e.target.closest('[data-rand]')) { const b = await act(null, () => loadMotions()); if (b && b.motions.length) view.querySelector('[data-round] textarea').value = b.motions[Math.floor(Math.random() * b.motions.length)].text; return; }
    const li = e.target.closest('[data-mid]'); if (!li) return;
    const m = t.rounds.flatMap(r => r.matches).find(x => x.id === +li.dataset.mid);
    const rb = e.target.closest('[data-room]');
    if (rb) {
      const speeches = FORMATS.club.list().map((s, i) => Object.assign({ id: 's' + i }, s));
      const r = await act(rb, () => api(`/arena/tournaments/${id}/matches/${m.id}/room`, { method: 'POST', body: { speeches } }));
      if (r) { setToken(r.code, r.token); addRecent({ code: r.code, prop: teamName(t, m.prop_team), opp: teamName(t, m.opp_team), motion: '' }); location.hash = '#/room/' + r.code; }
      return;
    }
    if (e.target.closest('[data-result]')) resultSheet(t, m, reload);
  });
  view.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (f.matches('[data-add]')) {
      const body = { name: f.name.value }; if (f.members) body.members = f.members.value;
      if (await act(f.querySelector('button'), () => api(`/arena/tournaments/${id}/${f.dataset.add}`, { method: 'POST', body }))) reload();
    }
    if (f.matches('[data-round]')) {
      if (await act(f.querySelector('button.primary'), () => api(`/arena/tournaments/${id}/rounds`, { method: 'POST', body: { motion: f.motion.value } }), 'أُنشئت الجولة')) reload();
    }
  });
}

function resultSheet(t, m, done) {
  const p = teamName(t, m.prop_team), o = teamName(t, m.opp_team);
  const s = modal(html`<h2 class="h2">نتيجة المباراة</h2><form class="stack" data-f>
    <fieldset class="pick2"><legend>الفائز</legend>
      <label class="s-prop"><input type="radio" name="winner" value="prop" ${m.winner === 'prop' ? 'checked' : ''}><span>${p}<small>الموالاة</small></span></label>
      <label class="s-opp"><input type="radio" name="winner" value="opp" ${m.winner === 'opp' ? 'checked' : ''}><span>${o}<small>المعارضة</small></span></label></fieldset>
    <div class="grid2"><label class="field"><span>درجة ${p}</span><input name="ps" type="number" min="0" max="300" value="${m.prop_score ?? ''}" inputmode="numeric"></label>
      <label class="field"><span>درجة ${o}</span><input name="os" type="number" min="0" max="300" value="${m.opp_score ?? ''}" inputmode="numeric"></label></div>
    <label class="field"><span>الحكم</span><select name="judge"><option value="">—</option>${t.judges.map(j => html`<option value="${j.id}" ${m.judge_id === j.id ? 'selected' : ''}>${j.name}</option>`)}</select></label>
    <div class="row between">${m.winner ? html`<button type="button" class="btn ghost" data-clear>مسح النتيجة</button>` : html`<span></span>`}<button class="btn primary">حفظ</button></div></form>`);
  const f = s.el.querySelector('[data-f]');
  f.onsubmit = async e => {
    e.preventDefault();
    if (!f.winner.value) return toast('اختر الفريق الفائز', 'err');
    const bad = scoreError(f.winner.value, f.ps.value, f.os.value);
    if (bad) return toast(errText({ code: bad }), 'err');
    const body = { winner: f.winner.value, prop_score: f.ps.value, opp_score: f.os.value, judgeId: f.judge.value ? +f.judge.value : null };
    if (await act(f.querySelector('button.primary'), () => api(`/arena/tournaments/${t.id}/matches/${m.id}`, { method: 'POST', body }), 'حُفظت النتيجة')) { s.close(); done(); }
  };
  const c = s.el.querySelector('[data-clear]');
  if (c) c.onclick = async () => { if (await act(c, () => api(`/arena/tournaments/${t.id}/matches/${m.id}`, { method: 'POST', body: { winner: null } }))) { s.close(); done(); } };
}

export async function publicTournamentPage(view, code) {
  let t;
  try { t = await api('/arena/t/' + code); } catch (e) { view.innerHTML = String(html`${pageHead('متابعة بطولة')}${errorState(e)}`); return; }
  let tab = 'standings';
  const draw = () => {
    view.innerHTML = String(html`${pageHead(t.name, html`${t.status === 'finished' ? 'بطولة منتهية' : 'بطولة جارية'} · ${n(t.teams.length)} فرق · رمز <b dir="ltr">${t.code}</b>`,
        t.can_edit ? html`<a class="btn soft" href="#/t/${t.id}">${icon('edit')}إدارة</a>` : '')}
      <div class="tabs" role="tablist">${[['standings', 'الترتيب'], ['rounds', 'الجولات']].map(([k, l]) => html`<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`)}</div>
      <div class="tabpanel">${tab === 'standings' ? standingsTable(t) : roundsView(t, false)}</div><div data-files></div>`);
    if (S.me) { arabicOnly(); filesPanel(view.querySelector('[data-files]'), { code }, { title: 'ملفات النتائج', hideEmpty: true }); }
  };
  draw();
  view.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; draw(); } });
}
