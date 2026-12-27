// Business rules: points, levels, automatic awards, notifications, activity feed and audit log.
'use strict';
const { now } = require('./db');

const KUWAIT_OFFSET_MS = 3 * 3600 * 1000; // Asia/Kuwait is UTC+3 all year.

function kuwaitToday() { return new Date(Date.now() + KUWAIT_OFFSET_MS).toISOString().slice(0, 10); }
// Start of the current month / year in Kuwait, as a UTC ISO string.
function periodStart(period) {
  const k = new Date(Date.now() + KUWAIT_OFFSET_MS);
  const y = k.getUTCFullYear(), m = k.getUTCMonth();
  const start = period === 'month' ? Date.UTC(y, m, 1) : Date.UTC(y, 0, 1);
  return new Date(start - KUWAIT_OFFSET_MS).toISOString();
}
// A meeting's start in UTC ms (date + optional HH:MM, Kuwait time; no time = 18:00).
function meetingStart(m) {
  const [h, min] = (m.time || '18:00').split(':').map(Number);
  const [Y, M, D] = m.date.split('-').map(Number);
  return Date.UTC(Y, M - 1, D, h, min) - KUWAIT_OFFSET_MS;
}

function setting(db, key) { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key); return r ? r.value : null; }

function audit(db, actorId, action, target, details) {
  db.prepare('INSERT INTO audit (actor_id, action, target, details, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(actorId ?? null, action, target ?? null, JSON.stringify(details || {}), now());
}

function activity(db, kind, userId, meetingId, data) {
  db.prepare('INSERT INTO activity (kind, user_id, meeting_id, data, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(kind, userId ?? null, meetingId ?? null, JSON.stringify(data || {}), now());
}

function notify(db, userId, kind, en, ar, link, dedupe) {
  db.prepare(`INSERT OR IGNORE INTO notifications (user_id, kind, text_en, text_ar, link, created_at, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, kind, en, ar, link || null, now(), dedupe || null);
}

function totalPoints(db, userId) {
  return db.prepare("SELECT COALESCE(SUM(amount), 0) AS t FROM points WHERE user_id = ? AND status = 'approved'").get(userId).t;
}

function levels(db) { return db.prepare('SELECT * FROM levels ORDER BY min_points').all(); }

// Index of the level a point total sits at, plus progress to the next one.
function levelFor(lvls, pts) {
  let i = 0;
  for (let k = 0; k < lvls.length; k++) if (pts >= lvls[k].min_points) i = k;
  const cur = lvls[i], next = lvls[i + 1] || null;
  const progress = next ? (pts - cur.min_points) / (next.min_points - cur.min_points) : 1;
  return { index: i, level: cur, next, progress: Math.max(0, Math.min(1, progress)), toNext: next ? next.min_points - pts : 0 };
}

// Add points once. Returns the new row id, or null if this activity was already rewarded.
function award(db, { userId, ruleKey, sourceKey, amount, reason, meetingId, by }) {
  if (amount == null && ruleKey) {
    const r = db.prepare('SELECT points FROM point_rules WHERE key = ?').get(ruleKey);
    amount = r ? r.points : 0;
  }
  if (sourceKey) {
    const dup = db.prepare("SELECT id FROM points WHERE rule_key IS ? AND source_key = ? AND status = 'approved'").get(ruleKey ?? null, sourceKey);
    if (dup) return null;
  }
  const id = Number(db.prepare(`INSERT INTO points (user_id, amount, rule_key, source_key, reason, meeting_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, amount, ruleKey ?? null, sourceKey ?? null, reason, meetingId ?? null, by ?? null, now()).lastInsertRowid);
  const sign = amount >= 0 ? '+' : '';
  notify(db, userId, 'points', `${sign}${amount} points: ${reason}`, `${sign}${amount} نقطة: ${reason}`, '#/profile');
  recalc(db, userId);
  return id;
}

// Counts used by automatic awards and leaderboards.
function counts(db, userId) {
  const q = kind => db.prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id
    JOIN role_types rt ON rt.key = mr.role_key WHERE b.user_id = ? AND b.status = 'completed' AND rt.kind = ?`).get(userId, kind).n;
  return {
    speaker: q('speaker'),
    judge: q('judge'),
    leadership: q('leadership') + db.prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id
      WHERE b.user_id = ? AND b.status = 'completed' AND mr.role_key = 'chief_judge'`).get(userId).n,
    meetings: db.prepare("SELECT COUNT(DISTINCT meeting_id) AS n FROM bookings WHERE user_id = ? AND status = 'completed'").get(userId).n,
    recruits: db.prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND recruit_status = 'verified'").get(userId).n,
  };
}

