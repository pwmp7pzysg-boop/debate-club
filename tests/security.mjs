// Security regression tests: each check is an attack that must fail, or a protection that must be there.
// Everything runs on this computer against throwaway databases; nothing here touches the live site.
//   node tests/security.mjs                                                          SQLite part
//   PGTEST=postgres://postgres@127.0.0.1:54329/postgres node tests/security.mjs      also the way it runs on Vercel
//   SITE=/another/copy node tests/security.mjs                                       the same attacks on another version of the site
import { spawn } from 'node:child_process';
import { createHash, scryptSync, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url)), SITE = resolve(process.env.SITE || join(here, '..'));
const kids = [], dirs = [];
let pass = 0, fail = 0; const failures = [];
const ok = (c, name, got) => { if (c) pass++; else { fail++; failures.push(name); } console.log(`  ${c ? '✓' : '✗'} ${name}${c || got === undefined ? '' : '  → ' + String(JSON.stringify(got)).slice(0, 240)}`); };
const section = async (name, fn) => { console.log('\n' + name); try { await fn(); } catch (e) { fail++; failures.push(name + ' (stopped early)'); console.log('  ✗ stopped early → ' + e.stack.split('\n').slice(0, 3).join(' ')); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'club-sec-')); dirs.push(d); return d; };

