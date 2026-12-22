// ميدان الحجة — shell, router, home, join, more and settings.
import { html, raw, icon, S, api, loadMe, loadMotions, canModerate, applyTheme, settings, saveSettings, recent, n, toast, errText,
  codeInput, wireCode, pageHead, CAT, loading, errorState } from './lib.js';
import { newDebatePage, roomPage, remotePage, judgePage, quickTimerPage } from './debate.js';
import { motionsPage, reviewPage } from './motions.js';
import { learnPage, guidePage } from './learn.js';
import { tournamentsPage, tournamentPage, publicTournamentPage } from './tournaments.js';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

const NAV = [
  { href: '#/', ic: 'home', label: 'الرئيسية', key: '' },
  { href: '#/new', ic: 'plus', label: 'مناظرة جديدة', key: 'new' },
  { href: '/#/book', ic: 'users', label: 'احجز دورك', key: 'book' },
  { href: '#/motions', ic: 'bank', label: 'بنك القضايا', key: 'motions' },
  { href: '#/timer', ic: 'timer', label: 'مؤقت سريع', key: 'timer' },
  { href: '#/join', ic: 'link', label: 'انضم برمز', key: 'join' },
  { href: '#/tournaments', ic: 'trophy', label: 'البطولات', key: 'tournaments' },
  { href: '#/learn', ic: 'book', label: 'مركز المعرفة', key: 'learn' },
  { href: '#/settings', ic: 'settings', label: 'الإعدادات', key: 'settings' },
];
const TABS = [
  { href: '#/', ic: 'home', label: 'الرئيسية', keys: [''] },
  { href: '#/motions', ic: 'bank', label: 'القضايا', keys: ['motions'] },
  { href: '#/new', ic: 'plus', label: 'مناظرة', keys: ['new'], center: true },
  { href: '#/tournaments', ic: 'trophy', label: 'البطولات', keys: ['tournaments', 't', 'tc'] },
  { href: '#/more', ic: 'more', label: 'المزيد', keys: ['more', 'learn', 'settings', 'join', 'timer'] },
];
const BARE = new Set(['room', 'remote', 'timer']);

const wordmark = () => html`<a class="wordmark" href="#/" aria-label="ميدان الحجة — الرئيسية"><span class="wm-seal" aria-hidden="true">ح</span><span><b>ميدان الحجة</b><small>من نادي صناع الحجة</small></span></a>`;

function shell(head) {
  const me = S.me;
  return html`<div class="shell">
    <aside class="side" aria-label="القائمة">
      ${wordmark()}
      <nav class="side-nav">${NAV.map(i => html`<a href="${i.href}" class="${i.key === head ? 'on' : ''}" ${i.key === head ? raw('aria-current="page"') : ''}>${icon(i.ic)}<span>${i.label}</span></a>`)}
        ${canModerate() ? html`<a href="#/motions/review" class="${head === 'review' ? 'on' : ''}">${icon('check')}<span>مراجعة القضايا</span></a>` : ''}</nav>
      <a class="side-club" href="${me ? '/#/' : '/#/register'}">${icon(me ? 'user' : 'users')}<span>${me ? html`<b>${me.name}</b><small>حسابي في النادي</small>` : html`<b>انضم إلى نادي صناع الحجة</b><small>سجّل عضويتك</small>`}</span></a>
    </aside>
    <main id="view" class="view" tabindex="-1"></main>
    <nav class="bnav" aria-label="التنقل">${TABS.map(i => {
      const on = i.keys.includes(head);
      return html`<a href="${i.href}" class="${i.center ? 'mid' : ''} ${on ? 'on' : ''}" ${on ? raw('aria-current="page"') : ''}><span class="bi">${icon(i.ic)}</span><span class="bl">${i.label}</span></a>`;
    })}</nav>
  </div>`;
}

