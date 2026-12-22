// Files panel, shared by meetings, profiles, tournaments and the admin pages. The server decides what appears here and what each person may do.
import { api, ApiError, state, t, html, icon, num, fmtDate, toast, confirmBox, act, loading, empty, errorText } from './core.js';

const LTR = s => html`<bdi dir="ltr">${s}</bdi>`;
export function fmtSize(n) {
  const [v, u] = n >= 2 ** 30 ? [n / 2 ** 30, 'GB'] : n >= 2 ** 20 ? [n / 2 ** 20, 'MB'] : [n / 1024, 'KB'];
  return LTR(`${v >= 10 || u === 'KB' ? Math.ceil(v) : v.toFixed(1)} ${u}`);
}
const MEDIA = ['mp3', 'm4a', 'wav', 'ogg', 'webm', 'mp4', 'mov'];
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- uploading: pieces of 4 MB, each retried; choosing the same file again continues where it stopped ----------
function send(id, offset, blob, onBytes) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `/api/storage/uploads/${id}?offset=${offset}`);
    x.setRequestHeader('x-club', '1'); x.setRequestHeader('content-type', 'application/octet-stream');
    x.timeout = 120000;
    x.upload.onprogress = e => onBytes(offset + Math.min(e.loaded, blob.size));
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status === 200 ? res(d) : rej(new ApiError(x.status, d.error || 'server_error')); };
    x.onerror = x.ontimeout = () => rej(new ApiError(0, 'offline'));
    x.send(blob);
  });
}
export async function upload(file, body, onProgress) {
  let up = await api('/storage/uploads', { method: 'POST', body: Object.assign({}, body, { name: file.name, size: file.size, fingerprint: `${file.lastModified}` }) });
  for (let tries = 0; up.status === 'uploading';) {
    onProgress(up.offset / file.size);
    try { up = await send(up.id, up.offset, file.slice(up.offset, up.offset + up.chunk), n => onProgress(n / file.size)); tries = 0; }
    catch (e) {
      const passing = e.status === 0 || e.status >= 502 || ['wrong_offset', 'upload_busy'].includes(e.code);
      if (!passing || ++tries > 5) throw e.status === 0 ? new ApiError(0, 'upload_paused') : e;
      await wait(Math.min(8000, 500 * 2 ** tries));
      try { up = await api('/storage/uploads/' + up.id); } catch (e2) { if (e2.status !== 0) throw e2; }
    }
  }
  onProgress(1);
  return up;
}
let running = 0;
window.addEventListener('beforeunload', e => { if (running) e.preventDefault(); });

