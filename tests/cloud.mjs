// Two copies of the server sharing one Postgres, as on Vercel, started through the Vercel entry (api/index.js).
//   PGTEST=postgres://postgres@127.0.0.1:54329/postgres node tests/cloud.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), SITE = join(here, '..'), dir = mkdtempSync(join(tmpdir(), 'club-cloud-')), kids = [];
let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log(`  ${c ? '✓' : '✗'} ${m}${c || x === undefined ? '' : '  → ' + JSON.stringify(x)}`); };
const line = k => new Promise(r => k.stdout.once('data', b => r(String(b).trim())));
const run = (args, env) => { const k = spawn(process.execPath, args, { cwd: SITE, env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'inherit'] }); kids.push(k); return line(k); };
const copy = async (n, env) => { const p = await run(['-e', "require('http').createServer(require('./api/index.js')).listen(0, function () { console.log(this.address().port) })"], { CLUB_DATA: join(dir, 'disk' + n), VERCEL: '1', ...env }); return `http://127.0.0.1:${p}`; };
const jar = {}; const call = async (base, who, method, p, body, raw) => {
  const r = await fetch(base + p, { method, headers: { 'x-club': '1', 'x-real-ip': '10.0.0.' + who.charCodeAt(0), cookie: jar[who] || '', ...(raw ? {} : { 'Content-Type': 'application/json' }) }, body: raw || (body && JSON.stringify(body)) });
  const c = r.headers.getSetCookie().map(x => x.split(';')[0]); if (c.length) jar[who] = [...(jar[who] ? jar[who].split('; ').filter(x => !c.some(y => y.split('=')[0] === x.split('=')[0])) : []), ...c].join('; ');
  const b = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(b); } catch {} return { status: r.status, body: j, buf: b };
};
try {
  // CLOUD_TEST_URL: an empty database elsewhere, for a rehearsal over the real network.
  const dbUrl = process.env.CLOUD_TEST_URL || await (await import('./on-postgres.mjs')).database(dir), env = { SUPABASE_DB_URL: dbUrl, SETUP_CODE: 'test-setup-code-1234' };
  for (const [e, n] of [[{ ...env, SETUP_CODE: '' }, 'setup code'], [{ SETUP_CODE: 'x' }, 'database']]) ok((await call(await copy(9, e), 'x', 'GET', '/api/setup')).status === 503, `without its ${n} the site stays closed`);
  const [A, B] = await Promise.all([copy(1, env), copy(2, env)]), t0 = Date.now(); ok(A !== B, 'two copies can start together on an empty database'); await copy(3, env); console.log(`    later copy ready in ${Date.now() - t0} ms`);
  const own = { name: 'Owner', email: 'o@club.test', password: 'owner-pass-123' };
  ok((await call(A, 'own', 'POST', '/api/setup', own)).status === 400, 'the owner account needs the setup code');
  ok((await call(A, 'own', 'POST', '/api/setup', { ...own, setupCode: env.SETUP_CODE, code: env.SETUP_CODE })).status === 200 && (await call(B, 'own', 'GET', '/api/me')).status === 200, 'an account made on one copy is signed in on the other');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const av = await call(A, 'own', 'POST', '/api/me/avatar', null, png), url = (await call(B, 'own', 'GET', '/api/me')).body.avatar; ok(av.status === 200 && url && (await call(B, 'own', 'GET', url)).buf.equals(png), 'a photo saved by one copy is shown by the other', [av.status, av.body]);
  for (let i = 0; i < 5; i++) await call(i % 2 ? A : B, 'guess', 'POST', '/api/login', { email: own.email, password: 'wrong-pass-' + i });
  ok((await call(A, 'guess', 'POST', '/api/login', own)).status === 429 && (await call(B, 'guess', 'POST', '/api/login', own)).status === 429, 'wrong passwords are counted across copies'); ok((await call(B, 'other', 'POST', '/api/login', own)).status === 200, 'and only for the address that tried them');
  const body = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024, 'a\n'), Buffer.from('\n%%EOF\n')]), me = (await call(A, 'own', 'GET', '/api/me')).body.id;
  const up = (await call(A, 'own', 'POST', '/api/storage/uploads', { bucket: 'participant-documents', memberId: me, name: 'cv.pdf', size: body.length })).body, cut = 4 * 1024 * 1024;
  const p1 = await call(A, 'own', 'PUT', `/api/storage/uploads/${up.id}?offset=0`, null, body.subarray(0, cut)), p2 = await call(B, 'own', 'PUT', `/api/storage/uploads/${up.id}?offset=${cut}`, null, body.subarray(cut));
  ok(p1.body.offset === cut && p2.body.status === 'ready', 'an upload started on one copy finishes on the other', [up, p1.body, p2.body]);
  const l = (await call(B, 'own', 'POST', `/api/storage/files/${up.id}/link`, {})).body.url; ok((await call(A, 'own', 'GET', l)).buf.equals(body), 'a private link made by one copy opens on the other, unchanged'); ok((await call(A, 'x', 'GET', l)).status === 403, 'and for nobody else');
  ok((await call(A, 'own', 'POST', '/api/storage/uploads', { bucket: 'participant-documents', memberId: me, name: 'big.pdf', size: 21 * 1024 * 1024 })).status === 413, 'files over 20 MB are refused here');
  const chk = async () => (await call(A, 'own', 'POST', '/api/admin/storage/check')).body.issues; ok((await chk()).length === 0, 'the health check finds everything in order');
  const d = new (createRequire(import.meta.url)('../server/postgres.js').PostgresDatabase)(dbUrl); d.exec("UPDATE cloud_files SET data = decode(repeat('00', size::int), 'hex') WHERE n = 3 AND path LIKE 'storage/%'"); ok((await chk()).some(i => i.type === 'corrupted' && i.id === up.id), 'it finds a damaged file'); d.exec("DELETE FROM cloud_files WHERE path LIKE 'storage/%'"); ok((await chk()).some(i => i.type === 'missing' && i.id === up.id), 'and a missing one');
  const room = (await call(A, 'own', 'POST', '/api/arena/rooms', { prop: 'أ', opp: 'ب', speeches: [{ side: 'prop', label: 'x', sec: 60 }] })).body, ac = new AbortController();
  const s = await fetch(`${B}/api/arena/rooms/${room.code}/stream`, { signal: ac.signal }), rd = s.body.getReader(), dec = new TextDecoder(); let text = ''; (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  await new Promise(r => setTimeout(r, 1500)); const n0 = text.length; const ask = await call(A, 'phone', 'POST', `/api/arena/rooms/${room.code}/pair`, {}); const t1 = Date.now(); while (text.length === n0 && Date.now() - t1 < 5000) await new Promise(r => setTimeout(r, 50));
  ok(ask.status === 200 && /"asking":1/.test(text.slice(n0)), `a change on one copy reaches a screen on the other (${Date.now() - t1} ms)`); ac.abort();
} catch (e) { fail++; console.log('crashed:', e); } finally { for (const k of kids) k.kill(); rmSync(dir, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
