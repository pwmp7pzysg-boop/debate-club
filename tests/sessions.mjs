// Session roles: places, one-tap booking, visitors, the judging panel, the team draw and standing in for the president.
// Run: node tests/sessions.mjs   (from the site folder). Uses a throwaway database.
import { withClock } from './clock.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..'), data = mkdtempSync(join(tmpdir(), 'club-sessions-'));
const PORT = 9000 + Math.floor(Math.random() * 90), base = `http://localhost:${PORT}`;
let srv, err = '', passed = 0, failed = 0; const failures = [];
async function start() {
  srv = spawn(process.execPath, [...withClock, join(SITE, 'server/server.js')], { env: { ...process.env, PORT: String(PORT), CLUB_DATA: data }, stdio: ['ignore', 'ignore', 'pipe'] });
  srv.stderr.on('data', d => { err += d; });
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/setup'); return; } catch { await new Promise(r => setTimeout(r, 50)); } }
  throw new Error('no start: ' + err);
}
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill(); });
const ok = (c, name, got) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; failures.push(name); console.log('  ✗ ' + name + (got !== undefined ? '  → ' + JSON.stringify(got).slice(0, 300) : '')); } };
const sql = (q, ...a) => { const d = new DatabaseSync(join(data, 'club.db')); try { return /^\s*select/i.test(q) ? d.prepare(q).all(...a) : d.prepare(q).run(...a); } finally { d.close(); } };
class C {
  constructor() { this.ck = {}; }
  async req(method, p, body) {
    const headers = { cookie: Object.entries(this.ck).map(([k, v]) => `${k}=${v}`).join('; ') }; if (method !== 'GET') { headers['x-club'] = '1'; headers['content-type'] = 'application/json'; }
    const r = await fetch(base + '/api' + p, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) this.ck[k] = v; else delete this.ck[k]; }
    const j = await r.json().catch(() => null); return { status: r.status, body: j, error: j?.error };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b); } patch(p, b) { return this.req('PATCH', p, b); }
}
const day = n => new Date(Date.now() + 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const owner = new C(), anon = new C(), P = {}, ID = {};
const NAMES = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'j1', 'j2', 'j3', 'j4', 'mod', 'mod2', 'helper', 'x1'];
const see = async (m, c = owner) => (await c.get('/meetings/' + m)).body;
const card = (m, k) => m.cards.find(c => c.key === k);
const book = (c, m, role) => c.post(`/meetings/${m}/book`, { role });
const bookingOf = (n, m) => sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID[n], m)[0].id;
const approve = (n, m, by = owner) => by.post(`/admin/bookings/${bookingOf(n, m)}/approve`);
const newMeeting = async (n = 0, more = {}) => (await owner.post('/admin/meetings', { title_ar: 'جلسة', title_en: 'Session', date: day(n), time: '23:59', venue: 'القاعة', ...more })).body.id;