// ---------- the panel ----------
const query = target => new URLSearchParams(Object.entries(target)).toString();
export async function filesPanel(el, target, { title, confirm = confirmBox, hideEmpty = false } = {}) {
  let d;
  const load = async () => { try { d = await api('/storage/files?' + query(target)); } catch (e) { el.innerHTML = hideEmpty ? '' : String(html`<section class="card"><p class="muted">${errorText(e)}</p></section>`); return; } draw(); };
  const row = f => html`<li data-fl="${f.id}">
      <div><b class="fl-name">${f.name}</b>
        <p class="muted small">${fmtSize(f.size)} · ${fmtDate(f.created_at)}${f.uploader ? ` · ${f.uploader}` : ''}${f.subject && f.subject !== f.uploader ? ` · ${t('files.for')} ${f.subject}` : ''}${f.round ? ` · ${t('files.round', { n: num(f.round) })}` : ''}${f.team ? ` · ${f.team}` : ''}</p>
        <p class="fl-tags">${f.published ? html`<span class="fl-tag ok">${t(f.bucket === 'public-assets' ? 'files.public' : 'files.shared')}</span>` : f.can.publish ? html`<span class="fl-tag">${t('files.not_shared')}</span>` : ''}
          ${f.withdrawn ? html`<span class="fl-tag bad">${t('files.withdrawn')}</span>` : ''}${f.outdated ? html`<span class="fl-tag bad">${t('files.outdated')}</span>` : ''}${f.unsupported ? html`<span class="fl-tag bad">${t('files.unsupported')}</span>` : ''}</p></div>
      <div class="row fl-acts">${MEDIA.includes(f.ext) ? html`<button class="btn ghost sm" data-fa="play">${icon('play')}${t('files.play')}</button>` : ''}
        <button class="btn ghost sm" data-fa="get">${icon('download')}${t('files.download')}</button>
        ${f.can.publish && !f.withdrawn && !(f.outdated && !f.published) ? html`<button class="btn ghost sm" data-fa="${f.published ? 'hide' : 'publish'}">${icon(f.published ? 'lock' : 'share')}${t(f.published ? 'files.unshare' : f.bucket === 'public-assets' ? 'files.make_public' : 'files.share')}</button>` : ''}
        ${f.url ? html`<button class="btn ghost sm" data-fa="copy">${icon('copy')}${t('files.copy_link')}</button>` : ''}
        ${f.can.object ? html`<button class="btn ghost sm" data-fa="object">${t('files.withdraw')}</button>` : ''}
        ${f.can.remove ? html`<button class="btn ghost sm danger" data-fa="remove">${icon('x')}${t('delete')}</button>` : ''}</div></li>`;
  const form = () => {
    const open = d.uploads.filter(u => !u.closed && !(u.members && !u.members.length)), closed = d.uploads.filter(u => u.closed === 'files_deadline');
    return html`${closed.map(() => html`<p class="muted">${icon('lock')} ${t('files.deadline_passed')}</p>`)}
      ${open.length ? html`<details class="fl-add"><summary>${icon('plus')}${t('files.add')}</summary><form class="stack" data-fl-form>
        ${open.length > 1 ? html`<label>${t('files.type')}<select name="bucket">${open.map(u => html`<option value="${u.bucket}">${t('bucket.' + u.bucket)}</option>`)}</select></label>` : html`<input type="hidden" name="bucket" value="${open[0].bucket}">`}
        <div data-fl-extra class="stack"></div>
        <label>${t('files.file')}<input type="file" name="file" required></label><p class="muted small" data-fl-hint></p>
        <label class="check fl-check" data-fl-consent hidden><input type="checkbox" name="consent"><span>${t('files.consent')}</span></label>
        <div data-fl-prog hidden><div class="fl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span></span></div><p class="muted small" data-fl-pct aria-live="polite"></p></div>
        <p class="fl-err" role="alert"></p><div class="row end"><button class="btn primary">${t('files.upload')}</button></div></form></details>` : ''}
      ${d.results ? html`<p class="row">${d.results.final ? html`<button class="btn ghost sm" data-fa="results">${icon('trophy')}${t('files.save_results')}</button>` : html`<span class="muted small">${t('files.results_when_final')}</span>`}</p>` : ''}`;
  };
  function draw() {
    if (hideEmpty && !d.files.length && !d.uploads.length && !d.results) { el.innerHTML = ''; return; }
    const groups = [...new Set(d.files.map(f => f.bucket))];
    el.innerHTML = String(html`<section class="card fl"><h2>${icon('file')}${title || t('files.title')}</h2>
      ${groups.map(b => html`<h3>${t('bucket.' + b)}</h3><ul class="fl-list">${d.files.filter(f => f.bucket === b).map(row)}</ul>`)}
      ${d.files.length ? '' : html`<p class="muted">${t('files.none')}</p>`}${form()}</section>`);
    const f = el.querySelector('[data-fl-form]'); if (!f) return;
    const pick = () => {
      const u = d.uploads.find(x => x.bucket === f.bucket.value), tour = !!target.tournamentId;
      f.file.accept = u.types.map(x => '.' + x).concat(u.types.includes('jpg') ? '.jpeg' : []).join(',');
      f.querySelector('[data-fl-hint]').innerHTML = String(html`${t('files.allowed')} ${LTR(u.types.join(', '))} · ${t('files.up_to')} ${fmtSize(u.max)}`);
      f.querySelector('[data-fl-consent]').hidden = !u.consent;
      f.querySelector('[data-fl-extra]').innerHTML = String(html`${u.members ? html`<label>${t('adm.member')}<select name="memberId" required><option value="">—</option>${u.members.map(m => html`<option value="${m.id}">${m.name}</option>`)}</select></label>` : ''}
        ${tour && u.bucket !== 'certificates' && d.matches?.length ? html`<label>${t('files.match')}<select name="matchId"><option value="">—</option>${d.matches.map(m => html`<option value="${m.id}">${t('files.round', { n: num(m.round) })}: ${m.prop} × ${m.opp}</option>`)}</select></label>` : ''}
        ${tour && ['certificates', 'debate-evidence'].includes(u.bucket) && d.teams?.length ? html`<label>${t('files.team')}<select name="teamId" ${u.bucket === 'certificates' ? 'required' : ''}><option value="">—</option>${d.teams.map(m => html`<option value="${m.id}">${m.name}</option>`)}</select></label>` : ''}`);
    };
    if (f.bucket.tagName === 'SELECT') f.bucket.onchange = pick;
    pick();
    f.onsubmit = async e => {
      e.preventDefault(); e.stopPropagation();
      const u = d.uploads.find(x => x.bucket === f.bucket.value), file = f.file.files[0], err = f.querySelector('.fl-err'), btn = f.querySelector('.btn.primary');
      err.textContent = '';
      const ext = (/\.([a-z0-9]+)$/i.exec(file?.name || '')?.[1] || '').toLowerCase().replace('jpeg', 'jpg');
      const wrong = !file ? 'files.choose' : !u.types.includes(ext) ? 'err.file_type' : !file.size ? 'err.file_empty' : file.size > u.max ? 'err.file_too_large' : u.consent && !f.consent.checked ? 'err.consent_required' : null;
      if (wrong) { err.textContent = t(wrong); return; }
      const body = Object.assign({ bucket: u.bucket }, target, u.consent ? { consent: true } : {});
      for (const k of ['memberId', 'matchId', 'teamId']) if (f[k]?.value) body[k] = Number(f[k].value);
      const prog = f.querySelector('[data-fl-prog]'), bar = prog.querySelector('.fl-bar'), pct = prog.querySelector('[data-fl-pct]');
      prog.hidden = false; btn.disabled = true; running++;
      try {
        await upload(file, body, p => { const v = Math.floor(p * 100); bar.firstElementChild.style.width = v + '%'; bar.setAttribute('aria-valuenow', v); pct.textContent = v < 100 ? t('files.sending', { n: num(v) }) : t('files.checking'); });
        toast(t('files.done')); if (el.isConnected) await load();
      } catch (ex) { prog.hidden = true; err.textContent = errorText(ex); if (!el.isConnected) toast(errorText(ex), 'err'); }
      finally { running--; btn.disabled = false; }
    };
  }
  el.onclick = async e => {
    const b = e.target.closest('[data-fa]'); if (!b) return;
    const a = b.dataset.fa, li = b.closest('[data-fl]'), f = li && d.files.find(x => x.id === li.dataset.fl), path = f && '/storage/files/' + f.id;
    if (a === 'results') { if (await act(b, () => api('/storage/results', { method: 'POST', body: target }), t('files.results_saved'))) load(); return; }
    if (a === 'get') { const r = await act(b, () => api(path + '/link', { method: 'POST', body: {} })); if (r) { const x = document.createElement('a'); x.href = r.url; x.download = ''; x.click(); } return; }
    if (a === 'play') {
      const old = li.querySelector('.fl-play'); if (old) return old.remove();
      const r = await act(b, () => api(path + '/link', { method: 'POST', body: { download: false } })); if (!r) return;
      const v = document.createElement(f.bucket === 'debate-audio-recordings' ? 'audio' : 'video'); v.className = 'fl-play'; v.controls = true; v.playsInline = true; v.src = r.url; v.onerror = () => { v.remove(); toast(t('files.cant_play'), 'err'); };
      li.append(v); return;
    }
    if (a === 'copy') { const link = location.origin + f.url; try { await navigator.clipboard.writeText(link); toast(t('copied')); } catch { prompt(t('files.copy_link'), link); } return; }
    const ask = { publish: f.bucket === 'public-assets' ? 'files.ask_public' : f.bucket === 'debate-results' ? 'files.ask_results' : 'files.ask_share', object: 'files.ask_withdraw', remove: 'files.ask_remove' }[a];
    if (ask && !(await confirm(t(ask, { name: f.name })))) return;
    const ok = a === 'remove' ? await act(b, () => api(path, { method: 'DELETE' }), t('files.removed')) : a === 'object' ? await act(b, () => api(path + '/withdraw-consent', { method: 'POST', body: {} }), t('saved'))
      : await act(b, () => api(path + '/publish', { method: 'POST', body: { published: a === 'publish' } }), t('saved'));
    if (ok) load();
  };
  el.innerHTML = String(loading());
  await load();
}

