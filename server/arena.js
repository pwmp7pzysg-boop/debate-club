// ميدان الحجة — debate arena: motion bank, live debate rooms (phone ↔ laptop by a 4-digit code), tournaments.
const crypto = require('node:crypto');
const MOTIONS = require('./motions');

const CATS = ['social', 'political', 'economic', 'environment', 'history', 'sports', 'tech', 'education', 'health', 'ethics', 'culture'];
const ROOM_HOURS = 12;

module.exports = function arena({ route, db, cloud, tx, need, bad, forbid, notFound, HttpError, L, now, str, int, deviceId, newDevice, ipOf, lineOfReq, guard }) {
  if (!db.ready) db.exec(`
  CREATE TABLE IF NOT EXISTS motions (
    id INTEGER PRIMARY KEY, text TEXT NOT NULL, cats TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'approved',
    submitted_by INTEGER REFERENCES users(id), note TEXT, created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS motions_text ON motions(text);
  CREATE TABLE IF NOT EXISTS arena_rooms (
    id INTEGER PRIMARY KEY, code TEXT NOT NULL, token_hash TEXT NOT NULL, owner_id INTEGER REFERENCES users(id),
    title TEXT, motion TEXT, prop TEXT NOT NULL, opp TEXT NOT NULL, speeches TEXT NOT NULL, state TEXT NOT NULL,
    result TEXT, status TEXT NOT NULL DEFAULT 'live', match_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS arena_live_code ON arena_rooms(code) WHERE status = 'live';
  CREATE TABLE IF NOT EXISTS arena_ballots (
    id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES arena_rooms(id) ON DELETE CASCADE, judge TEXT NOT NULL, device TEXT NOT NULL,
    winner TEXT NOT NULL CHECK (winner IN ('prop','opp')), prop_score INTEGER, opp_score INTEGER, best TEXT, note TEXT, created_at INTEGER NOT NULL,
    UNIQUE (room_id, device)
  );
  CREATE TABLE IF NOT EXISTS arena_controllers (room_id INTEGER NOT NULL REFERENCES arena_rooms(id) ON DELETE CASCADE, token_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS arena_controllers_room ON arena_controllers(room_id);
  CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, owner_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS t_teams (id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, name TEXT NOT NULL, members TEXT);
  CREATE TABLE IF NOT EXISTS t_judges (id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS t_rounds (id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, number INTEGER NOT NULL, motion TEXT);
  CREATE TABLE IF NOT EXISTS t_matches (
    id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL REFERENCES t_rounds(id) ON DELETE CASCADE,
    prop_team INTEGER REFERENCES t_teams(id), opp_team INTEGER REFERENCES t_teams(id), judge_id INTEGER REFERENCES t_judges(id),
    winner TEXT CHECK (winner IN ('prop','opp')), prop_score INTEGER, opp_score INTEGER, bye INTEGER NOT NULL DEFAULT 0
  );
  -- Last line of defence for new rows; rows already in the database are left alone.
  CREATE TRIGGER IF NOT EXISTS arena_ballot_scores BEFORE INSERT ON arena_ballots
    WHEN NEW.prop_score NOT BETWEEN 0 AND 100 OR NEW.opp_score NOT BETWEEN 0 AND 100 BEGIN SELECT RAISE(ABORT, 'ballot score out of range'); END;
  CREATE TRIGGER IF NOT EXISTS arena_ballot_no_update BEFORE UPDATE ON arena_ballots BEGIN SELECT RAISE(ABORT, 'a submitted ballot cannot be changed'); END;
  CREATE TRIGGER IF NOT EXISTS t_match_two_teams BEFORE INSERT ON t_matches
    WHEN NEW.prop_team = NEW.opp_team BEGIN SELECT RAISE(ABORT, 'a team cannot meet itself'); END;`);
  // Which live room decided a match, so a corrected room result can correct it but never replaces a score entered by hand.
  if (!db.ready && !db.prepare('PRAGMA table_info(t_matches)').all().some(c => c.name === 'result_room')) db.exec('ALTER TABLE t_matches ADD COLUMN result_room INTEGER');

  // Seed the motion bank once (new motions in motions.js are added on later starts).
  const ins = db.prepare("INSERT OR IGNORE INTO motions (text, cats, status, created_at) VALUES (?, ?, 'approved', ?)");
  if (!db.ready) for (const [text, cats] of MOTIONS) ins.run(text, JSON.stringify(cats), now());

  const sha = s => crypto.createHash('sha256').update(s).digest('hex');
  const canModerate = u => L.hasArea(u, 'meetings');

  // ---------- simple per-IP limits (10-minute windows) ----------
  // 'guess' counts only wrong codes, so a full classroom behind one address can keep using a valid one.
  const tries = cloud.map('tries');
  const WINDOW = 10 * 60e3;
  const bucket = (req, kind) => {
    const key = kind + ' ' + lineOfReq(req);
    let t = tries.get(key);
    if (!t || Date.now() - t.at > WINDOW) { t = { n: 0, at: Date.now() }; }
    return t;
  };
  setInterval(() => { for (const [k, t] of tries) if (Date.now() - t.at > WINDOW) tries.delete(k); }, WINDOW).unref();
  const count = (req, kind) => { const t = bucket(req, kind); t.n++; tries.set(kind + ' ' + lineOfReq(req), t); return t.n; };
  function limit(req, kind) { if (count(req, kind) > 60) throw new HttpError(429, 'locked'); }
  // Look something up by its public code; too many wrong codes lock this address for a while.
  function byCode(req, find) {
    const t = bucket(req, 'guess');
    if (t.n >= 60) throw new HttpError(429, 'locked');
    const row = find();
    if (!row) { count(req, 'guess'); notFound(); }
    return row;
  }

  // The laptop's address on the local network, so the pairing screen can tell phones where to go when the site runs on this Mac.
  // Only that machine itself is told; other visitors don't need the address.
  route('GET', '/api/arena/host', (ctx) => {
    if (ipOf.proxied || !/^(::1|(::ffff:)?127\.)/.test(ctx.req.socket.remoteAddress || '')) return { lan: null };
    const port = String(ctx.req.headers.host || '').split(':')[1];
    const ips = Object.values(require('node:os').networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    return { lan: ips.length ? `http://${ips[0]}${port ? ':' + port : ''}` : null };
  });

  // The club's own point values, so the arena never shows different ones.
  route('GET', '/api/arena/points', () => db.prepare('SELECT label_ar, points FROM point_rules ORDER BY sort').all());

  // ================= Motions =================
  route('GET', '/api/arena/motions', () => {
    const rows = db.prepare("SELECT id, text, cats FROM motions WHERE status = 'approved' ORDER BY id DESC").all()
      .map(r => ({ id: r.id, text: r.text, cats: JSON.parse(r.cats) }));
    const counts = Object.fromEntries(CATS.map(c => [c, rows.filter(r => r.cats.includes(c)).length]));
    return { motions: rows, counts, cats: CATS };
  });
  route('POST', '/api/arena/motions/suggest', (ctx) => {
    const u = need(ctx); guard.take('suggest', u.id, 30);
    const lines = (str(ctx.body.text, 20000, 'text') || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!lines.length) bad('missing_text');
    if (lines.length > 50) bad('too_many');
    const cats = (Array.isArray(ctx.body.cats) ? ctx.body.cats : []).filter(c => CATS.includes(c));
    const pending = db.prepare("SELECT COUNT(*) AS n FROM motions WHERE submitted_by = ? AND status = 'pending'").get(u.id).n;
    if (pending + lines.length > 100) bad('too_many');
    let added = 0;
    const q = db.prepare("INSERT OR IGNORE INTO motions (text, cats, status, submitted_by, created_at) VALUES (?, ?, 'pending', ?, ?)");
    for (const t of lines) { if (t.length < 10 || t.length > 300) continue; added += Number(q.run(t, JSON.stringify(cats), u.id, now()).changes); }
    for (const a of db.prepare("SELECT * FROM users WHERE role IN ('admin','super_admin') AND status = 'active'").all())
      if (canModerate(a) && a.id !== u.id && added) L.notify(db, a.id, 'admin', `${u.name} suggested ${added} motion(s) for the arena.`, `اقترح ${u.name} ${added} قضية لميدان الحجة.`, '/arena/#/motions/review');
    return { added };
  });
  route('GET', '/api/arena/motions/pending', (ctx) => {
    const u = need(ctx); if (!canModerate(u)) forbid();
    return db.prepare("SELECT m.id, m.text, m.cats, m.created_at, u.name AS by_name FROM motions m LEFT JOIN users u ON u.id = m.submitted_by WHERE m.status = 'pending' ORDER BY m.id")
      .all().map(r => Object.assign(r, { cats: JSON.parse(r.cats) }));
  });
  route('POST', '/api/arena/motions/:id/:action', (ctx) => {
    const u = need(ctx); if (!canModerate(u)) forbid();
    const m = db.prepare('SELECT * FROM motions WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!m) notFound();
    const action = ctx.params.action;
    if (action === 'approve' || action === 'reject') {
      const cats = Array.isArray(ctx.body.cats) ? ctx.body.cats.filter(c => CATS.includes(c)) : JSON.parse(m.cats);
      const text = ctx.body.text !== undefined ? str(ctx.body.text, 300, 'text', { required: true }) : m.text;
      db.prepare('UPDATE motions SET status = ?, cats = ?, text = ? WHERE id = ?').run(action === 'approve' ? 'approved' : 'rejected', JSON.stringify(cats), text, m.id);
      L.audit(db, u.id, `motion.${action}`, `motion:${m.id}`, text !== m.text ? { from: m.text, to: text } : {});
      return { ok: true };
    }
    if (action === 'delete') { db.prepare("UPDATE motions SET status = 'rejected' WHERE id = ?").run(m.id); L.audit(db, u.id, 'motion.remove', `motion:${m.id}`, {}); return { ok: true }; }
    notFound();
  });

  // ================= Live rooms =================
  const streams = new Map(); // code -> Set(res)
  const watching = new Map(); // line -> open streams
  const roomRow = code => {
    const r = db.prepare("SELECT * FROM arena_rooms WHERE code = ? AND status IN ('live','done') ORDER BY id DESC LIMIT 1").get(String(code));
    if (!r || Date.now() - r.updated_at > ROOM_HOURS * 3600e3) return null;
    return r;
  };
  // Devices asking to control a room: room id -> [{ id, hash, pin, at }]. Kept in memory: after a restart the phone simply asks again.
  const asks = cloud.map('asks');
  const ASK_MS = 2 * 60e3;
  const pending = r => {
    const all = asks.get(r.id) || [], list = all.filter(a => Date.now() - a.at < ASK_MS);
    if (list.length !== all.length) { if (list.length) asks.set(r.id, list); else asks.delete(r.id); }
    return list;
  };
  const ballotsOf = r => db.prepare('SELECT judge, winner, prop_score, opp_score, best, note FROM arena_ballots WHERE room_id = ? ORDER BY id').all(r.id);
  // Until the result is announced, the room only tells how many ballots arrived, not what they say.
  const roomOut = r => {
    const ballots = r.status === 'done' ? ballotsOf(r) : ballotsOf(r).map(() => ({ hidden: true }));
    return { code: r.code, title: r.title, motion: r.motion, prop: r.prop, opp: r.opp, speeches: JSON.parse(r.speeches), state: JSON.parse(r.state),
      result: r.result ? JSON.parse(r.result) : null, status: r.status, match_id: r.match_id, created: r.created_at, ballots, asking: pending(r).length, now: Date.now() };
  };
  const broadcast = code => {
    const set = streams.get(code); if (!set) return;
    const r = roomRow(code); const payload = `data: ${JSON.stringify(r ? roomOut(r) : { gone: true })}\n\n`;
    for (const res of set) res.write(payload);
  };
  function cleanSpeeches(list) {
    if (!Array.isArray(list) || !list.length || list.length > 20) bad('invalid_speeches');
    if (list.some(s => !s || typeof s !== 'object')) bad('invalid_speeches');
    return list.map((s, i) => ({
      id: str(s.id, 12, 'id') || 's' + i,
      side: ['prep', 'prop', 'opp', 'free'].includes(s.side) ? s.side : 'free',
      label: str(s.label, 60, 'label', { required: true }),
      sec: int(s.sec, 'sec', 10, 3600),
    }));
  }
  function newCode() {
    for (let k = 0; k < 50; k++) {
      const c = String(crypto.randomInt(0, 10000)).padStart(4, '0');
      if (!roomRow(c) && !db.prepare("SELECT 1 FROM arena_rooms WHERE code = ? AND status = 'live'").get(c)) return c;
    }
    throw new HttpError(503, 'busy');
  }
  function createRoom({ title, motion, prop, opp, speeches, ownerId, matchId }) {
    // Free codes of rooms idle for too long.
    db.prepare("UPDATE arena_rooms SET status = 'expired' WHERE status IN ('live','done') AND updated_at < ?").run(Date.now() - ROOM_HOURS * 3600e3);
    const code = newCode(), token = crypto.randomBytes(24).toString('hex');
    const state = { i: 0, running: false, startedAt: 0, pausedTotal: 0, pausedAt: 0 };
    db.prepare(`INSERT INTO arena_rooms (code, token_hash, owner_id, title, motion, prop, opp, speeches, state, match_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(code, sha(token), ownerId, title, motion, prop, opp, JSON.stringify(speeches), JSON.stringify(state), matchId || null, Date.now(), Date.now());
    return { code, token };
  }
  route('POST', '/api/arena/rooms', (ctx) => {
    const b = ctx.body;
    limit(ctx.req, 'create'); guard.take('rooms', lineOfReq(ctx.req), 120, 3600e3); // there are only 10,000 room codes for everybody
    const same = v => typeof v === 'string' && v.trim();
    if (same(b.prop) && same(b.prop) === same(b.opp)) bad('same_team');
    const out = createRoom({
      title: str(b.title, 120, 'title'), motion: str(b.motion, 300, 'motion'),
      prop: str(b.prop || 'الموالاة', 60, 'prop', { required: true }), opp: str(b.opp || 'المعارضة', 60, 'opp', { required: true }),
      speeches: cleanSpeeches(b.speeches), ownerId: ctx.user ? ctx.user.id : null,
    });
    return Object.assign(out, { room: roomOut(roomRow(out.code)) });
  });
  route('GET', '/api/arena/rooms/:code', (ctx) => {
    return roomOut(byCode(ctx.req, () => roomRow(ctx.params.code)));
  });
  function addController(r) {
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO arena_controllers (room_id, token_hash, created_at) VALUES (?, ?, ?)').run(r.id, sha(token), Date.now());
    return token;
  }
  // The code alone only lets a device ask for control. Whoever already controls the room allows it, after comparing the two-digit number on both screens.
  route('POST', '/api/arena/rooms/:code/pair', (ctx) => {
    const r = byCode(ctx.req, () => roomRow(ctx.params.code));
    if (r.status !== 'live') notFound();
    if (db.prepare('SELECT COUNT(*) AS n FROM arena_controllers WHERE room_id = ?').get(r.id).n >= 20) bad('too_many');
    limit(ctx.req, 'pair');
    const list = pending(r);
    if (list.length >= 8) bad('too_many');
    let pin; do pin = String(crypto.randomInt(10, 100)); while (list.some(a => a.pin === pin));
    const token = crypto.randomBytes(24).toString('hex');
    asks.set(r.id, [...list, { id: crypto.randomBytes(6).toString('hex'), hash: sha(token), pin, at: Date.now() }]);
    broadcast(r.code);
    return { token, pin };
  });
  const isController = (r, token) => {
    if (!token || typeof token !== 'string') return false;
    const h = sha(token);
    if (h === r.token_hash) return true;
    return !!db.prepare('SELECT 1 FROM arena_controllers WHERE room_id = ? AND token_hash = ?').get(r.id, h);
  };
  const controlled = ctx => {
    const r = byCode(ctx.req, () => roomRow(ctx.params.code));
    if (!isController(r, ctx.body.token)) throw new HttpError(403, 'not_controller');
    return r;
  };
  // The asking device checks its own answer. Its token is worth nothing until someone in control allows it.
  route('POST', '/api/arena/rooms/:code/pair/status', (ctx) => {
    const r = byCode(ctx.req, () => roomRow(ctx.params.code)), token = ctx.body.token;
    if (isController(r, token)) return { status: 'allowed', room: roomOut(r) };
    return { status: typeof token === 'string' && pending(r).some(a => a.hash === sha(token)) ? 'waiting' : 'refused' };
  });
  route('POST', '/api/arena/rooms/:code/asks', (ctx) => ({ asks: pending(controlled(ctx)).map(a => ({ id: a.id, pin: a.pin })) }));
  route('POST', '/api/arena/rooms/:code/asks/:id', (ctx) => {
    const r = controlled(ctx), list = pending(r), a = list.find(x => x.id === ctx.params.id);
    if (typeof ctx.body.allow !== 'boolean') bad('invalid_allow');
    if (!a) notFound();
    if (ctx.body.allow) {
      if (r.status !== 'live') bad('room_closed');
      if (db.prepare('SELECT COUNT(*) AS n FROM arena_controllers WHERE room_id = ?').get(r.id).n >= 20) bad('too_many');
      db.prepare('INSERT INTO arena_controllers (room_id, token_hash, created_at) VALUES (?, ?, ?)').run(r.id, a.hash, Date.now());
    }
    asks.set(r.id, list.filter(x => x !== a));
    broadcast(r.code);
    return { ok: true };
  });
  // What the judges wrote, for the person about to announce the result.
  route('POST', '/api/arena/rooms/:code/ballots', (ctx) => ({ ballots: ballotsOf(controlled(ctx)) }));
  const actor = ctx => ctx.user ? ctx.user.id : null;
  // A finished tournament's results are settled: whoever still holds a room's control can't change them until the organiser reopens it.
  const settled = r => { if (r.match_id && db.prepare("SELECT 1 FROM t_matches m JOIN t_rounds d ON d.id = m.round_id JOIN tournaments t ON t.id = d.tournament_id WHERE m.id = ? AND t.status = 'finished'").get(r.match_id)) bad('tournament_finished'); };
  route('POST', '/api/arena/rooms/:code/control', (ctx) => {
    const r = controlled(ctx);
    const sp = JSON.parse(r.speeches), s = JSON.parse(r.state), t = Date.now();
    if (ctx.body.action === 'reopen') {
      settled(r);
      if (r.status === 'done') tx(() => {
        db.prepare("UPDATE arena_rooms SET status = 'live', result = NULL, updated_at = ? WHERE id = ?").run(t, r.id);
        L.audit(db, actor(ctx), 'arena.reopen', `room:${r.id}`, { code: r.code, match: r.match_id, was: JSON.parse(r.result) });
      })();
      broadcast(r.code);
      return roomOut(roomRow(r.code));
    }
    if (r.status !== 'live') bad('room_closed');
    // `at` is the speech the sender was looking at. If another device has already moved on, the press is out of date: send back the current state.
    if (ctx.body.at !== undefined && int(ctx.body.at, 'at', 0, 20) !== s.i) return roomOut(r);
    const reset = i => Object.assign(s, { i: Math.max(0, Math.min(sp.length - 1, i)), running: false, startedAt: 0, pausedTotal: 0, pausedAt: 0 });
    switch (ctx.body.action) {
      case 'start': if (!s.running) { if (!s.startedAt) { s.startedAt = t; s.pausedTotal = 0; } else s.pausedTotal += t - s.pausedAt; s.running = true; } break;
      case 'pause': if (s.running) { s.running = false; s.pausedAt = t; } break;
      case 'next': reset(s.i + 1); break;
      case 'prev': reset(s.i - 1); break;
      case 'reset': reset(s.i); break;
      case 'jump': reset(int(ctx.body.index, 'index', 0, sp.length - 1)); break;
      case 'adjust': { // add or remove seconds from the current speech
        const d = int(ctx.body.seconds, 'seconds', -600, 600);
        sp[s.i].sec = Math.min(3600, Math.max(10, sp[s.i].sec + d));
        db.prepare('UPDATE arena_rooms SET speeches = ? WHERE id = ?').run(JSON.stringify(sp), r.id); break;
      }
      default: bad('invalid_action');
    }
    db.prepare('UPDATE arena_rooms SET state = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(s), t, r.id);
    broadcast(r.code);
    return roomOut(roomRow(r.code));
  });
  // Both scores or neither: a single score would count as a margin against an empty one in the standings.
  const scores = (b, max) => {
    const sc = v => v === undefined || v === null || v === '' ? null : int(v, 'score', 0, max);
    const ps = sc(b.prop_score), os = sc(b.opp_score);
    if ((ps === null) !== (os === null)) bad('score_incomplete');
    if (ps !== null && ((b.winner === 'prop' && ps < os) || (b.winner === 'opp' && os < ps))) bad('score_mismatch');
    return [ps, os];
  };
  route('POST', '/api/arena/rooms/:code/ballot', (ctx) => {
    const r = byCode(ctx.req, () => roomRow(ctx.params.code));
    limit(ctx.req, 'ballot');
    if (r.status !== 'live') bad('room_closed');
    const b = ctx.body;
    const claimed = str(b.device, 64, 'device', { required: true });
    if (!['prop', 'opp'].includes(b.winner)) bad('invalid_winner');
    const [ps, os] = scores(b, 100);
    const judge = str(b.judge, 60, 'judge', { required: true });
    // One ballot per browser: the cookie set here is checked as well as the ID in the request, which can be made up.
    const dev = deviceId(ctx.req) || newDevice(ctx);
    const seen = db.prepare('SELECT device, judge FROM arena_ballots WHERE room_id = ? ORDER BY id').all(r.id);
    if (seen.some(x => x.device.split(' ').some(d => d === dev || d === claimed))) bad('already_voted');
    if (seen.some(x => x.judge.toLowerCase() === judge.toLowerCase())) bad('duplicate_judge');
    if (seen.length >= 50) bad('too_many');
    try {
      db.prepare('INSERT INTO arena_ballots (room_id, judge, device, winner, prop_score, opp_score, best, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(r.id, judge, `${dev} ${claimed.replace(/\s/g, '')}`, b.winner, ps, os, str(b.best, 60, 'best'), str(b.note, 500, 'note'), Date.now());
    } catch (e) { if (/UNIQUE/.test(e.message)) bad('already_voted'); throw e; }
    db.prepare('UPDATE arena_rooms SET updated_at = ? WHERE id = ?').run(Date.now(), r.id);
    broadcast(r.code);
    return { ok: true };
  });
  route('POST', '/api/arena/rooms/:code/result', (ctx) => {
    const r = controlled(ctx);
    if (r.status !== 'live') bad('room_closed'); // reopen first: an announced result is never replaced silently
    settled(r);
    if (!['prop', 'opp'].includes(ctx.body.winner)) bad('invalid_winner');
    const result = { winner: ctx.body.winner, best: str(ctx.body.best, 60, 'best'), note: str(ctx.body.note, 500, 'note') };
    tx(() => {
      const st = JSON.parse(r.state); // stop the clock when the result is announced
      if (st.running) Object.assign(st, { running: false, pausedAt: Date.now() });
      db.prepare("UPDATE arena_rooms SET result = ?, status = 'done', state = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(result), JSON.stringify(st), Date.now(), r.id);
      const ballots = ballotsOf(r);
      L.audit(db, actor(ctx), 'arena.result', `room:${r.id}`, { code: r.code, match: r.match_id, winner: result.winner, ballots: ballots.length });
      const m = r.match_id && db.prepare('SELECT * FROM t_matches WHERE id = ? AND (winner IS NULL OR result_room = ?)').get(r.match_id, r.id);
      if (m) {
        const avg = k => { const v = ballots.map(b => b[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
        saveMatch(actor(ctx), m, { winner: result.winner, prop_score: avg('prop_score'), opp_score: avg('opp_score'), judge_id: m.judge_id, result_room: r.id });
      }
    })();
    broadcast(r.code);
    return roomOut(roomRow(r.code));
  });
  // Every change to a match result goes through here, so the old and new values are always in the audit log.
  function saveMatch(by, m, v) {
    db.prepare('UPDATE t_matches SET winner = ?, prop_score = ?, opp_score = ?, judge_id = ?, result_room = ? WHERE id = ?')
      .run(v.winner, v.prop_score, v.opp_score, v.judge_id, v.result_room, m.id);
    const pick = x => ({ winner: x.winner, prop_score: x.prop_score, opp_score: x.opp_score, judge: x.judge_id });
    L.audit(db, by, v.winner ? 'match.result' : 'match.clear', `match:${m.id}`, { from: m.winner ? pick(m) : null, to: v.winner ? pick(v) : null, room: v.result_room });
  }
  // Live updates with Server-Sent Events.
  route('GET', '/api/arena/rooms/:code/stream', { stream: true }, (ctx) => {
    const r = byCode(ctx.req, () => roomRow(ctx.params.code));
    const line = lineOfReq(ctx.req), mine = watching.get(line) || 0;
    if (streams.get(r.code)?.size >= 300 || mine >= 150) throw new HttpError(429, 'locked'); // each open screen keeps a connection busy
    watching.set(line, mine + 1); ctx.res.on('close', () => { const n = watching.get(line) - 1; if (n > 0) watching.set(line, n); else watching.delete(line); });
    ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    ctx.res.write(`retry: 2000\ndata: ${JSON.stringify(roomOut(r))}\n\n`);
    if (!streams.has(r.code)) streams.set(r.code, new Set());
    const set = streams.get(r.code); set.add(ctx.res);
    const ping = setInterval(() => ctx.res.write(': ping\n\n'), 25000);
    // On Vercel another copy of the server may take the change, so this one looks for it; and a request may not last for ever, so the page reconnects.
    const end = cloud.on && setTimeout(() => ctx.res.end(), 270e3);
    if (cloud.on && !set.watch) {
      let last = '';
      set.watch = setInterval(() => {
        try {
          const x = roomRow(r.code), out = x && roomOut(x), sig = JSON.stringify(out && { ...out, now: 0 });
          if (last && sig !== last) for (const res of set) res.write(`data: ${JSON.stringify(out || { gone: true })}\n\n`);
          last = sig;
        } catch (e) { console.error(e); }
      }, 1000);
    }
    ctx.res.on('close', () => { clearTimeout(end); clearInterval(ping); set.delete(ctx.res); if (!set.size) { clearInterval(set.watch); if (streams.get(r.code) === set) streams.delete(r.code); } });
    if (!cloud.on) ctx.req.on('close', () => { clearInterval(ping); set.delete(ctx.res); if (!set.size) streams.delete(r.code); });
  });

  // ================= Tournaments =================
  const tCode = () => { for (;;) { const c = String(crypto.randomInt(100000, 1000000)); if (!db.prepare('SELECT 1 FROM tournaments WHERE code = ?').get(c)) return c; } };
  const canEdit = (t, u) => !!(u && (t.owner_id === u.id || L.hasArea(u, 'meetings')));
  function full(t, viewer) {
    const teams = db.prepare('SELECT * FROM t_teams WHERE tournament_id = ? ORDER BY id').all(t.id);
    const judges = db.prepare('SELECT * FROM t_judges WHERE tournament_id = ? ORDER BY id').all(t.id);
    const rounds = db.prepare('SELECT * FROM t_rounds WHERE tournament_id = ? ORDER BY number').all(t.id).map(rd => Object.assign(rd, {
      matches: db.prepare(`SELECT m.*, (SELECT code FROM arena_rooms a WHERE a.match_id = m.id AND a.status = 'live' AND a.updated_at > ? ORDER BY a.id DESC LIMIT 1) AS live_code
        FROM t_matches m WHERE m.round_id = ? ORDER BY m.id`).all(Date.now() - ROOM_HOURS * 3600e3, rd.id),
    }));
    // Standings: wins, then total team score, then margin.
    const st = new Map(teams.map(tm => [tm.id, { id: tm.id, name: tm.name, members: tm.members, played: 0, wins: 0, points: 0, margin: 0, byes: 0 }]));
    for (const rd of rounds) for (const m of rd.matches) {
      if (m.bye) { const s = st.get(m.prop_team); if (s) s.byes++; continue; }
      if (!m.winner) continue;
      const p = st.get(m.prop_team), o = st.get(m.opp_team);
      if (!p || !o) continue;
      p.played++; o.played++;
      (m.winner === 'prop' ? p : o).wins++;
      p.points += m.prop_score || 0; o.points += m.opp_score || 0;
      p.margin += (m.prop_score || 0) - (m.opp_score || 0); o.margin += (m.opp_score || 0) - (m.prop_score || 0);
    }
    const standings = [...st.values()].sort((a, b) => b.wins - a.wins || b.points - a.points || b.margin - a.margin || a.name.localeCompare(b.name));
    const owner = db.prepare('SELECT name FROM users WHERE id = ?').get(t.owner_id);
    return { id: t.id, name: t.name, code: t.code, status: t.status, created_at: t.created_at, owner: owner && owner.name,
      teams, judges, rounds, standings, can_edit: canEdit(t, viewer) };
  }
  const getT = (ctx) => {
    const u = need(ctx);
    const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!t) notFound();
    if (!canEdit(t, u)) forbid(); // everyone else follows a tournament through its public code
    return { t, u };
  };
  route('GET', '/api/arena/tournaments', (ctx) => {
    const u = need(ctx);
    const rows = L.hasArea(u, 'meetings') ? db.prepare('SELECT * FROM tournaments ORDER BY id DESC').all()
      : db.prepare('SELECT * FROM tournaments WHERE owner_id = ? ORDER BY id DESC').all(u.id);
    return rows.map(t => Object.assign(t, { teams: db.prepare('SELECT COUNT(*) AS n FROM t_teams WHERE tournament_id = ?').get(t.id).n,
      rounds: db.prepare('SELECT COUNT(*) AS n FROM t_rounds WHERE tournament_id = ?').get(t.id).n }));
  });
  route('POST', '/api/arena/tournaments', (ctx) => {
    const u = need(ctx); guard.take('tournament', u.id, 20);
    const name = str(ctx.body.name, 100, 'name', { required: true });
    const id = Number(db.prepare('INSERT INTO tournaments (name, code, owner_id, created_at) VALUES (?, ?, ?, ?)').run(name, tCode(), u.id, now()).lastInsertRowid);
    return { id };
  });
  route('GET', '/api/arena/tournaments/:id', (ctx) => { const { t, u } = getT(ctx); return full(t, u); });
  route('GET', '/api/arena/t/:code', (ctx) => {
    const t = byCode(ctx.req, () => db.prepare('SELECT * FROM tournaments WHERE code = ?').get(ctx.params.code));
    return full(t, ctx.user);
  });
  route('PATCH', '/api/arena/tournaments/:id', (ctx) => {
    const { t, u } = getT(ctx);
    const name = ctx.body.name !== undefined ? str(ctx.body.name, 100, 'name', { required: true }) : t.name;
    const status = ctx.body.status !== undefined ? (['open', 'finished'].includes(ctx.body.status) ? ctx.body.status : bad('invalid_status')) : t.status;
    db.prepare('UPDATE tournaments SET name = ?, status = ? WHERE id = ?').run(name, status, t.id);
    if (status !== t.status) L.audit(db, u.id, `tournament.${status === 'finished' ? 'finish' : 'reopen'}`, `tournament:${t.id}`, {});
    return { ok: true };
  });
  // Deleting removes the rows, so what they held is kept in the audit log.
  const keep = matches => matches.map(m => ({ match: m.id, prop: m.prop_team, opp: m.opp_team, winner: m.winner, prop_score: m.prop_score, opp_score: m.opp_score, bye: m.bye || undefined }));
  route('DELETE', '/api/arena/tournaments/:id', (ctx) => {
    const { t, u } = getT(ctx);
    return tx(() => {
      const d = full(t, u);
      L.audit(db, u.id, 'tournament.delete', `tournament:${t.id}`, { name: t.name, owner: t.owner_id, teams: Object.fromEntries(d.teams.map(x => [x.id, x.name])),
        rounds: d.rounds.map(r => ({ number: r.number, motion: r.motion, matches: keep(r.matches) })) });
      db.prepare('DELETE FROM tournaments WHERE id = ?').run(t.id);
      return { ok: true };
    })();
  });
  route('POST', '/api/arena/tournaments/:id/teams', (ctx) => {
    const { t } = getT(ctx);
    const name = str(ctx.body.name, 60, 'name', { required: true });
    if (db.prepare('SELECT 1 FROM t_teams WHERE tournament_id = ? AND lower(name) = lower(?)').get(t.id, name)) bad('duplicate_team');
    if (db.prepare('SELECT COUNT(*) AS n FROM t_teams WHERE tournament_id = ?').get(t.id).n >= 64) bad('too_many');
    db.prepare('INSERT INTO t_teams (tournament_id, name, members) VALUES (?, ?, ?)').run(t.id, name, str(ctx.body.members, 200, 'members'));
    return { ok: true };
  });
  route('DELETE', '/api/arena/tournaments/:id/teams/:tid', (ctx) => {
    const { t } = getT(ctx), tid = int(ctx.params.tid, 'tid');
    if (db.prepare('SELECT 1 FROM t_matches m JOIN t_rounds r ON r.id = m.round_id WHERE r.tournament_id = ? AND (m.prop_team = ? OR m.opp_team = ?)').get(t.id, tid, tid)) bad('team_in_round');
    if (!db.prepare('DELETE FROM t_teams WHERE id = ? AND tournament_id = ?').run(tid, t.id).changes) notFound();
    return { ok: true };
  });
  route('POST', '/api/arena/tournaments/:id/judges', (ctx) => {
    const { t } = getT(ctx);
    const name = str(ctx.body.name, 60, 'name', { required: true });
    const all = db.prepare('SELECT name FROM t_judges WHERE tournament_id = ? ORDER BY id').all(t.id);
    if (all.some(j => j.name.toLowerCase() === name.toLowerCase())) bad('duplicate_judge');
    if (all.length >= 64) bad('too_many');
    db.prepare('INSERT INTO t_judges (tournament_id, name) VALUES (?, ?)').run(t.id, name);
    return { ok: true };
  });
  const judgeOf = (t, id) => db.prepare('SELECT * FROM t_judges WHERE id = ? AND tournament_id = ?').get(id, t.id);
  route('DELETE', '/api/arena/tournaments/:id/judges/:jid', (ctx) => {
    const { t } = getT(ctx), j = judgeOf(t, int(ctx.params.jid, 'jid'));
    if (!j) notFound();
    return tx(() => {
      db.prepare('UPDATE t_matches SET judge_id = NULL WHERE judge_id = ?').run(j.id);
      db.prepare('DELETE FROM t_judges WHERE id = ?').run(j.id);
      return { ok: true };
    })();
  });
  // Fisher–Yates with a cryptographic source: every order is equally likely.
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const k = crypto.randomInt(0, i + 1); [a[i], a[k]] = [a[k], a[i]]; } return a; };
  // Next round: round 1 is random; later rounds pair teams with similar records, avoiding rematches and balancing sides.
  route('POST', '/api/arena/tournaments/:id/rounds', (ctx) => {
    const { t, u } = getT(ctx);
    return tx(() => {
      const data = full(t, u);
      if (t.status === 'finished') bad('tournament_finished');
      if (data.teams.length < 2) bad('need_two_teams');
      const last = data.rounds[data.rounds.length - 1];
      if (last && last.matches.some(m => !m.bye && !m.winner)) bad('round_unfinished');
      const met = new Set(), sides = new Map(data.teams.map(tm => [tm.id, 0])), byes = new Map(data.teams.map(tm => [tm.id, 0]));
      for (const rd of data.rounds) for (const m of rd.matches) {
        if (m.bye) { byes.set(m.prop_team, (byes.get(m.prop_team) || 0) + 1); continue; }
        met.add(`${m.prop_team}-${m.opp_team}`); met.add(`${m.opp_team}-${m.prop_team}`);
        sides.set(m.prop_team, (sides.get(m.prop_team) || 0) + 1); sides.set(m.opp_team, (sides.get(m.opp_team) || 0) - 1);
      }
      let order = data.rounds.length ? data.standings.map(s => s.id) : shuffle(data.teams.map(tm => tm.id));
      let bye = null;
      if (order.length % 2) { // the lowest-ranked team with the fewest byes sits out
        const cand = [...order].reverse().sort((a, b) => byes.get(a) - byes.get(b))[0];
        bye = cand; order = order.filter(x => x !== cand);
      }
      const pairs = [], pool = [...order];
      while (pool.length) {
        const a = pool.shift();
        let k = pool.findIndex(b => !met.has(`${a}-${b}`));
        if (k < 0) k = 0;
        const b = pool.splice(k, 1)[0];
        // The team that has been Proposition more often goes Opposition.
        pairs.push(sides.get(a) > sides.get(b) ? [b, a] : sides.get(a) < sides.get(b) ? [a, b] : (crypto.randomInt(0, 2) ? [a, b] : [b, a]));
      }
      const number = data.rounds.length + 1;
      const motion = str(ctx.body.motion, 300, 'motion');
      const rid = Number(db.prepare('INSERT INTO t_rounds (tournament_id, number, motion) VALUES (?, ?, ?)').run(t.id, number, motion).lastInsertRowid);
      const judges = data.judges.map(j => j.id);
      pairs.forEach(([p, o], i) => db.prepare('INSERT INTO t_matches (round_id, prop_team, opp_team, judge_id) VALUES (?, ?, ?, ?)').run(rid, p, o, judges.length ? judges[(i + number - 1) % judges.length] : null));
      if (bye) db.prepare('INSERT INTO t_matches (round_id, prop_team, bye) VALUES (?, ?, 1)').run(rid, bye);
      return { id: rid };
    })();
  });
  route('DELETE', '/api/arena/tournaments/:id/rounds/:rid', (ctx) => {
    const { t, u } = getT(ctx);
    const last = db.prepare('SELECT * FROM t_rounds WHERE tournament_id = ? ORDER BY number DESC LIMIT 1').get(t.id);
    if (!last || last.id !== int(ctx.params.rid, 'rid')) bad('only_last_round');
    return tx(() => {
      L.audit(db, u.id, 'tournament.round_delete', `tournament:${t.id}`, { number: last.number, motion: last.motion, matches: keep(db.prepare('SELECT * FROM t_matches WHERE round_id = ? ORDER BY id').all(last.id)) });
      db.prepare('DELETE FROM t_rounds WHERE id = ?').run(last.id);
      return { ok: true };
    })();
  });
  const matchFor = (ctx) => {
    const r = getT(ctx);
    const m = db.prepare('SELECT m.*, r.motion FROM t_matches m JOIN t_rounds r ON r.id = m.round_id WHERE m.id = ? AND r.tournament_id = ?').get(int(ctx.params.mid, 'mid'), r.t.id);
    if (!m || m.bye) notFound();
    return Object.assign(r, { m });
  };
  route('POST', '/api/arena/tournaments/:id/matches/:mid', (ctx) => {
    const { t, u, m } = matchFor(ctx);
    const b = ctx.body;
    const save = v => tx(() => { saveMatch(u.id, m, Object.assign({ result_room: null }, v)); return { ok: true }; })();
    if (b.winner === null) return save({ winner: null, prop_score: null, opp_score: null, judge_id: m.judge_id });
    if (!['prop', 'opp'].includes(b.winner)) bad('invalid_winner');
    const [ps, os] = scores(b, 300);
    const judge = b.judgeId === undefined ? m.judge_id : (b.judgeId ? int(b.judgeId, 'judgeId') : null);
    if (judge && judge !== m.judge_id && !judgeOf(t, judge)) bad('invalid_judgeId');
    return save({ winner: b.winner, prop_score: ps, opp_score: os, judge_id: judge });
  });
  // Start a live debate room for a match (timer + phone pairing + judge ballots that feed the result).
  route('POST', '/api/arena/tournaments/:id/matches/:mid/room', (ctx) => {
    const { m, u } = matchFor(ctx);
    if (m.winner) bad('match_decided');
    // Already live: join that room as a controller instead of opening a second one for the same match.
    const open = db.prepare("SELECT * FROM arena_rooms WHERE match_id = ? AND status = 'live' AND updated_at > ? ORDER BY id DESC LIMIT 1").get(m.id, Date.now() - ROOM_HOURS * 3600e3);
    if (open) return { code: open.code, token: addController(open) };
    const name = id => db.prepare('SELECT name FROM t_teams WHERE id = ?').get(id)?.name || '—';
    const out = createRoom({ title: null, motion: m.motion, prop: name(m.prop_team), opp: name(m.opp_team), speeches: cleanSpeeches(ctx.body.speeches), ownerId: u.id, matchId: m.id });
    return out;
  });

  return { CATS, full, canEdit };
};
