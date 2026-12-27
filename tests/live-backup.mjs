// The daily copy of the live site: made, opened as a working site, and put back into an empty database.
//   PGTEST=postgres://postgres@127.0.0.1:54329/postgres node tests/live-backup.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, statSync, readFileSync, existsSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { database } from './on-postgres.mjs';
const here = dirname(fileURLToPath(import.meta.url)), SITE = join(here, '..'), dir = mkdtempSync(join(tmpdir(), 'club-live-')), out = join(dir, 'copies'), kids = [];
const { PostgresDatabase } = createRequire(import.meta.url)('../server/postgres.js');
let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log(`  ${c ? '✓' : '✗'} ${m}${c || x === undefined ? '' : '  → ' + JSON.stringify(x)}`); };
const site = env => new Promise(r => { const k = spawn(process.execPath, ['-e', "require('http').createServer(require('./server/server.js').handle).listen(0, function () { console.log(this.address().port) })"], { cwd: SITE, env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'inherit'] }); kids.push(k); k.stdout.once('data', b => r(`http://127.0.0.1:${String(b).trim()}`)); });
const person = base => { let cookie = ''; return async (method, p, body, raw) => { const r = await fetch(base + p, { method, headers: { 'x-club': '1', cookie, ...(raw ? {} : { 'Content-Type': 'application/json' }) }, body: raw || (body && JSON.stringify(body)) }); const c = r.headers.getSetCookie().map(x => x.split(';')[0]); if (c.length) cookie = c.join('; '); const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf); } catch {} return { status: r.status, body: j, buf }; }; };
const tool = (what, env, folder) => { const r = spawnSync(process.execPath, [join(SITE, 'server/live-backup.js'), what, env, folder], { env: { PATH: process.env.PATH, QUIET: '1' }, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
const copies = () => readdirSync(out).filter(n => /^\d/.test(n)).sort();
try {
  const urlA = await database(join(dir, 'a')), urlB = await database(join(dir, 'b')), envA = join(dir, 'a.env'), envB = join(dir, 'b.env');
  writeFileSync(envA, `X=1\nSUPABASE_DB_URL=${urlA}\n`); writeFileSync(envB, `SUPABASE_DB_URL=${urlB}\n`);
  const [A, B] = await Promise.all([site({ SUPABASE_DB_URL: urlA, CLUB_DATA: join(dir, 'da') }), site({ SUPABASE_DB_URL: urlB, CLUB_DATA: join(dir, 'db') })]);
  const own = person(A), pw = { email: 'o@club.test', password: 'owner-pass-123' };
  await own('POST', '/api/setup', { name: 'لولوه', ...pw }); const ali = person(A); await ali('POST', '/api/register', { name: 'Ali', email: 'ali@club.test', password: 'ali-pass-123' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); await own('POST', '/api/me/avatar', null, png);
  const me = (await own('GET', '/api/me')).body, pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3 * 1024 * 1024, 'ab\n'), Buffer.from('\n%%EOF\n')]);
  const up = (await own('POST', '/api/storage/uploads', { bucket: 'participant-documents', memberId: me.id, name: 'cv.pdf', size: pdf.length })).body; await own('PUT', `/api/storage/uploads/${up.id}?offset=0`, null, pdf);
  const dbA = new PostgresDatabase(urlA), tally = () => JSON.stringify(['users', 'audit', 'settings', 'cloud_files', 'sessions'].map(t => dbA.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)), before = tally();

  let r = tool('backup', envA, out); ok(r.code === 0 && copies().length === 1 && /2 members/.test(r.text), 'a copy is made', r); ok(tally() === before, 'the live site is left exactly as it was');
  const one = join(out, copies()[0]); ok((statSync(out).mode & 0o77) === 0 && (statSync(join(one, 'club.db')).mode & 0o77) === 0, 'only this user of the computer can open it');
  r = tool('backup', envA, out); const two = join(out, copies()[1] || 'x'); ok(r.code === 0 && /2 files \(0 new\)/.test(r.text) && statSync(join(two, me.avatar ? me.avatar.slice(1) : '')).nlink === 2, 'a second copy downloads only what is new', r);

  const opened = join(dir, 'opened'); cpSync(two, opened, { recursive: true }); const L = await site({ CLUB_DATA: opened }), lo = person(L);
  const check = async (p, where) => { ok((await p('POST', '/api/login', pw)).status === 200, `${where}: the owner signs in with the same password`); const m = (await p('GET', '/api/me')).body; ok(m.role === 'super_admin' && m.name === 'لولوه' && (await p('GET', m.avatar)).buf.equals(png), `${where}: the name, role and photo are there`); const l = await p('POST', `/api/storage/files/${up.id}/link`, {}); ok(l.status === 200 && (await p('GET', l.body.url)).buf.equals(pdf), `${where}: the document opens, unchanged`, l.body); };
  await check(lo, 'opened on this computer');
  ok(tool('restore', envA, two).code === 1 && tally() === before, 'a copy is never put over a site that has members');
  r = tool('restore', envB, two); ok(r.code === 0, 'the copy goes into an empty database', r); const po = person(B); await check(po, 'put back online');
  const nu = person(B); ok((await nu('POST', '/api/register', { name: 'New', email: 'new@club.test', password: 'new-pass-123' })).status === 200, 'new members can join afterwards');
  const dbB = new PostgresDatabase(urlB); let kept = false; try { dbB.exec('DELETE FROM audit'); } catch (e) { kept = /append-only/.test(e.message); } ok(kept, 'the audit log is protected again');

  dbA.exec("UPDATE cloud_files SET data = decode(repeat('00', size::int), 'hex') WHERE n = 2 AND path LIKE 'storage/%'"); rmSync(one, { recursive: true }); rmSync(two, { recursive: true });
  r = tool('backup', envA, out); ok(r.code === 1 && /damaged/.test(r.text) && /PROBLEM/.test(readFileSync(join(out, 'LAST BACKUP.txt'), 'utf8')), 'a damaged file is reported, not hidden', r);
  const n = copies().length; writeFileSync(envB, 'SUPABASE_DB_URL=postgres://club_app:secret-word@127.0.0.1:1/x\n'); r = tool('backup', envB, out);
  ok(r.code === 1 && copies().length === n && !readdirSync(out).some(x => x.startsWith('.unfinished')) && !/secret-word/.test(r.text), 'with no connection: a clear message, older copies kept, no password shown', r);
} catch (e) { fail++; console.log('crashed:', e); } finally { for (const k of kids) k.kill(); rmSync(dir, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