// After any change in a member's points or roles: move their level and unlock automatic awards.
function recalc(db, userId) {
  const user = db.prepare('SELECT id, level_seen FROM users WHERE id = ?').get(userId);
  if (!user) return;
  const lvls = levels(db);
  const pts = totalPoints(db, userId);
  const lv = levelFor(lvls, pts);
  const reached = db.prepare("SELECT COALESCE(MAX(CAST(json_extract(data, '$.index') AS INTEGER)), 0) AS i FROM activity WHERE kind = 'level_up' AND user_id = ?").get(userId).i;
  if (lv.index > reached) {
    for (let i = reached + 1; i <= lv.index; i++) {
      const l = lvls[i];
      activity(db, 'level_up', userId, null, { index: i, name_en: l.name_en, name_ar: l.name_ar });
      notify(db, userId, 'level', `You reached ${l.name_en}!`, `وصلت إلى مستوى ${l.name_ar}!`, '#/profile', `level:${userId}:${l.min_points}`);
    }
  }
  const c = counts(db, userId);
  const autos = db.prepare('SELECT * FROM awards WHERE auto_type IS NOT NULL AND active = 1 ORDER BY id').all();
  for (const a of autos) {
    const n = a.auto_n || 1;
    const ok = a.auto_type === 'speaker_roles' ? c.speaker >= n
      : a.auto_type === 'judge_roles' ? c.judge >= n
      : a.auto_type === 'leadership_roles' ? c.leadership >= n
      : a.auto_type === 'recruits' ? c.recruits >= n
      : a.auto_type === 'meetings' ? c.meetings >= n
      : a.auto_type === 'points' ? pts >= n
      : a.auto_type === 'top_level' ? lv.index === lvls.length - 1 && lvls.length > 1
      : false;
    if (ok) grantAward(db, { userId, awardId: a.id, by: null, auto: true });
  }
}

function grantAward(db, { userId, awardId, meetingId, note, by, auto }) {
  const a = db.prepare('SELECT * FROM awards WHERE id = ?').get(awardId);
  if (!a) return null;
  if (auto && db.prepare('SELECT id FROM user_awards WHERE user_id = ? AND award_id = ?').get(userId, awardId)) return null;
  const r = db.prepare(`INSERT OR IGNORE INTO user_awards (user_id, award_id, meeting_id, note, awarded_by, awarded_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(userId, awardId, meetingId ?? null, note ?? null, by ?? null, now());
  if (!r.changes) return null;
  activity(db, 'award', userId, meetingId, { award_id: awardId, name_en: a.name_en, name_ar: a.name_ar, icon: a.icon, color: a.color });
  notify(db, userId, 'award', `New award: ${a.name_en}`, `وسام جديد: ${a.name_ar}`, '#/awards');
  return Number(r.lastInsertRowid);
}

// Invitations: two verified invitations of the same person earn the inviter the invite reward, once per person.
function checkInviteReward(db, inviterId, contactNorm, by) {
  const n = db.prepare("SELECT COUNT(*) AS n FROM invitations WHERE inviter_id = ? AND contact_norm = ? AND status = 'verified'").get(inviterId, contactNorm).n;
  if (n < 2) return null;
  const inv = db.prepare('SELECT invitee_name FROM invitations WHERE inviter_id = ? AND contact_norm = ? LIMIT 1').get(inviterId, contactNorm);
  return award(db, { userId: inviterId, ruleKey: 'invite_twice', sourceKey: `${inviterId}:${contactNorm}`,
    reason: `Invited ${inv.invitee_name} twice`, by });
}

function normContact(s) {
  s = String(s || '').trim().toLowerCase();
  if (s.includes('@')) return s;
  return s.replace(/[^\d+]/g, '').replace(/^00/, '+');
}

// Fields any signed-in member may see about another member.
function publicUser(db, u, viewer) {
  const lvls = levels(db);
  const pts = totalPoints(db, u.id);
  const lv = levelFor(lvls, pts);
  const limited = u.visibility === 'limited' && viewer && viewer.id !== u.id && !isAdmin(viewer);
  const base = { id: u.id, name: u.name, avatar: u.avatar, theme: u.theme, points: pts,
    level: { index: lv.index, name_en: lv.level.name_en, name_ar: lv.level.name_ar }, limited };
  if (limited) return base;
  return Object.assign(base, { bio: u.bio, cover: u.cover, joined_at: u.joined_at, position: u.role,
    badges: db.prepare(`SELECT a.key, a.name_en, a.name_ar, a.icon, a.color FROM user_awards ua JOIN awards a ON a.id = ua.award_id
      WHERE ua.user_id = ? ORDER BY ua.awarded_at DESC LIMIT 3`).all(u.id) });
}

function isAdmin(u) { return u && (u.role === 'admin' || u.role === 'super_admin'); }
function hasArea(u, area) {
  if (!u) return false;
  if (u.role === 'super_admin') return true;
  if (u.role !== 'admin') return false;
  try { return JSON.parse(u.areas || '[]').includes(area); } catch { return false; }
}

module.exports = { kuwaitToday, periodStart, meetingStart, setting, audit, activity, notify, totalPoints, levels, levelFor,
  award, counts, recalc, grantAward, checkInviteReward, normContact, publicUser, isAdmin, hasArea };
