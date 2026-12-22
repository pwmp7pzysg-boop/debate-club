// Validation and security audit: sends requests straight to the API, as an attacker or a broken client would,
// against a real server and a throwaway database. Each check states the behaviour we want.
// Run: node tests/audit.mjs   (from the site folder)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'club-audit-'));
const PORT = 8300 + Math.floor(Math.random() * 300);
const base = `http://localhost:${PORT}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
let srv, alive = false, srvErr = '';
async function start() {
  srv = spawn(process.execPath, [join(here, '..', 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), CLUB_DATA: data }, stdio: ['ignore', 'ignore', 'pipe'] });
  const me = srv; alive = true;
  srv.stderr.on('data', d => { srvErr += d; }); srv.on('exit', () => { if (srv === me) alive = false; });
  for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/setup'); return; } catch { await wait(50); } }
}
// A restart also clears the in-memory rate limits, so sections don't affect each other.
async function restart() { if (alive) { const gone = new Promise(r => srv.once('exit', r)); srv.kill(); await gone; } await start(); }

let passed = 0, failed = 0; const failures = [];
const ok = (c, name, got) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; failures.push(name); console.log('  ✗ ' + name + (got !== undefined ? '  → ' + JSON.stringify(got).slice(0, 200) : '')); } };
async function section(name, fn) {
  console.log('\n' + name);
  try { await restart(); await fn(); } catch (e) { failed++; failures.push(name + ' (stopped early)'); console.log('  ✗ section stopped early  → ' + e.message); }
}
class Client {
  constructor() { this.cookies = {}; }
  async req(method, path, body, { headers: extra = {}, raw } = {}) {
    const headers = { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '), ...extra };
    if (method !== 'GET') headers['x-club'] ??= '1';
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + '/api' + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) this.cookies[k] = v; else delete this.cookies[k]; }
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json, headers: r.headers };
  }
  get(p) { return this.req('GET', p); } post(p, b = {}, o) { return this.req('POST', p, b, o); } patch(p, b) { return this.req('PATCH', p, b); } put(p, b) { return this.req('PUT', p, b); } del(p) { return this.req('DELETE', p); }
}
// fetch() normalises URLs, so broken ones need a raw request.
const rawGet = path => new Promise(res => { const r = http.request({ port: PORT, path, method: 'GET' }, x => { x.resume(); res(x.statusCode); }); r.on('error', e => res(e.code)); r.end(); });
const sql = (q, ...a) => { const d = new DatabaseSync(join(data, 'club.db')); try { return /^\s*select/i.test(q) ? d.prepare(q).all(...a) : d.prepare(q).run(...a); } finally { d.close(); } };
const SP = [{ side: 'prep', label: 'تحضير', sec: 60 }, { side: 'prop', label: 'الموالاة ١', sec: 180 }, { side: 'opp', label: 'المعارضة ١', sec: 180 }];
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

const owner = new Client(), helper = new Client(), ali = new Client(), sara = new Client();
let ownerId, helperId, aliId, saraId;
const room = async (c = new Client(), extra = {}) => { const r = await c.post('/arena/rooms', { prop: 'أ', opp: 'ب', motion: 'قضية', speeches: SP, ...extra }); return { c, code: r.body.code, token: r.body.token }; };
const ctl = (r, action, extra = {}, c = r.c) => c.post(`/arena/rooms/${r.code}/control`, { token: r.token, action, ...extra });
let seq = 0;
const vote = (r, b = {}, c = new Client()) => c.post(`/arena/rooms/${r.code}/ballot`, { device: 'dev' + (++seq), judge: 'حكم ' + seq, winner: 'prop', ...b });
const result = (r, b = {}) => r.c.post(`/arena/rooms/${r.code}/result`, { token: r.token, winner: 'prop', ...b });
// A tournament with n teams, judges and an open first round.
async function cup(c, n = 2, judges = ['حكم البطولة']) {
  const id = (await c.post('/arena/tournaments', { name: 'كأس ' + (++seq) })).body.id;
  for (let i = 0; i < n; i++) await c.post(`/arena/tournaments/${id}/teams`, { name: `فريق ${seq}-${i}` });
  for (const j of judges) await c.post(`/arena/tournaments/${id}/judges`, { name: j });
  await c.post(`/arena/tournaments/${id}/rounds`, { motion: 'قضية' });
  const get = async () => (await c.get('/arena/tournaments/' + id)).body;
  const t = await get(); return { id, get, t, m: t.rounds[0].matches.find(m => !m.bye) };
}

try {
  await start();
  await owner.post('/setup', { name: 'Owner', email: 'owner@club.test', password: 'owner-pass-123' });
  for (const [c, n] of [[helper, 'helper'], [ali, 'ali'], [sara, 'sara']]) await c.post('/register', { name: n, email: n + '@club.test', password: n + '-pass-123' });
  [ownerId, helperId, aliId, saraId] = await Promise.all([owner, helper, ali, sara].map(async c => (await c.get('/me')).body.id));
  await owner.post(`/admin/members/${helperId}/role`, { role: 'admin', areas: ['members', 'bookings', 'points', 'awards', 'voting', 'meetings'] });

  await section('A1 Server stays up on malformed requests', async () => {
    for (const p of ['/%E0%A4%A', '/app/%ZZ', '//', '/api/members/%E0%A4%A', '/uploads/%00']) {
      const s = await rawGet(p); await wait(60);
      ok(typeof s === 'number' && s >= 400 && s < 500 && alive, `GET ${p} gets a 4xx and the server stays up`, { s, alive });
      if (!alive) await start();
    }
    const a = await ali.req('POST', '/arena/rooms', undefined, { raw: '{bad', headers: { 'content-type': 'application/json' } });
    ok(a.status === 400, 'broken JSON is a 400', a.status);
  });

  await section('A2 Wrong types give a 4xx, never a server error', async () => {
    const mt = (await owner.post('/admin/meetings', { title_en: 'T', title_ar: 'ت', date: today, time: '19:00' })).body.id;
    const aw = (await owner.get('/admin/awards')).body[0].id;
    const P = [
      ['speech entry is null', () => ali.post('/arena/rooms', { speeches: [null] })],
      ['speech seconds is an array', () => ali.post('/arena/rooms', { speeches: [{ side: 'prop', label: 'x', sec: [60] }] })],
      ['speech seconds is true', () => ali.post('/arena/rooms', { speeches: [{ side: 'prop', label: 'x', sec: true }] })],
      ['speech label is an object', () => ali.post('/arena/rooms', { speeches: [{ side: 'prop', label: { a: 1 }, sec: 60 }] })],
      ['team name is a number', () => ali.post('/arena/rooms', { prop: 5, speeches: SP })],
      ['both teams have the same name', () => ali.post('/arena/rooms', { prop: 'أ', opp: ' أ ', speeches: SP })],
      ['name is an array', () => ali.patch('/me', { name: ['x'] })],
      ['meeting time is an array', () => owner.post('/admin/meetings', { title_en: 'T', title_ar: 'ت', date: today, time: ['19:00'] })],
      ['meeting time 99:99', () => owner.post('/admin/meetings', { title_en: 'T', title_ar: 'ت', date: today, time: '99:99' })],
      ['meeting on 31 February', () => owner.post('/admin/meetings', { title_en: 'T', title_ar: 'ت', date: '2027-02-31' })],
      ['admin areas is text', () => owner.post(`/admin/members/${saraId}/role`, { role: 'admin', areas: 'points' })],
      ['levels contain null', () => owner.put('/admin/levels', [null, null])],
      ['poll option is null', () => owner.post(`/admin/meetings/${mt}/polls`, { title_en: 'P', title_ar: 'ب', options: [null] })],
      ['poll linked to a missing award', () => owner.post(`/admin/meetings/${mt}/polls`, { title_en: 'P', title_ar: 'ب', awardId: 99999 })],
      ['award for a missing meeting', () => owner.post(`/admin/awards/${aw}/grant`, { userId: aliId, meetingId: 99999 })],
      ['points amount is an array', () => owner.post('/admin/points', { userId: aliId, amount: [5], reason: 'x' })],
      ['points amount is a fraction', () => owner.post('/admin/points', { userId: aliId, amount: 1.5, reason: 'x' })],
      ['points amount above 1000', () => owner.post('/admin/points', { userId: aliId, amount: 1001, reason: 'x' })],
      ['points amount is zero', () => owner.post('/admin/points', { userId: aliId, amount: 0, reason: 'x' })],
      ['points amount is blank', () => owner.post('/admin/points', { userId: aliId, amount: '', reason: 'x' })],
      ['invitation date is nonsense', () => ali.post('/my/invitations', { name: 'x', contact: 'a1@b.test', date: 'yesterday' })],
      ['empty club name', () => owner.patch('/admin/settings', { club_name_ar: '  ' })],
      ['member ID is text', () => ali.get('/members/abc')],
      ['unknown route', () => ali.get('/nope')],
    ];
    for (const [n, f] of P) { const r = await f(); ok(r.status >= 400 && r.status < 500, n, { status: r.status, body: r.body }); }
    ok((await owner.get('/me')).body.role === 'super_admin' && (await sara.get('/me')).body.role === 'member', 'no roles changed along the way');
    const e = await owner.post('/admin/points', { userId: 99999, amount: 5, reason: 'x' });
    ok(e.status === 400 && !/SQLITE|node:|\/server\//.test(JSON.stringify(e.body)), 'errors carry no internal detail', e.body);
  });

  await section('A3 Injection', async () => {
    for (const q of ["1' OR '1'='1", '1; DROP TABLE users;--', '1 UNION SELECT pass FROM users']) {
      ok((await ali.get('/members/' + encodeURIComponent(q))).status === 400, 'SQL text as an ID is refused');
      ok((await ali.get('/arena/rooms/' + encodeURIComponent(q))).status === 404, 'SQL text as a room code finds nothing');
      ok((await ali.post('/login', { email: q, password: q })).status === 401, 'SQL text as a login fails');
    }
    const x = '<img src=x onerror=alert(1)>';
    await ali.patch('/me', { bio: x });
    ok((await ali.get('/me')).body.bio === x, 'HTML is stored as plain text (the pages escape it)');
    ok((await ali.get('/me')).headers.get('content-type').startsWith('application/json'), 'and is only served as JSON');
    ok(sql('SELECT COUNT(*) AS n FROM users')[0].n === 4, 'users table intact');
    await ali.patch('/me', { name: '\t=HYPERLINK("http://x")' });
    sql('UPDATE users SET name = ? WHERE id = ?', '\t=1+1', aliId);
    const csv = (await owner.get('/admin/export/members')).body;
    ok(!/(^|,)"?\t=/m.test(csv), 'spreadsheet export neutralises formulas that start with a tab');
    await ali.patch('/me', { name: 'ali', bio: '' });
  });

  await section('B1 Judge ballots', async () => {
    const r = await room();
    const same = new Client();
    ok((await vote(r, { judge: 'منى' }, same)).status === 200, 'a judge sends a ballot');
    ok((await vote(r, { judge: 'اسم آخر' }, same)).body.error === 'already_voted', 'the same browser cannot vote again by changing its device ID');
    ok((await vote(r, { judge: ' منى ' })).status === 400, 'a second ballot under the same judge name is refused');
    for (const [n, b] of [['101', { prop_score: 101, opp_score: 50 }], ['-1', { prop_score: 50, opp_score: -1 }], ['70.5', { prop_score: 70.5, opp_score: 50 }], ['true', { prop_score: true, opp_score: 0 }], ['[90]', { prop_score: [90], opp_score: 10 }], ['text', { prop_score: 'abc', opp_score: 10 }]])
      ok((await vote(r, b)).status === 400, `score ${n} is refused`);
    ok((await vote(r, { prop_score: 100, opp_score: 0 })).status === 200, 'limits 0 and 100 are accepted');
    ok((await vote(r, { prop_score: 90 })).status === 400, 'one score without the other is refused');
    ok((await vote(r, { winner: 'opp', prop_score: 80, opp_score: 70 })).body.error === 'score_mismatch', 'the winner cannot have the lower score');
    for (const b of [{ winner: 'draw' }, { winner: null }, { judge: '' }, { judge: '   ' }, { judge: 'x'.repeat(61) }, { note: 'x'.repeat(501) }]) ok((await vote(r, b)).status === 400, 'bad ballot refused: ' + Object.keys(b)[0]);
    const seen = (await new Client().get('/arena/rooms/' + r.code)).body.ballots;
    ok(seen.length === 2 && !/منى|winner|score/.test(JSON.stringify(seen)), 'before the result, others see only how many ballots arrived', seen[0]);
    const full = await r.c.post(`/arena/rooms/${r.code}/ballots`, { token: r.token });
    ok(full.status === 200 && full.body.ballots?.[0]?.judge === 'منى', 'the controller can read the ballots to announce the result', full.status);
    ok((await new Client().post(`/arena/rooms/${r.code}/ballots`, { token: 'x' })).status === 403, 'nobody else can');
    await result(r);
    ok((await new Client().get('/arena/rooms/' + r.code)).body.ballots[0].judge === 'منى', 'ballots are public once the result is announced');
    ok((await vote(r)).body.error === 'room_closed', 'no ballots after the result');
    let blocked = false; try { sql('UPDATE arena_ballots SET winner = ?', 'opp'); } catch { blocked = true; }
    ok(blocked, 'the database refuses to change a submitted ballot');
  });

  await section('B2 Result of a debate', async () => {
    const r = await room();
    ok((await new Client().post(`/arena/rooms/${r.code}/result`, { token: 'x', winner: 'opp' })).status === 403, 'a device that is not paired cannot announce a result');
    ok((await result(r, { winner: 'both' })).body.error === 'invalid_winner', 'an unknown winner is refused');
    ok((await result(r, { winner: 'prop' })).status === 200, 'result announced');
    ok((await result(r, { winner: 'opp' })).status === 400, 'an announced result cannot be replaced silently');
    ok((await new Client().get('/arena/rooms/' + r.code)).body.result.winner === 'prop', 'the first result stands');
    for (const a of ['start', 'next', 'adjust', 'jump']) ok((await ctl(r, a, { seconds: 30, index: 0 })).status === 400, `timer action "${a}" refused after the result`);
    ok((await ctl(r, 'reopen')).body.status === 'live', 'the controller can still reopen on purpose');
    ok((await result(r, { winner: 'opp' })).body.result?.winner === 'opp', 'and announce again');
    const log = sql("SELECT action, details FROM audit WHERE action LIKE 'arena.%' ORDER BY id").filter(x => JSON.parse(x.details).code === r.code);
    ok(log.filter(x => x.action === 'arena.result').length === 2 && log.some(x => x.action === 'arena.reopen'), 'both results and the reopening are in the audit log', log);
    const q = await room();
    const two = await Promise.all([result(q, { winner: 'prop' }), result(q, { winner: 'opp' })]);
    ok(two.filter(x => x.status === 200).length === 1, 'two results at the same moment: one is accepted', two.map(x => x.status));
  });

  await section('B3 Timer', async () => {
    const r = await room();
    const t0 = Date.now();
    const s = (await ctl(r, 'start', { startedAt: 1, state: { i: 2, startedAt: 5 }, now: 1 })).body.state;
    ok(s.startedAt >= t0 - 50 && s.i === 0, 'times sent by the client are ignored; the server clock decides');
    const s2 = (await ctl(r, 'start')).body.state;
    ok(s2.startedAt === s.startedAt && s2.pausedTotal === 0, 'pressing start twice does not restart the speech');
    const both = await Promise.all([ctl(r, 'next', { at: 0 }), ctl(r, 'next', { at: 0 })]);
    ok((await r.c.get('/arena/rooms/' + r.code)).body.state.i === 1, 'two devices pressing "next" together move one speech, not two', both.map(x => x.body.state?.i));
    for (const bad of [601, -601, 1.5, 'abc', [30], null]) ok((await ctl(r, 'adjust', { seconds: bad })).status === 400, `adjust by ${JSON.stringify(bad)} refused`);
    for (let i = 0; i < 8; i++) await ctl(r, 'adjust', { seconds: 600 });
    const hi = (await r.c.get('/arena/rooms/' + r.code)).body.speeches[1].sec;
    ok(hi === 3600, 'a speech cannot be stretched beyond 60 minutes', hi);
    for (let i = 0; i < 7; i++) await ctl(r, 'adjust', { seconds: -600 });
    ok((await r.c.get('/arena/rooms/' + r.code)).body.speeches[1].sec === 10, 'or cut below 10 seconds');
    for (const sec of [9, 3601, 0, -5, '', null]) ok((await r.c.post('/arena/rooms', { speeches: [{ side: 'prop', label: 'x', sec }] })).status === 400, `a ${JSON.stringify(sec)}-second speech is refused`);
    ok((await r.c.post('/arena/rooms', { speeches: Array(21).fill(SP[0]) })).status === 400, 'more than 20 speeches refused');
  });

  await section('B4 Interrupted debates', async () => {
    const r = await room();
    await ctl(r, 'start'); await wait(300);
    const before = (await r.c.get('/arena/rooms/' + r.code)).body.state;
    await vote(r, { judge: 'قبل الانقطاع' });
    srv.kill('SIGKILL'); await wait(150); await start();
    const after = (await r.c.get('/arena/rooms/' + r.code)).body;
    ok(after.state.startedAt === before.startedAt && after.state.running, 'after a server crash the clock keeps its true start time');
    ok(after.ballots.length === 1, 'ballots survive the crash');
    ok((await ctl(r, 'pause')).status === 200, 'the paired device still controls the room');
    const ac = new AbortController(); const got = [];
    const listen = async () => { const x = await fetch(`${base}/api/arena/rooms/${r.code}/stream`, { signal: ac.signal }); const rd = x.body.getReader(); const d = new TextDecoder(); try { for (;;) { const { value, done } = await rd.read(); if (done) break; got.push(d.decode(value)); } } catch {} };
    listen(); await wait(150);
    ok(got.join('').includes('"pausedAt"'), 'a reconnecting screen gets the full current state at once');
    ac.abort();
  });

  await section('B4b A full hall', async () => {
    const r = await room(); const ac = new AbortController(); const last = Array(40).fill(null);
    last.forEach(async (_, i) => { try { const rd = (await fetch(`${base}/api/arena/rooms/${r.code}/stream`, { signal: ac.signal })).body.getReader(); const d = new TextDecoder(); let buf = '';
      for (;;) { const { value, done } = await rd.read(); if (done) return; buf += d.decode(value); const parts = buf.split('\n\n'); buf = parts.pop(); for (const p of parts) { const l = p.split('\n').find(x => x.startsWith('data: ')); if (l) last[i] = JSON.parse(l.slice(6)); } } } catch {} });
    await wait(300); await ctl(r, 'start');
    const b = await Promise.all(Array.from({ length: 30 }, (_, i) => vote(r, { judge: 'حكم القاعة ' + i, winner: i % 3 ? 'prop' : 'opp', prop_score: i % 3 ? 80 : 60, opp_score: 70 })));
    ok(b.every(x => x.status === 200), '30 judges voting at the same moment are all counted', b.map(x => x.status));
    await wait(300);
    ok(last.every(x => x?.ballots.length === 30 && x.state.startedAt === last[0].state.startedAt && x.state.running), '40 screens all show the same clock and count');
    await result(r); await wait(300); ok(last.every(x => x.status === 'done' && x.result.winner === 'prop'), 'all 40 receive the result'); ac.abort();
  });

  await section('B5 Room codes', async () => {
    const r = await room(); const x = new Client(); let last = 0;
    for (let i = 0; i < 90; i++) last = (await x.get('/arena/rooms/' + r.code)).status;
    ok(last === 200, 'a full classroom on one network can keep opening a valid code', last);
    const s = [];
    for (let i = 0; i < 80; i++) { const c = String((Number(r.code) + 1 + i) % 10000).padStart(4, '0'); s.push((await fetch(`${base}/api/arena/rooms/${c}/stream`)).status); }
    ok(s.at(-1) === 429, 'guessing codes through the live stream is limited too', s.at(-1));
  });

  await section('C1 Tournaments: ownership', async () => {
    const a = await cup(ali), b = await cup(sara);
    const bj = b.t.judges[0].id;
    await ali.del(`/arena/tournaments/${a.id}/judges/${bj}`);
    ok((await b.get()).rounds[0].matches[0].judge_id === bj, "deleting a judge through my tournament cannot touch someone else's match");
    ok((await ali.post(`/arena/tournaments/${a.id}/matches/${b.m.id}`, { winner: 'prop' })).status === 404, "another tournament's match cannot be scored through mine");
    ok((await ali.post(`/arena/tournaments/${b.id}/matches/${b.m.id}`, { winner: 'prop' })).status === 403, 'members cannot score a tournament they do not own');
    ok((await ali.get('/arena/tournaments/' + b.id)).status === 403, 'members cannot read it by guessing its number');
    for (const j of [bj, 99999, 'x']) ok((await ali.post(`/arena/tournaments/${a.id}/matches/${a.m.id}`, { winner: 'prop', judgeId: j })).status === 400, `judge ${j === bj ? 'of another tournament' : j} refused on a match`);
    ok((await new Client().patch('/arena/tournaments/' + a.id, { name: 'x' })).status === 401, 'guests cannot edit');
    ok((await ali.patch('/arena/tournaments/' + a.id, { owner_id: 1, code: '111111', name: 'x' })).status === 200 && (await a.get()).code !== '111111', 'extra fields are ignored');
  });

  await section('C2 Tournaments: scores', async () => {
    const a = await cup(ali); const u = `/arena/tournaments/${a.id}/matches/${a.m.id}`;
    for (const [n, b] of [['301', { prop_score: 301, opp_score: 1 }], ['-1', { prop_score: 5, opp_score: -1 }], ['one score only', { prop_score: 80 }], ['true', { prop_score: true, opp_score: 0 }], ['winner with the lower score', { prop_score: 10, opp_score: 20 }]])
      ok((await ali.post(u, { winner: 'prop', ...b })).status === 400, 'match score refused: ' + n);
    ok((await ali.post(u, {})).status === 400, 'a result without a winner is refused');
    ok((await ali.post(u, { winner: 'prop', prop_score: 300, opp_score: 0 })).status === 200, 'limits 0 and 300 are accepted');
    await ali.post(u, { winner: 'opp', prop_score: 60, opp_score: 70 });
    await ali.post(u, { winner: null });
    const log = sql("SELECT actor_id, action, details FROM audit WHERE target = ? ORDER BY id", 'match:' + a.m.id);
    ok(log.length === 3 && log.every(x => x.actor_id === aliId) && JSON.parse(log[1].details).from?.prop_score === 300, 'every score entry, change and removal is logged with the old values', log);
  });

  await section('C3 Tournaments: live rooms', async () => {
    const a = await cup(ali); const u = `/arena/tournaments/${a.id}/matches/${a.m.id}`;
    const open = async () => { const r = (await ali.post(u + '/room', { speeches: SP })); return { c: ali, code: r.body.code, token: r.body.token, status: r.status }; };
    const r1 = await open(), r2 = await open();
    ok(r1.code === r2.code, 'opening the room twice returns the same room', [r1.code, r2.code]);
    ok((await ctl(r2, 'start')).status === 200, 'and the second device can control it');
    await vote(r1, { prop_score: 80, opp_score: 70 });
    await result(r1, { winner: 'prop' });
    let m = (await a.get()).rounds[0].matches[0];
    ok(m.winner === 'prop' && m.prop_score === 80 && m.opp_score === 70, 'the room result fills the match');
    ok((await open()).status === 400, 'no new room for a decided match');
    await ctl(r1, 'reopen'); await result(r1, { winner: 'opp' });
    m = (await a.get()).rounds[0].matches[0];
    ok(m.winner === 'opp', 'a corrected room result corrects the match too', m.winner);
    await ctl(r1, 'reopen');
    await ali.post(u, { winner: 'prop', prop_score: 90, opp_score: 80 });
    await result(r1, { winner: 'opp' });
    ok((await a.get()).rounds[0].matches[0].winner === 'prop', "the organiser's manual score is never overwritten by a room");
  });

  await section('C4 Tournaments: rounds and entries', async () => {
    const a = await cup(ali, 2);
    ok((await ali.post(`/arena/tournaments/${a.id}/judges`, { name: 'حكم البطولة' })).status === 400, 'the same judge cannot be added twice');
    for (const name of ['', '   ', 'x'.repeat(61), 5]) ok((await ali.post(`/arena/tournaments/${a.id}/teams`, { name })).status === 400, 'bad team name refused: ' + JSON.stringify(name).slice(0, 8));
    ok((await ali.del(`/arena/tournaments/${a.id}/teams/0x${a.m.prop_team.toString(16)}`)).status < 500, 'an ID in another notation causes no server error');
    const one = (await ali.post('/arena/tournaments', { name: 'واحد' })).body.id;
    await ali.post(`/arena/tournaments/${one}/teams`, { name: 'وحيد' });
    ok((await ali.post(`/arena/tournaments/${one}/rounds`)).body.error === 'need_two_teams', 'a round needs two teams');
    await ali.post(`/arena/tournaments/${a.id}/matches/${a.m.id}`, { winner: 'prop' });
    const rr = await Promise.all([1, 2, 3].map(() => ali.post(`/arena/tournaments/${a.id}/rounds`)));
    ok(rr.filter(x => x.status === 200).length === 1, 'three "create round" requests at once create one round', rr.map(x => x.status));
    await ali.patch('/arena/tournaments/' + a.id, { status: 'finished' });
    const t = await a.get(); await ali.post(`/arena/tournaments/${a.id}/matches/${t.rounds[1].matches[0].id}`, { winner: 'prop' });
    ok((await ali.post(`/arena/tournaments/${a.id}/rounds`)).status === 400, 'a finished tournament gets no new rounds');
    // Round 1 must be a fair draw: over many draws each of 3 teams should rest about a third of the time.
    const rest = {}; const f = (await ali.post('/arena/tournaments', { name: 'قرعة' })).body.id;
    for (const n of ['1', '2', '3']) await ali.post(`/arena/tournaments/${f}/teams`, { name: n });
    for (let i = 0; i < 300; i++) { await ali.post(`/arena/tournaments/${f}/rounds`); const d = (await ali.get('/arena/tournaments/' + f)).body; const b = d.rounds[0].matches.find(m => m.bye).prop_team; rest[b] = (rest[b] || 0) + 1; await ali.del(`/arena/tournaments/${f}/rounds/${d.rounds[0].id}`); }
    const v = Object.values(rest); ok(v.length === 3 && Math.min(...v) > 65 && Math.max(...v) < 140, 'the random draw treats every team equally (300 draws)', rest);
    await ali.del('/arena/tournaments/' + a.id);
    const gone = sql("SELECT details FROM audit WHERE action = 'tournament.delete' AND target = ?", 'tournament:' + a.id);
    ok(gone.length === 1 && JSON.parse(gone[0].details).rounds?.length === 2, 'deleting a tournament keeps its results in the audit log');
  });

  await section('D1 Roles and permissions', async () => {
    const guest = new Client();
    const admin = [['GET', '/admin/overview'], ['GET', '/admin/members'], ['GET', '/admin/points'], ['GET', '/admin/bookings'], ['GET', '/admin/referrals'], ['GET', '/admin/settings'], ['GET', '/admin/audit'], ['GET', '/admin/export/members'],
      ['POST', '/admin/points'], ['POST', '/admin/meetings'], ['POST', '/admin/announcements'], ['POST', '/admin/transfer'], ['PUT', '/admin/levels'], ['PUT', '/admin/point-rules'], ['PATCH', '/admin/settings'], ['POST', `/admin/members/${aliId}/role`]];
    let g = 0, m = 0; for (const [me, p] of admin) { if ((await guest.req(me, p, me === 'GET' ? undefined : {})).status === 401) g++; if ((await ali.req(me, p, me === 'GET' ? undefined : {})).status === 403) m++; }
    ok(g === admin.length, `guests refused on ${admin.length} admin routes`, g); ok(m === admin.length, `members refused on ${admin.length} admin routes`, m);
    await ali.patch('/me', { role: 'super_admin', areas: ['points'], points: 9999, status: 'active', id: 1 });
    const me = (await ali.get('/me')).body; ok(me.role === 'member' && me.points === 0, 'a member cannot raise their own role or points through their profile');
    ok((await helper.post(`/admin/members/${ownerId}/reset-photo`)).status === 403, 'a helper admin cannot change the super admin');
    ok((await helper.post(`/admin/members/${ownerId}/reset-password`)).status === 403, 'or reset their password');
    const pen = (await owner.post('/admin/points', { userId: helperId, amount: -50, reason: 'خصم' })).body.id;
    ok((await helper.post(`/admin/points/${pen}/revoke`)).body.error === 'no_self_approval', 'an admin cannot cancel their own point deduction');
    ok((await ali.post('/me', {}, { headers: { 'x-club': '' } })).status === 403, 'requests without the app header are blocked (CSRF)');
    ok((await ali.get('/leaderboard')).status === 200, 'leaderboard works');
    await sara.patch('/me', { visibility: 'limited' });
    const aw = (await owner.get('/admin/awards')).body.find(x => x.key === 'champion').id;
    await owner.post(`/admin/awards/${aw}/grant`, { userId: saraId });
    ok(!(await ali.get('/awards?user=' + saraId)).body.some(x => x.earned), 'awards of a member with a limited profile stay private');
    ok((await sara.get('/awards')).body.some(x => x.earned), 'she still sees her own');
    await sara.patch('/me', { visibility: 'members' });
  });

  await section('D2 Accounts and sessions', async () => {
    const other = new Client(); await other.post('/login', { email: 'sara@club.test', password: 'sara-pass-123' });
    ok((await sara.post('/me/password', { current: 'sara-pass-123', password: 'x'.repeat(5000) })).status === 400, 'a 5,000-character password is refused');
    ok((await sara.post('/me/password', { current: 'nope', password: 'new-pass-123' })).body.error === 'wrong_password', 'changing a password needs the current one');
    ok((await sara.post('/me/password', { current: 'sara-pass-123', password: 'sara-new-123' })).status === 200, 'password changed');
    ok((await other.get('/me')).status === 401, 'other devices are signed out after a password change');
    ok((await sara.get('/me')).status === 200, 'this device stays signed in');
    let s = 0; for (let i = 0; i < 12; i++) s = (await sara.post('/me/password', { current: 'guess' + i, password: 'sara-new-123' })).status;
    ok(s === 429, 'guessing the current password is limited', s);
    const r = await Promise.all(Array.from({ length: 6 }, () => new Client().post('/register', { name: 'Dup', email: 'dup@club.test', password: 'dup-pass-123' })));
    ok(r.filter(x => x.status === 200).length === 1, 'six registrations with one email at once create one account', r.map(x => x.status));
    for (const b of [{}, { name: '  ', email: 'q@club.test', password: 'long-enough' }, { name: 'Q', email: 'not-an-email', password: 'long-enough' }, { name: 'Q', email: 'q@club.test', password: 'short' }, { name: 'x'.repeat(81), email: 'q@club.test', password: 'long-enough' }])
      ok((await new Client().post('/register', b)).status === 400, 'bad registration refused: ' + JSON.stringify(b).slice(0, 44));
    const time = async e => { const t = performance.now(); await new Client().post('/login', { email: e, password: 'wrong' }); return performance.now() - t; };
    await time('owner@club.test'); const real = await time('owner@club.test'), fake = await time('nobody@club.test');
    ok(fake > real * 0.4, 'login takes as long for an unknown email as for a known one', { real: Math.round(real), fake: Math.round(fake) });
    const sec = await new Client().post('/login', { email: 'ali@club.test', password: 'ali-pass-123' }, { headers: { 'x-forwarded-proto': 'https' } });
    ok(/;\s*Secure/i.test(sec.headers.getSetCookie()[0] || ''), 'the session cookie is Secure behind HTTPS');
    const big = await ali.req('POST', '/me/avatar', undefined, { raw: Buffer.alloc(4 * 1024 * 1024) }).catch(e => ({ status: 'connection dropped' }));
    ok(big.status === 413, 'an image that is too large gets a clear 413', big.status);
    ok(/object-src 'none'/.test((await fetch(base + '/')).headers.get('content-security-policy')), 'page policy blocks plugins and base-tag tricks');
  });

  await section('E1 Meetings, bookings and polls under concurrency', async () => {
    const mt = (await owner.post('/admin/meetings', { title_en: 'M', title_ar: 'م', date: today, time: '23:59' })).body.id;
    const roles = (await ali.get('/meetings/' + mt)).body.roles; const rid = k => roles.find(x => x.role_key === k).id;
    const race = await Promise.all([ali, sara, helper].map(c => c.post(`/meetings/${mt}/roles/${rid('moderator')}/book`)));
    ok(race.filter(x => x.status === 200).length === 1, 'three members booking one role at once: one succeeds', race.map(x => x.status));
    const who = [ali, sara, helper][race.findIndex(x => x.status === 200)], bid = race.find(x => x.status === 200).body.id;
    const stranger = who === ali ? sara : ali;
    ok((await stranger.post(`/bookings/${bid}/cancel`)).status === 404, "members cannot cancel someone else's booking");
    const other = (await owner.post('/admin/meetings', { title_en: 'N', title_ar: 'ن', date: today })).body.id;
    ok((await stranger.post(`/meetings/${other}/roles/${rid('coordinator')}/book`)).status === 404, 'a role of another meeting is refused');
    await owner.patch('/admin/meetings/' + mt, { status: 'archived' });
    ok((await owner.post(`/admin/bookings/${bid}/approve`)).status === 400, 'bookings of an archived meeting cannot be approved');
    await owner.patch('/admin/meetings/' + mt, { status: 'scheduled' });
    const done = await (async () => { await owner.post(`/admin/bookings/${bid}/approve`); return Promise.all([1, 2, 3].map(() => owner.post(`/admin/bookings/${bid}/complete`))); })();
    ok(done.filter(x => x.status === 200).length === 1 && sql('SELECT COUNT(*) AS n FROM points WHERE source_key = ?', 'booking:' + bid)[0].n === 1, 'completing a role three times at once gives points once');
    const poll = await owner.post(`/admin/meetings/${mt}/polls`, { title_en: 'P', title_ar: 'ب', options: [{ label: 'أ' }, { label: 'ب' }] });
    ok((await owner.post(`/admin/meetings/${mt}/polls`, { title_en: 'P', title_ar: 'ب', options: [{ label: 'أ' }, { label: 'أ' }] })).status === 400, 'a poll cannot list the same option twice');
    await owner.post(`/admin/polls/${poll.body.id}/open`);
    const o = (await ali.get('/polls/' + poll.body.id)).body.options;
    const v = await Promise.all(Array.from({ length: 8 }, () => ali.post(`/polls/${poll.body.id}/vote`, { optionId: o[0].id })));
    ok(v.filter(x => x.status === 200).length === 1, 'eight votes by one member at once count once', v.map(x => x.status));
    ok((await sara.post(`/polls/${poll.body.id}/vote`, { optionId: 999999 })).body.error === 'invalid_option', 'a vote for a missing option is refused');
    const j = new Client(); const r = await room();
    const b = await Promise.all(Array.from({ length: 8 }, () => vote(r, { device: 'same', judge: 'حكم' }, j)));
    ok(b.filter(x => x.status === 200).length === 1, 'eight ballots from one device at once count once', b.map(x => x.status));
    await owner.patch('/admin/meetings/' + mt, { results: 'الأولى' }); await owner.patch('/admin/meetings/' + mt, { results: 'الثانية' });
    ok(JSON.stringify(sql("SELECT details FROM audit WHERE action = 'meeting.update'")).includes('الأولى'), 'replaced meeting results stay readable in the audit log');
    // A deactivated top recruiter must not break the page.
    sql("UPDATE users SET referred_by = ?, recruit_status = 'verified' WHERE email = 'dup@club.test'", saraId);
    await owner.patch('/admin/members/' + saraId, { status: 'deactivated' });
    ok((await ali.get('/leaderboard')).status === 200, 'leaderboard survives a deactivated top recruiter');
  });
} finally {
  srv.kill(); rmSync(data, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) console.log('\nFailed:\n- ' + failures.join('\n- '));
  if (srvErr.trim() && process.env.VERBOSE) console.log(srvErr.slice(0, 3000));
  process.exit(failed ? 1 : 0);
}
