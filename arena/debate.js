// ميدان الحجة — create a debate, the live stage (laptop), the phone remote, the judge ballot and the quick timer.
import { html, raw, icon, S, api, loadMotions, settings, saveSettings, tokenFor, setToken, dropToken, device, addRecent, clock, mins, n, toast, errText, act,
  modal, elapsedMs, SIDE, pageHead, emptyState } from './lib.js';
import { pickMotion } from './motions.js';
import { bell, fanfare, confetti, audio } from '/app/fx.js';

const CONFETTI = ['#0a2e5d', '#0f4c92', '#b5491f', '#f4b42b', '#fdeed6', '#a9c9ee'];

// ---------- formats ----------
const sp = (side, label, sec) => ({ side, label, sec });
export const FORMATS = {
  club: { name: 'نظام النادي', hint: '6 متحدثين وكلمتا ختام', list: () => [
    sp('prep', 'وقت التحضير', 300),
    sp('prop', 'المتحدث الأول — الموالاة', 180), sp('opp', 'المتحدث الأول — المعارضة', 180),
    sp('prop', 'المتحدث الثاني — الموالاة', 180), sp('opp', 'المتحدث الثاني — المعارضة', 180),
    sp('prop', 'المتحدث الثالث — الموالاة', 180), sp('opp', 'المتحدث الثالث — المعارضة', 180),
    sp('opp', 'كلمة الختام — المعارضة', 240), sp('prop', 'كلمة الختام — الموالاة', 240)] },
  duo: { name: 'مناظرة ثنائية', hint: 'متحدث لكل فريق مع رد', list: () => [
    sp('prep', 'وقت التحضير', 180), sp('prop', 'الافتتاح — الموالاة', 240), sp('opp', 'الافتتاح — المعارضة', 240),
    sp('prop', 'الرد — الموالاة', 120), sp('opp', 'الرد — المعارضة', 120)] },
  quick: { name: 'مناظرة سريعة', hint: 'دقيقتان لكل كلمة', list: () => [
    sp('prep', 'وقت التحضير', 120), sp('prop', 'الكلمة الأولى — الموالاة', 120), sp('opp', 'الكلمة الأولى — المعارضة', 120),
    sp('prop', 'الكلمة الثانية — الموالاة', 120), sp('opp', 'الكلمة الثانية — المعارضة', 120)] },
};