let cleanup = null, lastShell = null;
async function router() {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, qs] = hash.split('?');
  const parts = path.split('/').filter(Boolean);
  const head = parts[0] || '';
  const query = new URLSearchParams(qs || '');
  const app = document.getElementById('app');
  await loadMe();
  let view;
  if (BARE.has(head)) { app.innerHTML = '<main id="view" class="bare"></main>'; lastShell = null; view = document.getElementById('view'); document.title = 'ميدان الحجة'; }
  else {
    const key = head === 'motions' && parts[1] === 'review' ? 'review' : head;
    if (lastShell !== key) { app.innerHTML = String(shell(key)); lastShell = key; }
    // A fresh element each time, so listeners from the previous page never pile up.
    const old = document.getElementById('view'); view = old.cloneNode(false); old.replaceWith(view);
    window.scrollTo(0, 0);
  }
  view.innerHTML = String(loading());
  const pages = {
    '': () => homePage(view), new: () => newDebatePage(view, query), room: () => roomPage(view, parts[1]), remote: () => remotePage(view, parts[1]),
    judge: () => judgePage(view, parts[1]), join: () => joinPage(view, parts[1]), timer: () => quickTimerPage(view),
    motions: () => parts[1] === 'review' ? reviewPage(view) : motionsPage(view, query), learn: () => parts[1] ? guidePage(view, parts[1]) : learnPage(view),
    tournaments: () => tournamentsPage(view), t: () => tournamentPage(view, parts[1]), tc: () => publicTournamentPage(view, parts[1]),
    settings: () => settingsPage(view), more: () => morePage(view),
  };
  const fn = pages[head];
  try {
    if (!fn) { view.innerHTML = String(html`<div class="empty">${icon('x')}<p>هذه الصفحة غير موجودة.</p><a class="btn primary" href="#/">الرئيسية</a></div>`); return; }
    const c = await fn();
    if (typeof c === 'function') cleanup = c;
  } catch (e) { console.error(e); view.innerHTML = String(errorState(e)); }
  const h1 = view.querySelector('h1'); if (h1 && !BARE.has(head)) document.title = h1.textContent + ' · ميدان الحجة';
}
window.addEventListener('hashchange', router);
router();
export const go = h => { if (location.hash === h) router(); else location.hash = h; };

// ---------- Booking and points: the club site decides both, this only shows them ----------
const OPEN = { available: 'متاح', pending: 'بانتظار الموافقة', confirmed: 'محجوز', completed: 'محجوز' };
async function clubSection() {
  const [rules, meetings] = await Promise.all([api('/arena/points').catch(() => []), S.me ? api('/meetings').catch(() => null) : null]);
  const m = meetings && meetings[0], roles = m ? m.roles.filter(r => r.bookable) : [];
  const day = m && new Date(m.date + 'T00:00:00Z').toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return html`<section class="clubsec" id="roles"><h2 class="h2">${icon('users')}احجز دورك</h2>
      ${m ? html`<p>${m.title_ar} · ${day}</p>
        <ul class="rolelist">${roles.map(r => html`<li><span><b>${r.name_ar}</b><small>${r.mine ? 'دورك' : r.member ? r.member.name : OPEN[r.state] || ''}</small></span>${r.points != null ? html`<b class="pts" dir="ltr">+${n(r.points)}</b>` : ''}</li>`)}</ul>
        <a class="btn gold" href="/#/book/${m.id}">احجز من موقع النادي</a>`
      : S.me ? html`<p class="muted">${meetings ? 'لا توجد جلسة قادمة الآن. ستظهر الأدوار هنا عند إضافتها.' : 'تعذّر تحميل الأدوار. حدّث الصفحة.'}</p>`
      : html`<p>حجز الأدوار للأعضاء، ويتم من موقع النادي.</p><a class="btn gold" href="/#/login">سجّل الدخول واحجز</a>`}</section>
    ${rules.length ? html`<section class="clubsec" id="points"><h2 class="h2">${icon('star')}نظام النقاط</h2>
      <ul class="ptable">${rules.map(r => html`<li><span>${r.label_ar}</span><b class="pts" dir="ltr">+${n(r.points)}</b></li>`)}</ul>
      <p class="muted small">تُضاف النقاط بعد المشاركة الفعلية وموافقة المشرف، لا عند الحجز.</p></section>` : ''}`;
}

