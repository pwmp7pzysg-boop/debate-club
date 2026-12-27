// End-to-end journey tests against a real server and a throwaway database.
// Run: node tests/journey.mjs   (from the site folder)
import { withClock } from './clock.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'club-test-'));
const PORT = 9100 + Math.floor(Math.random() * 90);
const base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, [...withClock, join(here, '..', 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), CLUB_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = ''; srv.stderr.on('data', d => { srvErr += d; });

let passed = 0, failed = 0;
const ok = (cond, name, extra = '') => { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); } };
const section = s => console.log('\n' + s);

class Client {
  constructor(name) { this.name = name; this.cookies = {}; }
  async req(method, path, body, { raw, noCsrf } = {}) {
    const headers = { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET' && !noCsrf) headers['x-club'] = '1';
    let payload;
    if (raw) { payload = raw; headers['content-type'] = 'image/png'; }
    else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
    const r = await fetch(base + '/api' + path, { method, headers, body: payload });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) this.cookies[k] = v; else delete this.cookies[k]; }
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  }
  get(p) { return this.req('GET', p); } post(p, b, o) { return this.req('POST', p, b, o); }
  patch(p, b) { return this.req('PATCH', p, b); } put(p, b) { return this.req('PUT', p, b); } del(p) { return this.req('DELETE', p); }
}

async function waitUp() {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/setup'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start: ' + srvErr);
}