// ================= New debate =================
export async function newDebatePage(view, query) {
  const bank = await loadMotions().catch(() => ({ motions: [] }));
  const pre = query.get('motion') ? bank.motions.find(m => String(m.id) === query.get('motion')) : null;
  const d = { prop: 'الموالاة', opp: 'المعارضة', motion: pre ? pre.text : '', format: 'club', speeches: FORMATS.club.list() };
  const want = query.get('format'); // e.g. a link straight to a short debate
  if (want && Object.hasOwn(FORMATS, want)) { d.format = want; d.speeches = FORMATS[want].list(); }

  const total = () => d.speeches.reduce((a, s) => a + s.sec, 0);
  const rows = () => html`${d.speeches.map((s, i) => html`<li class="seg-row s-${s.side}" data-i="${i}">
      <span class="dot" aria-hidden="true"></span>
      <input class="lbl" value="${s.label}" maxlength="60" aria-label="اسم الفقرة ${i + 1}" data-f="label">
      <select data-f="side" aria-label="الجهة">${Object.entries(SIDE).map(([k, v]) => html`<option value="${k}" ${s.side === k ? 'selected' : ''}>${v}</option>`)}</select>
      <label class="mins"><input type="number" min="0.5" max="60" step="0.5" value="${mins(s.sec)}" data-f="min" aria-label="الدقائق"><span>د</span></label>
      <button type="button" class="ibtn sm" data-del aria-label="حذف الفقرة">${icon('trash')}</button></li>`)}`;

  view.innerHTML = String(html`${pageHead('مناظرة جديدة', 'أربع خطوات وتبدأ. يمكنك ربط هاتفك بعد البدء.')}
    <form class="wizard" data-form novalidate>
      <section class="step"><h2><span class="num">1</span>الفريقان</h2>
        <div class="teams">
          <label class="team s-prop"><span>الموالاة</span><input name="prop" value="${d.prop}" maxlength="60" required></label>
          <button type="button" class="coin" data-toss aria-label="قرعة الجهات">${icon('coin')}<span>قرعة</span></button>
          <label class="team s-opp"><span>المعارضة</span><input name="opp" value="${d.opp}" maxlength="60" required></label>
        </div>
        <p class="muted small" data-toss-out aria-live="polite">اكتب اسمي الفريقين، ثم اضغط «قرعة» لتحديد الجهات عشوائياً.</p>
      </section>

      <section class="step"><h2><span class="num">2</span>القضية</h2>
        <textarea name="motion" rows="3" maxlength="300" placeholder="يرى هذا المجلس أن…" aria-label="نص القضية">${d.motion}</textarea>
        <div class="row wrap"><button type="button" class="btn soft sm" data-pick>${icon('bank')}من بنك القضايا</button>
          <button type="button" class="btn soft sm" data-rand>${icon('shuffle')}قضية عشوائية</button></div>
      </section>

      <section class="step"><h2><span class="num">3</span>نظام المناظرة</h2>
        <div class="formats" role="radiogroup" aria-label="النظام">${Object.entries(FORMATS).map(([k, f]) => html`<button type="button" role="radio" data-fmt="${k}" aria-checked="${k === d.format}" class="${k === d.format ? 'on' : ''}"><b>${f.name}</b><small>${f.hint}</small></button>`)}</div>
        ${S.me ? html`<div><button type="button" class="btn soft sm" data-booked>${icon('users')}ضع أسماء المتحدثين من حجوزات النادي</button></div>` : ''}
        <ol class="segs" data-segs>${rows()}</ol>
        <div class="row between"><button type="button" class="btn ghost sm" data-add>${icon('plus')}أضف فقرة</button><span class="muted small" data-total>المجموع ${n(Math.round(total() / 60))} دقيقة</span></div>
      </section>

      <section class="step"><h2><span class="num">4</span>ابدأ</h2>
        <p class="muted">ستفتح شاشة المؤقت ويظهر رمز من 4 أرقام. أدخله في هاتفك من «انضم برمز» للتحكم عن بُعد.</p>
        <button class="btn primary lg block" data-go>${icon('play')}ابدأ المناظرة</button>
      </section>
    </form>`);

  const f = view.querySelector('[data-form]');
  const segs = view.querySelector('[data-segs]');
  const redraw = () => { segs.innerHTML = String(rows()); view.querySelector('[data-total]').textContent = `المجموع ${n(Math.round(total() / 60))} دقيقة`; };
  segs.addEventListener('input', e => {
    const li = e.target.closest('[data-i]'); if (!li) return; const s = d.speeches[+li.dataset.i];
    if (e.target.dataset.f === 'label') s.label = e.target.value;
    if (e.target.dataset.f === 'min') { const v = parseFloat(e.target.value); if (v > 0) s.sec = Math.round(v * 60); view.querySelector('[data-total]').textContent = `المجموع ${n(Math.round(total() / 60))} دقيقة`; }
  });
  segs.addEventListener('change', e => {
    const li = e.target.closest('[data-i]'); if (!li || e.target.dataset.f !== 'side') return;
    d.speeches[+li.dataset.i].side = e.target.value; li.className = `seg-row s-${e.target.value}`;
  });
  segs.addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    if (d.speeches.length < 2) return toast('يلزم فقرة واحدة على الأقل', 'err');
    d.speeches.splice(+b.closest('[data-i]').dataset.i, 1); redraw();
  });
  // Speakers whose booking for the next club meeting is confirmed: the first proposition speech is proposition speaker 1, and so on.
  const booked = view.querySelector('[data-booked]');
  if (booked) booked.onclick = async () => {
    const list = await act(booked, () => api('/meetings')); if (!list) return;
    const who = {}; if (list[0]) for (const r of list[0].roles) if (r.member && ['confirmed', 'completed'].includes(r.state)) who[r.role_key] = r.member.name;
    if (!Object.keys(who).some(k => /^(prop|opp)_/.test(k))) return toast(list[0] ? 'لم تُعلن فرق الجلسة القادمة بعد.' : 'لا توجد جلسة قادمة في النادي.', 'err');
    d.format = 'club'; d.speeches = FORMATS.club.list();
    view.querySelectorAll('[data-fmt]').forEach(x => { const on = x.dataset.fmt === 'club'; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
    const at = { prop: 0, opp: 0 };
    for (const s of d.speeches) if (at[s.side] < 3) { const name = who[`${s.side}_${++at[s.side]}`]; if (name) s.label = `${name.slice(0, 40)} — ${s.label.split(' — ')[0]}`; }
    if (!f.motion.value.trim() && list[0].topic) f.motion.value = list[0].topic.slice(0, 300);
    redraw(); toast('أُضيفت أسماء المتحدثين');
  };
  view.querySelector('[data-add]').onclick = () => { if (d.speeches.length >= 20) return; d.speeches.push(sp('free', 'فقرة جديدة', 120)); redraw(); };
  view.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => {
    d.format = b.dataset.fmt; d.speeches = FORMATS[d.format].list();
    view.querySelectorAll('[data-fmt]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
    redraw();
  });
  view.querySelector('[data-toss]').onclick = e => {
    const btn = e.currentTarget, a = f.prop.value.trim() || 'الفريق الأول', b = f.opp.value.trim() || 'الفريق الثاني';
    btn.classList.remove('spin'); void btn.offsetWidth; btn.classList.add('spin');
    setTimeout(() => {
      const swap = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 1;
      f.prop.value = swap ? b : a; f.opp.value = swap ? a : b;
      view.querySelector('[data-toss-out]').innerHTML = String(html`نتيجة القرعة: <b>${f.prop.value}</b> للموالاة، و<b>${f.opp.value}</b> للمعارضة.`);
    }, 700);
  };
  view.querySelector('[data-pick]').onclick = async () => { const t = await pickMotion(); if (t) f.motion.value = t; };
  view.querySelector('[data-rand]').onclick = () => {
    if (!bank.motions.length) return;
    f.motion.value = bank.motions[Math.floor(Math.random() * bank.motions.length)].text;
    f.motion.classList.remove('flash'); void f.motion.offsetWidth; f.motion.classList.add('flash');
  };
  f.onsubmit = async e => {
    e.preventDefault();
    if (d.speeches.some(s => !s.label.trim())) return toast('اكتب اسماً لكل فقرة', 'err');
    const off = [...segs.querySelectorAll('[data-f=min]')].find(i => !(i.valueAsNumber >= 0.5 && i.valueAsNumber <= 60));
    if (off) { toast(errText({ code: 'invalid_sec' }), 'err'); return off.focus(); }
    if ((f.prop.value.trim() || 'الموالاة') === (f.opp.value.trim() || 'المعارضة')) { toast(errText({ code: 'same_team' }), 'err'); return f.opp.focus(); }
    const body = { prop: f.prop.value.trim() || 'الموالاة', opp: f.opp.value.trim() || 'المعارضة', motion: f.motion.value.trim(), speeches: d.speeches.map((s, i) => Object.assign({ id: 's' + i }, s)) };
    const r = await act(view.querySelector('[data-go]'), () => api('/arena/rooms', { method: 'POST', body }));
    if (!r) return;
    setToken(r.code, r.token);
    addRecent({ code: r.code, prop: body.prop, opp: body.opp, motion: body.motion });
    location.hash = '#/room/' + r.code;
  };
}

// ================= Live room engine (shared by the stage and the remote) =================
function liveRoom(code, onRoom, onGone) {
  let es = null, closed = false, offset = 0, retry = 0, notice = 0, lost = false;
  const close = () => { closed = true; es && es.close(); clearTimeout(retry); clearTimeout(notice); };
  const handle = room => {
    if (closed) return;
    if (room.gone) { close(); return onGone(); }
    offset = room.now - Date.now();
    onRoom(room);
  };
  const open = () => {
    es = new EventSource(`/api/arena/rooms/${code}/stream`);
    es.onmessage = e => {
      clearTimeout(notice); notice = 0;
      if (lost) { lost = false; toast('عاد الاتصال'); }
      try { handle(JSON.parse(e.data)); } catch {}
    };
    // The clock keeps counting from timestamps while offline. The browser reconnects by itself after a dropped network,
    // but gives up for good after an error reply, so check the room and open the stream again.
    es.onerror = () => {
      if (closed) return;
      if (!notice) notice = setTimeout(() => { lost = true; toast(errText({ code: 'offline' }), 'err'); }, 4000);
      if (es.readyState === EventSource.CLOSED) retry = setTimeout(check, 3000);
    };
  };
  const check = async () => {
    try { await api('/arena/rooms/' + code); if (!closed) open(); }
    catch (e) { if (closed) return; if (e.status === 404) { close(); onGone(); } else retry = setTimeout(check, 3000); }
  };
  open();
  return { offset: () => offset, set: handle, close };
}

function speechInfo(room, offset, overtime = true) {
  const st = room.state, s = room.speeches[st.i] || room.speeches[0];
  const el = elapsedMs(st, offset) / 1000;
  let rem = s.sec - el;
  if (!overtime && rem < 0) rem = 0;
  const level = rem <= 0 ? 'over' : rem <= 30 ? 'red' : rem <= 60 ? 'amber' : 'ok';
  return { s, el, rem, level, frac: Math.min(1, el / s.sec) };
}
const teamOf = (room, side) => side === 'prop' ? room.prop : side === 'opp' ? room.opp : '';

// Bells: one at the end of the protected first minute, one a minute before the end, two at zero.
function bellWatcher() {
  let key = '', last = null;
  return (room, info, enabled) => {
    const k = `${room.state.i}-${room.state.startedAt}`;
    if (k !== key) { key = k; last = info.el; return null; }
    const prev = last; last = info.el;
    if (!room.state.running || prev === null) return null;
    const crossed = t => prev < t && info.el >= t;
    const isSpeech = info.s.side !== 'prep' && info.s.sec >= 150;
    let rings = 0;
    if (crossed(info.s.sec)) rings = 2;
    else if (isSpeech && (crossed(60) || crossed(info.s.sec - 60))) rings = 1;
    if (rings && enabled) bell(rings);
    return rings || null;
  };
}

async function control(code, action, extra = {}) {
  return asController(code, () => api(`/arena/rooms/${code}/control`, { method: 'POST', body: Object.assign({ token: tokenFor(code), action }, extra) }));
}
// A refused pairing (an old one, for a code now used by another debate) is forgotten, so entering the code pairs again.
async function asController(code, fn) {
  try { return await fn(); } catch (e) { if (e.code === 'not_controller') dropToken(code); throw e; }
}

async function resultSheet(code, room, done) {
  const got = await act(null, () => asController(code, () => api(`/arena/rooms/${code}/ballots`, { method: 'POST', body: { token: tokenFor(code) } })));
  if (!got) return;
  const b = got.ballots;
  const pv = b.filter(x => x.winner === 'prop').length, ov = b.length - pv;
  const avg = k => { const v = b.map(x => x[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, c) => a + c, 0) / v.length) : null; };
  const suggest = pv === ov ? '' : pv > ov ? 'prop' : 'opp'; // a tie is for the chief judge to decide, so nothing is preselected
  const m = modal(html`<h2 class="h2">إعلان النتيجة</h2>
    ${b.length ? html`<div class="tally"><div class="s-prop"><b>${n(pv)}</b><span>${room.prop}</span>${avg('prop_score') != null ? html`<small>متوسط ${n(avg('prop_score'))}</small>` : ''}</div>
      <div class="s-opp"><b>${n(ov)}</b><span>${room.opp}</span>${avg('opp_score') != null ? html`<small>متوسط ${n(avg('opp_score'))}</small>` : ''}</div></div>
      <details class="ballots"><summary>بطاقات الحكام (${n(b.length)})</summary><ul>${b.map(x => html`<li><b>${x.judge}</b> — ${x.winner === 'prop' ? room.prop : room.opp}${x.best ? html` · أفضل متحدث: ${x.best}` : ''}${x.note ? html`<br><small>${x.note}</small>` : ''}</li>`)}</ul></details>`
      : html`<p class="muted small">لم تصل بطاقات حكام بعد. يمكن للحكام إدخال الرمز <b dir="ltr">${code}</b> واختيار «بطاقة الحكم».</p>`}
    <form data-res class="stack">
      <fieldset class="pick2"><legend>الفائز</legend>
        <label class="s-prop"><input type="radio" name="winner" value="prop" ${suggest === 'prop' ? 'checked' : ''}><span>${room.prop}${room.prop !== 'الموالاة' ? html`<small>الموالاة</small>` : ''}</span></label>
        <label class="s-opp"><input type="radio" name="winner" value="opp" ${suggest === 'opp' ? 'checked' : ''}><span>${room.opp}${room.opp !== 'المعارضة' ? html`<small>المعارضة</small>` : ''}</span></label></fieldset>
      <label class="field"><span>أفضل متحدث (اختياري)</span><input name="best" maxlength="60"></label>
      <label class="field"><span>ملاحظة (اختياري)</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
      <button class="btn gold lg block">${icon('trophy')}أعلن الفائز</button></form>`);
  m.el.querySelector('[data-res]').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (!f.winner.value) return toast('اختر الفريق الفائز', 'err');
    const r = await act(f.querySelector('button'), () => asController(code, () => api(`/arena/rooms/${code}/result`, { method: 'POST', body: { token: tokenFor(code), winner: f.winner.value, best: f.best.value, note: f.note.value } })));
    if (r) { m.close(); done && done(r); }
  };
}