// ---------- Home ----------
function todays(list) {
  const d = new Date(); const k = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
  return list[k % list.length];
}
async function homePage(view) {
  const bank = await loadMotions().catch(() => null);
  const me = S.me, list = bank ? bank.motions : [];
  let motion = list.length ? todays(list) : null;
  const rec = recent();
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'صباح الحجة' : 'مساء الحجة';
  view.innerHTML = String(html`
    <section class="hero">
      <p class="eyebrow">${greet}${me ? html`، ${me.name.split(' ')[0]}` : ''}</p>
      <h1 class="display">الحجة تُبنى هنا.</h1>
      <p class="lead">جهّز مناظرتك، اختر قضيتها، ودع الهاتف يدير المؤقت على شاشة القاعة.</p>
      <div class="hero-actions">
        <a class="btn primary lg" href="#/new">${icon('plus')}مناظرة جديدة</a>
        <a class="btn soft lg" href="#/timer">${icon('timer')}مؤقت سريع</a>
      </div>
    </section>

    <section class="joinbar" aria-labelledby="jh">
      <div><h2 id="jh">${icon('link')}لديك رمز؟</h2><p>اربط هاتفك بشاشة المناظرة، أو افتح بطاقة الحكم.</p></div>
      <form class="join-form" data-join>${codeInput()}<button class="btn primary">انضم</button></form>
    </section>

    ${motion ? html`<section class="motd" aria-labelledby="mh">
      <div class="motd-top"><h2 id="mh">${icon('spark')}قضية اليوم</h2>
        <div class="row"><button class="ibtn" data-shuffle aria-label="قضية أخرى">${icon('shuffle')}</button></div></div>
      <blockquote data-motd>${motion.text}</blockquote>
      <div class="motd-foot"><span class="tags" data-motd-tags>${motion.cats.map(c => html`<span class="tag">${CAT[c] ? CAT[c][0] : c}</span>`)}</span>
        <a class="btn gold sm" data-use href="#/new?motion=${motion.id}">ناظر فيها${icon('arrow')}</a></div>
    </section>` : ''}

    <section class="quick" aria-label="اختصارات">
      <a href="/#/book">${icon('users')}<span><b>احجز دورك</b><small>أدوار الجلسة القادمة ونقاطها</small></span></a>
      <a href="#/motions">${icon('bank')}<span><b>بنك القضايا</b><small>${n(list.length)} قضية في ${n(Object.keys(CAT).length)} تصنيفاً</small></span></a>
      <a href="#/tournaments">${icon('trophy')}<span><b>البطولات</b><small>فرق، جولات، حكام وترتيب</small></span></a>
      <a href="#/learn">${icon('book')}<span><b>مركز المعرفة</b><small>أدلة قصيرة للمتناظرين والحكام</small></span></a>
    </section>

    <div data-club></div>

    ${rec.length ? html`<section class="block"><h2 class="h2">آخر مناظراتك</h2><ul class="rec">${rec.slice(0, 4).map(r => html`<li><a href="#/room/${r.code}">
      <span class="rc-code" dir="ltr">${r.code}</span><span><b>${r.prop} × ${r.opp}</b><small>${r.motion || 'بدون قضية'}</small></span>${icon('chevron')}</a></li>`)}</ul></section>` : ''}

    ${!me ? html`<section class="clubcard"><div><h2>انضم إلى نادي صناع الحجة</h2><p>احجز دوراً في جلسات النادي، واجمع النقاط، واصعد جبل الإنجاز مع المتناظرين.</p></div>
      <div class="row"><a class="btn gold" href="/#/register">سجّل في النادي</a><a class="btn ghost-light" href="/#/login">لدي حساب</a></div></section>` : ''}
  `);
  clubSection().then(x => { const el = view.querySelector('[data-club]'); if (el) el.innerHTML = String(x); });
  wireCode(view, code => go('#/join/' + code));
  view.querySelector('[data-join]').onsubmit = e => {
    e.preventDefault();
    const code = e.target.querySelector('input[type=hidden]').value;
    if (!/^\d{4}$/.test(code)) return toast('أدخل الرمز المكوّن من ٤ أرقام', 'err');
    go('#/join/' + code);
  };
  const sh = view.querySelector('[data-shuffle]');
  if (sh) sh.onclick = () => {
    if (list.length < 2) return;
    let m; do { m = list[Math.floor(Math.random() * list.length)]; } while (m.id === motion.id);
    motion = m;
    const q = view.querySelector('[data-motd]'); q.classList.remove('flip'); void q.offsetWidth; q.classList.add('flip');
    q.textContent = m.text;
    view.querySelector('[data-motd-tags]').innerHTML = String(html`${m.cats.map(c => html`<span class="tag">${CAT[c] ? CAT[c][0] : c}</span>`)}`);
    view.querySelector('[data-use]').href = '#/new?motion=' + m.id;
  };
}