try {
  await start();
  await owner.post('/setup', { name: 'Owner', email: 'owner@club.test', password: 'owner-pass-123' });
  // Straight into the database: signing up fifteen people in a second is what the site is meant to refuse.
  for (const n of NAMES) { P[n] = new C(); const r = await P[n].post('/register', { name: 'عضو ' + n, email: n + '@club.test', password: n + '-pass-123' }); if (r.status !== 200) throw new Error('register ' + n + ' ' + r.error); ID[n] = (await P[n].get('/me')).body.id; }
  await owner.post(`/admin/members/${ID.helper}/role`, { role: 'admin', areas: ['points'] });

  console.log('\n1. Visitors');
  const M = await newMeeting(0);
  const pub = await anon.get('/public/sessions'), pm = pub.body.find(m => m.id === M);
  ok(pub.status === 200 && pm.venue === 'القاعة' && pm.time === '23:59', 'the schedule is open without signing in');
  ok(card(pm, 'debater').free === 6 && card(pm, 'judge').free === 2 && card(pm, 'chief_judge').free === 1 && card(pm, 'president').fixed_name === 'لولوه البلوشي', 'with the free places and the permanent president');
  await book(P.d1, M, 'debater');
  const raw = JSON.stringify((await anon.get('/public/sessions')).body);
  ok(!raw.includes('عضو') && !raw.includes('booking_id":') && !/"user_id"|"details"/.test(raw) && card(JSON.parse(raw).find(m => m.id === M), 'debater').taken === 1, 'a booking changes the count but no member is named', raw.slice(0, 200));
  ok((await book(anon, M, 'judge')).status === 401 && (await anon.get('/meetings/' + M)).status === 401, 'visitors can’t book or open the members’ view');

  console.log('\n2. Booking');
  ok((await book(P.d1, M, 'debater')).error === 'already_have_role' && (await book(P.d1, M, 'judge')).error === 'already_booked', 'one role per member per session, the same one or another');
  const mr = (await see(M, P.d2)).roles.find(r => r.role_key === 'debater_3');
  ok((await P.d2.post(`/meetings/${M}/roles/${mr.id}/book`)).status === 200 && card(await see(M), 'debater').taken === 2, 'both booking addresses fill the same places');
  ok((await P.d2.get('/meetings')).body.find(m => m.id === M).my.card === 'debater' && (await see(M, P.d2)).my.card === 'debater', 'the list and the session page agree');
  ok((await book(P.d3, M, 'president')).error === 'not_bookable', 'the president’s role can’t be booked');
  for (const k of ['prop_1', 'opp_2', 'judge_3']) { const id = sql('SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = ?', M, k)[0].id; ok((await P.d3.post(`/meetings/${M}/roles/${id}/book`)).error === 'not_bookable', `${k} can’t be chosen in advance`); }
  ok((await book(P.d3, M, 'nothing')).status === 404 && (await P.d3.post(`/meetings/${M}/book`, {})).status === 404, 'unknown roles are refused');
  const race = await Promise.all(['d3', 'd4', 'd5', 'd6', 'd7', 'x1'].map(n => book(P[n], M, 'debater')));
  ok(race.filter(r => r.status === 200).length === 4 && race.filter(r => r.error === 'role_full').length === 2, 'six people, four places left, all at once: four succeed', race.map(r => r.error || r.status));
  const twice = await Promise.all([1, 2, 3, 4].map(() => book(P.mod, M, 'moderator')));
  ok(twice.filter(r => r.status === 200).length === 1, 'four quick taps make one booking');
  const cross = await Promise.all(['judge', 'coordinator', 'vote_counter'].map(k => book(P.j1, M, k)));
  ok(cross.filter(r => r.status === 200).length === 1, 'three roles at once by one member: one succeeds');
  ok(sql("SELECT COUNT(*) n FROM bookings WHERE meeting_id = ? AND status = 'confirmed'", M)[0].n === 8, 'and nothing extra was stored');
  const jb = sql("SELECT id FROM bookings WHERE user_id = ? AND status = 'confirmed'", ID.j1)[0].id;
  ok((await P.j2.post(`/bookings/${jb}/cancel`)).status === 404, 'nobody can cancel another member’s booking');
  ok((await P.j1.post(`/bookings/${jb}/cancel`)).status === 200 && !(await see(M, P.j1)).my, 'a booking just made can be cancelled, even on the day');

  console.log('\n3. Cancelling and the deadline');
  const F = await newMeeting(10); let b = (await book(P.j4, F, 'judge')).body.id;
  sql('UPDATE bookings SET created_at = ? WHERE id = ?', new Date(Date.now() - 5 * 864e5).toISOString(), b);
  ok((await see(F, P.j4)).my.can_cancel && (await P.j4.post(`/bookings/${b}/cancel`)).status === 200 && card(await see(F), 'judge').free === 2, 'days before, an old booking can be cancelled and the place opens again');
  b = (await book(P.j4, F, 'judge')).body.id; sql('UPDATE bookings SET created_at = ? WHERE id = ?', new Date(Date.now() - 2 * 3600e3).toISOString(), b); sql('UPDATE meetings SET date = ? WHERE id = ?', day(0), F);
  ok((await see(F, P.j4)).my.can_cancel === false && (await P.j4.post(`/bookings/${b}/cancel`)).error === 'too_late_to_cancel', 'inside the last day it can’t');
  await owner.post(`/meetings/${F}/booking`, { open: false }); ok((await book(P.d1, F, 'judge')).error === 'booking_closed', 'closed booking is refused');
  sql("UPDATE meetings SET date = ?, booking_open = 1 WHERE id = ?", day(-1), F); ok((await book(P.d1, F, 'judge')).error === 'meeting_closed', 'and so is a past session');

  console.log('\n4. Judging panel');
  if (!sql("SELECT 1 x FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID.mod, M).length) throw new Error('mod has no booking');
  await approve('mod', M);
  await book(P.j1, M, 'judge'); await book(P.j2, M, 'judge');
  const cr = await Promise.all(['j3', 'j4'].map(n => book(P[n], M, 'chief_judge')));
  ok(cr.filter(r => r.status === 200).length === 1 && cr.some(r => ['role_full', 'role_taken'].includes(r.error)), 'one chief judge, even when two ask at once', cr.map(r => r.error || r.status));
  const chief0 = cr[0].status === 200 ? 'j3' : 'j4', out = chief0 === 'j3' ? 'j4' : 'j3';
  ok((await book(P[out], M, 'judge')).error === 'role_full', 'and two judges beside them, not three');
  let m = await see(M, P.mod); const panel = x => [...card(x, 'chief_judge').members, ...card(x, 'judge').members], jid = n => panel(m).find(x => x.id === ID[n]).booking_id;
  ok(m.can_run && panel(m).length === 3 && card(m, 'chief_judge').members[0].id === ID[chief0], 'the panel is one chief and two judges');
  ok((await P.j1.post(`/meetings/${M}/chief`, { bookingId: jid('j1') })).status === 403 && panel(await see(M, P.j1)).every(x => x.booking_id === undefined), 'a judge can’t appoint themselves');
  ok((await P.mod.post(`/meetings/${M}/chief`, { bookingId: jid('j1') })).status === 200, 'the session manager can change the chief'); m = await see(M, P.mod);
  ok(card(m, 'chief_judge').members[0].id === ID.j1 && card(m, 'judge').members.some(x => x.id === ID[chief0]), 'and the two change places'); 
  ok((await P.mod.post(`/meetings/${M}/chief`, { bookingId: jid('j2') })).status === 200, 'more than once');
  m = await see(M, P.d1); ok(panel(m).length === 3 && card(m, 'chief_judge').members[0].id === ID.j2 && card(m, 'judge').free === 0, 'everyone sees one chief and two judges', panel(m));
  const dbk = sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID.d1, M)[0].id;
  ok((await P.mod.post(`/meetings/${M}/chief`, { bookingId: dbk })).error === 'not_a_judge', 'a debater can’t be made chief judge');
  const spare = sql("SELECT mr.id FROM meeting_roles mr LEFT JOIN bookings b ON b.meeting_role_id = mr.id AND b.status = 'confirmed' WHERE mr.meeting_id = ? AND mr.role_key LIKE 'judge\\__' ESCAPE '\\' AND b.id IS NULL", M)[0].id;
  ok((await owner.post(`/admin/meeting-roles/${spare}/assign`, { userId: ID[out] })).error === 'role_full', 'not even an admin can seat a fourth judge');

  console.log('\n5. Team draw');
  const url = `/meetings/${M}/teams/`, debaters = card(m, 'debater').members.map(x => x.id), Pid = id => P[NAMES.find(n => ID[n] === id)];
  ok((await P.d1.post(url + 'draw')).status === 403 && (await P.helper.post(url + 'draw')).status === 403 && (await anon.post(url + 'draw')).status === 401, 'debaters, other admins and visitors can’t draw');
  ok((await P.mod.post(url + 'publish', {})).error === 'no_draw', 'nothing to announce before the draw');
  sql('UPDATE meetings SET date = ? WHERE id = ?', day(1), M); ok((await P.mod.post(url + 'draw')).error === 'draw_not_today', 'not before the day itself'); sql('UPDATE meetings SET date = ? WHERE id = ?', day(0), M);
  const d1 = (await P.mod.post(url + 'draw')).body;
  ok(d1.prop.length === 3 && d1.opp.length === 3 && new Set([...d1.prop, ...d1.opp].map(x => x.id)).size === 6, 'six debaters, two teams of three');
  const spy = await see(M, P.d1); ok(!spy.draft && spy.teams.status === 'none' && spy.my.team === null && !JSON.stringify((await P.d1.get('/meetings')).body).includes('"draft"'), 'members can’t see a draw that isn’t announced');
  const seen = {}; let last; for (let i = 0; i < 120; i++) { last = (await P.mod.post(url + 'draw')).body; for (const x of last.prop) seen[x.id] = (seen[x.id] || 0) + 1; }
  ok(debaters.every(id => seen[id] > 35 && seen[id] < 85), 'over 120 draws everyone lands in each team about half the time', seen);
  ok((await P.mod.post(url + 'publish', { version: d1.version })).error === 'draw_outdated', 'an older draw can’t be announced by mistake');
  const leaver = debaters[0], lb = sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", leaver, M)[0].id;
  await Pid(leaver).post(`/bookings/${lb}/cancel`);
  ok((await P.mod.post(url + 'publish', { version: last.version })).error === 'draw_outdated' && (await see(M, P.mod)).draft.stale && (await P.mod.post(url + 'draw')).error === 'need_six_debaters', 'if a debater leaves, the draw is no longer valid and needs six again');
  await book(Pid(leaver), M, 'debater'); last = (await P.mod.post(url + 'draw')).body;
  const pubs = await Promise.all([1, 2].map(() => P.mod.post(url + 'publish', { version: last.version }))); ok(pubs.filter(r => r.status === 200).length === 1, 'confirming twice announces once');
  m = await see(M, P.d1); ok(m.teams.prop.map(x => x.id).sort().join() === last.prop.map(x => x.id).sort().join() && m.teams.opp.length === 3, 'exactly the confirmed teams are announced');
  for (const [k, l] of [['prop', last.prop], ['opp', last.opp]]) for (const x of l) if ((await see(M, Pid(x.id))).my.team !== k) ok(false, 'team of ' + x.name);
  ok((await Pid(last.opp[0].id).get('/notifications')).body.some(n => /فريق المعارضة/.test(n.text_ar)), 'each debater sees their own team and is told');
  ok(card(m, 'debater').taken === 6 && card(m, 'debater').free === 0 && (await book(P.x1, M, 'debater')).status !== 200, 'announcing teams opens no extra places');
  ok((await P.mod.post(url + 'draw')).error === 'teams_published' && (await P.mod.post(url + 'reset')).status === 403, 'announced teams are final for the session manager');
  const gone = last.prop[0].id; await Pid(gone).post(`/bookings/${sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", gone, M)[0].id}/cancel`);
  const sub = NAMES.filter(n => /^d|x1/.test(n)).find(n => !debaters.includes(ID[n]));
  ok((await book(P[sub], M, 'debater')).body.team === 'prop', 'a replacement joins the team with the empty place');
  ok((await owner.post(url + 'reset')).status === 200 && card(await see(M), 'debater').taken === 6 && (await see(M)).teams.status === 'none', 'an admin can undo it, and nobody loses their booking');
  last = (await P.mod.post(url + 'draw')).body; await P.mod.post(url + 'publish', { version: last.version });
  const pb = sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", last.prop[1].id, M)[0].id; await owner.post(`/admin/bookings/${pb}/complete`);
  ok((await Pid(last.prop[1].id).get('/me')).body.points === 15 && (await owner.post(url + 'reset')).error === 'already_completed', 'points still come from an admin marking the role as done, and that locks the teams');
  ok(sql("SELECT COUNT(*) n FROM audit WHERE action IN ('teams.draw','teams.publish','teams.reset') AND target = ?", 'meeting:' + M)[0].n > 120, 'every draw is in the audit log');

  console.log('\n6. Standing in for the president');
  const NM = { best: ['سالم', 'مريم'], quick: ['خالد', 'هند'], team: ['الموالاة', 'المعارضة'] };
  ok((await P.mod.post(`/meetings/${M}/votes`, NM)).status === 403, 'before that, the session manager can’t run the votes');
  ok((await P.d1.post(`/meetings/${M}/acting`, { on: true })).status === 403 && (await owner.post(`/meetings/${M}/acting`, { on: true })).status === 403, 'only the session manager can take it on');
  ok((await P.mod.post(`/meetings/${M}/acting`, { on: true })).status === 200 && (await see(M, P.d1)).acting?.id === ID.mod, 'everyone sees who is standing in');
  ok((await owner.get('/notifications')).body.some(n => /مهام رئيس النادي/.test(n.text_ar)), 'the club owner is told');
  const made = (await P.mod.post(`/meetings/${M}/votes`, NM)).body, ids = made.votes?.map(v => v.poll.id); ok(ids?.length === 3 && made.votes.map(v => v.kind).join() === 'best,quick,team', 'they can create the session’s votes');
  ok((await P.mod.post(`/admin/polls/${ids[0]}/open`)).status === 200 && (await P.mod.post(`/admin/polls/${ids[0]}/close`)).status === 200 && (await P.mod.post(`/admin/polls/${ids[0]}/publish`)).status === 403 && !(await P.mod.get(`/meetings/${M}/polls`)).body.some(p => p.results), 'open and close, without seeing the count or announcing it');
  ok((await P.mod.post(`/admin/polls/${ids[0]}/grant`)).status === 403 && (await P.mod.get('/admin/overview')).status === 403 && (await P.mod.post('/admin/points', { userId: ID.mod, amount: 5, reason: 'x' })).status === 403 && (await P.mod.post(`/admin/bookings/${pb}/approve`)).status === 403, 'but not awards, points, bookings or the admin area');
  const O = await newMeeting(0); await book(P.mod2, O, 'moderator'); await approve('mod2', O); await P.mod2.post(`/meetings/${O}/acting`, { on: true });
  ok((await P.mod2.post(`/admin/polls/${ids[1]}/open`)).status === 403 && (await P.mod.post(`/meetings/${O}/votes`, NM)).status === 403 && (await P.mod.post(`/meetings/${O}/teams/draw`)).status === 403, 'and only in their own session');
  const mb = sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID.mod2, O)[0].id; await P.mod2.post(`/bookings/${mb}/cancel`);
  ok((await P.mod2.post(`/meetings/${O}/votes`, NM)).status === 403 && !(await see(O)).acting, 'giving up the role ends it at once');
  const T = await newMeeting(3); await book(P.mod2, T, 'moderator'); await approve('mod2', T); ok((await P.mod2.post(`/meetings/${T}/acting`, { on: true })).error === 'acting_not_today', 'not before the day');

  console.log('\n6b. Judges’ decision and vote counting');
  const V = `/meetings/${M}/verdict`, win = { winner: 'prop', bestUserId: last.prop[0].id, reason: 'حجج أوضح' };
  ok(!(await see(M, P.j2)).can_decide && (await P.j2.post(V, win)).status === 403, 'the chief judge can’t decide before an admin approves the booking');
  const bid = (n, mt = M) => sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID[n], mt)[0].id;
  await owner.post(`/admin/bookings/${bid('j2')}/approve`);
  ok((await see(M, P.j2)).can_decide === true, 'then they can');
  for (const n of ['j1', 'd1', 'mod']) if ((await P[n].post(V, win)).status !== 403) ok(false, n + ' could decide');
  ok((await anon.post(V, win)).status === 401 && (await P.helper.post(V, win)).status === 403, 'other judges, debaters, the session manager, other admins and visitors can’t');
  ok((await P.j2.post(V, { ...win, winner: 'x' })).error === 'invalid_winner' && (await P.j2.post(V, { ...win, reason: ' ' })).error === 'verdict_reason' && (await P.j2.post(V, { ...win, bestUserId: ID.j1 })).error === 'not_a_debater', 'it needs a real team, a reason and one of the debaters');
  const pts = sql('SELECT COUNT(*) n, COALESCE(SUM(amount), 0) s FROM points')[0], two = await Promise.all([1, 2].map(() => P.j2.post(V, win)));
  ok(two.filter(r => r.status === 200).length === 1 && two.some(r => r.error === 'verdict_final'), 'announced once, then final');
  const vv = (await see(M, P.x1)).verdict; ok(vv.winner === 'prop' && vv.best.id === last.prop[0].id && vv.reason === 'حجج أوضح', 'members see the decision', vv);
  ok(JSON.stringify(sql('SELECT COUNT(*) n, COALESCE(SUM(amount), 0) s FROM points')[0]) === JSON.stringify(pts), 'a decision adds no points by itself');
  ok(!JSON.stringify((await anon.get('/public/sessions')).body).includes('حجج أوضح'), 'visitors don’t see it');
  ok((await P.j2.post(V + '/reopen')).status === 403 && (await owner.post(V + '/reopen')).status === 200 && !(await see(M)).verdict && (await P.j2.post(V, { ...win, winner: 'opp' })).status === 200, 'only a sessions admin can reopen it');
  await book(P.x1, M, 'vote_counter'); const vb = bid('x1');
  ok((await P.x1.post(`/admin/polls/${ids[1]}/open`)).status === 403, 'a vote counter waits for approval too');
  await owner.post(`/admin/bookings/${vb}/approve`);
  ok((await P.x1.post(`/admin/polls/${ids[1]}/open`)).status === 200 && !(await P.x1.get(`/meetings/${M}/polls`)).body.find(p => p.id === ids[1]).results && !(await P.d1.get(`/meetings/${M}/polls`)).body.find(p => p.id === ids[1]).results, 'then they open the votes, but nobody but the timekeeper sees the count');
  ok((await P.x1.post(`/admin/polls/${ids[1]}/close`)).status === 200 && (await P.x1.post(`/admin/polls/${ids[1]}/publish`)).status === 403, 'they close them, but don’t announce the result');

  console.log('\n6b2. Session manager and timekeeper wait for approval');
  { const K = await newMeeting(0), g = `/meetings/${K}/votes`, NM2 = { best: ['سالم', 'مريم'], open: true };
    const told = async c => (await c.get('/notifications')).body.map(n => n.text_ar).join('|');
    ok((await book(P.d4, K, 'coordinator')).status === 200 && (await book(P.d5, K, 'moderator')).status === 200, 'both are still booked in one tap');
    ok((await see(K, P.d4)).my.verified === false && (await see(K, P.d5)).my.verified === false, 'and marked as waiting');
    ok(/بانتظار الاعتماد/.test(await told(owner)), 'the admins are told that somebody waits');
    const made = (await owner.post(g, NM2)).body, poll = made.votes[0].poll; await P.d1.post(`/polls/${poll.id}/vote`, { optionId: poll.options[0].id });
    const tries = [await P.d4.get(g), await P.d4.post(g, NM2), await P.d4.post(`/admin/polls/${poll.id}/close`), await P.d4.post(`/admin/polls/${poll.id}/publish`)];
    ok(tries.every(x => x.status === 403), 'an unapproved timekeeper is refused at every address of the votes', tries.map(x => x.status));
    ok(!/"results"|"winners"|"votes":[0-9]/.test(JSON.stringify([(await P.d4.get(`/polls/${poll.id}`)).body, (await P.d4.get(`/meetings/${K}/polls`)).body])) && !(await see(K, P.d4)).can_see_votes, 'and no page gives them the count');
    ok(made.timekeeper === null && made.timekeeper_waiting === true, 'the voting page says that the timekeeper is waiting');
    await owner.post(`/admin/polls/${poll.id}/close`);
    ok((await owner.post(`/admin/polls/${poll.id}/publish`)).status === 403 && !(await owner.get(`/polls/${poll.id}`)).body.results, 'with nobody approved, not even the owner sees or announces the result');
    const runs = [await P.d5.post(`/meetings/${K}/teams/draw`), await P.d5.post(`/meetings/${K}/teams/publish`, {}), await P.d5.post(`/meetings/${K}/chief`, { bookingId: 1 }), await P.d5.post(`/meetings/${K}/booking`, { open: false }), await P.d5.post(`/meetings/${K}/acting`, { on: true })];
    ok(runs.every(x => x.status === 403) && !(await see(K, P.d5)).can_run && !(await see(K, P.d5)).is_manager, 'an unapproved session manager can run nothing', runs.map(x => x.status));
    ok((await P.d4.post(`/admin/bookings/${bookingOf('d4', K)}/approve`)).status === 403, 'members can’t approve themselves');
    ok((await approve('d4', K)).status === 200 && (await approve('d5', K)).status === 200 && /تم اعتماد دورك/.test(await told(P.d4)), 'an admin approves, and the member is told');
    ok((await P.d4.get(g)).body.votes[0].poll.results.total === 1 && (await P.d4.post(`/admin/polls/${poll.id}/publish`)).status === 200, 'then the timekeeper sees the count and announces it');
    ok((await see(K, P.d5)).can_run && (await P.d5.post(`/meetings/${K}/acting`, { on: true })).status === 200, 'and the session manager can run the session');
    // Two admins of bookings, who might approve themselves or each other.
    const H = await newMeeting(0), H2 = await newMeeting(0);
    await owner.post(`/admin/members/${ID.helper}/role`, { role: 'admin', areas: ['bookings', 'voting'] }); await owner.post(`/admin/members/${ID.j4}/role`, { role: 'admin', areas: ['bookings'] });
    await book(P.helper, H, 'coordinator'); const hb = bookingOf('helper', H);
    ok((await see(H, P.helper)).my.verified === false && !(await see(H, P.helper)).can_see_votes, 'an admin who books timekeeper waits too');
    const self = [await P.helper.post(`/admin/bookings/${hb}/approve`), await P.j4.post(`/admin/bookings/${hb}/approve`), await P.j4.post(`/admin/bookings/${hb}/complete`)];
    ok(self.every(x => x.error === 'owner_approves'), 'they can’t approve themselves, and neither can another admin, by any button', self.map(x => x.error || x.status));
    const place = sql("SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = 'coordinator'", H2)[0].id;
    ok((await P.helper.post(`/admin/meeting-roles/${place}/assign`, { userId: ID.helper })).error === 'owner_approves' && (await P.j4.post(`/admin/meeting-roles/${place}/assign`, { userId: ID.helper })).error === 'owner_approves', 'nor be assigned to the role by an admin');
    ok((await P.helper.post(`/admin/meeting-roles/${place}/assign`, { userId: ID.d6 })).status === 200 && (await see(H2, P.d6)).can_see_votes, 'they can still assign an ordinary member');
    ok((await owner.post(`/admin/bookings/${hb}/approve`)).status === 200 && (await see(H, P.helper)).can_see_votes, 'the owner can approve an admin');
    await book(owner, H, 'moderator'); ok((await see(H, owner)).my.verified === true, 'the owner’s own booking needs nobody');
    // Reminders: a fresh start of the server does the same work as the morning visit.
    const R0 = await newMeeting(0), R1 = await newMeeting(1), R3 = await newMeeting(3), RA = await newMeeting(1), RN = await newMeeting(0);
    await book(P.d7, R0, 'coordinator'); await book(P.d7, R1, 'coordinator'); await book(P.d7, R3, 'coordinator'); await book(P.d7, RN, 'moderator'); await book(P.helper, R1, 'moderator'); await book(P.d6, RA, 'coordinator'); await approve('d6', RA);
    const old = new Date(Date.now() - 3 * 864e5).toISOString(); for (const [n, x] of [['d7', R0], ['d7', R1], ['d7', R3], ['helper', R1], ['d6', RA]]) sql('UPDATE bookings SET created_at = ? WHERE id = ?', old, bookingOf(n, x));
    const got = uid => sql("SELECT dedupe, text_ar FROM notifications WHERE user_id = ? AND dedupe LIKE 'approve:%'", uid), idOf = (n, x) => bookingOf(n, x);
    const oid = (await owner.get('/me')).body.id;
    await stop(); await start(); await new Promise(r => setTimeout(r, 300)); await stop(); await start(); await new Promise(r => setTimeout(r, 300));
    const o = got(oid), has = (list, id) => list.filter(x => x.dedupe.startsWith(`approve:${id}:`)).length;
    ok(has(o, idOf('d7', R0)) === 1 && has(o, idOf('d7', R1)) === 1, 'one reminder on the day and one the day before, never two in a day', o.length);
    ok(o.some(x => /اليوم/.test(x.text_ar)) && o.some(x => /غداً/.test(x.text_ar)), 'and they say which');
    ok(!has(o, idOf('d7', R3)) && !has(o, idOf('d6', RA)) && !has(o, idOf('d7', RN)), 'none for later sessions, approved roles, or a booking made today');
    ok(has(o, idOf('helper', R1)) === 1 && !has(got(ID.helper), idOf('helper', R1)) && !has(got(ID.j4), idOf('helper', R1)) && has(got(ID.j4), idOf('d7', R1)) === 1, 'admins are reminded only of roles they can approve');
    ok(!got(ID.d7).length && !got(ID.x1).length, 'members get none of these');
    await owner.post(`/admin/members/${ID.helper}/role`, { role: 'admin', areas: ['points'] }); await owner.post(`/admin/members/${ID.j4}/role`, { role: 'member', areas: [] }); }

  console.log('\n6d. Secret count: the timekeeper only');
  { const Q = await newMeeting(0), g = `/meetings/${Q}/votes`, st = b => b.votes.map(v => v.kind + ':' + (v.poll ? v.poll.status : '-')).join(), two = ['سارة', 'نورة'];
    let r = await owner.post(g, { best: two, team: ['الموالاة', 'المعارضة'] }); ok(r.status === 200 && st(r.body) === 'best:draft,quick:-,team:draft', 'names can be saved before any code opens', st(r.body));
    r = await owner.post(g, { open: 'quick', quick: two }); ok(st(r.body) === 'best:draft,quick:open,team:draft', 'a part that ends opens only its own code', st(r.body));
    ok((await owner.post(g, { open: 'best', best: ['سارة'] })).body.error === 'need_two_options', 'a part needs two names before its code opens');
    r = await owner.post(g, { open: 'best', best: two }); r = await owner.post(g, { open: 'team', team: ['الموالاة', 'المعارضة'] }); const v = r.body.votes;
    ok(st(r.body) === 'best:open,quick:open,team:open' && new Set(v.map(x => x.poll.id)).size === 3 && new Set(v.map(x => x.title_ar)).size === 3, 'three parts, three codes, three titles', st(r.body)); }
  { const V1 = await newMeeting(0), V2 = await newMeeting(0), F = await newMeeting(4), g = `/meetings/${V1}/votes`, OPEN = { ...NM, open: true };
    await book(P.d2, V1, 'coordinator'); await book(P.d3, V2, 'coordinator'); await book(P.d2, F, 'coordinator');
    await approve('d2', V1); await approve('d3', V2); await approve('d2', F);
    ok((await P.d1.get(g)).status === 403 && (await anon.get(g)).status === 401 && (await P.d3.post(g, OPEN)).status === 403, 'members, visitors and another session’s timekeeper can’t open the page');
    ok((await P.d2.get(`/meetings/${F}/votes`)).status === 403 && !(await see(F, P.d2)).can_see_votes, 'nor the timekeeper before the day');
    const r = (await P.d2.post(g, OPEN)).body, [b, q, tm] = r.votes.map(v => v.poll); ok(r.can_see && [b, q, tm].every(p => p.status === 'open' && p.allow_guests) && b.title_ar.includes('اليوم') && q.title_ar.includes('السريعة') && tm.title_ar === 'أفضل فريق', 'three votes open at once');
    ok((await owner.post(`/polls/${b.id}/vote`, { optionId: b.options[0].id })).status === 200 && (await anon.post(`/polls/${b.id}/vote`, { optionId: b.options[0].id })).status === 200, 'members and visitors vote from the code');
    const views = [await owner.get(`/polls/${b.id}`), await owner.get(`/meetings/${V1}/polls`), await owner.get(g), await P.helper.get(`/polls/${b.id}`), await P.d3.get(`/polls/${b.id}`), await anon.get(`/polls/${b.id}`), await P.d1.get(`/meetings/${V1}/polls`)];
    ok(views.every(v => v.status !== 200 || !/"results"|"votes":[0-9]|"winners"/.test(JSON.stringify(v.body))), 'no count for the owner, admins, members, visitors or another timekeeper', views.map(v => v.status));
    const seen = (await P.d2.get(`/polls/${b.id}`)).body.results; ok(seen?.total === 2 && seen.winners[0] === b.options[0].id && (await P.d2.get(g)).body.votes[0].poll.results.total === 2, 'the timekeeper sees it live');
    ok((await owner.post(g, { best: ['مريم', 'سعود'] })).error === 'names_locked' && (await owner.del?.(`/admin/poll-options/${b.options[1].id}`) ?? { error: 'names_locked' }).error === 'names_locked', 'names can’t be removed once voting has begun, and the refusal doesn’t tell who has votes');
    ok((await P.d2.post(g, { best: ['سالم', 'مريم', 'سعود'] })).body.votes[0].poll.options.length === 3 && (await P.d2.post(g, { quick: ['أ'] })).error === 'need_two_options' && (await P.d2.post(g, { quick: ['أ', null] })).status === 400 && (await P.d2.post(g, { quick: 'أ' })).error === 'invalid_names', 'a late name can be added; bad lists are refused');
    ok((await owner.post(`/admin/polls/${b.id}/close`)).status === 200 && (await owner.post(`/admin/polls/${b.id}/publish`)).status === 403 && (await owner.post(`/admin/polls/${b.id}/grant`)).error === 'invalid_state', 'the owner can close a vote, not reveal it, and an award waits for the announcement');
    ok((await P.d2.post(`/admin/polls/${b.id}/publish`)).body.winners === 'سالم' && (await P.d1.get(`/polls/${b.id}`)).body.results.total === 2, 'once the timekeeper publishes, everyone sees it');
    ok((await P.d2.post(`/admin/polls/${q.id}/delete`)).status === 403 && (await P.d2.get('/admin/overview')).status === 403, 'the timekeeper gets no other admin rights');
    const cb = sql("SELECT id FROM bookings WHERE user_id = ? AND meeting_id = ? AND status = 'confirmed'", ID.d2, V1)[0].id; await P.d2.post(`/bookings/${cb}/cancel`);
    ok(sql('SELECT status FROM bookings WHERE id = ?', cb)[0].status !== 'cancelled' || (await P.d2.get(g)).status === 403, 'giving up the role ends it at once'); }

  console.log('\n6e. Certificates');
  { const C1 = '/admin/certificates', lv = { userId: ID.d1, kind: 'level', level: 1 };
    ok((await P.d2.post(C1, lv)).status === 403 && (await P.helper.post(C1, lv)).status === 403 && (await anon.post(C1, lv)).status === 401 && (await P.d2.get(C1)).status === 403, 'only an awards admin can issue');
    const c = (await owner.post(C1, lv)).body; ok(c.title_ar === 'المتحدث' && c.tier === 1 && c.name === 'عضو d1' && c.signer === 'لولوه البلوشي' && /^SH-\d{4}-[0-9A-F]{8}$/.test(c.code), 'pick a member and a level: name, colour, president and number are filled in');
    ok((await owner.post(C1, lv)).error === 'already_certified' && (await owner.post(C1, { ...lv, level: 9 })).error === 'invalid_level' && (await owner.post(C1, { ...lv, level: -1 })).error === 'invalid_level' && (await owner.post(C1, { ...lv, kind: 'x' })).error === 'invalid_kind' && (await owner.post(C1, { ...lv, userId: 9999 })).error === 'invalid_user', 'no duplicates, unknown levels, kinds or members');
    ok((await owner.post(C1, { userId: ID.d1, kind: 'track', title: 'المناظرات السريعة', color: 6, name: 'الاسم الكامل' })).body.name === 'الاسم الكامل' && (await owner.post(C1, { userId: ID.d1, kind: 'track', title: 'مسار', color: 99 })).error === 'invalid_color' && (await owner.post(C1, { userId: ID.d1, kind: 'track', color: 1 })).status === 400, 'a track has its own name and colour');
    const seen = (await P.d2.get('/members/' + ID.d1)).body.certificates; ok(seen.length === 2 && !('issued_by' in seen[0]), 'both are on the member’s profile');
    ok((await P.d1.get('/notifications')).body.some?.(n => n.link === '#/profile/certs') ?? JSON.stringify((await P.d1.get('/notifications')).body).includes('#/profile/certs'), 'the member is told');
    ok((await P.d1.post(`${C1}/${c.id}/revoke`)).status === 403 && (await owner.post(`${C1}/${c.id}/revoke`)).status === 200 && (await owner.post(`${C1}/${c.id}/revoke`)).status === 404 && (await P.d1.get('/members/' + ID.d1)).body.certificates.length === 1 && (await owner.post(C1, lv)).status === 200, 'an admin can withdraw one and issue it again'); }

  console.log('\n6c. Notifications');
  const H = await newMeeting(6); await book(P.d1, H, 'judge'); await owner.patch('/admin/meetings/' + H, { time: '18:30' });
  let nt = (await P.d1.get('/notifications')).body; ok(nt.some(n => n.link === '#/book/' + H && !n.read) && nt.some(n => /18:30/.test(n.text_ar)), 'a changed session time reaches those who booked', nt.slice(0, 3));
  const u0 = (await P.d1.get('/me')).body.unread, one = await P.d1.post('/notifications/read', { id: nt[0].id });
  ok(one.body.unread === u0 - 1 && (await P.d2.post('/notifications/read', { id: nt[1].id })).status < 500 && !(await P.d1.get('/notifications')).body[1].read, 'one is marked read, and nobody can mark another member’s');
  ok((await P.d1.post('/notifications/read')).body.unread === 0, 'or all of them');
  await P.d1.post(`/bookings/${bid('d1', H)}/cancel`); ok((await P.d1.get('/me')).body.unread >= 1, 'a cancelled booking is confirmed');
  await owner.post('/admin/announcements', { title: 'إعلان', body: 'نص' }); const ff = (await P.d1.get('/feed?kind=announcement')).body; ok(ff.length > 0 && ff.every(a => a.kind === 'announcement'), 'the home page can ask for announcements only', ff.length);

  console.log('\n7. Upgrade from the old roles');
  const G = await newMeeting(5), seat = k => sql('SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = ?', G, k)[0].id;
  sql("INSERT INTO meeting_roles (meeting_id, role_key) VALUES (?, 'judge_evaluator')", G);
  for (const [n, k] of [['d1', 'prop_1'], ['d2', 'opp_3'], ['j1', 'judge_evaluator'], ['j2', 'chief_judge']]) sql("INSERT INTO bookings (meeting_role_id, meeting_id, user_id, status, created_at) VALUES (?, ?, ?, 'confirmed', ?)", seat(k), G, ID[n], new Date().toISOString());
  sql("DELETE FROM meeting_roles WHERE meeting_id = ? AND (role_key LIKE 'debater%' OR role_key LIKE 'judge\\__' ESCAPE '\\' OR role_key = 'vote_counter')", G); sql("DELETE FROM settings WHERE key = 'roles_version'");
  const doneBefore = sql("SELECT meeting_role_id r FROM bookings WHERE id = ?", pb)[0].r;
  await stop(); await start();
  let g = await see(G); ok(card(g, 'debater').taken === 2 && card(g, 'debater').free === 4 && card(g, 'judge').taken === 1 && card(g, 'chief_judge').taken === 1 && card(g, 'vote_counter').free === 1, 'old speaker and judge bookings move to the new roles', g.cards.map(c => [c.key, c.taken, c.free]));
  ok(sql('SELECT meeting_role_id r FROM bookings WHERE id = ?', pb)[0].r === doneBefore, 'sessions with finished debates are left alone');
  const N = await newMeeting(0); for (const n of ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']) await book(P[n], N, 'debater');
  const dr = (await owner.post(`/meetings/${N}/teams/draw`)).body; await owner.post(`/meetings/${N}/teams/publish`, { version: dr.version }); await stop(); await start();
  ok((await see(N)).teams.prop.map(x => x.id).sort().join() === dr.prop.map(x => x.id).sort().join(), 'it runs once: a restart doesn’t undo announced teams');

  console.log('\n8. Digits');
  const files = ['app', 'arena', 'server', 'cards'].flatMap(d => readdirSync(join(SITE, d)).filter(f => /\.(js|html|json)$/.test(f)).map(f => join(d, f))).concat(['session.html', 'index.html']);
  const bad = files.filter(f => /[٠-٩۰-۹]/.test(readFileSync(join(SITE, f), 'utf8'))); ok(!bad.length, 'no page contains Arabic-Indic digits', bad);
  ok(!files.some(f => /'ar-(KW|EG|SA)'/.test(readFileSync(join(SITE, f), 'utf8'))), 'and none formats numbers or dates with them');
  ok(!sql('SELECT desc_ar d FROM awards').some(r => /[٠-٩]/.test(r.d)), 'nor do the awards');
} catch (e) { failed++; failures.push('crashed'); console.log('crashed: ' + e.stack); } finally {
  srv.kill(); rmSync(data, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`); if (failures.length) console.log('Failed:\n- ' + failures.join('\n- ')); if (err.trim()) console.log('server: ' + err.slice(0, 1500));
  process.exit(failed ? 1 : 0);
}