async function pairSheet(code) {
  let origin = location.origin;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) { try { const h = await api('/arena/host'); if (h.lan) origin = h.lan; } catch {} }
  const host = origin.replace(/^https?:\/\//, '');
  const url = `${origin}/arena/#/remote/${code}`;
  modal(html`<div class="pair">
    <p class="eyebrow">ربط الهاتف باللابتوب</p>
    <div class="bigcode" dir="ltr" aria-label="رمز الربط">${code.split('').map(c => html`<span>${c}</span>`)}</div>
    <ol class="steps"><li>افتح <b dir="ltr">${host}/arena</b> في متصفح الهاتف.</li><li>اضغط «انضم برمز» وأدخل الرقم أعلاه.</li><li>اختر «جهاز التحكم» للتشغيل والإيقاف، أو «بطاقة الحكم» للتحكيم.</li><li>لجهاز التحكم: اضغط «اسمح» هنا عندما يظهر الرقم نفسه على الشاشتين.</li></ol>
    <p class="muted small">أو افتح الرابط مباشرة: <span dir="ltr" class="mono">${url}</span></p>
    <p class="muted small">${origin !== location.origin ? 'اتصل بشبكة الواي فاي نفسها التي يتصل بها هذا الجهاز.' : 'الهاتف واللابتوب يجب أن يصلا للموقع نفسه.'}</p></div>`);
}