// ---------- Join by code ----------
async function joinPage(view, code) {
  if (code && /^\d{4}$/.test(code)) {
    let room;
    try { room = await api('/arena/rooms/' + code); }
    catch (e) { view.innerHTML = String(html`${pageHead('انضم برمز')}<div class="empty err">${icon('x')}<p>${errText(e)}</p><a class="btn primary" href="#/join">رمز آخر</a></div>`); return; }
    view.innerHTML = String(html`${pageHead('اختر دور هذا الجهاز', html`المناظرة رقم <b dir="ltr">${code}</b>`)}
      <div class="card room-sum"><p class="eyebrow">${room.status === 'done' ? 'انتهت المناظرة' : 'مناظرة مباشرة'}</p>
        <h2 class="vs"><span class="s-prop">${room.prop}</span><i>×</i><span class="s-opp">${room.opp}</span></h2>
        ${room.motion ? html`<p class="muted">${room.motion}</p>` : ''}</div>
      <div class="choices">
        <a class="choice" href="#/remote/${code}">${icon('phone')}<span><b>جهاز التحكم</b><small>شغّل المؤقت وأوقفه وانتقل بين الكلمات من هاتفك.</small></span>${icon('chevron')}</a>
        <a class="choice" href="#/judge/${code}">${icon('gavel')}<span><b>بطاقة الحكم</b><small>اختر الفائز وسجّل الدرجات وأفضل متحدث.</small></span>${icon('chevron')}</a>
        <a class="choice" href="#/room/${code}">${icon('eye')}<span><b>شاشة العرض</b><small>اعرض المؤقت كبيراً على شاشة القاعة.</small></span>${icon('chevron')}</a>
      </div>`);
    return;
  }
  view.innerHTML = String(html`${pageHead('انضم برمز', 'أدخل الرمز الظاهر على شاشة المناظرة.')}
    <form class="card join-big" data-join>${codeInput()}<button class="btn primary lg block">متابعة</button>
      <p class="muted small">الرمز من ٤ أرقام ويظهر أعلى شاشة المؤقت على اللابتوب.</p></form>
    <form class="card tc-form" data-tc><h2 class="h3">${icon('trophy')}متابعة بطولة</h2><p class="muted small">أدخل رمز البطولة المكوّن من ٦ أرقام لمشاهدة الجولات والترتيب.</p>
      <div class="row"><input name="tc" inputmode="numeric" maxlength="6" placeholder="000000" dir="ltr" aria-label="رمز البطولة"><button class="btn soft">عرض</button></div></form>`);
  wireCode(view, c => go('#/join/' + c));
  const first = view.querySelector('[data-code-in] input'); if (first) first.focus();
  view.querySelector('[data-join]').onsubmit = e => { e.preventDefault(); const c = e.target.querySelector('input[type=hidden]').value; if (/^\d{4}$/.test(c)) go('#/join/' + c); else toast('أدخل الرمز المكوّن من ٤ أرقام', 'err'); };
  view.querySelector('[data-tc]').onsubmit = e => { e.preventDefault(); const c = e.target.tc.value.trim(); if (/^\d{6}$/.test(c)) go('#/tc/' + c); else toast('رمز البطولة من ٦ أرقام', 'err'); };
}