async function server(env = {}, data = folder(), cloud = false) {
  const code = `const s = require('http').createServer(${cloud ? "require('./api/index.js')" : "require('./server/server.js').handle"}).listen(0, function () { console.log('PORT ' + this.address().port) })`;
  const k = spawn(process.execPath, ['-e', code], { cwd: SITE, env: { PATH: process.env.PATH, CLUB_DATA: data, CLIENT_IP_HEADER: 'x-real-ip', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k); const s = { data, log: '', kill: () => k.kill() };
  k.stderr.on('data', b => { s.log += b; });
  s.base = await new Promise((yes, no) => { let out = ''; k.stdout.on('data', b => { s.log += b; out += b; const m = /PORT (\d+)/.exec(out); if (m) yes('http://127.0.0.1:' + m[1]); }); k.on('exit', () => no(new Error('server stopped: ' + s.log.slice(0, 400)))); });
  return s;
}
let nextIp = 1;
class Client {
  constructor(base, ip) { this.base = base; this.ip = ip || `203.0.${nextIp >> 8}.${nextIp++ & 255}`; this.jar = {}; }
  async req(method, path, body, { headers = {}, raw, ip } = {}) {
    const h = { 'x-real-ip': ip || this.ip, 'x-forwarded-proto': 'https', cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers };
    if (method !== 'GET') h['x-club'] ??= '1';
    if (body !== undefined && !raw) h['content-type'] = 'application/json';
    const r = await fetch(this.base + path, { method, headers: h, redirect: 'manual', body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
    this.set = r.headers.getSetCookie();
    for (const c of this.set) { const [kv] = c.split(';'), i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (v) this.jar[k] = v; else delete this.jar[k]; }
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json, text, headers: r.headers };
  }
  get(p, o) { return this.req('GET', p, undefined, o); } post(p, b = {}, o) { return this.req('POST', p, b, o); } patch(p, b) { return this.req('PATCH', p, b); } del(p) { return this.req('DELETE', p); }
}
const OWNER = { name: 'Owner', email: 'owner@club.test', password: 'owner-pass-123' };
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
async function club(s, extra = {}) {
  const owner = new Client(s.base); const r = await owner.post('/api/setup', { ...OWNER, ...extra }); if (r.status !== 200) throw new Error('setup ' + r.text);
  const join_ = async (name, email) => { const c = new Client(s.base); const x = await c.post('/api/register', { name, email, password: name.toLowerCase() + '-pass-123' }); if (x.status !== 200) throw new Error('register ' + x.text); c.id = (await c.get('/api/me')).body.id; return c; };
  owner.id = (await owner.get('/api/me')).body.id;
  return { owner, join: join_ };
}
const wrongLogin = (c, email, ip) => c.post('/api/login', { email, password: 'not-the-password' }, { ip });

try {
  await Promise.all([
    // ------------------------------------------------------------------
    (async () => {
      const s = await server(), { owner, join: member } = await club(s), ali = await member('Ali', 'ali@club.test'), sara = await member('Sara', 'sara@club.test');
      const sql = q => { const d = new DatabaseSync(join(s.data, 'club.db')); try { return d.prepare(q).all(); } finally { d.close(); } };

      await section('A01 Broken access control', async () => {
        const src = readFileSync(join(SITE, 'server/server.js'), 'utf8') + readFileSync(join(SITE, 'server/storage.js'), 'utf8');
        const adminRoutes = [...src.matchAll(/route\('(\w+)', '(\/api\/admin\/[^']+)'/g)].map(m => [m[1], m[2].replace(/:action/, 'approve').replace(/:\w+/g, '1')]);
        const open = [], guest = [];
        for (const [m, p] of adminRoutes) { // every admin address there is, taken from the code itself
          const a = await ali.req(m, p, m === 'GET' ? undefined : {}), g = await new Client(s.base).req(m, p, m === 'GET' ? undefined : {});
          if (a.status !== 403) open.push([m, p, a.status]); if (g.status !== 401) guest.push([m, p, g.status]);
        }
        ok(adminRoutes.length > 40 && !open.length, `an ordinary member is refused at all ${adminRoutes.length} admin addresses`, open);
        ok(!guest.length, 'and so is a visitor who has not signed in', guest);
        ok((await ali.patch('/api/me', { role: 'super_admin', areas: ['members'], status: 'active', name: 'Ali' })).status === 200 && (await ali.get('/api/me')).body.role === 'member', 'a member cannot promote themselves through their profile');
        const evil = new Client(s.base); await evil.post('/api/register', { name: 'Evil', email: 'evil@club.test', password: 'evil-pass-1234', role: 'super_admin', areas: ['members'] });
        ok((await evil.get('/api/me')).body.role === 'member', 'nor through the sign-up form');
        await owner.post(`/api/admin/members/${sara.id}/role`, { role: 'admin', areas: ['members'] });
        ok((await sara.post(`/api/admin/members/${ali.id}/role`, { role: 'admin', areas: ['members'] })).status === 403, 'an admin cannot appoint admins');
        ok((await sara.post(`/api/admin/members/${owner.id}/reset-password`)).status === 403 && (await sara.patch(`/api/admin/members/${owner.id}`, { status: 'deactivated' })).status === 403, 'nor take over or switch off the owner');
        ok((await sara.get('/api/admin/points')).status === 403 && (await sara.get('/api/admin/export/members')).status === 403, 'an admin only reaches the areas given to them');
        const up = (await ali.post('/api/storage/uploads', { bucket: 'participant-documents', name: 'id.pdf', size: 30 })).body;
        const pdf = Buffer.from('%PDF-1.4\n0123456789012\n%%EOF\n');
        const f = await ali.req('POST', '/api/storage/uploads', { bucket: 'participant-documents', name: 'id2.pdf', size: pdf.length }); await ali.req('PUT', `/api/storage/uploads/${f.body.id}?offset=0`, undefined, { raw: pdf });
        ok((await evil.post(`/api/storage/files/${f.body.id}/link`)).status === 403, "a member cannot open another member's private document, even knowing its ID");
        ok((await evil.get('/api/storage/uploads/' + up.id)).status === 404, "nor touch another member's unfinished upload");
        const link = (await ali.post(`/api/storage/files/${f.body.id}/link`)).body.url;
        ok((await ali.get(link)).status === 200 && (await evil.get(link)).status === 403 && (await new Client(s.base).get(link)).status === 403, 'a private link only works for the member it was made for');
        ok((await ali.get(link.replace(/s=(.)/, (_, c) => 's=' + (c === '0' ? '1' : '0')))).status === 403, 'and not once it is altered');
        const n = sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'security.denied'")[0].n;
        ok(n > 0 && n <= 40, 'attempts to reach admin pages are recorded, without flooding the log', n);
        ok((await owner.get('/api/admin/audit')).text.includes('security.denied'), 'the owner can read them in the audit log');
      });

      await section('A01 Cross-site requests and paths', async () => {
        ok((await ali.post('/api/me/celebrated', {}, { headers: { 'x-club': '' } })).status === 403, 'a request without the site’s own header is refused');
        ok((await ali.post('/api/me/celebrated', {}, { headers: { 'sec-fetch-site': 'cross-site' } })).status === 403, 'a request the browser marks as coming from another site is refused');
        ok(!(await ali.get('/api/me', { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), 'other sites get no permission to read the API');
        const bad = []; for (const p of ['/app/..%2fserver/server.js', '/app/%2e%2e/server/server.js', '/uploads/..%2fclub.db', '/uploads/%2e%2e%2fclub.db', '/uploads/....//club.db', '/_blob/..%2f..%2fpackage.json', '/data/club.db', '/.git/config', '/package.json', '/server/server.js', '/uploads/..%5cclub.db', '/uploads/%00']) { const r = await ali.get(p); if (r.status === 200) bad.push(p); }
        ok(!bad.length, 'no address reaches files outside the public folders', bad);
      });

      await section('A02 Security headers', async () => {
        for (const p of ['/', '/arena/', '/session.html']) {
          const h = (await ali.get(p)).headers, csp = h.get('content-security-policy') || '', scripts = /script-src ([^;]*)/.exec(csp)?.[1] || '';
          ok(scripts && !/unsafe-inline|unsafe-eval|\*|https?:/.test(scripts), `${p}: only the site’s own script files may run`, scripts);
        }
        const h = (await ali.get('/')).headers;
        ok(/camera=\(\)/.test(h.get('permissions-policy') || ''), 'camera, microphone and location are switched off');
        ok(h.get('cross-origin-opener-policy') === 'same-origin' && h.get('cross-origin-resource-policy') === 'same-origin', 'pages are isolated from other sites');
        ok(Number(/max-age=(\d+)/.exec(h.get('strict-transport-security'))?.[1]) >= 31536000, 'browsers keep to HTTPS for a year');
        ok(h.get('x-content-type-options') === 'nosniff' && /frame-ancestors 'self'/.test(h.get('content-security-policy')), 'no type guessing, no framing by other sites');
        const a = (await ali.get('/api/me')).headers;
        ok(/default-src 'none'/.test(a.get('content-security-policy') || '') && /no-store/.test(a.get('cache-control')), 'API answers can run nothing and are never cached');
        const v = JSON.parse(readFileSync(join(SITE, 'vercel.json'), 'utf8')).headers.flatMap(x => x.headers), of = k => v.filter(x => x.key.toLowerCase() === k).map(x => x.value);
        const diff = ['content-security-policy', 'permissions-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'strict-transport-security', 'x-content-type-options', 'referrer-policy'].filter(k => of(k)[0] !== h.get(k));
        ok(!diff.length, 'the hosting file sends the same headers as the server', diff);
        const inline = ['app/index.html', 'arena/index.html', 'session.html', 'app/core.js', 'arena/lib.js', 'session.js'].filter(f => /<script(?![^>]*\bsrc=)[^>]*>|\son(click|load|error|submit|change|input)="/.test(readFileSync(join(SITE, f), 'utf8')));
        ok(!inline.length, 'no page needs an inline script', inline);
      });

      await section('A03 Software supply chain', async () => {
        const lock = JSON.parse(readFileSync(join(SITE, 'package-lock.json'), 'utf8')), pk = Object.entries(lock.packages).filter(([k]) => k);
        ok(pk.every(([, p]) => p.integrity && p.resolved?.startsWith('https://registry.npmjs.org/')), `all ${pk.length} packages are pinned with a checksum`);
        ok(Object.values(JSON.parse(readFileSync(join(SITE, 'package.json'), 'utf8')).dependencies).every(v => /^\d+\.\d+\.\d+$/.test(v)), 'exact versions only');
        ok(/npm ci/.test(JSON.parse(readFileSync(join(SITE, 'vercel.json'), 'utf8')).installCommand || '') && /ignore-scripts/.test(JSON.parse(readFileSync(join(SITE, 'vercel.json'), 'utf8')).installCommand), 'the host installs exactly those, and lets no package run a script');
        ok(createHash('sha256').update(readFileSync(join(SITE, 'app/vendor/libheif/libheif.js'))).digest('hex') === '7fbdcc89c4cc527cb55e8befc9c5178fc5bef6500536dd9df7fcefa1b669663c', 'the bundled photo reader is the published libheif-js 1.23.7, unchanged');
      });

      await section('A05 Injection', async () => {
        const x = `<img src=x onerror=alert(1)>'"\${7*7}`;
        await ali.patch('/api/me', { name: x, bio: "'); DROP TABLE users;--" });
        ok((await ali.get('/api/me')).body.name === x && sql('SELECT COUNT(*) AS n FROM users')[0].n >= 4, 'SQL in a profile is stored as plain text');
        const err = []; for (const q of ["/api/members?q=' OR 1=1--", "/api/admin/bookings?status=' OR 1=1--", '/api/arena/t/1%27%20OR%201=1', "/api/arena/rooms/' OR 1=1", '/api/members/1%20OR%201=1', '/api/leaderboard?period=__proto__']) { const r = await owner.get(q); if (r.status >= 500 || (Array.isArray(r.body) && r.body.length)) err.push([q, r.status]); }
        ok(!err.length, 'nor does it do anything in addresses and searches', err);
        const { html, esc } = await import(join(SITE, 'app/core.js') + '?t').catch(() => ({}));
        const core = readFileSync(join(SITE, 'app/core.js'), 'utf8');
        ok(html ? !String(html`<p>${x}</p>`).includes('<img') : /const ESC = \{ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' \}/.test(core), 'text from members is escaped when pages are built'); void esc;
        const svg = await ali.req('POST', '/api/me/avatar', undefined, { raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') }), htm = await ali.req('POST', '/api/me/avatar', undefined, { raw: Buffer.from('<html><script>alert(1)</script>') });
        ok(svg.status === 400 && htm.status === 400, 'a page or drawing with a script cannot be uploaded as a photo');
        const fake = Buffer.from('<html>not a pdf</html>'), u = (await ali.post('/api/storage/uploads', { bucket: 'participant-documents', name: 'cv.pdf', size: fake.length })).body;
        ok((await ali.req('PUT', `/api/storage/uploads/${u.id}?offset=0`, undefined, { raw: fake })).body.error === 'file_damaged', 'a file that is not what its name says is refused');
      });

      await section('A06/A08 Business rules', async () => {
        const d = today(), m = (await owner.post('/api/admin/meetings', { title_en: 'S', title_ar: 'S', date: d })).body.id;
        const v = (await owner.post(`/api/admin/meetings/${m}/polls`, { title_en: 'P', title_ar: 'P', allow_guests: true, options: [{ label: 'one' }, { label: 'two' }] })).body.id;
        await owner.post(`/api/admin/polls/${v}/open`); const o = (await owner.get(`/api/polls/${v}`)).body.options;
        ok((await new Client(s.base).get(`/api/polls/${v}`)).body.results === undefined, 'guests cannot see a running vote count');
        let got = 0; for (let i = 0; i < 260; i++) { const r = await fetch(`${s.base}/api/polls/${v}/vote`, { method: 'POST', headers: { 'x-club': '1', 'content-type': 'application/json', 'x-real-ip': '198.51.100.77' }, body: JSON.stringify({ optionId: o[0].id }) }); if (r.status === 200) got++; await r.arrayBuffer(); }
        ok(got <= 150, 'one address cannot stuff a guest vote without end', got + ' votes accepted out of 260');
        ok((await new Client(s.base).post(`/api/polls/${v}/vote`, { optionId: o[1].id })).status === 200, 'while guests elsewhere still vote');
        let booked = 0; for (let i = 0; i < 60; i++) { const b = await ali.post(`/api/meetings/${m}/book`, { role: 'timekeeper' }); if (b.status !== 200) { if (b.status !== 429) { const c = await ali.post(`/api/meetings/${m}/book`, { role: 'debater' }); if (c.status !== 200) break; booked++; await ali.post(`/api/bookings/${c.body.id}/cancel`); continue; } break; } booked++; await ali.post(`/api/bookings/${b.body.id}/cancel`); }
        ok(booked > 0 && booked <= 40, 'booking and cancelling over and over is stopped before it floods the admins', booked);
        await owner.post(`/api/admin/members/${sara.id}/role`, { role: 'admin', areas: ['points', 'awards', 'bookings'] });
        ok((await sara.post('/api/admin/points', { userId: sara.id, amount: 500, reason: 'me' })).body.error === 'no_self_approval', 'an admin cannot give themselves points');
      });

      await section('A09 Logging, A10 Errors', async () => {
        const r = await new Client(s.base).post('/api/login', undefined, { raw: Buffer.from('{not json'), headers: { 'content-type': 'application/json' } });
        ok(r.status === 400 && !/at |node:|\/server\//.test(r.text), 'a broken request gets a plain answer, without technical details', r.text);
        const deep = Buffer.from('['.repeat(30000)); ok((await ali.req('POST', '/api/me/celebrated', undefined, { raw: deep })).status === 400, 'a malicious JSON body does not crash the server');
        ok((await ali.req('POST', '/api/me/celebrated', undefined, { raw: Buffer.alloc(200000, 'a') })).status === 413, 'an oversized request is refused');
        ok((await new Client(s.base).get('/api/setup')).status === 200, 'and the server is still running');
        ok(!s.log.includes('owner-pass-123') && !s.log.includes(owner.jar.sid) && !s.log.includes('owner@club.test'), 'logs hold no passwords, sign-in tokens or email addresses');
        ok(statSync(join(s.data, 'club.db')).mode % 0o100 === 0, 'the database file can only be read by the account running the site', (statSync(join(s.data, 'club.db')).mode & 0o777).toString(8));
        const tok = owner.jar.sid; ok(!JSON.stringify(sql('SELECT * FROM sessions')).includes(tok), 'sign-in tokens are stored only as fingerprints');
      });
    })(),

    // ------------------------------------------------------------------
    (async () => {
      const s = await server(), { owner, join: member } = await club(s), ali = await member('Ali', 'ali@club.test');
      const sql = (q, ...a) => { const d = new DatabaseSync(join(s.data, 'club.db')); try { return /^\s*SELECT/i.test(q) ? d.prepare(q).all(...a) : d.prepare(q).run(...a); } finally { d.close(); } };

      await section('A04 Passwords', async () => {
        const p = sql('SELECT pass FROM users')[0].pass; ok(/^scrypt2\$32768-8-3\$/.test(p), 'passwords are hashed with scrypt at the strength OWASP asks for', p.split('$').slice(0, 2));
        const salt = randomBytes(16), old = `scrypt$${salt.toString('hex')}$${scryptSync('ali-pass-123', salt, 64).toString('hex')}`; sql('UPDATE users SET pass = ? WHERE id = ?', old, ali.id);
        const c = new Client(s.base); ok((await c.post('/api/login', { email: 'ali@club.test', password: 'ali-pass-123' })).status === 200, 'members with an older password hash still sign in');
        ok(sql('SELECT pass FROM users WHERE id = ?', ali.id)[0].pass.startsWith('scrypt2$'), 'and are moved to the stronger one'); ok((await new Client(s.base).post('/api/login', { email: 'ali@club.test', password: 'ali-pass-123' })).status === 200, 'which also works');
      });

      await section('A07 Sign-in', async () => {
        const weak = []; for (const pw of ['password', 'password123', '12345678', '11111111', 'qwertyuiop', 'weak1@club.test']) { const r = await new Client(s.base).post('/api/register', { name: 'W', email: 'weak1@club.test', password: pw }); if (r.status === 200) weak.push(pw); }
        ok(!weak.length, 'the most guessed passwords, and the email itself, are not accepted', weak);
        // One account attacked from many addresses, never more than one try from each.
        const known = new Client(s.base); await known.post('/api/login', { email: 'owner@club.test', password: OWNER.password });
        let tries = 0; for (let i = 0; i < 40; i++) { const r = await wrongLogin(new Client(s.base), 'owner@club.test', `192.0.2.${i + 1}`); if (r.status === 429) break; tries++; }
        ok(tries <= 20, 'guessing one account from many addresses is stopped', tries + ' guesses allowed');
        ok((await known.post('/api/login', { email: 'owner@club.test', password: OWNER.password })).status === 200, 'while the owner still gets in from their own device');
        ok((await new Client(s.base).post('/api/login', { email: 'ali@club.test', password: 'ali-pass-123' })).status === 200, 'and other members are not affected');
        const n6 = await member('Six', 'six@club.test'); void n6; let six = 0; for (let i = 0; i < 12; i++) { const r = await wrongLogin(new Client(s.base), 'six@club.test', `2001:db8:1:2:${i + 1}::1`); if (r.status === 429) break; six++; }
        ok(six <= 5, 'one internet line cannot pretend to be many by changing its IPv6 address', six);
        let ghost = 0; for (let i = 0; i < 40; i++) { const r = await wrongLogin(new Client(s.base), 'nobody@club.test', `192.0.2.${i + 100}`); if (r.status === 429) break; ghost++; }
        ok(ghost === tries, 'an unknown email behaves the same, so nobody learns who is a member', [ghost, tries]);
        const log = sql("SELECT action, details FROM audit WHERE action LIKE 'security.%'").map(x => x.action);
        ok(log.includes('security.login_locked'), 'the attack is written in the audit log', [...new Set(log)]);
        ok((await owner.get('/api/notifications')).body.some(n => /wrong passwords/i.test(n.text_en)), 'and the owner is told');
        ok((await owner.get('/api/notifications')).body.some(n => /new device/i.test(n.text_en)), 'the owner is also told when their account opens on a new device');
        ok(/"security":"login_failed"/.test(s.log) && !s.log.includes('owner@club.test'), 'the server log records failed sign-ins without the email address');
      });

      await section('A07 Sessions', async () => {
        const c = new Client(s.base); c.jar.sid = 'a'.repeat(64); await c.post('/api/login', { email: 'ali@club.test', password: 'ali-pass-123' }); const first = c.jar.sid, set = c.set.find(x => x.startsWith('sid='));
        ok(first !== 'a'.repeat(64) && /HttpOnly/.test(set) && /Secure/.test(set) && /SameSite=Strict/.test(set), 'a new secret cookie at every sign-in, hidden from scripts and other sites');
        await c.post('/api/login', { email: 'ali@club.test', password: 'ali-pass-123' }); const old = new Client(s.base); old.jar.sid = first;
        ok((await old.get('/api/me')).status === 401, 'signing in again ends the session it replaces');
        const keep = c.jar.sid; await c.post('/api/logout'); old.jar.sid = keep; ok((await old.get('/api/me')).status === 401, 'signing out ends it on the server too');
        const days = n => sql('UPDATE sessions SET expires_at = ?', Date.now() + (30 - n) * 864e5);
        days(15); ok((await owner.get('/api/me')).status === 401 && (await ali.get('/api/me')).status === 200, 'an admin has to sign in again after two weeks, a member after a month');
        await owner.post('/api/login', { email: 'owner@club.test', password: OWNER.password });
        const t = (await owner.post(`/api/admin/members/${ali.id}/reset-password`)).body.temporary_password; ok(t.length >= 12 && (await ali.get('/api/me')).status === 401, 'resetting a password signs that member out everywhere');
        await ali.post('/api/login', { email: 'ali@club.test', password: t }); ok((await ali.get('/api/notifications')).body.some(n => /password/i.test(n.text_en)), 'and tells them it happened');
      });

      await section('A07 An attack does not shut members out', async () => {
        const attack = async (email, from) => { for (let i = 0; i < 25; i++) if ((await wrongLogin(new Client(s.base), email, `192.0.3.${from + i}`)).status === 429) return; };
        const omar = await member('Omar', 'omar@club.test'), pass = { email: 'omar@club.test', password: 'omar-pass-123' };
        delete omar.jar.dev; await omar.get('/api/me'); // signed in since before the site remembered devices
        await attack('omar@club.test', 1);
        ok((await new Client(s.base).post('/api/login', pass)).status === 429 && (await omar.post('/api/login', pass)).status === 200, 'a member who signed in before the update keeps their way in during an attack');
        const t = (await owner.post(`/api/admin/members/${omar.id}/reset-password`)).body.temporary_password;
        ok((await new Client(s.base).post('/api/login', { ...pass, password: t })).status === 200, 'and a new password from an admin works at once');
      });

      await section('A06 Sign-up', async () => {
        let made = 0; for (let i = 0; i < 90; i++) { const r = await fetch(s.base + '/api/register', { method: 'POST', headers: { 'x-club': '1', 'content-type': 'application/json', 'x-real-ip': '198.51.100.200' }, body: JSON.stringify({ name: 'Bot' + i, email: `bot${i}@spam.test`, password: 'bot-pass-9281' }) }); if (r.status === 200) made++; else if (r.status === 429) break; }
        ok(made <= 60, 'one address cannot create accounts without end', made);
        ok((await new Client(s.base).post('/api/register', { name: 'Late', email: 'late@club.test', password: 'late-pass-123' })).status === 200, 'while a new member elsewhere still joins');
      });
    })(),

    // ------------------------------------------------------------------
    process.env.PGTEST && (async () => {
      const dir = folder(), url = await (await import('./on-postgres.mjs')).database(dir), env = { SUPABASE_DB_URL: url, SETUP_CODE: 'right-code-9876', VERCEL: '1', CLIENT_IP_HEADER: '' };
      const A = await server(env, join(dir, 'a'), true), B = await server(env, join(dir, 'b'), true);
      await section('As on Vercel: two copies, one Postgres', async () => {
        const thief = new Client(A.base); let guesses = 0; for (let i = 0; i < 15; i++) { thief.base = i % 2 ? A.base : B.base; const r = await thief.post('/api/setup', { name: 'T', email: 't@evil.test', password: 'thief-pass-123', setupCode: 'guess' + i }); if (r.status === 429) break; guesses++; }
        ok(guesses <= 5, 'guessing the setup code is stopped after five tries', guesses);
        const { owner, join: member } = await club(A, { setupCode: 'right-code-9876' }), ali = await member('Ali', 'ali@club.test'); void owner;
        const sizes = []; for (let i = 0; i < 8; i++) { const r = await ali.post('/api/storage/uploads', { bucket: 'participant-documents', name: `f${i}.pdf`, size: 19 * 1024 * 1024 }); sizes.push(r.body.error || 'ok'); }
        ok(sizes.filter(x => x === 'ok').length <= 3 && sizes.includes('storage_quota'), 'one member cannot fill the club’s shared storage', sizes);
        let n = 0; for (let i = 0; i < 30; i++) { const c = new Client(i % 2 ? A.base : B.base); const r = await wrongLogin(c, 'owner@club.test', `192.0.2.${i + 1}`); if (r.status === 429) break; n++; }
        ok(n <= 20, 'guesses from many addresses are counted across both copies', n);
        // Members' files stop at 200 MB together, so many accounts can't take the space of photos and admins.
        const taken = []; for (let i = 0; i < 5; i++) { const c = await member('Fill' + i, `fill${i}@club.test`); for (let j = 0; j < 3; j++) { const r = await c.post('/api/storage/uploads', { bucket: 'participant-documents', name: `g${j}.pdf`, size: 19 * 1024 * 1024 }); taken.push(r.body.error || 'ok'); } }
        ok(taken.includes('storage_full') && taken.filter(x => x === 'ok').length <= 8, 'many accounts together cannot fill it either', taken);
        const { createRequire } = await import('node:module'), { PostgresDatabase } = createRequire(import.meta.url)(join(SITE, 'server/postgres.js')), db = new PostgresDatabase(url, 3000);
        const say = x => { try { return db.prepare('SELECT ? AS v').get(x).v; } catch (e) { return e.message; } };
        try {
          db.exec('CREATE TABLE late (v TEXT)'); db.exec('BEGIN'); db.prepare('INSERT INTO late VALUES (?)').run('first'); let late; try { db.prepare('SELECT pg_sleep(4)').get(); } catch (e) { late = e.message; }
          let rest; try { db.prepare('INSERT INTO late VALUES (?)').run('second'); } catch (e) { rest = e.message; } db.exec('ROLLBACK');
          ok(late && rest && say('a') === 'a' && say('b') === 'b' && db.prepare('SELECT COUNT(*) AS n FROM late').get().n === 0, 'after a database timeout nothing is half saved, and the next questions get their own answers', [late, rest]);
          db.port.postMessage({ n: -1, steps: [{ sql: "SELECT 'someone else' AS v" }], open: false }); const mixed = [say('c'), say('d'), say('e')];
          ok(!mixed.includes('someone else') && mixed[2] === 'e', 'a stray answer is never taken for another visitor’s', mixed);
        } finally { db.close(); }
        const broken = await server({ ...env, SUPABASE_DB_URL: 'postgres://u:hidden-pw@127.0.0.1:1/x' }, join(dir, 'c'), true), r = await new Client(broken.base).get('/api/setup');
        ok(r.status === 503 && !/hidden-pw|127\.0\.0\.1|SUPABASE|SETUP_CODE|database/i.test(r.text), 'when the database is down, visitors are not told why', r.text); ok(!broken.log.includes('hidden-pw'), 'and the log does not hold its password');
      });
    })(),
  ]);

  await section('A02 Photos', async () => {
    const { createRequire } = await import('node:module'), file = join(SITE, 'server/photos.js'), clean = existsSync(file) ? createRequire(import.meta.url)(file) : b => b;
    const gps = Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0GPS 29.3759 47.9774 KuwaitPhone', 'latin1'), len = Buffer.alloc(2); len.writeUInt16BE(gps.length + 2);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, gps, Buffer.from([0xff, 0xda, 0, 4, 1, 2, 9, 0xff, 0, 8, 0xff, 0xd9]), Buffer.from('GPS glued on')]), out = clean(jpg, 'jpg');
    ok(!out.includes('GPS') && out.includes(Buffer.from([9, 0xff, 0, 8, 0xff, 0xd9])), 'the place, date and phone hidden in a photo are removed, and the picture is kept'); ok(out.includes(Buffer.from([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])), 'it still stands the right way up');
    const plain = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 1, 2, 9, 8, 0xff, 0xd9]); ok(clean(plain, 'jpg').equals(plain), 'a photo without anything hidden comes out exactly as it went in');
    ok(existsSync(file) && clean(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1]), 'jpg') === null, 'a damaged photo is refused');
  });
  await section('Secrets', async () => {
    const pats = [/postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/$]+@(?!127\.0\.0\.1|localhost|…)[\w.-]+\.\w+/, /eyJ[\w-]{15,}\.eyJ[\w-]{15,}/, /sb_secret_\w{10,}/, /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}/, /AKIA[0-9A-Z]{16}/, /sk-(?:ant-)?[\w-]{20,}/, /-----BEGIN (?:\w+ )?PRIVATE KEY/];
    const hits = [], walk = d => readdirSync(d, { withFileTypes: true }).forEach(e => { if (['node_modules', '.git', 'public', 'vendor', 'data'].includes(e.name) || /^\.env/.test(e.name)) return; const p = join(d, e.name); if (e.isDirectory()) return walk(p); if (/\.(png|jpe?g|webp|woff2)$/.test(e.name)) return; const t = readFileSync(p, 'utf8'); pats.forEach((r, i) => { if (r.test(t)) hits.push([p.slice(SITE.length + 1), i]); }); });
    walk(SITE); ok(!hits.length, 'no key, token or database password in the code', hits);
    ok(/^\.env$/m.test(readFileSync(join(SITE, '.gitignore'), 'utf8')) && !existsSync(join(SITE, 'public', 'server')), 'secret files are kept out of Git');
  });
} finally { for (const k of kids) k.kill(); await wait(100); for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
if (failures.length) console.log('\nFailed:\n - ' + failures.join('\n - '));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