// Devices asking for control, shown above everything on a screen that already has it.
function askPanel(code) {
  const el = document.createElement('div');
  el.className = 'asks'; el.setAttribute('role', 'status'); document.body.appendChild(el);
  let shown = '', turn = 0, timer = 0;
  const draw = asks => {
    const key = asks.map(a => a.id).join();
    if (key === shown) return; shown = key;
    el.innerHTML = String(html`${asks.map(a => html`<div class="ask"><p>جهاز يطلب التحكم بالمؤقت<br><small>تأكد أن هذا الرقم ظاهر على هاتفك:</small></p><b dir="ltr">${a.pin}</b>
      <div><button class="btn gold sm" data-ask="${a.id}" data-allow="1">اسمح</button><button class="btn ghost sm" data-ask="${a.id}">ارفض</button></div></div>`)}`);
  };
  const update = async room => {
    clearTimeout(timer); const mine = ++turn;
    if (!room.asking || !tokenFor(code)) return draw([]);
    try {
      const r = await asController(code, () => api(`/arena/rooms/${code}/asks`, { method: 'POST', body: { token: tokenFor(code) } }));
      if (mine !== turn) return;
      draw(r.asks); if (r.asks.length) timer = setTimeout(() => update(room), 15000); // requests lapse after two minutes
    } catch { if (mine === turn) draw([]); }
  };
  el.onclick = async e => {
    const b = e.target.closest('[data-ask]'); if (!b) return;
    const allow = !!b.dataset.allow;
    const ok = await act(b, () => asController(code, () => api(`/arena/rooms/${code}/asks/${b.dataset.ask}`, { method: 'POST', body: { token: tokenFor(code), allow } })), allow ? 'تم ربط الجهاز' : 'رُفض الطلب');
    shown = ''; update({ asking: 1 }); return ok;
  };
  return { update, close: () => { turn++; clearTimeout(timer); el.remove(); } };
}