// ---------- More ----------
function morePage(view) {
  const me = S.me;
  view.innerHTML = String(html`${pageHead('المزيد')}
    <div class="choices">
      <a class="choice" href="/#/book">${icon('users')}<span><b>احجز دورك</b><small>أدوار الجلسة القادمة من موقع النادي.</small></span>${icon('chevron')}</a>
      <a class="choice" href="#/timer">${icon('timer')}<span><b>مؤقت سريع</b><small>مؤقت فوري بدون إعداد.</small></span>${icon('chevron')}</a>
      <a class="choice" href="#/join">${icon('link')}<span><b>انضم برمز</b><small>اربط هاتفك أو افتح بطاقة الحكم.</small></span>${icon('chevron')}</a>
      <a class="choice" href="#/learn">${icon('book')}<span><b>مركز المعرفة</b><small>أدلة للمتناظرين والحكام.</small></span>${icon('chevron')}</a>
      ${canModerate() ? html`<a class="choice" href="#/motions/review">${icon('check')}<span><b>مراجعة القضايا</b><small>اعتمد القضايا المقترحة.</small></span>${icon('chevron')}</a>` : ''}
      <a class="choice" href="#/settings">${icon('settings')}<span><b>الإعدادات</b><small>الصوت والمظهر.</small></span>${icon('chevron')}</a>
      <a class="choice" href="${me ? '/#/' : '/#/register'}">${icon('users')}<span><b>${me ? 'منصة نادي صناع الحجة' : 'التسجيل في نادي صناع الحجة'}</b><small>${me ? 'ملفك، حجوزاتك ونقاطك.' : 'عضوية النادي وحجز الأدوار.'}</small></span>${icon('chevron')}</a>
    </div>`);
}

// ---------- Settings ----------
function settingsPage(view) {
  const s = settings();
  const sw = (key, label, hint) => html`<label class="setrow"><span><b>${label}</b><small>${hint}</small></span><input type="checkbox" class="switch" data-k="${key}" ${s[key] ? 'checked' : ''}></label>`;
  view.innerHTML = String(html`${pageHead('الإعدادات', 'تُحفظ على هذا الجهاز فقط.')}
    <section class="card setlist">
      ${sw('sound', 'الأصوات', 'جرس التنبيه على شاشة العرض.')}
      ${sw('bells', 'أجراس التوقيت', 'جرس بعد الدقيقة الأولى، وقبل النهاية بدقيقة، وجرسان عند انتهاء الوقت.')}
      ${sw('overtime', 'احتساب الوقت الإضافي', 'يستمر العدّ بعد الصفر ويظهر بلون التنبيه.')}
      ${sw('vibrate', 'الاهتزاز', 'اهتزاز الهاتف مع التنبيهات في جهاز التحكم.')}
    </section>
    <section class="card setlist"><div class="setrow"><span><b>المظهر</b><small>فاتح أو داكن أو حسب الجهاز.</small></span>
      <div class="seg" role="radiogroup" aria-label="المظهر">${[['auto', 'تلقائي'], ['light', 'فاتح'], ['dark', 'داكن']].map(([v, l]) =>
        html`<button role="radio" aria-checked="${s.theme === v}" data-theme="${v}" class="${s.theme === v ? 'on' : ''}">${l}</button>`)}</div></div></section>
    <section class="card setlist"><div class="setrow"><span><b>سجل المناظرات</b><small>آخر المناظرات المحفوظة على هذا الجهاز.</small></span><button class="btn ghost sm" data-clear>مسح</button></div></section>
    <p class="muted small center">ميدان الحجة · من نادي صناع الحجة</p>`);
  view.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { saveSettings({ [i.dataset.k]: i.checked }); toast('حُفظ'); });
  view.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => { saveSettings({ theme: b.dataset.theme }); settingsPage(view); });
  view.querySelector('[data-clear]').onclick = () => { localStorage.removeItem('arena.recent'); toast('مُسح السجل'); };
}
