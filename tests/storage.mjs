// Storage tests: buckets, permissions, links, uploads, integrity and backup, sent straight to the API of a real server
// with a throwaway data folder. Run: node tests/storage.mjs   (from the site folder)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, chmodSync, existsSync, statSync, renameSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url)), SITE = join(here, '..');
const data = mkdtempSync(join(tmpdir(), 'club-storage-')), copy = mkdtempSync(join(tmpdir(), 'club-backup-'));
const PORT = 9200 + Math.floor(Math.random() * 90), base = `http://localhost:${PORT}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
let srv, err = '';
async function start(dir = data) {
  srv = spawn(process.execPath, [join(SITE, 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), CLUB_DATA: dir }, stdio: ['ignore', 'ignore', 'pipe'] });
  srv.stderr.on('data', d => { err += d; });
  for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/setup'); return; } catch { await wait(50); } }
}
const stop = (sig) => new Promise(r => { srv.once('exit', r); srv.kill(sig); });
let passed = 0, failed = 0; const failures = [];
const ok = (c, name, got) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; failures.push(name); console.log('  ✗ ' + name + (got !== undefined ? '  → ' + JSON.stringify(got).slice(0, 260) : '')); } };
async function section(name, fn) { console.log('\n' + name); try { await fn(); } catch (e) { failed++; failures.push(name + ' (stopped early)'); console.log('  ✗ stopped early  → ' + e.stack.split('\n').slice(0, 3).join(' ')); } }
const sql = (q, ...a) => { const d = new DatabaseSync(join(data, 'club.db')); try { return /^\s*select/i.test(q) ? d.prepare(q).all(...a) : d.prepare(q).run(...a); } finally { d.close(); } };

class Client {
  constructor() { this.cookies = {}; }
  async req(method, path, body, { raw, headers: more = {}, page } = {}) {
    const headers = { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '), ...more };
    if (method !== 'GET') headers['x-club'] ??= '1';
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + (page ? '' : '/api') + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) this.cookies[k] = v; else delete this.cookies[k]; }
    const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf); } catch {}
    return { status: r.status, body: json, error: json?.error, buf, headers: r.headers };
  }
  get(p) { return this.req('GET', p); } post(p, b = {}) { return this.req('POST', p, b); } patch(p, b) { return this.req('PATCH', p, b); } del(p) { return this.req('DELETE', p); } open(p, headers, method = 'GET') { return this.req(method, p, undefined, { page: true, headers }); }
}
// ---------- sample files ----------
const rnd = () => randomBytes(8).toString('hex');
const pdf = (n = 0) => Buffer.from(`%PDF-1.4\n% ${rnd()}${'x'.repeat(n)}\n%%EOF\n`);
const png = () => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(40), Buffer.from('0000000049454e44ae426082', 'hex')]);
const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1'); body.copy(b, 8); return b; };
const mp4 = (n = 100) => Buffer.concat([box('ftyp', Buffer.from('isomiso2')), box('moov', randomBytes(20)), box('mdat', randomBytes(n))]);
const mp3 = () => Buffer.concat([Buffer.from('ID3'), randomBytes(200)]);
function zip(names) {
  const parts = [], index = []; let at = 0;
  for (const n of names) { const nm = Buffer.from(n), h = Buffer.alloc(30), c = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(nm.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42); parts.push(h, nm); index.push(c, nm); at += 30 + nm.length; }
  const dir = Buffer.concat(index), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(names.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, e]);
}
const begin = (c, body, buf, name) => c.post('/storage/uploads', { name, size: buf.length, ...body });
const put = (c, id, offset, buf) => c.req('PUT', `/storage/uploads/${id}?offset=${offset}`, undefined, { raw: buf });
async function up(c, body, buf = pdf(), name = 'ملف.pdf') {
  const s = await begin(c, body, buf, name); if (s.status !== 200) return s;
  let r; for (let at = s.body.offset; at < buf.length; at += s.body.chunk) { r = await put(c, s.body.id, at, buf.subarray(at, at + s.body.chunk)); if (r.status !== 200) return r; }
  return Object.assign(r, { id: s.body.id });
}
const link = async (c, id, b) => (await c.post(`/storage/files/${id}/link`, b)).body?.url;
const sees = async (c, id) => { const r = await c.post(`/storage/files/${id}/link`); if (r.status !== 200) return false; return (await c.open(r.body.url)).status === 200; };
const list = async (c, q) => (await c.get('/storage/files?' + q)).body;

const names = ['admin2', 'prop', 'opp', 'judge', 'chief', 'mod', 'guest', 'debadmin', 'points'];
const U = { owner: new Client() }, ID = {}; for (const n of names) U[n] = new Client();
const anon = new Client(); let M, M2; // two meetings
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), later = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
const roleId = (m, key) => sql('SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = ?', m, key)[0].id;
const finish = (m, status) => U.owner.patch('/admin/meetings/' + m, { status });
const F = {};

try {
  await start();
  await U.owner.post('/setup', { name: 'Owner', email: 'owner@club.test', password: 'owner-pass-123' });
  for (const n of names) await U[n].post('/register', { name: n, email: n + '@club.test', password: n + '-pass-123' });
  for (const n of Object.keys(U)) ID[n] = (await U[n].get('/me')).body.id;
  const admin = (n, areas) => U.owner.post(`/admin/members/${ID[n]}/role`, { role: 'admin', areas });
  await admin('admin2', ['meetings', 'bookings', 'members', 'reports', 'awards']); await admin('debadmin', ['meetings', 'bookings']); await admin('points', ['points']);
  M = (await U.owner.post('/admin/meetings', { title_ar: 'اجتماع', title_en: 'Meeting', date: today, time: '23:59' })).body.id;
  M2 = (await U.owner.post('/admin/meetings', { title_ar: 'آخر', title_en: 'Other', date: later })).body.id;
  for (const [n, k] of [['prop', 'debater_1'], ['opp', 'debater_2'], ['judge', 'judge_1'], ['chief', 'chief_judge'], ['mod', 'moderator'], ['debadmin', 'debater_3']]) await U.owner.post(`/admin/meeting-roles/${roleId(M, k)}/assign`, { userId: ID[n] });

  await section('1. Buckets', async () => {
    const r = (await U.owner.get('/admin/storage')).body;
    ok(r.buckets.length === 9 && r.buckets.filter(b => b.public).map(b => b.bucket).join() === 'public-assets', 'nine buckets exist and only public-assets can be public', r.buckets);
    ok(r.buckets.every(b => statSync(join(data, 'storage', b.bucket)).isDirectory() && (statSync(join(data, 'storage', b.bucket)).mode & 0o77) === 0), 'each is a real folder that other accounts on the computer can’t open');
    ok((await U.admin2.get('/admin/storage')).status === 403 && (await U.prop.get('/admin/storage')).status === 403 && (await anon.get('/admin/storage')).status === 401, 'only the super admin sees the overview');
  });

  await section('2. Evidence', async () => {
    const r = await up(U.prop, { bucket: 'debate-evidence', meetingId: M }); F.ev = r.id; ok(r.status === 200 && r.body.status === 'ready', 'a speaker submits evidence', r.body);
    F.ev2 = (await up(U.opp, { bucket: 'debate-evidence', meetingId: M })).id;
    const row = sql('SELECT * FROM storage_files WHERE id = ?', F.ev)[0];
    ok(row.meeting_id === M && row.uploader_id === ID.prop && row.sha256.length === 64 && row.completed_at && row.path === `debate-evidence/debate-${M}/participant-${ID.prop}/originals/${F.ev}.pdf`, 'record holds debate, owner, hash, time and an organised path', row);
    ok(await sees(U.prop, F.ev) && await sees(U.judge, F.ev) && await sees(U.chief, F.ev) && await sees(U.admin2, F.ev) && await sees(U.owner, F.ev), 'the owner, judges and meeting admins can open it');
    for (const n of ['opp', 'mod', 'guest', 'points', 'debadmin']) ok(!(await sees(U[n], F.ev)), `${n} can’t open it`);
    ok((await anon.post(`/storage/files/${F.ev}/link`)).status === 401, 'a visitor can’t open it');
    const l = await list(U.opp, 'meetingId=' + M); ok(l.files.length === 1 && l.files[0].id === F.ev2, 'the other side sees only its own file, not even the name of this one', l.files);
    ok((await up(U.guest, { bucket: 'debate-evidence', meetingId: M })).status === 403, 'a member without a role can’t submit');
    ok((await up(U.mod, { bucket: 'debate-evidence', meetingId: M })).status === 403, 'nor can a role that doesn’t debate');
    const gb = await U.guest.post(`/meetings/${M2}/book`, { role: 'debater' }); ok(gb.body.status === 'confirmed', 'booking is confirmed at once');
    ok((await up(U.guest, { bucket: 'debate-evidence', meetingId: M2 })).status === 403, 'but an admin hasn’t checked it yet, so it gives no file access');
    await U.admin2.post(`/admin/bookings/${gb.body.id}/approve`); ok((await up(U.guest, { bucket: 'debate-evidence', meetingId: M2 })).status === 200, 'after an admin allows it, it does');
    ok((await U.opp.del('/storage/files/' + F.ev)).status === 403, 'the other side can’t delete it');
  });

  await section('3. Deadline (the same cut-off as booking)', async () => {
    const s = await begin(U.prop, { bucket: 'debate-evidence', meetingId: M }, pdf(50), 'late.pdf'), buf = pdf(50);
    sql("UPDATE meetings SET date = '2026-01-01' WHERE id = ?", M);
    ok((await begin(U.prop, { bucket: 'debate-evidence', meetingId: M }, pdf(), 'x.pdf')).error === 'files_deadline', 'evidence is refused after the meeting’s day');
    ok((await put(U.prop, s.body.id, 0, buf)).error === 'files_deadline', 'so is one that was started before and finished after');
    ok((await U.prop.del('/storage/files/' + F.ev)).status === 403, 'submitted evidence can’t be pulled back after the deadline');
    sql('UPDATE meetings SET date = ? WHERE id = ?', today, M);
  });

  await section('4. Participant documents', async () => {
    F.doc = (await up(U.prop, { bucket: 'participant-documents' })).id;
    ok(await sees(U.prop, F.doc) && await sees(U.admin2, F.doc) && await sees(U.owner, F.doc), 'the member and the members’ admin can open it');
    for (const n of ['opp', 'judge', 'chief', 'mod', 'debadmin', 'points']) ok(!(await sees(U[n], F.doc)), `${n} can’t open it`);
    ok((await up(U.opp, { bucket: 'participant-documents', memberId: ID.prop })).status === 403, 'nobody can file a document under another member');
    ok((await U.opp.get('/storage/files?memberId=' + ID.prop)).status === 403, 'or list another member’s documents');
    const own = (await up(U.owner, { bucket: 'participant-documents' })).id; ok(!(await sees(U.admin2, own)), 'a helper admin can’t open the super admin’s documents');
    ok(sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'storage.open' AND target = ? AND actor_id = ?", 'file:' + F.doc, ID.admin2)[0].n === 1, 'an admin opening a personal document is recorded');
  });

  await section('5. Judging reports', async () => {
    F.rep = (await up(U.judge, { bucket: 'judging-reports', meetingId: M })).id; F.rep2 = (await up(U.chief, { bucket: 'judging-reports', meetingId: M })).id;
    ok(await sees(U.judge, F.rep) && await sees(U.chief, F.rep) && await sees(U.admin2, F.rep) && await sees(U.owner, F.rep), 'its judge, the chief judge and admins can open it');
    ok(!(await sees(U.judge, F.rep2)), 'a judge can’t open another judge’s report');
    for (const n of ['prop', 'opp', 'mod', 'guest', 'points']) { ok(!(await sees(U[n], F.rep)), `${n} can’t open it`); ok((await up(U[n], { bucket: 'judging-reports', meetingId: M })).status === 403, `${n} can’t upload one`); }
    ok(!(await sees(U.debadmin, F.rep)) && (await up(U.debadmin, { bucket: 'judging-reports', meetingId: M })).status === 403, 'an admin who is debating is shut out of the judging papers');
    ok((await U.owner.post(`/storage/files/${F.rep}/publish`)).status === 403, 'nobody can share a judging report, not even the super admin');
    ok((await U.judge.del('/storage/files/' + F.rep)).status === 403 && (await U.admin2.del('/storage/files/' + F.rep)).status === 403, 'judges and helper admins can’t delete one');
    ok((await up(U.judge, { bucket: 'judging-reports', meetingId: M2 })).status === 403, 'a judge of one debate can’t file into another');
  });

  await section('6. Recordings and consent', async () => {
    const v = { bucket: 'debate-video-recordings', meetingId: M };
    ok((await up(U.mod, v, mp4(), 'a.mp4')).error === 'consent_required', 'no upload without confirming consent'); ok((await up(U.mod, { ...v, consent: 'yes' }, mp4(), 'a.mp4')).error === 'consent_required', 'and only a real “true” counts');
    F.vid = (await up(U.mod, { ...v, consent: true }, mp4(5000), 'جلسة.mp4')).id; F.aud = (await up(U.admin2, { bucket: 'debate-audio-recordings', meetingId: M, consent: true }, mp3(), 'a.mp3')).id;
    ok(F.vid && F.aud, 'the session moderator and an admin upload recordings');
    ok((await up(U.prop, { ...v, consent: true }, mp4(), 'a.mp4')).status === 403, 'a speaker can’t');
    ok(!(await sees(U.prop, F.vid)) && await sees(U.judge, F.vid), 'before sharing: judges yes, speakers no');
    ok((await U.mod.post(`/storage/files/${F.vid}/publish`)).status === 403, 'the moderator can’t share it, an admin must');
    await U.admin2.post(`/storage/files/${F.vid}/publish`);
    ok(await sees(U.prop, F.vid) && await sees(U.opp, F.vid) && !(await sees(U.guest, F.vid)), 'after sharing: everyone with a role, and nobody else');
    const before = await link(U.opp, F.vid);
    ok((await U.guest.post(`/storage/files/${F.vid}/withdraw-consent`)).status === 403, 'an outsider can’t withdraw consent');
    ok((await U.prop.post(`/storage/files/${F.vid}/withdraw-consent`)).status === 200 && !(await sees(U.opp, F.vid)) && !(await sees(U.prop, F.vid)) && await sees(U.admin2, F.vid), 'one participant withdraws consent: hidden from all but admins');
    ok((await U.opp.open(before)).status === 403, 'links handed out earlier stop at once'); ok((await U.admin2.post(`/storage/files/${F.vid}/publish`)).error === 'consent_withdrawn', 'and it can’t be shared again');
    ok((await up(U.mod, { bucket: 'debate-transcripts', meetingId: M, consent: true }, Buffer.from('نص المناظرة ' + rnd()), 'نص.txt')).status === 200, 'an Arabic transcript is accepted');
  });

  await section('7. Signed links', async () => {
    const r = (await U.prop.post(`/storage/files/${F.ev}/link`)).body, u = new URL(base + r.url);
    ok(Date.parse(r.expires_at) - Date.now() <= 300e3, 'a document link lasts 5 minutes');
    const res = await U.prop.open(r.url); ok(res.status === 200 && createHash('sha256').update(res.buf).digest('hex') === sql('SELECT sha256 FROM storage_files WHERE id = ?', F.ev)[0].sha256, 'the download is byte-for-byte the original');
    ok(/^attachment/.test(res.headers.get('content-disposition')) && res.headers.get('cache-control') === 'private, no-store' && res.headers.get('x-content-type-options') === 'nosniff', 'sent as a download and never cached');
    ok((await U.opp.open(r.url)).status === 403 && (await anon.open(r.url)).status === 403, 'a copied link is useless to anyone else');
    for (const [k, v] of [['e', String(Date.now() + 9e9)], ['u', String(ID.opp)], ['d', '0'], ['s', '0'.repeat(64)], ['s', ''], ['s', 'é'.repeat(64)]]) { const x = new URL(u); x.searchParams.set(k, v); ok((await (k === 'u' ? U.opp : U.prop).open(x.pathname + x.search)).status === 403, `changing “${k}” breaks the link`); }
    ok((await U.prop.open(r.url.replace(F.ev, F.ev2))).status === 403, 'a link can’t be pointed at another file'); ok((await U.prop.open('/storage/private/' + F.ev)).status === 403, 'no signature, no file');
    const { createHmac } = await import('node:crypto'); const old = Date.now() - 1000, secret = readFileSync(join(data, 'storage/.secret'), 'utf8');
    ok((await U.prop.open(`/storage/private/${F.ev}?u=${ID.prop}&e=${old}&d=1&s=${createHmac('sha256', secret).update(`${F.ev}|${ID.prop}|${old}|1`).digest('hex')}`)).error === 'link_expired', 'a correctly signed but expired link is refused');
    const v = await link(U.admin2, F.vid, { download: false }), part = await U.admin2.open(v, { range: 'bytes=10-19' });
    ok(part.status === 206 && part.buf.length === 10 && /^bytes 10-19\//.test(part.headers.get('content-range')) && (await U.admin2.open(v, { range: 'bytes=999999-' })).status === 416, 'recordings can be skipped through (byte ranges)');
    const p2 = (await up(U.opp, { bucket: 'participant-documents' })).id, l2 = await link(U.opp, p2); await U.owner.patch('/admin/members/' + ID.opp, { status: 'deactivated' });
    ok((await U.opp.open(l2)).status === 403, 'deactivating a member kills their links'); await U.owner.patch('/admin/members/' + ID.opp, { status: 'active' }); await U.opp.post('/login', { email: 'opp@club.test', password: 'opp-pass-123' });
  });

  await section('8. Getting at files without permission', async () => {
    const p = sql('SELECT path FROM storage_files WHERE id = ?', F.rep)[0].path;
    const raw = path => new Promise(res => { const r = http.request({ port: PORT, path, method: 'GET' }, x => { x.resume(); res(x.statusCode); }); r.on('error', e => res(e.code)); r.end(); });
    const codes = []; for (const x of ['/data/storage/' + p, '/storage/' + p, '/uploads/../storage/' + p, '/uploads/%2e%2e/storage/' + p, '/uploads/..%2fstorage%2f' + p, '/app/../data/storage/.secret', '/storage/.secret', '/uploads/../club.db', '/storage/public/' + F.rep, '/storage/private/..%2f.secret']) codes.push(await raw(x));
    ok(codes.every(c => [400, 403, 404].includes(c)), 'guessing disk paths, the secret or the database never works', codes);
    for (const b of [undefined, '', 'uploads', '__proto__', 'constructor', '../x', 5, ['judging-reports']]) { const r = await begin(U.owner, { bucket: b, meetingId: M }, pdf(), 'a.pdf'); if (r.error !== 'invalid_bucket') ok(false, 'unknown bucket refused', [b, r.body]); } ok(true, 'unknown bucket names are refused');
    ok((await U.owner.post('/storage/uploads', { bucket: 'debate-evidence', meetingId: 99999, name: 'a.pdf', size: 5 })).status === 404 && (await U.prop.get("/storage/files?meetingId=1' OR 1=1--")).status === 400, 'made-up or injected IDs are refused');
    ok((await begin(U.owner, { bucket: 'judging-reports' }, pdf(), 'a.pdf')).error === 'invalid_target' && (await begin(U.owner, { bucket: 'participant-documents', meetingId: M }, pdf(), 'a.pdf')).error === 'invalid_target', 'a file can’t go in without what it belongs to');
    ok((await U.prop.req('POST', '/storage/uploads', { bucket: 'debate-evidence' }, { headers: { 'x-club': 'no' } })).status === 403, 'another website can’t start an upload');
    ok((await U.opp.get('/storage/uploads/' + F.ev)).status === 404 && (await put(U.opp, F.ev, 0, pdf())).status === 404, 'nobody can write into someone else’s upload');
    const all = JSON.stringify([await list(U.owner, 'meetingId=' + M), (await U.owner.get('/admin/storage')).body, (await U.owner.get('/admin/audit')).body]); ok(!all.includes(readFileSync(join(data, 'storage/.secret'), 'utf8')), 'the signing secret never appears in an answer');
    ok(sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'storage.denied'")[0].n > 10, 'refused attempts are in the audit log');
    for (let i = 0; i < 40; i++) await U.guest.post(`/storage/files/${F.rep}/link`); ok(sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'storage.denied' AND actor_id = ?", ID.guest)[0].n <= 20, 'but nobody can flood the log');
  });

  await section('9. File checks with the page bypassed', async () => {
    const e = { bucket: 'debate-evidence', meetingId: M }, t = async (buf, name, want, b = e, c = U.prop) => { const r = await up(c, b, buf, name); ok(r.error === want, `${name}: ${want}`, r.body); };
    await t(Buffer.from('<html><script>alert(1)</script>'), 'page.html', 'file_type'); await t(pdf(), 'run.exe', 'file_type'); await t(Buffer.from('<svg onload=alert(1)>'), 'logo.svg', 'file_type', { bucket: 'public-assets' }, U.owner); await t(pdf(), 'noextension', 'file_type');
    await t(Buffer.from('MZ not a pdf at all'), 'fake.pdf', 'file_damaged'); await t(Buffer.from('%PDF-1.4 cut off'), 'cut.pdf', 'file_damaged'); await t(Buffer.from([65, 0, 66]), 'binary.txt', 'file_damaged'); await t(Buffer.alloc(0), 'empty.pdf', 'file_empty');
    await t(zip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin']), 'macro.docx', 'file_damaged'); await t(zip(['evil.exe']), 'zip.docx', 'file_damaged');
    const v = { bucket: 'debate-video-recordings', meetingId: M, consent: true }; await t(mp4(500).subarray(0, 300), 'half.mp4', 'file_damaged', v, U.mod); await t(pdf(), 'pdf.mp4', 'file_damaged', v, U.mod);
    ok((await up(U.prop, e, zip(['[Content_Types].xml', 'word/document.xml', rnd()]), 'good.docx')).status === 200 && (await up(U.prop, e, png(), 'صورة.PNG')).status === 200, 'a real Word file and a real picture are accepted');
    ok((await begin(U.prop, e, { length: 20 * 1048576 + 1 }, 'big.pdf')).error === 'file_too_large' && (await begin(U.prop, e, { length: 20 * 1048576 }, 'ok.pdf')).status === 200, 'the size limit is exact');
    for (const s of [-1, 1.5, '5x', null, true, 1e15]) { const r = await U.prop.post('/storage/uploads', { ...e, name: 'a.pdf', size: s }); if (r.status !== 400) ok(false, 'bad size refused', [s, r.body]); } ok(true, 'impossible sizes are refused');
    const r = await up(U.prop, e, pdf(), '../../../etc/pass‮fdp.wd\r\nSet-Cookie: x.pdf'), row = sql('SELECT name, path FROM storage_files WHERE id = ?', r.id)[0]; ok(row && !/[‮\r\n/]/.test(row.name) && row.path.endsWith(`${r.id}.pdf`), 'a hostile name is cleaned and never used as a path', row ?? r.body);
    const s = await begin(U.prop, e, pdf(), 'a.pdf'); ok((await put(U.prop, s.body.id, 0, pdf(900))).error === 'wrong_size', 'more bytes than announced are refused'); ok((await put(U.prop, s.body.id, 0, Buffer.alloc(4 * 1048576 + 1))).status === 413, 'a piece over 4 MB is refused');
    sql("UPDATE storage_files SET status = 'failed' WHERE status = 'uploading'");
  });

  await section('10. Interruptions, duplicates and simultaneous uploads', async () => {
    const v = { bucket: 'debate-video-recordings', meetingId: M, consent: true }, buf = mp4(9 * 1048576), C = 4 * 1048576;
    const s = await begin(U.mod, { ...v, fingerprint: 'f1' }, buf, 'long.mp4'); await put(U.mod, s.body.id, 0, buf.subarray(0, C));
    await stop('SIGKILL'); await start();
    const again = await begin(U.mod, { ...v, fingerprint: 'f1' }, buf, 'long.mp4'); ok(again.body.id === s.body.id && again.body.offset === C, 'after a server crash the same file continues where it stopped', again.body);
    ok((await begin(U.mod, { ...v, fingerprint: 'other' }, buf, 'long.mp4')).body.id !== s.body.id, 'a different file with the same name does not continue it');
    ok((await put(U.mod, s.body.id, 0, buf.subarray(0, C))).error === 'wrong_offset', 'a piece sent twice is not added twice');
    ok(!(await sees(U.owner, s.body.id)) && !(await list(U.owner, 'meetingId=' + M)).files.some(f => f.id === s.body.id), 'an unfinished file can’t be opened or listed');
    await put(U.mod, s.body.id, C, buf.subarray(C, 2 * C)); const both = await Promise.all([put(U.mod, s.body.id, 2 * C, buf.subarray(2 * C)), put(U.mod, s.body.id, 2 * C, buf.subarray(2 * C))]);
    const path = join(data, 'storage', sql('SELECT path FROM storage_files WHERE id = ?', s.body.id)[0].path); ok(both.some(r => r.body.status === 'ready') && readFileSync(path).equals(buf), 'the last piece sent twice at once still gives one exact file', both.map(r => r.body));
    ok((await put(U.mod, s.body.id, 0, buf.subarray(0, 9))).body.status === 'ready' && readFileSync(path).equals(buf), 'writing to a finished file changes nothing');
    ok((statSync(path).mode & 0o222) === 0, 'finished files are read-only on disk');
    const one = pdf(), e = { bucket: 'debate-evidence', meetingId: M }; const rs = await Promise.all(Array.from({ length: 4 }, (_, i) => up(U.prop, e, one, `same${i}.pdf`)));
    ok(rs.filter(r => r.status === 200).length === 1 && rs.filter(r => r.error === 'duplicate_file').length === 3, 'the same file four times at once is stored once', rs.map(r => r.error || r.status));
    ok((await up(U.opp, e, one, 'mine.pdf')).status === 200, 'the other side may submit the same source without learning it was already there');
    const a = await up(U.prop, e, pdf(), 'same-name.pdf'), b = await up(U.prop, e, pdf(), 'same-name.pdf'); ok(a.status === 200 && b.status === 200 && a.id !== b.id && await sees(U.prop, a.id), 'a second file with the same name never replaces the first');
    for (let i = 0; i < 7; i++) var last = await begin(U.guest, { bucket: 'participant-documents' }, pdf(), `${i}.pdf`); ok(last.error === 'too_many_uploads', 'unfinished uploads are limited to 5 per person');
    sql("UPDATE storage_files SET created_at = '2026-01-01T00:00:00.000Z' WHERE 1 = 0"); sql("DROP TRIGGER storage_original"); sql("UPDATE storage_files SET created_at = '2026-01-01T00:00:00.000Z' WHERE status = 'uploading'");
    await stop(); await start(); ok(readdirSync(join(data, 'storage/.incoming')).length === 0 && sql("SELECT COUNT(*) AS n FROM storage_files WHERE status = 'uploading'")[0].n === 0, 'uploads abandoned for a day are cleared');
    sql("UPDATE storage_files SET size = size WHERE status = 'uploading'");
  });

  await section('11. The database protects itself', async () => {
    const no = q => { try { sql(q, F.ev); return false; } catch (e) { return /read-only|kept/.test(e.message); } };
    ok(no("UPDATE storage_files SET sha256 = 'x' WHERE id = ?") && no('UPDATE storage_files SET uploader_id = 1 WHERE id = ?') && no("UPDATE storage_files SET bucket = 'public-assets' WHERE id = ?") && no('DELETE FROM storage_files WHERE id = ?'), 'even direct database edits can’t alter or erase a stored file’s record');
  });

  await section('12. Results and certificates', async () => {
    const r = b => U.admin2.post('/storage/results', { meetingId: M, ...b });
    ok((await r()).error === 'results_not_final', 'no results file before the meeting is completed'); ok((await up(U.owner, { bucket: 'debate-results', meetingId: M }, pdf(), 'r.pdf')).error === 'generated_only', 'a results file can’t be uploaded, even by the super admin');
    ok((await up(U.admin2, { bucket: 'certificates', meetingId: M, memberId: ID.prop })).error === 'results_not_final', 'no certificates either');
    await U.admin2.post(`/admin/bookings/${sql('SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ?', ID.prop, M)[0].id}/complete`);
    await U.owner.patch('/admin/meetings/' + M, { results: 'فازت الموالاة', status: 'completed' });
    ok((await up(U.judge, { bucket: 'judging-reports', meetingId: M })).error === 'results_final' && (await up(U.owner, { bucket: 'judging-reports', meetingId: M })).error === 'results_final', 'completing the meeting locks its judging files for everyone');
    ok((await U.prop.post('/storage/results', { meetingId: M })).status === 403 && (await U.debadmin.post('/storage/results', { meetingId: M })).status === 403, 'only a reports admin can save results');
    const g = await r({ results: 'forged', winner: 'opp' }); F.res = g.body.id; const text = (await U.admin2.open(await link(U.admin2, F.res))).buf.toString(); ok(text.includes('فازت الموالاة') && !text.includes('forged'), 'the file holds the database’s results and ignores what was sent');
    ok((await r()).body.id === F.res, 'saving again without changes gives the same file');
    ok(!(await sees(U.prop, F.res)) && !(await list(U.prop, 'meetingId=' + M)).files.some(f => f.id === F.res), 'unpublished results can’t be opened or even seen');
    await U.admin2.post(`/storage/files/${F.res}/publish`); ok(await sees(U.guest, F.res), 'published results open for club members'); const l = await link(U.guest, F.res);
    await U.owner.patch('/admin/meetings/' + M, { results: 'فازت المعارضة' }); ok((await U.guest.open(l)).status === 403 && !(await sees(U.guest, F.res)), 'when the result is corrected, the old file disappears at once, links included');
    ok((await U.admin2.post(`/storage/files/${F.res}/publish`, { published: false })).status === 200 && (await U.admin2.post(`/storage/files/${F.res}/publish`)).error === 'results_changed', 'and can’t be published again'); const n = (await r()).body; ok(n.id !== F.res && existsSync(join(data, 'storage', sql('SELECT path FROM storage_files WHERE id = ?', F.res)[0].path)), 'the corrected file is new and the old one is kept');
    const c = await up(U.admin2, { bucket: 'certificates', meetingId: M, memberId: ID.prop }); F.cert = c.id; ok(c.status === 200 && sql('SELECT basis FROM storage_files WHERE id = ?', F.cert)[0].basis.startsWith('booking:'), 'a certificate is tied to the member’s completed role', c.body);
    ok((await up(U.admin2, { bucket: 'certificates', meetingId: M, memberId: ID.guest })).error === 'not_in_debate', 'no certificate for someone who didn’t take part'); ok((await up(U.prop, { bucket: 'certificates', meetingId: M, memberId: ID.prop })).status === 403, 'nobody can give themselves one');
    ok(await sees(U.prop, F.cert) && !(await sees(U.opp, F.cert)), 'only its owner (and admins) can open it');
    const aw = sql('SELECT id FROM awards LIMIT 1')[0].id; await U.owner.post(`/admin/awards/${aw}/grant`, { userId: ID.opp, meetingId: M }); const w = await up(U.admin2, { bucket: 'certificates', meetingId: M, memberId: ID.opp }); const ua = sql('SELECT id FROM user_awards WHERE user_id = ? AND meeting_id = ?', ID.opp, M)[0];
    ok(await sees(U.opp, w.id), 'a winner’s certificate is tied to the award', [w.body, ua]); await U.owner.post(`/admin/user-awards/${ua.id}/revoke`); ok(!(await sees(U.opp, w.id)), 'and stops working when the award is withdrawn'); F.lost = w.id;
    await finish(M, 'archived'); ok(await sees(U.prop, F.cert) && !(await sees(U.guest, n.id)), 'archiving hides the meeting’s files but members keep their certificates'); await finish(M, 'completed');
  });

  await section('13. Tournaments', async () => {
    const G = U.guest, T = (await G.post('/arena/tournaments', { name: 'كأس' })).body.id, o = (await U.prop.post('/arena/tournaments', { name: 'غيره' })).body.id; for (const n of ['أ', 'ب']) await G.post(`/arena/tournaments/${T}/teams`, { name: n }); await U.prop.post(`/arena/tournaments/${o}/teams`, { name: 'ج' }); await G.post(`/arena/tournaments/${T}/rounds`, { motion: 'قضية' });
    const t = (await G.get('/arena/tournaments/' + T)).body, m = t.rounds[0].matches[0], other = sql('SELECT id FROM t_teams WHERE tournament_id = ?', o)[0].id;
    const e = await up(G, { bucket: 'debate-evidence', tournamentId: T, matchId: m.id, teamId: m.prop_team }); const row = sql('SELECT * FROM storage_files WHERE id = ?', e.id)[0]; ok(row?.round_id === t.rounds[0].id && row.match_id === m.id && row.team_id === m.prop_team && row.path.startsWith(`debate-evidence/competition-${T}/round-${row.round_id}/debate-${m.id}/team-${m.prop_team}/`), 'a tournament file is linked to its competition, round, debate and team', row ?? e.body);
    ok((await begin(G, { bucket: 'debate-evidence', tournamentId: T, teamId: other }, pdf(), 'a.pdf')).error === 'invalid_teamId' && (await begin(G, { bucket: 'debate-evidence', tournamentId: o, matchId: m.id }, pdf(), 'a.pdf')).status !== 200, 'teams and debates from another tournament are refused');
    ok((await begin(U.prop, { bucket: 'judging-reports', tournamentId: T }, pdf(), 'a.pdf')).status === 403 && (await U.prop.get('/storage/files?tournamentId=' + T)).status === 403 && !(await sees(U.prop, e.id)), 'another organiser can’t touch it');
    ok((await G.post('/storage/results', { tournamentId: T })).error === 'results_not_final', 'no results file while it is running'); await G.post(`/arena/tournaments/${T}/matches/${m.id}`, { winner: 'prop', prop_score: 80, opp_score: 70 }); await G.patch('/arena/tournaments/' + T, { status: 'finished' });
    const r = (await G.post('/storage/results', { tournamentId: T })).body; ok((await list(U.opp, 'code=' + t.code)).files.length === 0, 'followers see nothing before publishing'); await G.post(`/storage/files/${r.id}/publish`); ok((await list(U.opp, 'code=' + t.code)).files.length === 1 && await sees(U.opp, r.id), 'and the results after it');
    await G.post(`/arena/tournaments/${T}/matches/${m.id}`, { winner: 'opp', prop_score: 60, opp_score: 70 }); ok(!(await sees(U.opp, r.id)) && (await list(U.opp, 'code=' + t.code)).files.length === 0, 'a corrected score withdraws the old results file');
    ok((await G.del('/arena/tournaments/' + T)).status === 200 && existsSync(join(data, 'storage', row.path)), 'deleting the tournament still works and keeps its files'); ok(!(await sees(G, e.id)) && await sees(U.owner, e.id), 'which then only the super admin can open'); F.orph = e.id;
  });

  await section('14. Public images', async () => {
    ok((await up(U.admin2, { bucket: 'public-assets' }, png(), 'a.png')).status === 403, 'only the super admin can add one'); const id = (await up(U.owner, { bucket: 'public-assets' }, png(), 'شعار.png')).id, url = '/storage/public/' + id;
    ok((await anon.open(url)).status === 404, 'it isn’t public until approved'); await U.owner.post(`/storage/files/${id}/publish`); const r = await anon.open(url); ok(r.status === 200 && r.headers.get('content-type') === 'image/png', 'then anyone can see it'); ok((await anon.open('/storage/public/' + F.doc)).status === 404, 'a private file never opens through the public address');
    await U.owner.post(`/storage/files/${id}/publish`, { published: false }); ok((await anon.open(url)).status === 404, 'approval can be taken back');
  });

  await section('15. Deleting, restoring, health check', async () => {
    const p = f => join(data, 'storage', sql('SELECT path FROM storage_files WHERE id = ?', f)[0].path), A = (i, a, b) => U.owner.post(`/admin/storage/${i}/${a}`, b);
    ok((await U.prop.del('/storage/files/' + F.doc)).status === 200 && !(await sees(U.prop, F.doc)) && existsSync(p(F.doc)), 'deleting moves a file to the bin, it stays on disk'); ok((await U.admin2.post(`/admin/storage/${F.doc}/restore`)).status === 403 && (await A(F.doc, 'restore')).status === 200 && await sees(U.prop, F.doc), 'the super admin can bring it back');
    await U.prop.del('/storage/files/' + F.doc); ok((await A(F.doc, 'purge', {})).error === 'missing_confirm' && (await A(F.doc, 'purge', { confirm: true })).status === 200 && !existsSync(p(F.doc)), 'a personal document can be erased for good, with confirmation'); ok(sql('SELECT status FROM storage_files WHERE id = ?', F.doc)[0].status === 'purged', 'the record that it existed remains');
    await U.owner.del('/storage/files/' + F.vid); ok((await A(F.vid, 'purge', { confirm: true })).error === 'too_early_to_purge' && existsSync(p(F.vid)), 'a recording can’t be erased within 30 days'); ok((await A(F.ev, 'purge', { confirm: true })).status === 404, 'nothing can be erased without going through the bin');
    const dup = await up(U.admin2, { bucket: 'participant-documents', memberId: ID.mod }, readFileSync(p(F.ev)), 'dup.pdf'); // same content, other place
    chmodSync(p(F.ev), 0o600); const b = readFileSync(p(F.ev)); b[12] ^= 1; writeFileSync(p(F.ev), b); rmSync(p(F.rep2)); mkdirSync(join(data, 'storage/certificates/x')); writeFileSync(join(data, 'storage/certificates/x/stray.pdf'), 'x'); writeFileSync(join(data, 'uploads/stray.png'), 'x');
    const c = (await U.owner.post('/admin/storage/check')).body, has = (t, i) => c.issues.some(x => x.type === t && (x.id === i || x.path === i)); ok(has('corrupted', F.ev), 'the check finds one changed bit'); ok(has('missing', F.rep2), 'a missing file'); ok(has('orphaned', F.orph), 'a file whose tournament was deleted'); ok(has('unsupported', F.lost), 'a certificate whose award was withdrawn'); ok(has('outdated', F.res), 'an outdated results file'); ok(has('duplicate', dup.id) || has('duplicate', F.ev), 'the same content stored twice'); ok(has('unrecorded', 'certificates/x/stray.pdf') && has('unrecorded', 'uploads/stray.png'), 'files nobody has a record of');
    ok(existsSync(join(data, 'storage/certificates/x/stray.pdf')), 'and it changes nothing'); ok((await U.admin2.post('/admin/storage/check')).status === 403, 'only the super admin can run it'); ok((await U.chief.post(`/storage/files/${F.rep2}/link`)).status === 200 && (await U.chief.open(await link(U.chief, F.rep2))).status === 410, 'opening a missing file gives a clear error, not a crash');
    b[12] ^= 1; writeFileSync(p(F.ev), b); rmSync(join(data, 'storage/certificates/x'), { recursive: true }); rmSync(join(data, 'uploads/stray.png'));
    const acts = new Set(sql("SELECT DISTINCT action FROM audit WHERE action LIKE 'storage.%'").map(r => r.action)); ok(['upload', 'open', 'denied', 'rejected', 'publish', 'unpublish', 'generate', 'consent_withdrawn', 'delete', 'restore', 'purge', 'check'].every(a => acts.has('storage.' + a)), 'every sensitive action is in the audit log', [...acts]);
  });

  await section('16. Backup and recovery', async () => {
    const run = () => spawnSync(process.execPath, [join(SITE, 'server/backup.js'), copy], { env: { ...process.env, CLUB_DATA: data }, encoding: 'utf8' });
    let r = run(); ok(r.status === 1 && /PROBLEMS/.test(r.stderr) && r.stderr.includes(sql('SELECT path FROM storage_files WHERE id = ?', F.rep2)[0].path), 'a backup reports files that are missing instead of hiding it', r.stdout + r.stderr); r = run(); ok(/ 0 newly copied/.test(r.stdout), 'running it again copies only what is new', r.stdout);
    ok(!existsSync(join(copy, 'storage/.secret')), 'the signing secret isn’t in the backup'); await stop(); await start(copy);
    await U.prop.post('/login', { email: 'prop@club.test', password: 'prop-pass-123' }); ok(await sees(U.prop, F.cert) && await sees(U.prop, F.ev), 'a site started from the backup has the members, files and permissions');
  });
} catch (e) { failed++; failures.push('the run crashed'); console.log('crashed: ' + e.stack); } finally {
  srv.kill(); for (const d of [data, copy]) rmSync(d, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) console.log('\nFailed:\n- ' + failures.join('\n- '));
  if (err.trim() && process.env.VERBOSE) console.log(err.slice(0, 3000));
  process.exit(failed ? 1 : 0);
}