// ---------- Admin → Files (super admin) ----------
export async function storageAdmin(el) {
  const d = await api('/admin/storage'), date = s => fmtDate(s);
  el.innerHTML = String(html`<section class="card"><div class="row between"><h3>${icon('file')}${t('adm.files')}</h3><button class="btn ghost" id="flCheck">${icon('check')}${t('files.check')}</button></div>
    <p class="muted">${t('files.free')} ${fmtSize(d.free)}</p><div id="flIssues"></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('files.bucket')}</th><th>${t('files.access')}</th><th>${t('files.count')}</th><th>${t('files.size')}</th></tr></thead><tbody>
    ${d.buckets.map(b => html`<tr><td><b>${t('bucket.' + b.bucket)}</b><br><code>${b.bucket}</code></td><td>${t(b.public ? 'files.approved_public' : 'files.private')}</td><td class="num">${num(b.files)}</td><td>${fmtSize(b.bytes)}</td></tr>`)}</tbody></table></div></section>
    <div id="flAssets"></div>
    <section class="card"><h3>${t('files.bin')}</h3><p class="muted">${t('files.bin_hint')}</p>
    ${d.bin.length ? html`<ul class="fl-list">${d.bin.map(f => html`<li data-bin="${f.id}"><div><b class="fl-name">${f.name}</b><p class="muted small">${t('bucket.' + f.bucket)} · ${fmtSize(f.size)} · ${date(f.deleted_at)}</p></div>
      <div class="row fl-acts"><button class="btn ghost sm" data-ba="restore">${t('files.restore')}</button>${f.purgeable ? html`<button class="btn ghost sm danger" data-ba="purge">${t('files.purge')}</button>` : ''}</div></li>`)}</ul>` : html`<p class="muted">${t('files.bin_empty')}</p>`}</section>`);
  filesPanel(el.querySelector('#flAssets'), { assets: 1 }, { title: t('bucket.public-assets') });
  el.querySelector('#flCheck').onclick = async e => {
    const r = await act(e.currentTarget, () => api('/admin/storage/check', { method: 'POST', body: {} })); if (!r) return;
    el.querySelector('#flIssues').innerHTML = String(r.issues.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('files.problem')}</th><th>${t('files.file')}</th></tr></thead><tbody>${r.issues.map(i => html`<tr><td><span class="fl-tag bad">${t('issue.' + i.type)}</span></td><td>${i.name}<br><small class="muted mono" dir="ltr">${i.path}</small></td></tr>`)}</tbody></table></div>`
      : html`<p class="note ok">${icon('check')} ${t('files.check_ok', { n: num(r.files) })}</p>`);
  };
  el.querySelectorAll('[data-ba]').forEach(b => b.onclick = async () => {
    const li = b.closest('[data-bin]'), purge = b.dataset.ba === 'purge';
    if (purge && !(await confirmBox(t('files.ask_purge', { name: li.querySelector('.fl-name').textContent })))) return;
    if (await act(b, () => api(`/admin/storage/${li.dataset.bin}/${b.dataset.ba}`, { method: 'POST', body: purge ? { confirm: true } : {} }), t('saved'))) storageAdmin(el);
  });
}
export const arabicOnly = () => { state.lang = 'ar'; };