try {
  await waitUp();
  const owner = new Client('owner'), ali = new Client('ali'), sara = new Client('sara'), noor = new Client('noor'), guest = new Client('guest');

  section('Setup & registration');
  ok((await guest.get('/setup')).body.needsSetup === true, 'fresh install needs setup');
  ok((await guest.get('/me')).status === 401, 'signed-out /me is 401');
  ok((await owner.post('/setup', { name: 'Owner', email: 'owner@club.test', password: 'short' })).body.error === 'weak_password', 'weak password refused');
  const s1 = await owner.post('/setup', { name: 'Club Owner', email: 'owner@club.test', password: 'owner-pass-123' });
  ok(s1.status === 200, 'setup creates owner');
  ok((await guest.post('/setup', { name: 'X', email: 'x@club.test', password: 'xxxx-pass-123' })).status >= 400, 'second setup refused');
  const ownerMe = (await owner.get('/me')).body;
  ok(ownerMe.role === 'super_admin', 'first account is super admin');
  ok((await ali.post('/register', { name: 'Ali Ahmad', email: 'ali@club.test', password: 'ali-pass-123', referralCode: ownerMe.referral_code })).status === 200, 'Ali registers with owner code');
  const aliMe = (await ali.get('/me')).body;
  ok(aliMe.role === 'member' && aliMe.points === 0 && aliMe.level.name_en === 'Explorer', 'Ali is a member at Explorer, 0 pts');
  ok((await sara.post('/register', { name: 'Sara Khaled', email: 'sara@club.test', password: 'sara-pass-123', referralCode: 'SH-NOPE00' })).body.error === 'invalid_referral', 'unknown referral code refused');
  ok((await sara.post('/register', { name: 'Sara Khaled', email: 'sara@club.test', password: 'sara-pass-123', referralCode: aliMe.referral_code })).status === 200, 'Sara registers with Ali code');
  ok((await guest.post('/register', { name: 'Dup', email: 'ALI@club.test', password: 'dup-pass-123' })).body.error === 'email_taken', 'duplicate email refused (case-insensitive)');
  await noor.post('/register', { name: 'Noor Admin', email: 'noor@club.test', password: 'noor-pass-123' });
  const noorId = (await noor.get('/me')).body.id;
  const hears = async p => (await p.get('/notifications')).body.map(n => n.text_ar + ' ' + n.link);
  const told = await hears(owner); ok(told.filter(x => x === 'عضو جديد في النادي: Noor Admin #/u/' + noorId).length === 1 && told.some(x => /عضو جديد في النادي: Sara Khaled/.test(x)), 'the owner is told about each new member', told);
  ok(told.filter(x => /Ali Ahmad/.test(x)).length === 1, 'and only once about somebody they invited'); ok(!(await hears(ali)).some(x => /عضو جديد/.test(x)), 'other members are not told');
  ok((await ali.post('/logout')).status === 200 && (await ali.get('/me')).status === 401, 'logout ends session');
  ok((await ali.post('/login', { email: 'ali@club.test', password: 'wrong-pass-1' })).status === 401, 'wrong password refused');
  ok((await ali.post('/login', { email: 'ali@club.test', password: 'ali-pass-123' })).status === 200, 'login works');

  section('Security');
  ok((await ali.post('/logout', undefined, { noCsrf: true })).status === 403, 'POST without x-club header blocked');
  ok((await ali.get('/admin/overview')).status === 403, 'member cannot open admin');
  ok((await ali.post('/admin/members/' + noorId + '/role', { role: 'admin', areas: ['points'] })).status === 403, 'member cannot appoint admins');

  section('Profile');
  const pr = await ali.patch('/me', { bio: 'Debater from Kuwait', theme: 'accent', cover: 'summit' });
  ok(pr.body.bio === 'Debater from Kuwait' && pr.body.theme === 'accent', 'profile edit saved');
  ok((await ali.patch('/me', { theme: 'neon' })).body.error === 'invalid_theme', 'invalid theme refused');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const av = await ali.post('/me/avatar', undefined, { raw: png });
  ok(av.status === 200 && /^\/uploads\//.test(av.body.avatar), 'avatar upload stored');
  ok((await ali.post('/me/avatar', undefined, { raw: Buffer.from('<svg onload=alert(1)>') })).body.error === 'not_an_image', 'non-image upload refused');
  ok((await fetch(base + av.body.avatar)).status === 200, 'avatar served');

  section('Admin appointment (super admin only)');
  ok((await owner.post(`/admin/members/${noorId}/role`, { role: 'admin', areas: ['bookings', 'points', 'voting', 'bogus'] })).status === 200, 'owner appoints Noor (bookings, points, voting)');
  const noorMe = (await noor.get('/me')).body;
  ok(noorMe.role === 'admin' && noorMe.areas.join() === 'bookings,points,voting', 'Noor areas saved, bogus area dropped');
  await new Client('late').post('/register', { name: 'Late Joiner', email: 'late@club.test', password: 'late-pass-123' }); ok(!(await hears(noor)).some(x => /Late Joiner/.test(x)) && (await hears(owner)).some(x => /Late Joiner/.test(x)), 'an admin without the members area is not told');
  ok((await noor.get('/admin/members')).status === 403, 'Noor cannot manage members (no area)');
  ok((await noor.put('/admin/levels', [])).status === 403, 'Noor cannot edit levels (super only)');

  section('Meeting & roles');
  // The seeded meeting has a fixed date, so check that and then move it to today: booking and completing both need the day itself.
  const day = n => new Date(Date.now() + 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
  const seedDb = new DatabaseSync(join(data, 'club.db'));
  ok(seedDb.prepare("SELECT date FROM meetings WHERE title_en = 'Second Official Meeting'").get()?.date === '2026-12-08', 'seed meeting on 8 Dec 2026');
  seedDb.prepare("UPDATE meetings SET date = ?, time = '23:59' WHERE title_en = 'Second Official Meeting'").run(day(0)); seedDb.close();
  const meetings = (await ali.get('/meetings?scope=upcoming')).body;
  const mt = meetings.find(m => m.title_en.includes('Second Official Meeting'));
  ok(mt.cards.map(c => `${c.name_ar}:${c.capacity}`).join() === 'رئيس النادي:1,مدير الجلسة:1,منسق الوقت:1,قائد المناظرات السريعة:1,عداد الأصوات:1,متناظر:6,رئيس المحكمين:1,محكم:2', 'the eight official roles with their number of places', JSON.stringify(mt.cards.map(c => [c.name_ar, c.capacity])));
  ok(mt.roles.filter(r => r.bookable).length === 13 && mt.open_roles === 13, '13 bookable places');
  const pres = mt.roles.find(r => r.role_key === 'president');
  ok(pres.state === 'fixed' && pres.fixed_name === 'لولوه البلوشي', 'President fixed: لولوه البلوشي');
  ok(!mt.roles.some(r => /language/i.test(r.name_en)), 'no Language Advisor role');
    const role = k => mt.roles.find(r => r.role_key === k);
  ok((await ali.post(`/meetings/${mt.id}/roles/${pres.id}/book`)).body.error === 'not_bookable', 'president cannot be booked');
  const b1 = await ali.post(`/meetings/${mt.id}/roles/${role('debater_1').id}/book`);
  ok(b1.status === 200 && b1.body.status === 'confirmed', 'Ali books debater → confirmed at once');
  ok((await ali.post(`/meetings/${mt.id}/roles/${role('judge_1').id}/book`)).body.error === 'already_booked', 'one role per member per meeting');
  const sb = await sara.post(`/meetings/${mt.id}/roles/${role('debater_1').id}/book`);
  ok(sb.status === 200, 'Sara books debater too and gets the next free place');
  ok((await sara.post(`/bookings/${sb.body.id}/cancel`)).status === 200, 'Sara cancels a booking she has just made');
  ok((await sara.post(`/meetings/${mt.id}/roles/${role('debater_2').id}/book`)).status === 200, 'Sara books again after cancelling');
  const board = (await sara.get('/meetings/' + mt.id)).body.roles;
  ok(board.find(r => r.role_key === 'debater_1').member?.name === 'Ali Ahmad', 'members see who holds a role');
  const notes = (await noor.get('/notifications')).body;
  ok(notes.some(n => n.kind === 'admin' && /booked/.test(n.text_en)), 'admin notified of a new booking');

  section('Approval → participation → points');
  ok((await noor.post(`/admin/bookings/${b1.body.id}/approve`)).status === 200, 'Noor approves Ali');
  ok((await ali.get('/notifications')).body.some(n => /Booked/.test(n.text_en)), 'Ali notified of the booking');
  // Later than the hour in which a booking can always be undone.
  const age = new DatabaseSync(join(data, 'club.db')); age.prepare('UPDATE bookings SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 2 * 3600e3).toISOString(), b1.body.id); age.close();
  const sBook = (await noor.get('/admin/bookings?status=confirmed')).body.find(b => b.name === 'Sara Khaled');
  await noor.post(`/admin/bookings/${sBook.id}/approve`);
  ok((await ali.post(`/bookings/${b1.body.id}/cancel`)).body.error === 'too_late_to_cancel', 'confirmed booking cannot be cancelled within 24h');
  ok((await noor.post(`/admin/bookings/${b1.body.id}/complete`)).status === 200, 'Noor marks Ali done');
  ok((await noor.post(`/admin/bookings/${b1.body.id}/complete`)).body.error === 'not_confirmed', 'cannot complete twice');
  let a = (await ali.get('/me')).body;
  ok(a.points === 15, 'Ali has 15 points (Proposition speaker)', a.points);
  ok(a.celebrate.awards.some(x => x.name_en === 'First Debate'), 'First Debate badge unlocked automatically');
  ok((await ali.get('/my/points')).body.length === 1, 'one ledger row (no duplicates)');
  const nb = await noor.post(`/meetings/${mt.id}/book`, { role: 'judge' });
  ok((await owner.post(`/meetings/${mt.id}/chief`, { bookingId: nb.body.id })).status === 200, 'Noor is made chief judge');
  ok((await noor.post(`/admin/bookings/${nb.body.id}/complete`)).body.error === 'no_self_approval', 'admin cannot award own points');
  ok((await owner.post(`/admin/bookings/${nb.body.id}/complete`)).status === 200, 'super admin completes Noor (chief judge)');
  ok((await noor.get('/me')).body.points === 15, 'chief judge earns judge points (15)');
  const as = await owner.post(`/admin/meeting-roles/${role('coordinator').id}/assign`, { userId: (await owner.get('/me')).body.id });
  ok(as.status === 200, 'admin assigns coordinator directly');
  await owner.post(`/admin/bookings/${as.body.id}/complete`);
  ok((await owner.get('/me')).body.points === 8, 'coordinator earns other-role points (8)');

  section('Referrals');
  const sid = (await sara.get('/me')).body.id;
  const inv1 = await ali.post('/my/invitations', { name: 'Huda', contact: 'huda@mail.test', date: '2026-11-10' });
  ok(inv1.status === 200, 'Ali records invitation 1');
  ok((await ali.post('/my/invitations', { name: 'Huda', contact: 'HUDA@mail.test', date: '2026-11-10' })).body.error === 'duplicate_invitation', 'same person same day refused');
  ok((await ali.post('/my/invitations', { name: 'Me', contact: 'ali@club.test' })).body.error === 'self_referral', 'self-invitation refused');
  ok((await ali.post('/my/invitations', { name: 'Sara', contact: 'sara@club.test' })).body.error === 'already_member', 'inviting a member refused');
  await ali.post('/my/invitations', { name: 'Huda', contact: 'huda@mail.test', date: '2026-11-24' });
  const refs = (await noor.get('/admin/referrals')).body;
  const huda = refs.invitations.filter(i => i.contact === 'huda@mail.test' || i.contact === 'HUDA@mail.test');
  const v1 = await noor.post(`/admin/invitations/${huda[0].id}/verify`);
  ok(v1.body.rewarded === false, 'first verified visit: no points yet');
  const v2 = await noor.post(`/admin/invitations/${huda[1].id}/verify`);
  ok(v2.body.rewarded === true, 'second verified visit: invitation points');
  ok((await ali.get('/me')).body.points === 19, 'Ali now 19 (15 + 4)');
  await ali.post('/my/invitations', { name: 'Huda', contact: 'huda@mail.test', date: '2026-12-01' });
  const third = (await noor.get('/admin/referrals')).body.invitations.find(i => i.invited_on === '2026-12-01');
  await noor.post(`/admin/invitations/${third.id}/verify`);
  ok((await ali.get('/me')).body.points === 19, 'third visit of the same person gives nothing extra');
  ok((await noor.post(`/admin/recruits/${sid}/verify`)).status === 200, 'Noor verifies Sara as Ali\'s recruit');
  ok((await ali.get('/me')).body.points === 29, 'Ali now 29 (+10 recruit)');
  ok((await noor.post(`/admin/recruits/${sid}/verify`)).body.error === 'not_pending', 'recruit cannot be verified twice');

  section('Points admin & levels');
  const adj = await noor.post('/admin/points', { userId: a.id, amount: 121, reason: 'Club workshop host' });
  ok(adj.status === 200, 'manual points adjustment');
  a = (await ali.get('/me')).body;
  ok(a.points === 150 && /Thinker/.test(a.level.name_en), 'Ali reaches Thinker at 150', `${a.points} ${a.level.name_en}`);
  ok(a.celebrate.level && a.celebrate.awards.some(x => x.name_en === 'Rising Star'), 'level-up + Rising Star celebration queued');
  ok((await ali.get('/notifications')).body.some(n => n.kind === 'level'), 'level-up notification');
  ok((await noor.post(`/admin/points/${adj.body.id}/revoke`)).status === 200, 'points revoked');
  ok((await ali.get('/me')).body.points === 29, 'revoked points no longer counted');
  ok((await owner.put('/admin/point-rules', { recruit: 12 })).status === 200, 'super admin edits a point value');
  ok((await owner.get('/catalog')).body.rules.find(r => r.key === 'recruit').points === 12, 'new value stored');
  await owner.put('/admin/point-rules', { recruit: 10 });
  const lv = (await owner.get('/catalog')).body.levels.map(l => ({ min_points: l.min_points, name_en: l.name_en, name_ar: l.name_ar }));
  ok((await owner.put('/admin/levels', [{ ...lv[0], min_points: 5 }, ...lv.slice(1)])).body.error === 'first_level_zero', 'first level must be 0');
  ok((await owner.put('/admin/levels', lv)).status === 200, 'levels saved');

  section('Leaderboard, feed, mountain');
  const lb = (await sara.get('/leaderboard?period=month')).body;
  ok(lb.ranking[0].name === 'Ali Ahmad', 'Ali tops the monthly leaderboard');
  ok(lb.spotlight.top_debater?.name === 'Ali Ahmad', 'Ali is top debater');
  ok(lb.spotlight.top_recruiter?.name === 'Ali Ahmad', 'Ali is top recruiter');
  ok(lb.spotlight.top_judge?.name === 'Noor Admin', 'Noor is top judge');
  const feed = (await sara.get('/feed')).body;
  ok(feed.some(f => f.kind === 'role_completed') && feed.some(f => f.kind === 'award'), 'feed shows completed role and award');
  const prof = (await sara.get('/members/' + a.id)).body;
  ok(prof.mountain.levels.length === 6 && prof.history.length === 1 && prof.awards.length >= 1, 'profile has mountain, history, awards');
  await ali.patch('/me', { visibility: 'limited' });
  const lim = (await sara.get('/members/' + a.id)).body;
  ok(lim.limited === true && lim.bio === undefined && lim.history === undefined, 'limited profile hides details from members');
  ok(!(await sara.get('/feed')).body.some(f => f.user_id === a.id), 'limited member hidden from feed');
  ok((await owner.get('/members/' + a.id)).body.history.length === 1, 'admins still see limited profiles');
  await ali.patch('/me', { visibility: 'members' });

  section('Voting');
  const NM = { best: ['Ali Ahmad', 'Sara Khaled'], quick: ['Guest One', 'Guest Two'], team: ['الموالاة', 'المعارضة'] };
  ok((await ali.post(`/meetings/${mt.id}/votes`, NM)).status === 403, 'member cannot create polls');
  const std = await noor.post(`/meetings/${mt.id}/votes`, NM);
  ok(std.status === 200 && std.body.votes.length === 3, 'the session’s three votes created');
  const polls = (await noor.get(`/meetings/${mt.id}/polls`)).body;
  const team = polls.find(p => p.kind === 'team'), best = polls.find(p => p.kind === 'best');
  ok(best.options.some(o => o.label === 'Ali Ahmad') && best.options.some(o => o.label === 'Sara Khaled'), 'the names are the options of best debater');
  ok((await ali.get(`/meetings/${mt.id}/polls`)).body.length === 0, 'draft polls hidden from members');
  ok((await ali.post(`/polls/${best.id}/vote`, { optionId: best.options[0].id })).status === 404, 'cannot vote in a draft');
  await noor.post(`/admin/polls/${best.id}/open`);
  await noor.post(`/admin/polls/${team.id}/open`);
  const ali_opt = best.options.find(o => o.label === 'Ali Ahmad'), sara_opt = best.options.find(o => o.label === 'Sara Khaled');
  ok((await sara.post(`/polls/${best.id}/vote`, { optionId: ali_opt.id })).status === 200, 'Sara votes');
  ok((await sara.post(`/polls/${best.id}/vote`, { optionId: sara_opt.id })).body.error === 'already_voted', 'second vote refused');
  ok((await ali.post(`/polls/${best.id}/vote`, { optionId: ali_opt.id })).status === 200, 'Ali votes');
  ok((await guest.get('/polls/' + best.id)).status === 200, 'guest can open a guest-friendly poll');
  ok((await guest.post(`/polls/${best.id}/vote`, { optionId: sara_opt.id })).status === 200, 'guest votes (one per device)');
  ok((await guest.post(`/polls/${best.id}/vote`, { optionId: sara_opt.id })).body.error === 'already_voted', 'same device cannot vote twice');
  ok((await sara.get(`/polls/${best.id}`)).body.results === undefined, 'members do not see live results');
  ok((await noor.get(`/polls/${best.id}`)).body.results === undefined, 'nor does a voting admin');
  // The owner was assigned as this session's timekeeper above, and that is what lets them see it.
  const live = (await owner.get(`/polls/${best.id}`)).body.results;
  ok(live && live.total === 3 && live.winners.length === 1 && live.winners[0] === ali_opt.id, 'the timekeeper sees live results and the winner');
  await guest.post(`/polls/${team.id}/vote`, { optionId: team.options[0].id });
  ok((await noor.post(`/admin/polls/${best.id}/publish`)).status === 403, 'another admin can’t announce it');
  const pub = await owner.post(`/admin/polls/${best.id}/publish`);
  ok(pub.status === 200 && pub.body.winners === 'Ali Ahmad', 'publish announces the winner');
  ok((await sara.get(`/polls/${best.id}`)).body.results?.winners.length === 1, 'members see published results');
  ok((await sara.post(`/polls/${best.id}/vote`, { optionId: ali_opt.id })).body.error === 'poll_closed', 'no votes after publishing');
  const gr = await owner.post(`/admin/polls/${best.id}/grant`);
  ok(gr.status === 200 && gr.body.granted.length === 1, 'linked award (Best Speaker) granted to winner');
  ok((await owner.post(`/admin/polls/${best.id}/grant`)).body.granted.length === 0, 'award not granted twice');
  ok((await sara.get('/feed')).body.some(f => f.kind === 'poll_winner'), 'winner posted to the feed');

  section('Awards, announcements, exports, audit');
  const aw = (await owner.get('/admin/awards')).body;
  ok(aw.length === 12, '12 awards seeded');
  const champ = aw.find(x => x.key === 'champion');
  ok((await owner.post(`/admin/awards/${champ.id}/grant`, { userId: sid, meetingId: mt.id, note: 'Best team' })).status === 200, 'manual award granted');
  ok((await owner.post(`/admin/awards/${champ.id}/grant`, { userId: sid, meetingId: mt.id })).body.error === 'already_awarded', 'duplicate award refused');
  const na = await owner.post('/admin/awards', { name_en: 'Best Question', name_ar: 'أفضل سؤال', icon: 'sparkle', color: 'gold' });
  ok(na.status === 200, 'custom award created');
  ok((await owner.post('/admin/announcements', { title: 'Welcome', body: 'Meeting tonight' })).status === 200, 'announcement sent');
  ok((await sara.get('/notifications')).body.some(n => n.kind === 'announcement'), 'members receive the announcement');
  const csv = await owner.get('/admin/export/meeting/' + mt.id);
  ok(csv.status === 200 && typeof csv.body === 'string' && csv.body.includes('Ali Ahmad'), 'meeting CSV export');
  ok((await noor.get('/admin/export/members')).status === 403, 'export needs the reports area');
  const audit = (await owner.get('/admin/audit')).body;
  ok(audit.some(r => r.action === 'booking.complete') && audit.some(r => r.action === 'admin.appoint') && audit.some(r => r.action === 'poll.publish'), 'audit log records admin actions');
  ok((await noor.get('/admin/audit')).body.every(r => r.actor_id === noorId), 'admins see only their own audit entries');
  const db = new DatabaseSync(join(data, 'club.db'));
  let blocked = false; try { db.exec('DELETE FROM audit'); } catch { blocked = true; }
  ok(blocked, 'audit log cannot be deleted');
  blocked = false; try { db.exec("UPDATE users SET role = 'super_admin' WHERE email = 'ali@club.test'"); } catch { blocked = true; }
  ok(blocked, 'database refuses a second super admin');
  db.close();

  section('Meeting lifecycle & history');
  const nm = await owner.post('/admin/meetings', { title_en: 'Third Meeting', title_ar: 'الاجتماع الثالث', date: day(14), time: '19:00' });
  ok(nm.status === 200, 'new meeting created');
  ok((await ali.get('/meetings/' + nm.body.id)).body.cards.length === 8, 'new meeting gets the official roles');
  await owner.patch('/admin/meetings/' + nm.body.id, { booking_open: false });
  const r3 = (await ali.get('/meetings/' + nm.body.id)).body.roles.find(r => r.role_key === 'moderator');
  ok((await ali.post(`/meetings/${nm.body.id}/roles/${r3.id}/book`)).body.error === 'booking_closed', 'closed booking refused');
  await owner.patch('/admin/meetings/' + mt.id, { status: 'completed', results: 'Proposition won 3–2' });
  ok((await sara.get('/meetings?scope=past')).body.some(m => m.id === mt.id), 'completed meeting in history');
  await owner.patch('/admin/meetings/' + nm.body.id, { status: 'archived' });
  ok((await ali.get('/meetings/' + nm.body.id)).status === 404, 'archived meeting hidden from members');

  section('View as a member');
  owner.cookies.view = 'member'; const vm = (await owner.get('/me')).body;
  ok(vm.role === 'member' && vm.member_view === true && vm.name === (await owner.get('/me')).body.name, 'the owner can look at the site as a member');
  ok((await owner.get('/admin/overview')).status === 403 && (await owner.post(`/admin/members/${noorId}/role`, { role: 'member' })).status === 403, 'admin pages and actions are really closed meanwhile');
  delete owner.cookies.view; const vo = (await owner.get('/me')).body; ok(vo.role === 'super_admin' && !vo.member_view && (await owner.get('/admin/overview')).status === 200, 'and everything is back afterwards');
  for (const v of ['admin', 'super_admin', 'member']) { sara.cookies.view = v; ok((await sara.get('/me')).body.role === 'member' && (await sara.get('/admin/overview')).status === 403, `a member gains nothing from it (${v})`); } delete sara.cookies.view;

  section('Static pages');
  for (const p of ['/', '/app/main.js', '/app/app.css', '/tokens.css', '/session.html', '/design.html']) ok((await fetch(base + p)).status === 200, 'serves ' + p);
  ok((await fetch(base + '/server/db.js')).status === 404, 'server code is not served');
  ok((await fetch(base + '/app/../server/db.js')).status === 404, 'path traversal blocked');
} catch (e) {
  failed++; console.error('\nTest crashed:', e);
} finally {
  srv.kill();
  rmSync(data, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (srvErr.trim()) console.log('server stderr:\n' + srvErr.slice(0, 2000));
  process.exit(failed ? 1 : 0);
}
