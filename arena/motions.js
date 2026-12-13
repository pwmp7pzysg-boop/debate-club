// ميدان الحجة — motion bank: categories, search, random pick, copy, suggest, moderator review, and a picker for other pages.
import { html, icon, api, S, loadMotions, canModerate, n, toast, act, modal, copy, CAT, pageHead, emptyState, errorState } from './lib.js';

// Arabic-aware search: ignore diacritics and common letter variants.
export const norm = s => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
const catName = c => (CAT[c] ? CAT[c][0] : c);
const tags = cats => html`<span class="tags">${cats.map(c => html`<span class="tag">${catName(c)}</span>`)}</span>`;

export async function motionsPage(view, query) {
  const bank = await loadMotions(true);
  let cat = query.get('cat') || '', q = '', shown = 30;
  const filtered = () => {
    const nq = norm(q);
    return bank.motions.filter(m => (!cat || m.cats.includes(cat)) && (!nq || norm(m.text).includes(nq)));
  };
  view.innerHTML = String(html`${pageHead('بنك القضايا', html`${n(bank.motions.length)} قضية أصلية للتدرّب والمناظرة`,
      html`<div class="row"><button class="btn soft" data-suggest>${icon('plus')}اقترح قضية</button>${canModerate() ? html`<a class="btn ghost" href="#/motions/review">${icon('check')}مراجعة</a>` : ''}</div>`)}
    <div class="bank-tools">
      <label class="search">${icon('search')}<input type="search" placeholder="ابحث في القضايا…" aria-label="بحث" data-q></label>
      <button class="btn gold" data-random>${icon('shuffle')}اختيار عشوائي</button>
    </div>
    <div class="cats" role="tablist" aria-label="التصنيفات" data-cats></div>
    <p class="muted small" data-count aria-live="polite"></p>
    <ul class="mlist" data-list></ul>
    <div class="center" data-more-wrap></div>`);

  const cats = view.querySelector('[data-cats]'), list = view.querySelector('[data-list]');
  const drawCats = () => {
    cats.innerHTML = String(html`<button role="tab" aria-selected="${!cat}" class="${!cat ? 'on' : ''}" data-cat="">الكل <small>${n(bank.motions.length)}</small></button>
      ${bank.cats.filter(c => bank.counts[c]).map(c => html`<button role="tab" aria-selected="${cat === c}" class="${cat === c ? 'on' : ''}" data-cat="${c}">${icon(CAT[c] ? CAT[c][1] : 'spark')}${catName(c)} <small>${n(bank.counts[c])}</small></button>`)}`);
  };
  const drawList = () => {
    const f = filtered();
    view.querySelector('[data-count]').textContent = f.length === bank.motions.length ? '' : `${n(f.length)} نتيجة`;
    list.innerHTML = f.length ? String(html`${f.slice(0, shown).map(m => html`<li class="mcard" data-id="${m.id}">
        <p>${m.text}</p>
        <div class="mfoot">${tags(m.cats)}<span class="row"><button class="ibtn sm" data-copy aria-label="نسخ النص">${icon('copy')}</button>
          <a class="btn primary sm" href="#/new?motion=${m.id}">ناظر فيها</a></span></div></li>`)}`)
      : String(emptyState('لا توجد قضية تطابق بحثك. جرّب كلمة أخرى أو اقترح قضية جديدة.'));
    view.querySelector('[data-more-wrap]').innerHTML = f.length > shown ? String(html`<button class="btn ghost" data-more>عرض المزيد (${n(f.length - shown)})</button>`) : '';
  };
  drawCats(); drawList();

  let deb;
  view.querySelector('[data-q]').addEventListener('input', e => { clearTimeout(deb); deb = setTimeout(() => { q = e.target.value; shown = 30; drawList(); }, 150); });
  view.addEventListener('click', e => {
    const c = e.target.closest('[data-cat]');
    if (c) { cat = c.dataset.cat; shown = 30; drawCats(); drawList(); return; }
    if (e.target.closest('[data-more]')) { shown += 30; drawList(); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) { const m = bank.motions.find(x => x.id === +cp.closest('[data-id]').dataset.id); if (m) copy(m.text); return; }
    if (e.target.closest('[data-random]')) return randomSheet(filtered().length ? filtered() : bank.motions);
    if (e.target.closest('[data-suggest]')) return suggestSheet(bank);
  });
}

function randomSheet(pool) {
  let m = pool[Math.floor(Math.random() * pool.length)];
  const body = () => html`<div class="pickone"><p class="eyebrow">${icon('shuffle')}قضية عشوائية</p><blockquote class="quote big flip">${m.text}</blockquote>${tags(m.cats)}
    <div class="row wrap center"><button class="btn ghost" data-again>${icon('shuffle')}أخرى</button><button class="btn ghost" data-cp>${icon('copy')}نسخ</button>
      <a class="btn primary" href="#/new?motion=${m.id}" data-use>ناظر فيها</a></div></div>`;
  const s = modal(body());
  s.el.addEventListener('click', e => {
    if (e.target.closest('[data-again]')) { if (pool.length > 1) { let x; do { x = pool[Math.floor(Math.random() * pool.length)]; } while (x.id === m.id); m = x; } s.el.innerHTML = String(body()); }
    if (e.target.closest('[data-cp]')) copy(m.text);
    if (e.target.closest('[data-use]')) s.close();
  });
}