// ================= The stage (laptop / projector) =================
export async function roomPage(view, code) {
  let room;
  try { room = await api('/arena/rooms/' + code); }
  catch (e) { view.innerHTML = String(html`<div class="stage-gone">${emptyState(errText(e), html`<a class="btn gold" href="#/">العودة للرئيسية</a>`)}</div>`); return; }
  const isCtl = () => !!tokenFor(code);
  const ring = bellWatcher(), panel = askPanel(code);
  let seenResult = room.status === 'done' ? JSON.stringify(room.result) : null;
  let wake = null;
  const lockScreen = async () => { try { wake = await navigator.wakeLock?.request('screen'); } catch {} };
  lockScreen();
  const onVis = () => { if (document.visibilityState === 'visible') lockScreen(); };
  document.addEventListener('visibilitychange', onVis);

  const draw = () => {
    const st = room.state, s = room.speeches[st.i];
    const done = room.status === 'done' && room.result;
    view.innerHTML = String(html`<div class="stage side-${s.side}" data-stage>
      <header class="stage-top">
        <a class="ibtn ghosty" href="#/" aria-label="الرئيسية">${icon('back')}</a>
        <div class="stage-motion">${room.motion ? html`<p>${room.motion}</p>` : html`<p class="muted">ميدان الحجة</p>`}</div>
        <button class="pairchip" data-pair aria-label="رمز الربط ${code}">${icon('phone')}<span>رمز الربط</span><b dir="ltr">${code}</b></button>
        <button class="ibtn ghosty" data-sound aria-label="الصوت">${icon(settings().sound ? 'sound' : 'mute')}</button>
        <button class="ibtn ghosty" data-full aria-label="ملء الشاشة">${icon('expand')}</button>
      </header>
      <section class="stage-mid" aria-live="off">
        <p class="stage-side">${SIDE[s.side]}${teamOf(room, s.side) && teamOf(room, s.side) !== SIDE[s.side] ? html` · <b>${teamOf(room, s.side)}</b>` : ''}</p>
        <h1 class="stage-label">${s.label}</h1>
        <div class="bigclock" data-clock dir="ltr">0:00</div>
        <div class="bar" aria-hidden="true"><span data-bar></span></div>
        <p class="stage-meta"><span data-state>${st.running ? 'جارٍ' : st.startedAt ? 'متوقف مؤقتاً' : 'جاهز'}</span><span>الفقرة ${n(st.i + 1)} من ${n(room.speeches.length)}</span><span>${n(mins(s.sec))} دقائق</span></p>
      </section>
      <nav class="strip" aria-label="الفقرات">${room.speeches.map((x, i) => html`<button class="chip s-${x.side} ${i === st.i ? 'on' : ''} ${i < st.i ? 'past' : ''}" data-jump="${i}" ${isCtl() ? '' : 'disabled'}>${x.label}</button>`)}</nav>
      ${isCtl() ? html`<footer class="controls">
        <button class="ibtn" data-a="prev" aria-label="الفقرة السابقة">${icon('prev')}</button>
        <button class="ibtn" data-adj="-30" aria-label="إنقاص 30 ثانية" dir="ltr">−30</button>
        <button class="playbtn" data-a="${st.running ? 'pause' : 'start'}" aria-label="${st.running ? 'إيقاف مؤقت' : 'تشغيل'}">${icon(st.running ? 'pause' : 'play')}</button>
        <button class="ibtn" data-adj="30" aria-label="زيادة 30 ثانية" dir="ltr">+30</button>
        <button class="ibtn" data-a="next" aria-label="الفقرة التالية">${icon('next')}</button>
        <button class="ibtn" data-a="reset" aria-label="إعادة الفقرة">${icon('reset')}</button>
        <button class="btn gold sm" data-result>${icon('trophy')}النتيجة</button>
      </footer>` : html`<footer class="controls viewer"><span>${icon('phone')}يُدار المؤقت من جهاز مربوط. ${(room.ballots || []).length ? html`وصلت ${n(room.ballots.length)} بطاقة حكم.` : ''}</span></footer>`}
      ${done ? html`<div class="verdict" role="dialog" aria-label="النتيجة">
        <p class="eyebrow">الفائز</p><h2 class="${room.result.winner === 'prop' ? 's-prop' : 's-opp'}">${room.result.winner === 'prop' ? room.prop : room.opp}</h2>
        ${(room.result.winner === 'prop' ? room.prop : room.opp) !== SIDE[room.result.winner] ? html`<p class="v-side">${SIDE[room.result.winner]}</p>` : ''}
        ${room.result.best ? html`<p class="v-best">${icon('star')}أفضل متحدث: <b>${room.result.best}</b></p>` : ''}
        ${room.result.note ? html`<p class="v-note">${room.result.note}</p>` : ''}
        <div class="row center">${isCtl() ? html`<button class="btn ghost-light" data-reopen>العودة للمؤقت</button>` : ''}<a class="btn gold" href="#/new">مناظرة جديدة</a></div></div>` : ''}
    </div>`);
    tick();
  };

  const tick = () => {
    const stage = view.querySelector('[data-stage]'); if (!stage) return;
    const info = speechInfo(room, live.offset(), settings().overtime);
    stage.querySelector('[data-clock]').textContent = clock(info.rem);
    stage.querySelector('[data-bar]').style.inlineSize = (info.frac * 100) + '%';
    stage.dataset.level = info.level;
    const r = ring(room, info, settings().sound && settings().bells);
    if (r) { stage.classList.remove('pulse'); void stage.offsetWidth; stage.classList.add('pulse'); }
  };

  const live = liveRoom(code, r => {
    room = r; panel.update(r);
    const key = r.status === 'done' ? JSON.stringify(r.result) : null;
    draw();
    if (key && key !== seenResult) { seenResult = key; if (settings().sound) fanfare(); confetti({ colors: CONFETTI }); }
    if (!key) seenResult = null;
  }, () => { view.innerHTML = String(html`<div class="stage-gone">${emptyState('انتهت صلاحية هذه المناظرة.', html`<a class="btn gold" href="#/new">مناظرة جديدة</a>`)}</div>`); });
  draw();
  const timer = setInterval(tick, 200);
  addRecent({ code, prop: room.prop, opp: room.opp, motion: room.motion });

  const doCtl = async (action, extra) => { const r = await act(null, () => control(code, action, { at: room.state.i, ...extra })); if (r) live.set(r); else if (!isCtl()) draw(); };
  const onClick = e => {
    audio();
    const a = e.target.closest('[data-a]'); if (a) return doCtl(a.dataset.a);
    const adj = e.target.closest('[data-adj]'); if (adj) return doCtl('adjust', { seconds: +adj.dataset.adj });
    const j = e.target.closest('[data-jump]'); if (j && isCtl()) return doCtl('jump', { index: +j.dataset.jump });
    if (e.target.closest('[data-pair]')) return pairSheet(code);
    if (e.target.closest('[data-result]')) return resultSheet(code, room, r => live.set(r));
    if (e.target.closest('[data-reopen]')) return doCtl('reopen');
    if (e.target.closest('[data-full]')) { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); return; }
    if (e.target.closest('[data-sound]')) {
      saveSettings({ sound: !settings().sound });
      if (settings().sound) bell(1); draw();
    }
  };
  const onKey = e => {
    if (!isCtl() || e.target.closest('input, textarea, select, .asks') || document.querySelector('.sheet-wrap')) return;
    if (e.code === 'Space') { e.preventDefault(); doCtl(room.state.running ? 'pause' : 'start'); }
    else if (e.key === 'ArrowLeft') doCtl('next');
    else if (e.key === 'ArrowRight') doCtl('prev');
    else if (e.key === 'r' || e.key === 'R') doCtl('reset');
    else if (e.key === 'f' || e.key === 'F') document.documentElement.requestFullscreen?.().catch(() => {});
  };
  view.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  return () => {
    clearInterval(timer); live.close(); panel.close(); view.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVis); try { wake && wake.release(); } catch {}
  };
}

