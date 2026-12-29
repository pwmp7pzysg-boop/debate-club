// Session roles: one card per role, one-tap booking, the judging panel and the random team draw.
// Every place (general page, profile, admin, arena) reads and writes the same bookings, so they can never disagree.
'use strict';
const crypto = require('node:crypto');
const { CARDS } = require('./db');

const LIVE = "('pending','confirmed','completed')";
const GRACE_MS = 60 * 60 * 1000; // a booking made by mistake can always be undone within an hour
const PROP = ['prop_1', 'prop_2', 'prop_3'], OPP = ['opp_1', 'opp_2', 'opp_3'];
const cardOf = new Map(); for (const c of CARDS) for (const k of [...c.slots, ...c.seats]) cardOf.set(k, c);
const teamOf = key => PROP.includes(key) ? 'prop' : OPP.includes(key) ? 'opp' : null;
const TEAM = { prop: ['the Proposition team', 'فريق الموالاة'], opp: ['the Opposition team', 'فريق المعارضة'] };

// Booked in one tap like any other role, but their powers wait until an admin approves the person.
const KEY_ROLES = ['moderator', 'coordinator'];

module.exports = ({ route, db, tx, need, needArea, bad, forbid, notFound, L, now, int, guard }) => {
  const meetingRow = id => db.prepare('SELECT * FROM meetings WHERE id = ?').get(int(id, 'id')) || notFound();
  const drawRow = mid => db.prepare('SELECT * FROM team_draws WHERE meeting_id = ?').get(mid);
  const isToday = m => m.date === L.kuwaitToday();
  const rowsOf = mid => db.prepare(`SELECT mr.id, mr.role_key, mr.fixed_name, rt.name_en, rt.name_ar, rt.grp, rt.kind, rt.duty_en, rt.duty_ar, p.points,
      b.id AS booking_id, b.status AS booking_status, b.user_id, b.verified, b.created_at AS booked_at, u.name AS user_name, u.avatar AS user_avatar, u.theme AS user_theme
    FROM meeting_roles mr JOIN role_types rt ON rt.key = mr.role_key LEFT JOIN point_rules p ON p.key = rt.rule_key
    LEFT JOIN bookings b ON b.meeting_role_id = mr.id AND b.status IN ${LIVE} LEFT JOIN users u ON u.id = b.user_id
    WHERE mr.meeting_id = ? ORDER BY rt.sort`).all(mid);

  // The places of one card: who holds one, and which are still free. Seats in the two teams only open once the teams are published.
  function places(rows, card, published) {
    const mine = rows.filter(r => cardOf.get(r.role_key) === card), taken = mine.filter(r => r.booking_id);
    const pool = card.key === 'debater' && published ? [...PROP, ...OPP] : card.slots;
    return { taken, free: mine.filter(r => !r.booking_id && pool.includes(r.role_key)).slice(0, Math.max(0, card.cap - taken.length)) };
  }

  // Whoever booked a key role, approved or not. It gives no powers: use managerOf and timekeeperOf for those.
  const bookedBy = (mid, key) => db.prepare(`SELECT b.id, b.user_id, b.verified, u.name FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN users u ON u.id = b.user_id
    WHERE b.meeting_id = ? AND mr.role_key = ? AND b.status IN ('confirmed','completed') AND u.status = 'active'`).get(mid, key);
  const approved = (mid, key) => { const b = bookedBy(mid, key); return b && b.verified ? b : undefined; };
  const managerOf = mid => approved(mid, 'moderator');
  // An admin holding one of these roles is approved by the club owner only, so that no admin can approve themselves or one another.
  const canApprove = (actor, target, roleKey) => !KEY_ROLES.includes(roleKey) || actor.role === 'super_admin' || target.role === 'member';
  // The approved session manager runs their own session; admins of bookings can run any.
  const canRun = (u, m) => !!u && (L.hasArea(u, 'bookings') || managerOf(m.id)?.user_id === u.id);
  // Standing in for the president: the session manager, on the day, for that session only.
  const actingOf = m => { const b = m.acting_booking_id && managerOf(m.id); return b && b.id === m.acting_booking_id ? b : null; };
  const actsFor = (u, mid) => { const m = u && db.prepare('SELECT * FROM meetings WHERE id = ?').get(mid); return !!m && isToday(m) && m.status === 'scheduled' && actingOf(m)?.user_id === u.id; };
  const canRunVotes = (u, mid) => L.hasArea(u, 'voting') || actsFor(u, mid);
  // Anyone can book these two roles in one tap, so their powers wait until an admin has approved the person.
  const holds = (u, mid, key) => !!u && !!db.prepare(`SELECT 1 FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id
    WHERE b.meeting_id = ? AND b.user_id = ? AND mr.role_key = ? AND b.verified = 1 AND b.status IN ('confirmed','completed')`).get(mid, u.id, key);
  // The count is secret until it is announced: only the approved timekeeper of that session sees it, from the day itself on.
  // Nobody else does, admins and the club owner included. Announcing the result is therefore theirs too.
  const timekeeperOf = mid => approved(mid, 'coordinator');
  const canSeeVotes = (u, mid) => { const m = u && db.prepare('SELECT * FROM meetings WHERE id = ?').get(mid); return !!m && m.status !== 'archived' && m.date <= L.kuwaitToday() && timekeeperOf(mid)?.user_id === u.id; };
  // Preparing the votes: voting admins, whoever stands in for the president, and the timekeeper.
  const canSetVotes = (u, mid) => canRunVotes(u, mid) || canSeeVotes(u, mid);
  // The vote counter opens and closes the votes on the day, without seeing the count.
  const canCountVotes = (u, mid) => { if (canSetVotes(u, mid)) return true; const m = u && db.prepare('SELECT * FROM meetings WHERE id = ?').get(mid); return !!m && isToday(m) && m.status === 'scheduled' && holds(u, mid, 'vote_counter'); };
  const verdictOf = mid => db.prepare('SELECT v.winner, v.reason, v.decided_at, v.best_user_id, u.name AS best_name, u.avatar AS best_avatar, u.theme AS best_theme, d.name AS decided_by FROM verdicts v LEFT JOIN users u ON u.id = v.best_user_id JOIN users d ON d.id = v.decided_by WHERE v.meeting_id = ?').get(mid);
  const canDecide = (u, m) => m.status !== 'archived' && m.date <= L.kuwaitToday() && holds(u, m.id, 'chief_judge');

  const start = m => L.meetingStart(m);
  const cutoff = () => Number(L.setting(db, 'cancel_cutoff_hours')) * 3600e3;
  const canCancel = (b, m) => b.status === 'pending' || (b.status === 'confirmed' && (start(m) - Date.now() >= cutoff() || (start(m) > Date.now() && Date.now() - Date.parse(b.created_at) < GRACE_MS)));

  function board(m, viewer) {
    const rows = rowsOf(m.id), d = drawRow(m.id), published = d?.status === 'published', admin = L.hasArea(viewer, 'bookings');
    const show = new Set(), cards = [];
    for (const c of CARDS) {
      const { taken, free } = places(rows, c, published), first = rows.find(r => cardOf.get(r.role_key) === c && r.points != null);
      if (c.key === 'president') { const p = rows.find(r => r.role_key === 'president'); if (p) { show.add(p.id); cards.push({ key: c.key, name_en: c.en, name_ar: c.ar, duty_en: p.duty_en, duty_ar: p.duty_ar, fixed_name: p.fixed_name, capacity: 1, taken: 1, free: 0, members: [] }); } continue; }
      for (const r of [...taken, ...free]) show.add(r.id);
      cards.push({ key: c.key, name_en: c.en, name_ar: c.ar, duty_en: c.duty[0], duty_ar: c.duty[1], points: first ? first.points : null, capacity: c.cap, taken: taken.length, free: free.length,
        mine: !!viewer && taken.some(r => r.user_id === viewer.id),
        // Names are for signed-in members only.
        members: !viewer ? [] : taken.filter(r => r.booking_status !== 'pending' || r.user_id === viewer.id || admin)
          .map(r => ({ id: r.user_id, name: r.user_name, avatar: r.user_avatar, theme: r.user_theme, chief: r.role_key === 'chief_judge', team: teamOf(r.role_key), booking_id: canRun(viewer, m) ? r.booking_id : undefined })) });
    }
    const roles = rows.filter(r => show.has(r.id)).map(r => {
      const mine = viewer && r.user_id === viewer.id, fixed = r.role_key === 'president', c = cardOf.get(r.role_key);
      const who = ['confirmed', 'completed'].includes(r.booking_status) || mine || admin;
      return { id: r.id, role_key: r.role_key, card: c.key, name_en: r.name_en, name_ar: r.name_ar, grp: /^debater/.test(r.role_key) ? 'debate' : r.grp, kind: r.kind, bookable: !fixed, duty_en: r.duty_en, duty_ar: r.duty_ar,
        points: r.points, fixed_name: r.fixed_name, state: fixed ? 'fixed' : r.booking_id ? r.booking_status : 'available', mine: !!mine, verified: mine || admin ? !!r.verified : undefined,
        booking_id: mine || admin ? r.booking_id : null, member: who && r.user_id ? { id: r.user_id, name: r.user_name, avatar: r.user_avatar } : null };
    });
    return { rows, roles, cards, draw: d, published };
  }
  const seatList = (rows, keys) => keys.map(k => rows.find(r => r.role_key === k)).filter(r => r?.booking_id).map(r => ({ id: r.user_id, name: r.user_name, avatar: r.user_avatar, theme: r.user_theme }));
  const debaters = rows => rows.filter(r => /^debater_/.test(r.role_key) && r.booking_status === 'confirmed');
  function draftOut(d, rows) {
    const list = JSON.parse(d.teams), by = new Map(rows.filter(r => r.booking_id).map(r => [r.booking_id, r])), now6 = debaters(rows).map(r => r.booking_id);
    const side = keys => list.filter(x => keys.includes(x.seat)).map(x => { const r = by.get(x.booking); return r ? { id: r.user_id, name: r.user_name, avatar: r.user_avatar, theme: r.user_theme } : { name: '—' }; });
    return { version: d.version, draws: d.draws, prop: side(PROP), opp: side(OPP), stale: now6.length !== list.length || !list.every(x => now6.includes(x.booking)) };
  }

  function meetingOut(m, viewer) {
    const b = board(m, viewer), run = canRun(viewer, m), my = viewer && b.rows.find(r => r.user_id === viewer.id), act = actingOf(m);
    const out = Object.assign({}, m, { upcoming: m.status === 'scheduled' && m.date >= L.kuwaitToday(), today: isToday(m), roles: b.roles, cards: b.cards });
    delete out.acting_booking_id;
    out.open_roles = b.cards.reduce((s, c) => s + c.free, 0); out.bookable_roles = CARDS.reduce((s, c) => s + (c.key === 'president' ? 0 : c.cap), 0);
    out.teams = { status: b.published ? 'published' : 'none', prop: b.published ? seatList(b.rows, PROP) : [], opp: b.published ? seatList(b.rows, OPP) : [], published_at: b.published ? b.draw.published_at : null };
    out.acting = act ? { id: act.user_id, name: act.name } : null;
    if (my) { const team = teamOf(my.role_key), c = cardOf.get(my.role_key);
      out.my = { booking_id: my.booking_id, status: my.booking_status, card: c.key, name_en: my.role_key === 'chief_judge' ? my.name_en : c.en, name_ar: my.role_key === 'chief_judge' ? my.name_ar : c.ar, team,
        can_cancel: canCancel({ status: my.booking_status, created_at: my.booked_at }, m) }; }
    const v = verdictOf(m.id);
    out.verdict = v ? { winner: v.winner, reason: v.reason, decided_at: v.decided_at, decided_by: v.decided_by, best: v.best_user_id ? { id: v.best_user_id, name: v.best_name, avatar: v.best_avatar, theme: v.best_theme } : null } : null;
    if (out.my) out.my.verified = !!my.verified;
    out.can_decide = !v && b.published && !!viewer && canDecide(viewer, m); out.can_reopen_verdict = !!v && !!viewer && L.hasArea(viewer, 'meetings');
    out.can_count_votes = !!viewer && canCountVotes(viewer, m.id);
    out.can_run = run; out.can_run_votes = !!viewer && canSetVotes(viewer, m.id); out.can_see_votes = !!viewer && canSeeVotes(viewer, m.id); out.is_manager = !!viewer && managerOf(m.id)?.user_id === viewer.id;
    if (run && b.draw?.status === 'draft') out.draft = draftOut(b.draw, b.rows);
    return out;
  }

  // Open to everyone: the schedule and how many places are left. No names, except the club president's.
  route('GET', '/api/public/sessions', () => db.prepare("SELECT * FROM meetings WHERE status = 'scheduled' AND date >= ? ORDER BY date, time NULLS FIRST").all(L.kuwaitToday()).map(m => {
    const b = board(m, null);
    return { id: m.id, title_en: m.title_en, title_ar: m.title_ar, date: m.date, time: m.time, venue: m.venue, topic: m.topic, booking_open: m.booking_open, upcoming: true, today: isToday(m), cards: b.cards, teams: { status: b.published ? 'published' : 'none', prop: [], opp: [] } };
  }));

  const tellAdmins = (skip, en, ar) => { for (const a of db.prepare("SELECT * FROM users WHERE role IN ('admin','super_admin') AND status = 'active'").all()) if (L.hasArea(a, 'bookings') && a.id !== skip) L.notify(db, a.id, 'admin', en, ar, '#/admin/bookings'); };

  // ---------- booking ----------
  function book(u, m, card) {
    if (m.status !== 'scheduled' || m.date < L.kuwaitToday()) bad('meeting_closed');
    if (!card) notFound();
    if (card.key === 'president') bad('not_bookable');
    if (!m.booking_open) bad('booking_closed');
    const rows = rowsOf(m.id), have = rows.find(r => r.user_id === u.id);
    if (have) bad(cardOf.get(have.role_key) === card ? 'already_have_role' : 'already_booked');
    const place = places(rows, card, drawRow(m.id)?.status === 'published').free[0];
    if (!place) bad(card.cap > 1 ? 'role_full' : 'role_taken');
    const waits = !L.hasArea(u, 'bookings') || !canApprove(u, u, place.role_key), key = KEY_ROLES.includes(card.key) && waits;
    const id = Number(db.prepare("INSERT INTO bookings (meeting_role_id, meeting_id, user_id, status, created_at, verified) VALUES (?, ?, ?, 'confirmed', ?, ?)")
      .run(place.id, m.id, u.id, now(), waits ? 0 : 1).lastInsertRowid);
    L.notify(db, u.id, 'booking', `Booked: ${card.en} — ${m.title_en}.`, `تم حجز دورك: ${card.ar} — ${m.title_ar}.`, `#/book/${m.id}`);
    tellAdmins(u.id, `${u.name} booked ${card.en} (${m.title_en}).${key ? ' The role waits for approval.' : ''}`, `${u.name} حجز دور ${card.ar} (${m.title_ar}).${key ? ' الدور بانتظار الاعتماد.' : ''}`);
    return { id, status: 'confirmed', card: card.key, team: teamOf(place.role_key) };
  }
  route('POST', '/api/meetings/:id/book', ctx => { const u = need(ctx); guard.take('book', u.id, 40); return tx(() => book(u, meetingRow(ctx.params.id), CARDS.find(c => c.key === ctx.body.role)))(); });
  // The same booking, addressed by a place instead of a card.
  route('POST', '/api/meetings/:id/roles/:roleId/book', ctx => {
    const u = need(ctx); guard.take('book', u.id, 40); // each booking tells the admins
    return tx(() => {
      const m = meetingRow(ctx.params.id), mr = db.prepare('SELECT role_key FROM meeting_roles WHERE id = ? AND meeting_id = ?').get(int(ctx.params.roleId, 'role'), m.id);
      if (!mr) notFound();
      const c = cardOf.get(mr.role_key); if (!c.slots.includes(mr.role_key)) bad('not_bookable');
      return book(u, m, c);
    })();
  });
  route('POST', '/api/bookings/:id/cancel', ctx => {
    const u = need(ctx);
    return tx(() => {
      const b = db.prepare('SELECT b.*, mr.role_key FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id WHERE b.id = ?').get(int(ctx.params.id, 'id'));
      if (!b || b.user_id !== u.id) notFound();
      if (!['pending', 'confirmed'].includes(b.status)) bad('cannot_cancel');
      const m = meetingRow(b.meeting_id), c = cardOf.get(b.role_key);
      if (!canCancel(b, m)) bad('too_late_to_cancel');
      db.prepare("UPDATE bookings SET status = 'cancelled', decided_at = ? WHERE id = ?").run(now(), b.id);
      tellAdmins(u.id, `${u.name} cancelled ${c.en} (${m.title_en}).`, `${u.name} ألغى حجز دور ${c.ar} (${m.title_ar}).`);
      L.notify(db, u.id, 'booking', `Booking cancelled: ${c.en} — ${m.title_en}.`, `أُلغي حجزك لدور ${c.ar} — ${m.title_ar}.`, `#/book/${m.id}`);
      const boss = bookedBy(m.id, 'moderator');
      if (boss && boss.user_id !== u.id) L.notify(db, boss.user_id, 'booking', `${u.name} cancelled ${c.en} (${m.title_en}).`, `${u.name} ألغى حجز دور ${c.ar} (${m.title_ar}).`, `#/book/${m.id}`);
      return { ok: true };
    })();
  });

  // ---------- running a session ----------
  const runner = (ctx) => { const u = need(ctx), m = meetingRow(ctx.params.id); if (!canRun(u, m)) forbid(); if (m.status !== 'scheduled') bad('meeting_closed'); return { u, m }; };
  const move = (bookingId, mid, key) => {
    const to = db.prepare('SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = ?').get(mid, key);
    db.prepare('UPDATE bookings SET meeting_role_id = ? WHERE id = ?').run(to.id, bookingId);
  };

  route('POST', '/api/meetings/:id/booking', ctx => tx(() => {
    const { u, m } = runner(ctx), open = ctx.body.open ? 1 : 0;
    db.prepare('UPDATE meetings SET booking_open = ? WHERE id = ?').run(open, m.id);
    L.audit(db, u.id, open ? 'session.booking_open' : 'session.booking_close', `meeting:${m.id}`, {});
    return { ok: true };
  })());

  // One of the judges becomes chief judge, and the previous chief takes the place they leave.
  route('POST', '/api/meetings/:id/chief', ctx => tx(() => {
    const { u, m } = runner(ctx), rows = rowsOf(m.id), judges = rows.filter(r => r.booking_id && r.grp === 'judging' && r.kind === 'judge'), pick = judges.find(r => r.booking_id === int(ctx.body.bookingId, 'bookingId'));
    if (!pick) bad('not_a_judge');
    const old = judges.find(r => r.role_key === 'chief_judge');
    if (old === pick) return { ok: true };
    if (pick.booking_status !== 'confirmed' || (old && old.booking_status !== 'confirmed')) bad('already_completed');
    // Private judging files follow the approval, so a new chief needs an admin's approval again.
    if (old) move(old.booking_id, m.id, 'judge_3');
    move(pick.booking_id, m.id, 'chief_judge');
    if (!L.hasArea(u, 'bookings')) db.prepare('UPDATE bookings SET verified = 0 WHERE id = ?').run(pick.booking_id);
    if (old) { move(old.booking_id, m.id, pick.role_key); L.notify(db, old.user_id, 'booking', `You are now a judge at ${m.title_en}; ${pick.user_name} is the chief judge.`, `أنت الآن محكم في ${m.title_ar}، ورئيس المحكمين هو ${pick.user_name}.`, `#/book/${m.id}`); }
    L.notify(db, pick.user_id, 'booking', `You are the chief judge at ${m.title_en}.`, `تم اختيارك رئيساً للمحكمين في ${m.title_ar}.`, `#/book/${m.id}`);
    L.audit(db, u.id, 'session.chief_judge', `meeting:${m.id}`, { user: pick.user_id, replaced: old ? old.user_id : null });
    return { ok: true };
  })());

  // The draw: random, on the day, six debaters. Nobody but the people running the session sees it before it is published.
  route('POST', '/api/meetings/:id/teams/draw', ctx => tx(() => {
    const { u, m } = runner(ctx), d = drawRow(m.id);
    if (!isToday(m)) bad('draw_not_today');
    if (d?.status === 'published') bad('teams_published');
    const list = debaters(rowsOf(m.id));
    if (list.length !== 6) bad('need_six_debaters');
    for (let i = list.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [list[i], list[j]] = [list[j], list[i]]; }
    const teams = list.map((r, i) => ({ booking: r.booking_id, user: r.user_id, seat: [...PROP, ...OPP][i] })), version = crypto.randomBytes(8).toString('hex');
    db.prepare(`INSERT INTO team_draws (meeting_id, status, teams, version, draws, drawn_by, drawn_at) VALUES (?, 'draft', ?, ?, 1, ?, ?)
      ON CONFLICT(meeting_id) DO UPDATE SET teams = excluded.teams, version = excluded.version, draws = team_draws.draws + 1, drawn_by = excluded.drawn_by, drawn_at = excluded.drawn_at`).run(m.id, JSON.stringify(teams), version, u.id, now());
    L.audit(db, u.id, 'teams.draw', `meeting:${m.id}`, { teams });
    return draftOut(drawRow(m.id), rowsOf(m.id));
  })());
  route('POST', '/api/meetings/:id/teams/publish', ctx => tx(() => {
    const { u, m } = runner(ctx), d = drawRow(m.id);
    if (d?.status === 'published') bad('teams_published');
    if (!d) bad('no_draw');
    if (!isToday(m)) bad('draw_not_today');
    // Only the exact draw the manager is looking at can be confirmed, and only if the six debaters are still the same.
    if (ctx.body.version !== d.version || draftOut(d, rowsOf(m.id)).stale) bad('draw_outdated');
    const teams = JSON.parse(d.teams);
    for (const x of teams) move(x.booking, m.id, x.seat);
    db.prepare("UPDATE team_draws SET status = 'published', published_by = ?, published_at = ? WHERE meeting_id = ?").run(u.id, now(), m.id);
    for (const x of teams) { const [en, ar] = TEAM[teamOf(x.seat)]; L.notify(db, x.user, 'booking', `You are on ${en} at ${m.title_en}.`, `أنت في ${ar} في ${m.title_ar}.`, `#/teams/${m.id}`); }
    L.audit(db, u.id, 'teams.publish', `meeting:${m.id}`, { teams });
    return { ok: true };
  })());
  // Published teams are final for the session manager. A bookings admin can undo a mistake before any debater is marked as done.
  route('POST', '/api/meetings/:id/teams/reset', ctx => tx(() => {
    const u = needArea(ctx, 'bookings'), m = meetingRow(ctx.params.id), d = drawRow(m.id);
    if (m.status !== 'scheduled') bad('meeting_closed');
    if (d?.status !== 'published') bad('no_draw');
    const seated = rowsOf(m.id).filter(r => teamOf(r.role_key) && r.booking_id);
    if (seated.some(r => r.booking_status === 'completed')) bad('already_completed');
    seated.forEach((r, i) => move(r.booking_id, m.id, `debater_${i + 1}`));
    db.prepare('DELETE FROM team_draws WHERE meeting_id = ?').run(m.id);
    for (const r of seated) L.notify(db, r.user_id, 'booking', `The teams at ${m.title_en} will be drawn again.`, `سيُعاد سحب الفرق في ${m.title_ar}.`, `#/book/${m.id}`);
    L.audit(db, u.id, 'teams.reset', `meeting:${m.id}`, { teams: seated.map(r => ({ user: r.user_id, seat: r.role_key })) });
    return { ok: true };
  })());

  route('POST', '/api/meetings/:id/acting', ctx => tx(() => {
    const u = need(ctx), m = meetingRow(ctx.params.id), boss = managerOf(m.id), on = !!ctx.body.on;
    if (boss?.user_id !== u.id && !(u.role === 'super_admin' && !on)) forbid();
    if (on && (m.status !== 'scheduled' || !isToday(m))) bad('acting_not_today');
    db.prepare('UPDATE meetings SET acting_booking_id = ? WHERE id = ?').run(on ? boss.id : null, m.id);
    const owner = db.prepare("SELECT id FROM users WHERE role = 'super_admin'").get();
    if (on && owner && owner.id !== u.id) L.notify(db, owner.id, 'admin', `${u.name} is standing in for the club president at ${m.title_en}.`, `${u.name} يتولى مهام رئيس النادي في ${m.title_ar}.`, `#/book/${m.id}`);
    L.audit(db, u.id, on ? 'session.acting_on' : 'session.acting_off', `meeting:${m.id}`, {});
    return { ok: true };
  })());

  // The judges' decision: the chief judge records the winning team, the best official speaker and why. It is final once announced;
  // an admin of sessions can reopen it, and both steps are in the audit log. It never changes scores, votes or points.
  route('POST', '/api/meetings/:id/verdict', ctx => tx(() => {
    const u = need(ctx), m = meetingRow(ctx.params.id), b = ctx.body;
    if (!canDecide(u, m)) forbid();
    if (verdictOf(m.id)) bad('verdict_final');
    if (drawRow(m.id)?.status !== 'published') bad('teams_not_drawn');
    if (!['prop', 'opp'].includes(b.winner)) bad('invalid_winner');
    const reason = String(b.reason ?? '').trim(); if (!reason) bad('verdict_reason'); if (reason.length > 1000) bad('too_long_reason');
    const best = b.bestUserId ? int(b.bestUserId, 'bestUserId') : null;
    if (best && !rowsOf(m.id).some(r => r.user_id === best && teamOf(r.role_key))) bad('not_a_debater');
    db.prepare('INSERT INTO verdicts (meeting_id, winner, best_user_id, reason, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?)').run(m.id, b.winner, best, reason, u.id, now());
    const [en, ar] = TEAM[b.winner];
    for (const r of rowsOf(m.id)) if (r.user_id && r.user_id !== u.id && teamOf(r.role_key)) L.notify(db, r.user_id, 'booking', `The judges’ decision at ${m.title_en}: ${en}.`, `قرار المحكمين في ${m.title_ar}: ${ar}.`, `#/book/${m.id}`);
    L.audit(db, u.id, 'verdict.announce', `meeting:${m.id}`, { winner: b.winner, best });
    return { ok: true };
  })());
  route('POST', '/api/meetings/:id/verdict/reopen', ctx => tx(() => {
    const u = needArea(ctx, 'meetings'), m = meetingRow(ctx.params.id), v = verdictOf(m.id);
    if (!v) notFound();
    db.prepare('DELETE FROM verdicts WHERE meeting_id = ?').run(m.id);
    const chief = rowsOf(m.id).find(r => r.role_key === 'chief_judge' && r.user_id);
    if (chief) L.notify(db, chief.user_id, 'booking', `The judges’ decision at ${m.title_en} was reopened.`, `أُعيد فتح قرار المحكمين في ${m.title_ar}.`, `#/book/${m.id}`);
    L.audit(db, u.id, 'verdict.reopen', `meeting:${m.id}`, { winner: v.winner, best: v.best_user_id, reason: v.reason });
    return { ok: true };
  })());

  // Can an admin put somebody in this place? Returns the reason if not.
  function assignRefusal(mr, mid) {
    if (mr.role_key === 'president') return 'not_bookable';
    const c = cardOf.get(mr.role_key), pub = drawRow(mid)?.status === 'published';
    if (c.key === 'debater' && !!teamOf(mr.role_key) !== pub) return pub ? 'teams_published' : 'teams_not_drawn';
    return places(rowsOf(mid), c, pub).taken.filter(r => r.id !== mr.id).length >= c.cap ? 'role_full' : null;
  }
  // Key roles nobody has approved yet: the admins who can approve them hear about it the day before and on the day.
  // A role booked that same day needs no reminder: the booking itself told them.
  function remindApprovals() {
    const today = L.kuwaitToday(), tomorrow = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10);
    const rows = db.prepare(`SELECT b.id, b.created_at, mr.role_key, m.date, m.title_en, m.title_ar, u.name, u.role FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id
      JOIN meetings m ON m.id = b.meeting_id JOIN users u ON u.id = b.user_id
      WHERE b.status = 'confirmed' AND b.verified = 0 AND m.status = 'scheduled' AND u.status = 'active' AND m.date IN (?, ?) AND mr.role_key IN (${KEY_ROLES.map(() => '?').join()})`).all(today, tomorrow, ...KEY_ROLES);
    if (!rows.length) return;
    const admins = db.prepare("SELECT * FROM users WHERE role IN ('admin','super_admin') AND status = 'active'").all().filter(a => L.hasArea(a, 'bookings'));
    for (const r of rows) {
      if (new Date(Date.parse(r.created_at) + 3 * 3600e3).toISOString().slice(0, 10) === today) continue;
      const c = cardOf.get(r.role_key), on = r.date === today;
      for (const a of admins) if (canApprove(a, r, r.role_key))
        L.notify(db, a.id, 'admin', `${r.name} is still waiting for approval as ${c.en}: ${r.title_en} is ${on ? 'today' : 'tomorrow'}.`, `${r.name} ما زال دوره (${c.ar}) بانتظار الاعتماد: ${r.title_ar} ${on ? 'اليوم' : 'غداً'}.`, '#/admin/bookings', `approve:${r.id}:${today}:${a.id}`);
    }
  }

  return { board, meetingOut, canSetVotes, canCountVotes, canSeeVotes, timekeeperOf, bookedBy, canApprove, remindApprovals, KEY_ROLES, assignRefusal };
};