function suggestSheet(bank) {
  if (!S.me) {
    modal(html`<h2 class="h2">اقترح قضية</h2><p class="lead">اقتراح القضايا متاح لأعضاء نادي صناع الحجة، حتى يراجعها المشرفون قبل نشرها.</p>
      <div class="row"><a class="btn gold" href="/#/register">سجّل في النادي</a><a class="btn ghost" href="/#/login">تسجيل الدخول</a></div>`);
    return;
  }
  const s = modal(html`<h2 class="h2">اقترح قضية</h2><form class="stack" data-f>
    <label class="field"><span>نص القضية (قضية في كل سطر)</span><textarea name="text" rows="4" maxlength="3000" placeholder="يرى هذا المجلس أن…" required></textarea></label>
    <fieldset class="checks"><legend>التصنيف</legend>${bank.cats.map(c => html`<label><input type="checkbox" name="cats" value="${c}">${catName(c)}</label>`)}</fieldset>
    <p class="muted small">تظهر القضية في البنك بعد موافقة المشرف. صغها بحياد، واجعلها قابلة للدفاع من الجهتين.</p>
    <button class="btn primary block">إرسال الاقتراح</button></form>`);
  s.el.querySelector('[data-f]').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const cats = [...f.querySelectorAll('input[name=cats]:checked')].map(i => i.value);
    const r = await act(f.querySelector('button'), () => api('/arena/motions/suggest', { method: 'POST', body: { text: f.text.value, cats } }));
    if (r) { s.close(); toast(r.added ? `وصل اقتراحك (${n(r.added)}). شكراً لك!` : 'القضية موجودة مسبقاً أو قصيرة جداً', r.added ? 'ok' : 'err'); }
  };
}

export async function reviewPage(view) {
  if (!canModerate()) { view.innerHTML = String(html`${pageHead('مراجعة القضايا')}${emptyState('هذه الصفحة لمشرفي الجلسات في النادي.')}`); return; }
  let items;
  try { items = await api('/arena/motions/pending'); } catch (e) { view.innerHTML = String(errorState(e)); return; }
  const bank = await loadMotions();
  view.innerHTML = String(html`${pageHead('مراجعة القضايا', `${n(items.length)} اقتراح بانتظار المراجعة`)}
    ${items.length ? html`<ul class="mlist">${items.map(m => html`<li class="mcard" data-id="${m.id}">
      <textarea rows="2" maxlength="300" aria-label="نص القضية">${m.text}</textarea>
      <div class="checks inline">${bank.cats.map(c => html`<label><input type="checkbox" value="${c}" ${m.cats.includes(c) ? 'checked' : ''}>${catName(c)}</label>`)}</div>
      <div class="mfoot"><small class="muted">اقترحها ${m.by_name || '—'}</small><span class="row"><button class="btn ghost sm" data-act="reject">رفض</button><button class="btn primary sm" data-act="approve">${icon('check')}اعتماد</button></span></div></li>`)}</ul>`
      : emptyState('لا توجد اقتراحات جديدة.')}`);
  view.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const li = b.closest('[data-id]');
    const body = { text: li.querySelector('textarea').value.trim(), cats: [...li.querySelectorAll('input:checked')].map(i => i.value) };
    const r = await act(b, () => api(`/arena/motions/${li.dataset.id}/${b.dataset.act}`, { method: 'POST', body }), b.dataset.act === 'approve' ? 'اعتُمدت القضية' : 'رُفض الاقتراح');
    if (r) { li.remove(); S.motions = null; }
  });
}

// Modal picker used by "new debate" and tournaments. Resolves with the chosen text, or null.
export function pickMotion() {
  return new Promise(async resolve => {
    const bank = await loadMotions().catch(() => ({ motions: [], cats: [], counts: {} }));
    let picked = null, q = '', cat = '';
    const s = modal(html`<h2 class="h2">اختر قضية</h2>
      <label class="search">${icon('search')}<input type="search" placeholder="ابحث…" data-q aria-label="بحث"></label>
      <div class="cats small" data-cats>${[['', 'الكل'], ...bank.cats.filter(c => bank.counts[c]).map(c => [c, catName(c)])].map(([k, v]) => html`<button data-cat="${k}" class="${k === '' ? 'on' : ''}">${v}</button>`)}</div>
      <ul class="picklist" data-list></ul>`, { onClose: () => resolve(picked) });
    const draw = () => {
      const nq = norm(q);
      const f = bank.motions.filter(m => (!cat || m.cats.includes(cat)) && (!nq || norm(m.text).includes(nq))).slice(0, 60);
      s.el.querySelector('[data-list]').innerHTML = f.length ? String(html`${f.map(m => html`<li><button data-id="${m.id}">${m.text}</button></li>`)}`) : String(emptyState('لا نتائج'));
    };
    draw();
    s.el.querySelector('[data-q]').addEventListener('input', e => { q = e.target.value; draw(); });
    s.el.addEventListener('click', e => {
      const c = e.target.closest('[data-cat]');
      if (c) { cat = c.dataset.cat; s.el.querySelectorAll('[data-cat]').forEach(x => x.classList.toggle('on', x === c)); draw(); return; }
      const b = e.target.closest('[data-id]');
      if (b) { picked = bank.motions.find(m => m.id === +b.dataset.id).text; s.close(); }
    });
  });
}