// ================= Phone remote =================
// Ask the screen that runs the debate for control, and wait for its answer.
async function askControl(view, code) {
  const ask = await api(`/arena/rooms/${code}/pair`, { method: 'POST', body: {} });
  let stop = false, inner = null, timer = 0;
  view.innerHTML = String(html`<div class="remote waiting"><div class="wait-box"><p class="eyebrow">بانتظار الموافقة</p><div class="bigcode" dir="ltr" aria-label="رقم التأكيد">${ask.pin.split('').map(c => html`<span>${c}</span>`)}</div>
    <h1 class="remote-label">اضغط «اسمح» على شاشة المناظرة</h1><p>تأكد أن الرقم نفسه يظهر هناك.</p><a class="btn ghost-light" href="#/join/${code}">إلغاء</a></div></div>`);
  const check = async () => {
    let r;
    try { r = await api(`/arena/rooms/${code}/pair/status`, { method: 'POST', body: { token: ask.token } }); }
    catch (e) { if (stop) return; if (e.status !== 404) { timer = setTimeout(check, 3000); return; } r = { status: 'refused' }; }
    if (stop) return;
    if (r.status === 'waiting') { timer = setTimeout(check, 1500); return; }
    if (r.status === 'allowed') {
      setToken(code, ask.token); toast('تم ربط هذا الجهاز بالمناظرة');
      const done = await remotePage(view, code);
      if (stop) done && done(); else inner = done;
      return;
    }
    view.innerHTML = String(html`<div class="remote waiting"><div class="wait-box"><h1 class="remote-label">لم تتم الموافقة على هذا الجهاز</h1><p>ربما رُفض الطلب أو انتهت مدته (دقيقتان).</p>
      <button class="btn gold" data-again>اطلب مرة أخرى</button><a class="btn ghost-light" href="#/join/${code}">رجوع</a></div></div>`);
    view.querySelector('[data-again]').onclick = async () => { const done = await remotePage(view, code); if (stop) done && done(); else inner = done; };
  };
  timer = setTimeout(check, 1500);
  return () => { stop = true; clearTimeout(timer); inner && inner(); };
}
export async function remotePage(view, code) {
  if (!/^\d{4}$/.test(code || '')) { location.hash = '#/join'; return; }
  let room;
  try {
    if (!tokenFor(code)) return await askControl(view, code);
    room = await api('/arena/rooms/' + code);
  } catch (e) {
    view.innerHTML = String(html`<div class="remote"><div class="empty err">${icon('x')}<p>${errText(e)}</p><a class="btn gold" href="#/join">أدخل رمزاً آخر</a></div></div>`); return;
  }
  const ring = bellWatcher();
  const draw = () => {
    const st = room.state, s = room.speeches[st.i];
    view.innerHTML = String(html`<div class="remote side-${s.side}" data-remote>
      <header class="remote-top"><a class="ibtn ghosty" href="#/" aria-label="الرئيسية">${icon('back')}</a>
        <span class="live-dot" aria-hidden="true"></span><span>متصل بالمناظرة <b dir="ltr">${code}</b></span>
        <a class="ibtn ghosty" href="#/judge/${code}" aria-label="بطاقة الحكم">${icon('gavel')}</a></header>
      ${room.status === 'done' && room.result ? html`<div class="remote-done"><p class="eyebrow">أُعلنت النتيجة</p><h2>${room.result.winner === 'prop' ? room.prop : room.opp}</h2>
        <button class="btn ghost-light" data-reopen>العودة للمؤقت</button></div>` : ''}
      <section class="remote-mid">
        <p class="stage-side">${SIDE[s.side]}${teamOf(room, s.side) && teamOf(room, s.side) !== SIDE[s.side] ? html` · ${teamOf(room, s.side)}` : ''}</p>
        <h1 class="remote-label">${s.label}</h1>
        <div class="midclock" data-clock dir="ltr">0:00</div>
        <div class="bar" aria-hidden="true"><span data-bar></span></div>
      </section>
      <section class="pad">
        <button class="ibtn big" data-a="prev" aria-label="السابقة">${icon('prev')}</button>
        <button class="playbtn xl" data-a="${st.running ? 'pause' : 'start'}" aria-label="${st.running ? 'إيقاف مؤقت' : 'تشغيل'}">${icon(st.running ? 'pause' : 'play')}</button>
        <button class="ibtn big" data-a="next" aria-label="التالية">${icon('next')}</button>
      </section>
      <section class="pad small">
        <button class="btn ghost-light" data-adj="-30">30 ثانية أقل</button><button class="btn ghost-light" data-a="reset">${icon('reset')}إعادة</button><button class="btn ghost-light" data-adj="30">30 ثانية أكثر</button>
      </section>
      <details class="remote-list"><summary>${icon('list')}كل الفقرات (${n(room.speeches.length)})</summary>
        <ol>${room.speeches.map((x, i) => html`<li><button class="s-${x.side} ${i === st.i ? 'on' : ''}" data-jump="${i}"><span>${x.label}</span><small>${n(mins(x.sec))} د</small></button></li>`)}</ol></details>
      <button class="btn gold block" data-result>${icon('trophy')}إعلان النتيجة</button>
    </div>`);
    tick();
  };
  const tick = () => {
    const el = view.querySelector('[data-remote]'); if (!el) return;
    const info = speechInfo(room, live.offset(), settings().overtime);
    el.querySelector('[data-clock]').textContent = clock(info.rem);
    el.querySelector('[data-bar]').style.inlineSize = (info.frac * 100) + '%';
    el.dataset.level = info.level;
    const r = ring(room, info, false);
    if (r && settings().vibrate && navigator.vibrate) navigator.vibrate(r === 2 ? [180, 120, 180] : 160);
  };
  const live = liveRoom(code, r => { room = r; draw(); }, () => { view.innerHTML = String(html`<div class="remote">${emptyState('انتهت صلاحية هذه المناظرة.', html`<a class="btn gold" href="#/">الرئيسية</a>`)}</div>`); });
  draw();
  const timer = setInterval(tick, 250);
  const doCtl = async (action, extra) => {
    if (navigator.vibrate && settings().vibrate) navigator.vibrate(15);
    const r = await act(null, () => control(code, action, { at: room.state.i, ...extra }));
    if (r) live.set(r); else if (!tokenFor(code)) location.hash = '#/join';
  };
  const onClick = e => {
    const a = e.target.closest('[data-a]'); if (a) return doCtl(a.dataset.a);
    const adj = e.target.closest('[data-adj]'); if (adj) return doCtl('adjust', { seconds: +adj.dataset.adj });
    const j = e.target.closest('[data-jump]'); if (j) return doCtl('jump', { index: +j.dataset.jump });
    if (e.target.closest('[data-reopen]')) return doCtl('reopen');
    if (e.target.closest('[data-result]')) return resultSheet(code, room, r => live.set(r));
  };
  view.addEventListener('click', onClick);
  return () => { clearInterval(timer); live.close(); view.removeEventListener('click', onClick); };
}

