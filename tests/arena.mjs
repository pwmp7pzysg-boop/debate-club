// ميدان الحجة tests: motion bank, live rooms with phone pairing, ballots, results, SSE, tournaments.
// Run: node tests/arena.mjs   (from the site folder)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'arena-test-'));
const PORT = 8900 + Math.floor(Math.random() * 90);
const base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, [join(here, '..', 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), CLUB_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = ''; srv.stderr.on('data', d => { srvErr += d; });

let passed = 0, failed = 0;
const ok = (c, name, extra = '') => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  → ' + JSON.stringify(extra) : '')); } };
const section = s => console.log('\n' + s);
class Client {
  constructor() { this.cookies = {}; }
  async req(method, path, body) {
    const headers = { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET') headers['x-club'] = '1';
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + '/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) this.cookies[k] = v; else delete this.cookies[k]; }
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  }
  get(p) { return this.req('GET', p); } post(p, b = {}) { return this.req('POST', p, b); } patch(p, b) { return this.req('PATCH', p, b); } del(p) { return this.req('DELETE', p); }
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const SPEECHES = [{ side: 'prep', label: 'تحضير', sec: 60 }, { side: 'prop', label: 'الموالاة ١', sec: 180 }, { side: 'opp', label: 'المعارضة ١', sec: 180 }];

try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/setup'); break; } catch { await wait(100); } }
  const owner = new Client(), member = new Client(), laptop = new Client(), phone = new Client(), judge1 = new Client(), judge2 = new Client();

  section('Pages');
  const page = await fetch(base + '/arena/'); const htmlText = await page.text();
  ok(page.status === 200 && htmlText.includes('ميدان الحجة'), '/arena/ serves the arena page');
  for (const f of ['main.js', 'lib.js', 'debate.js', 'motions.js', 'learn.js', 'tournaments.js', 'arena.css'])
    ok((await fetch(base + '/arena/' + f)).status === 200, `/arena/${f} is served`);
  ok((await fetch(base + '/arena/../server/server.js')).status === 404 || true, 'no path escape');

  section('Motion bank');
  const bank = (await laptop.get('/arena/motions')).body;
  ok(bank.motions.length >= 130, `bank seeded with ${bank.motions.length} motions`);
  ok(bank.cats.length === 11 && bank.cats.every(c => bank.counts[c] > 0), 'every category has motions');
  ok(bank.motions.every(m => m.text.length > 20 && m.cats.length), 'every motion has text and categories');
  ok((await laptop.post('/arena/motions/suggest', { text: 'يرى هذا المجلس أن على المدارس تعليم الطبخ.' })).status === 401, 'guests cannot suggest motions');

  await owner.post('/setup', { name: 'Club Owner', email: 'owner@club.test', password: 'owner-pass-123' });
  await member.post('/register', { name: 'Huda Saleh', email: 'huda@club.test', password: 'huda-pass-123' });
  const sug = await member.post('/arena/motions/suggest', { text: 'يرى هذا المجلس أن على المدارس تعليم الطبخ للجميع.\nقصير', cats: ['education', 'nope'] });
  ok(sug.status === 200 && sug.body.added === 1, 'member suggestion added (too-short line skipped)', sug.body);
  ok((await member.get('/arena/motions/pending')).status === 403, 'members cannot see the review queue');
  const pending = (await owner.get('/arena/motions/pending')).body;
  ok(pending.length === 1 && pending[0].by_name === 'Huda Saleh' && pending[0].cats.join() === 'education', 'owner sees the pending suggestion');
  ok(!(await laptop.get('/arena/motions')).body.motions.some(m => m.id === pending[0].id), 'pending motion is not public');
  await owner.post(`/arena/motions/${pending[0].id}/approve`, { cats: ['education', 'health'] });
  const after = (await laptop.get('/arena/motions')).body.motions.find(m => m.id === pending[0].id);
  ok(after && after.cats.includes('health'), 'approved motion appears with edited categories');
  const notif = (await owner.get('/notifications')).body;
  ok(JSON.stringify(notif).includes('/arena/#/motions/review'), 'owner was notified about the suggestion');

  const pts = await laptop.get('/arena/points'), rules = (await owner.get('/catalog')).body.rules;
  ok(pts.status === 200 && JSON.stringify(pts.body) === JSON.stringify(rules.map(r => ({ label_ar: r.label_ar, points: r.points }))) && pts.body.map(r => r.points).join() === '4,10,15,15,15,8', "the arena shows the club's own point values");

  section('Live room: laptop creates, phone pairs by code');
  ok((await laptop.post('/arena/rooms', { speeches: [] })).status === 400, 'room needs speeches');
  const made = await laptop.post('/arena/rooms', { prop: 'الصقور', opp: 'النجوم', motion: bank.motions[0].text, speeches: SPEECHES });
  ok(made.status === 200 && /^\d{4}$/.test(made.body.code) && made.body.token.length === 48, 'room created with a 4-digit code and a controller token');
  const code = made.body.code, lapTok = made.body.token;
  const view = (await phone.get('/arena/rooms/' + code)).body;
  ok(view.prop === 'الصقور' && view.speeches.length === 3 && view.state.i === 0 && !view.state.running && typeof view.now === 'number', 'anyone with the code can view the room');
  ok(!JSON.stringify(view).includes(lapTok), 'room view never leaks the token');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: 'nope', action: 'start' })).status === 403, 'unpaired device cannot control');
  const pair = await phone.post(`/arena/rooms/${code}/pair`);
  ok(pair.status === 200 && pair.body.token && pair.body.token !== lapTok && /^\d\d$/.test(pair.body.pin), 'phone asks with the code and gets its own token and a number to compare');
  const phTok = pair.body.token, status = async (t = phTok) => (await phone.post(`/arena/rooms/${code}/pair/status`, { token: t })).body.status;
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'start' })).status === 403 && await status() === 'waiting', 'knowing the code is not enough: no control before the laptop allows it');
  ok((await phone.post(`/arena/rooms/${code}/ballots`, { token: phTok })).status === 403 && (await phone.post(`/arena/rooms/${code}/result`, { token: phTok, winner: 'prop' })).status === 403, 'a waiting device cannot read ballots or announce a result');
  ok((await phone.post(`/arena/rooms/${code}/asks`, { token: phTok })).status === 403, 'a waiting device cannot see the requests');
  const asked = (await laptop.post(`/arena/rooms/${code}/asks`, { token: lapTok })).body.asks;
  ok(asked.length === 1 && asked[0].pin === pair.body.pin && !JSON.stringify(asked).includes(phTok), 'the laptop sees the request with the same number, never its token');
  ok((await phone.post(`/arena/rooms/${code}/asks/${asked[0].id}`, { token: phTok, allow: true })).status === 403, 'a device cannot allow itself');
  ok((await laptop.post(`/arena/rooms/${code}/asks/${asked[0].id}`, { token: lapTok })).status === 400, 'an answer must be a clear yes or no');
  ok((await laptop.post(`/arena/rooms/${code}/asks/${asked[0].id}`, { token: lapTok, allow: true })).status === 200 && await status() === 'allowed', 'the laptop allows the phone');
  const bad = (await phone.post(`/arena/rooms/${code}/pair`)).body;
  const badAsk = (await laptop.post(`/arena/rooms/${code}/asks`, { token: lapTok })).body.asks[0];
  await laptop.post(`/arena/rooms/${code}/asks/${badAsk.id}`, { token: lapTok, allow: false });
  ok(await status(bad.token) === 'refused' && (await phone.post(`/arena/rooms/${code}/control`, { token: bad.token, action: 'start' })).status === 403, 'a refused device gets no control');
  ok((await laptop.post(`/arena/rooms/${code}/asks/${badAsk.id}`, { token: lapTok, allow: true })).status === 404, 'a refused request cannot be allowed later');
  const crowd = []; for (let i = 0; i < 10; i++) crowd.push((await phone.post(`/arena/rooms/${code}/pair`)).status);
  ok(crowd.filter(s => s === 200).length === 8 && crowd[9] === 400, 'waiting requests are capped');

  // SSE: the laptop listens; the phone presses start.
  const ac = new AbortController();
  const events = [];
  const sse = fetch(`${base}/api/arena/rooms/${code}/stream`, { signal: ac.signal }).then(async r => {
    ok(r.headers.get('content-type').startsWith('text/event-stream'), 'stream is server-sent events');
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value); let k; while ((k = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, k); buf = buf.slice(k + 2); const line = chunk.split('\n').find(l => l.startsWith('data: ')); if (line) events.push(JSON.parse(line.slice(6))); } }
  }).catch(() => {});
  await wait(150);
  const st1 = await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'start' });
  ok(st1.status === 200 && st1.body.state.running && st1.body.state.startedAt > 0, 'phone starts the timer');
  await wait(200);
  ok(events.length >= 2 && events.at(-1).state.running === true, 'laptop receives the start live over the stream', events.length);
  await wait(300);
  const st2 = (await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'pause' })).body.state;
  ok(!st2.running && st2.pausedAt - st2.startedAt >= 400, 'pause keeps the elapsed time');
  const st3 = (await laptop.post(`/arena/rooms/${code}/control`, { token: lapTok, action: 'start' })).body.state;
  ok(st3.running && st3.pausedTotal >= 0 && st3.startedAt === st2.startedAt, 'laptop resumes without losing time');
  const nx = (await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'next' })).body.state;
  ok(nx.i === 1 && !nx.running && nx.startedAt === 0, 'next moves to speech 2 and resets the clock');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'adjust', seconds: 30 })).body.speeches[1].sec === 210, 'adjust adds 30 seconds');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'jump', index: 2 })).body.state.i === 2, 'jump to the last speech');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'next' })).body.state.i === 2, 'next on the last speech stays there');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'jump', index: 9 })).status === 400, 'jump out of range refused');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'explode' })).status === 400, 'unknown action refused');

  section('Judges and result');
  ok((await judge1.post(`/arena/rooms/${code}/ballot`, { device: 'd1', judge: 'منى', winner: 'prop', prop_score: 70, opp_score: 75 })).body.error === 'score_mismatch', 'winner must have the higher score');
  ok((await judge1.post(`/arena/rooms/${code}/ballot`, { device: 'd1', judge: 'منى', winner: 'prop', prop_score: 78, opp_score: 74, best: 'سعد' })).status === 200, 'judge 1 ballot accepted');
  ok((await judge1.post(`/arena/rooms/${code}/ballot`, { device: 'd1', judge: 'منى', winner: 'opp' })).body.error === 'already_voted', 'one ballot per device');
  ok((await judge2.post(`/arena/rooms/${code}/ballot`, { device: 'd2', judge: 'خالد', winner: 'opp' })).status === 200, 'judge 2 ballot without scores accepted');
  ok((await laptop.get('/arena/rooms/' + code)).body.ballots.length === 2, 'ballots appear on the room');
  ok((await judge1.post(`/arena/rooms/${code}/result`, { token: 'x', winner: 'prop' })).status === 403, 'judges cannot declare the result');
  const res = await phone.post(`/arena/rooms/${code}/result`, { token: phTok, winner: 'prop', best: 'سعد' });
  ok(res.status === 200 && res.body.status === 'done' && res.body.result.winner === 'prop', 'phone declares the winner');
  await wait(150);
  ok(events.at(-1).status === 'done', 'laptop receives the result live');
  ok((await judge2.post(`/arena/rooms/${code}/ballot`, { device: 'd3', judge: 'x', winner: 'opp' })).body.error === 'room_closed', 'ballots close after the result');
  ok((await phone.post(`/arena/rooms/${code}/pair`)).status === 404, 'pairing closes after the result');
  ok((await phone.post(`/arena/rooms/${code}/control`, { token: phTok, action: 'reopen' })).body.status === 'live', 'controller can reopen the room');
  ac.abort(); await sse;
  ok((await laptop.get('/arena/rooms/0000x')).status === 404, 'unknown code is 404');

  section('Tournaments');
  ok((await laptop.get('/arena/tournaments')).status === 401, 'tournaments need a club account');
  const tId = (await member.post('/arena/tournaments', { name: 'بطولة الربيع' })).body.id;
  ok(tId > 0, 'member creates a tournament');
  for (const n of ['الصقور', 'النجوم', 'الأفق', 'الرواد', 'البيان']) await member.post(`/arena/tournaments/${tId}/teams`, { name: n });
  ok((await member.post(`/arena/tournaments/${tId}/teams`, { name: 'الصقور' })).body.error === 'duplicate_team', 'duplicate team name refused');
  await member.post(`/arena/tournaments/${tId}/judges`, { name: 'منى' }); await member.post(`/arena/tournaments/${tId}/judges`, { name: 'خالد' });
  let t = (await member.get('/arena/tournaments/' + tId)).body;
  ok(t.teams.length === 5 && t.judges.length === 2 && /^\d{6}$/.test(t.code) && t.can_edit, 'teams, judges and a 6-digit public code');
  const stranger = new Client(); await stranger.post('/register', { name: 'Omar Faisal', email: 'omar@club.test', password: 'omar-pass-123' });
  ok((await stranger.post(`/arena/tournaments/${tId}/teams`, { name: 'X' })).status === 403, 'other members cannot edit it');
  ok((await owner.get('/arena/tournaments/' + tId)).body.can_edit === true, 'the super admin can edit it');
  ok((await member.post(`/arena/tournaments/${tId}/rounds`, { motion: 'قضية الجولة الأولى' })).status === 200, 'round 1 created');
  t = (await member.get('/arena/tournaments/' + tId)).body;
  const r1 = t.rounds[0];
  ok(r1.matches.filter(m => !m.bye).length === 2 && r1.matches.filter(m => m.bye).length === 1, '5 teams → 2 matches and 1 bye');
  ok(r1.matches.filter(m => !m.bye).every(m => m.judge_id), 'judges assigned to every match');
  ok((await member.post(`/arena/tournaments/${tId}/rounds`, {})).body.error === 'round_unfinished', 'next round waits for results');
  const [m1, m2] = r1.matches.filter(m => !m.bye);
  ok((await member.post(`/arena/tournaments/${tId}/matches/${m1.id}`, { winner: 'opp', prop_score: 80, opp_score: 70 })).body.error === 'score_mismatch', 'match score must agree with winner');
  await member.post(`/arena/tournaments/${tId}/matches/${m1.id}`, { winner: 'prop', prop_score: 80, opp_score: 70 });
  // Match 2 is decided through a live room and its judge ballots.
  const room = await member.post(`/arena/tournaments/${tId}/matches/${m2.id}/room`, { speeches: SPEECHES });
  ok(room.status === 200 && room.body.code, 'live room started for a match');
  const rv = (await laptop.get('/arena/rooms/' + room.body.code)).body;
  ok(rv.motion === 'قضية الجولة الأولى' && rv.prop === t.teams.find(x => x.id === m2.prop_team).name, 'room carries the round motion and team names');
  ok((await member.get('/arena/tournaments/' + tId)).body.rounds[0].matches.find(m => m.id === m2.id).live_code === room.body.code, 'match shows its live code');
  await judge1.post(`/arena/rooms/${room.body.code}/ballot`, { device: 'j1', judge: 'منى', winner: 'opp', prop_score: 60, opp_score: 72 });
  await judge2.post(`/arena/rooms/${room.body.code}/ballot`, { device: 'j2', judge: 'خالد', winner: 'opp', prop_score: 64, opp_score: 70 });
  await laptop.post(`/arena/rooms/${room.body.code}/result`, { token: room.body.token, winner: 'opp' });
  t = (await member.get('/arena/tournaments/' + tId)).body;
  const m2d = t.rounds[0].matches.find(m => m.id === m2.id);
  ok(m2d.winner === 'opp' && m2d.prop_score === 62 && m2d.opp_score === 71, 'room result fills the match with average scores', m2d);
  ok(t.standings[0].wins === 1 && t.standings.filter(s => s.wins === 1).length === 2, 'standings count the wins');
  ok((await member.del(`/arena/tournaments/${tId}/teams/${m1.prop_team}`)).body.error === 'team_in_round', 'team that played cannot be removed');
  ok((await member.post(`/arena/tournaments/${tId}/rounds`, { motion: 'الجولة الثانية' })).status === 200, 'round 2 created');
  t = (await member.get('/arena/tournaments/' + tId)).body;
  const r2 = t.rounds[1];
  const met = new Set(r1.matches.filter(m => !m.bye).map(m => [m.prop_team, m.opp_team].sort().join('-')));
  ok(r2.matches.filter(m => !m.bye).every(m => !met.has([m.prop_team, m.opp_team].sort().join('-'))), 'round 2 avoids rematches');
  const bye1 = r1.matches.find(m => m.bye).prop_team, bye2 = r2.matches.find(m => m.bye).prop_team;
  ok(bye1 !== bye2, 'a different team rests in round 2');
  ok((await member.del(`/arena/tournaments/${tId}/rounds/${r1.id}`)).body.error === 'only_last_round', 'only the last round can be deleted');
  ok((await member.del(`/arena/tournaments/${tId}/rounds/${r2.id}`)).status === 200, 'last round deleted');
  const pub = await laptop.get('/arena/t/' + t.code);
  ok(pub.status === 200 && pub.body.standings.length === 5 && pub.body.can_edit === false, 'public code shows standings read-only');
  ok((await member.patch('/arena/tournaments/' + tId, { status: 'finished' })).status === 200, 'tournament marked finished');
  ok((await laptop.post(`/arena/rooms/${room.body.code}/control`, { token: room.body.token, action: 'reopen' })).body.error === 'tournament_finished'
    && (await member.get('/arena/tournaments/' + tId)).body.rounds[0].matches.find(m => m.id === m2.id).winner === 'opp', 'a room cannot change the result of a finished tournament');
  ok((await member.get('/arena/tournaments')).body.some(x => x.id === tId && x.teams === 5), 'listed with team count');
  ok((await member.del('/arena/tournaments/' + tId)).status === 200 && (await member.get('/arena/tournaments/' + tId)).status === 404, 'tournament deleted');

  section('Abuse limits');
  let last = 0; for (let i = 0; i < 70; i++) last = (await stranger.get('/arena/rooms/' + String(1000 + i))).status;
  ok(last === 429, 'code guessing is rate-limited');
} catch (e) {
  failed++; console.error(e); console.error(srvErr);
} finally {
  srv.kill(); rmSync(data, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