// ================= Judge ballot =================
// The same checks as the server, so a mistake is explained before sending.
export function scoreError(winner, prop, opp) {
  if ((prop === '') !== (opp === '')) return 'score_incomplete';
  return prop !== '' && (winner === 'prop' ? +prop < +opp : +opp < +prop) ? 'score_mismatch' : null;
}
export async function judgePage(view, code) {
  let room;
  try { room = await api('/arena/rooms/' + code); }
  catch (e) { view.innerHTML = String(html`${pageHead('بطاقة الحكم')}<div class="empty err">${icon('x')}<p>${errText(e)}</p><a class="btn primary" href="#/join">رمز آخر</a></div>`); return; }
  const doneKey = 'arena.voted.' + code + '.' + room.created, draftKey = 'arena.ballot.' + code + '.' + room.created;
  if (room.status === 'done' || localStorage.getItem(doneKey)) {
    view.innerHTML = String(html`${pageHead('بطاقة الحكم', html`المناظرة <b dir="ltr">${code}</b>`)}
      ${emptyState(room.status === 'done' ? 'أُعلنت النتيجة وأُغلق التصويت.' : 'وصلت بطاقتك. شكراً لتحكيمك!', html`<a class="btn primary" href="#/room/${code}">شاشة المناظرة</a>`)}`);
    return;
  }
  view.innerHTML = String(html`${pageHead('بطاقة الحكم', html`المناظرة <b dir="ltr">${code}</b>`)}
    ${room.motion ? html`<blockquote class="quote">${room.motion}</blockquote>` : ''}
    <form class="card stack" data-ballot>
      <label class="field"><span>اسمك</span><input name="judge" maxlength="60" required value="${localStorage.getItem('arena.judgeName') || ''}" autocomplete="name"></label>
      <fieldset class="pick2"><legend>الفريق الفائز</legend>
        <label class="s-prop"><input type="radio" name="winner" value="prop"><span>${room.prop}${room.prop !== 'الموالاة' ? html`<small>الموالاة</small>` : ''}</span></label>
        <label class="s-opp"><input type="radio" name="winner" value="opp"><span>${room.opp}${room.opp !== 'المعارضة' ? html`<small>المعارضة</small>` : ''}</span></label></fieldset>
      <div class="grid2">
        <label class="field"><span>درجة ${room.prop} (من 100)</span><input name="prop_score" type="number" min="0" max="100" inputmode="numeric"></label>
        <label class="field"><span>درجة ${room.opp} (من 100)</span><input name="opp_score" type="number" min="0" max="100" inputmode="numeric"></label></div>
      <label class="field"><span>أفضل متحدث</span><input name="best" maxlength="60"></label>
      <label class="field"><span>ملاحظة للفريقين (اختياري)</span><textarea name="note" rows="3" maxlength="500"></textarea></label>
      <button class="btn primary lg block">${icon('gavel')}أرسل البطاقة</button>
      <p class="muted small">ترسل بطاقة واحدة من كل جهاز. الدرجات اختيارية، والفائز يجب أن يحصل على الدرجة الأعلى.</p>
    </form>`);
  // Keep what the judge has typed if the page is refreshed or the phone reloads it.
  const form = view.querySelector('[data-ballot]'), FIELDS = ['judge', 'winner', 'prop_score', 'opp_score', 'best', 'note'];
  try { const d = JSON.parse(sessionStorage.getItem(draftKey)); if (d) for (const k of FIELDS) if (typeof d[k] === 'string') form[k].value = d[k]; } catch {}
  form.oninput = () => { try { sessionStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(FIELDS.map(k => [k, form[k].value])))); } catch {} };
  form.onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (!f.winner.value) return toast('اختر الفريق الفائز', 'err');
    const bad = scoreError(f.winner.value, f.prop_score.value, f.opp_score.value);
    if (bad) return toast(errText({ code: bad }), 'err');
    localStorage.setItem('arena.judgeName', f.judge.value.trim());
    const body = { device: device(), judge: f.judge.value.trim(), winner: f.winner.value, prop_score: f.prop_score.value, opp_score: f.opp_score.value, best: f.best.value, note: f.note.value };
    const ok = await act(f.querySelector('button'), () => api(`/arena/rooms/${code}/ballot`, { method: 'POST', body })
      .catch(err => { if (err.code === 'already_voted') localStorage.setItem(doneKey, '1'); throw err; })); // the first try may have arrived although its reply was lost
    if (ok) { localStorage.setItem(doneKey, '1'); toast('وصلت بطاقتك'); }
    if (localStorage.getItem(doneKey)) { sessionStorage.removeItem(draftKey); judgePage(view, code); }
  };
}

// ================= Quick timer (this device only) =================
export function quickTimerPage(view) {
  const PRE = [1, 2, 3, 4, 5, 7, 10];
  const t = { sec: +(localStorage.getItem('arena.quick') || 180), running: false, startedAt: 0, pausedTotal: 0, pausedAt: 0 };
  const ring = bellWatcher();
  const fakeRoom = () => ({ state: Object.assign({ i: 0 }, t), speeches: [{ side: 'free', sec: t.sec }] });
  view.innerHTML = String(html`<div class="stage qtimer side-free" data-stage>
    <header class="stage-top"><a class="ibtn ghosty" href="#/" aria-label="الرئيسية">${icon('back')}</a>
      <div class="stage-motion"><p>مؤقت سريع</p></div>
      <button class="pairchip" data-link>${icon('phone')}<span>تحكّم من الهاتف</span></button>
      <button class="ibtn ghosty" data-full aria-label="ملء الشاشة">${icon('expand')}</button></header>
    <section class="stage-mid">
      <div class="presets" role="group" aria-label="المدة">${PRE.map(m => html`<button data-pre="${m}" class="${t.sec === m * 60 ? 'on' : ''}">${n(m)} د</button>`)}</div>
      <div class="bigclock" data-clock dir="ltr">0:00</div>
      <div class="bar" aria-hidden="true"><span data-bar></span></div>
      <div class="row center"><button class="ibtn ghosty" data-adj="-30" aria-label="إنقاص 30 ثانية" dir="ltr">−30</button><button class="ibtn ghosty" data-adj="30" aria-label="زيادة 30 ثانية" dir="ltr">+30</button></div>
    </section>
    <footer class="controls">
      <button class="ibtn" data-reset aria-label="إعادة">${icon('reset')}</button>
      <button class="playbtn" data-play aria-label="تشغيل">${icon('play')}</button>
      <span class="muted small kb">المسافة: تشغيل/إيقاف · R: إعادة</span>
    </footer></div>`);
  const stage = view.querySelector('[data-stage]');
  const reset = () => Object.assign(t, { running: false, startedAt: 0, pausedTotal: 0, pausedAt: 0 });
  const toggle = () => {
    audio(); const now = Date.now();
    if (t.running) { t.running = false; t.pausedAt = now; }
    else { if (!t.startedAt) { t.startedAt = now; t.pausedTotal = 0; } else t.pausedTotal += now - t.pausedAt; t.running = true; }
    const b = stage.querySelector('[data-play]'); b.innerHTML = String(icon(t.running ? 'pause' : 'play')); b.setAttribute('aria-label', t.running ? 'إيقاف مؤقت' : 'تشغيل');
  };
  const tick = () => {
    const room = fakeRoom(), info = speechInfo(room, 0, settings().overtime);
    stage.querySelector('[data-clock]').textContent = clock(info.rem);
    stage.querySelector('[data-bar]').style.inlineSize = (info.frac * 100) + '%';
    stage.dataset.level = info.level;
    if (ring(room, info, settings().sound && settings().bells)) { stage.classList.remove('pulse'); void stage.offsetWidth; stage.classList.add('pulse'); }
  };
  const setSec = s => { t.sec = Math.max(10, Math.min(3600, s)); localStorage.setItem('arena.quick', t.sec); stage.querySelectorAll('[data-pre]').forEach(b => b.classList.toggle('on', +b.dataset.pre * 60 === t.sec)); tick(); };
  const onClick = async e => {
    const p = e.target.closest('[data-pre]'); if (p) { reset(); setSec(+p.dataset.pre * 60); stage.querySelector('[data-play]').innerHTML = String(icon('play')); return; }
    const a = e.target.closest('[data-adj]'); if (a) return setSec(t.sec + +a.dataset.adj);
    if (e.target.closest('[data-play]')) return toggle();
    if (e.target.closest('[data-reset]')) { reset(); stage.querySelector('[data-play]').innerHTML = String(icon('play')); return tick(); }
    if (e.target.closest('[data-full]')) { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); return; }
    const l = e.target.closest('[data-link]');
    if (l) {
      const r = await act(l, () => api('/arena/rooms', { method: 'POST', body: { prop: 'الموالاة', opp: 'المعارضة', motion: '', speeches: [{ id: 'q', side: 'free', label: 'مؤقت سريع', sec: t.sec }] } }));
      if (r) { setToken(r.code, r.token); location.hash = '#/room/' + r.code; setTimeout(() => pairSheet(r.code), 400); }
    }
  };
  const onKey = e => {
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    else if (e.key === 'r' || e.key === 'R') { reset(); stage.querySelector('[data-play]').innerHTML = String(icon('play')); }
  };
  view.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  tick();
  const timer = setInterval(tick, 200);
  return () => { clearInterval(timer); view.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey); };
}
