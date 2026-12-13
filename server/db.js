// Database: schema, official seed data and small helpers. Uses Node's built-in SQLite (no installs).
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  pass TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('super_admin','admin','member')),
  areas TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  theme TEXT NOT NULL DEFAULT 'brand',
  cover TEXT NOT NULL DEFAULT 'dawn',
  visibility TEXT NOT NULL DEFAULT 'members' CHECK (visibility IN ('members','limited')),
  lang TEXT NOT NULL DEFAULT 'ar',
  referral_code TEXT NOT NULL UNIQUE,
  referred_by INTEGER REFERENCES users(id),
  recruit_status TEXT CHECK (recruit_status IN ('pending','verified','rejected')),
  level_seen INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL
);
-- Exactly one super admin can exist.
CREATE UNIQUE INDEX IF NOT EXISTS one_super_admin ON users(role) WHERE role = 'super_admin';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS point_rules (
  key TEXT PRIMARY KEY, label_en TEXT NOT NULL, label_ar TEXT NOT NULL, points INTEGER NOT NULL, sort INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS levels (
  id INTEGER PRIMARY KEY, min_points INTEGER NOT NULL UNIQUE, name_en TEXT NOT NULL, name_ar TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_types (
  key TEXT PRIMARY KEY, name_en TEXT NOT NULL, name_ar TEXT NOT NULL,
  grp TEXT NOT NULL CHECK (grp IN ('leadership','proposition','opposition','judging')),
  rule_key TEXT REFERENCES point_rules(key), bookable INTEGER NOT NULL, kind TEXT NOT NULL,
  sort INTEGER NOT NULL, duty_en TEXT NOT NULL, duty_ar TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY,
  title_en TEXT NOT NULL, title_ar TEXT NOT NULL,
  date TEXT NOT NULL, time TEXT, venue TEXT, topic TEXT, details TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','archived')),
  booking_open INTEGER NOT NULL DEFAULT 1,
  results TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meeting_roles (
  id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  role_key TEXT NOT NULL REFERENCES role_types(key),
  fixed_name TEXT,
  UNIQUE (meeting_id, role_key)
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  meeting_role_id INTEGER NOT NULL REFERENCES meeting_roles(id) ON DELETE CASCADE,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','rejected','cancelled','completed','no_show')),
  created_at TEXT NOT NULL, decided_by INTEGER REFERENCES users(id), decided_at TEXT
);
-- One live booking per role, and one live role per member per meeting.
CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_role ON bookings(meeting_role_id) WHERE status IN ('pending','confirmed','completed');
CREATE UNIQUE INDEX IF NOT EXISTS one_role_per_member ON bookings(meeting_id, user_id) WHERE status IN ('pending','confirmed','completed');

CREATE TABLE IF NOT EXISTS points (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  rule_key TEXT,
  source_key TEXT,
  reason TEXT NOT NULL,
  meeting_id INTEGER REFERENCES meetings(id),
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','revoked')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
-- The same qualifying activity can never be rewarded twice.
CREATE UNIQUE INDEX IF NOT EXISTS no_duplicate_points ON points(rule_key, source_key) WHERE source_key IS NOT NULL AND status = 'approved';

CREATE TABLE IF NOT EXISTS invitations (
  id INTEGER PRIMARY KEY,
  inviter_id INTEGER NOT NULL REFERENCES users(id),
  invitee_name TEXT NOT NULL,
  contact TEXT NOT NULL,
  contact_norm TEXT NOT NULL,
  invited_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  created_at TEXT NOT NULL, decided_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_invite_per_day ON invitations(inviter_id, contact_norm, invited_on) WHERE status <> 'rejected';

CREATE TABLE IF NOT EXISTS awards (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL, name_ar TEXT NOT NULL, desc_en TEXT NOT NULL DEFAULT '', desc_ar TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'star', color TEXT NOT NULL DEFAULT 'brand',
  auto_type TEXT, auto_n INTEGER, active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS user_awards (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  award_id INTEGER NOT NULL REFERENCES awards(id),
  meeting_id INTEGER REFERENCES meetings(id),
  note TEXT, awarded_by INTEGER REFERENCES users(id), awarded_at TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS one_award_per_occasion ON user_awards(user_id, award_id, IFNULL(meeting_id, 0));

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, text_en TEXT NOT NULL, text_ar TEXT NOT NULL, link TEXT,
  read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, dedupe TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, user_id INTEGER REFERENCES users(id), meeting_id INTEGER REFERENCES meetings(id),
  data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  file TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  title_en TEXT NOT NULL, title_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','published')),
  allow_guests INTEGER NOT NULL DEFAULT 1,
  award_id INTEGER REFERENCES awards(id),
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, opened_at TEXT, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS poll_options (
  id INTEGER PRIMARY KEY,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL, user_id INTEGER REFERENCES users(id), sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS poll_votes (
  id INTEGER PRIMARY KEY,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_id INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  voter_user_id INTEGER REFERENCES users(id),
  voter_device TEXT,
  created_at TEXT NOT NULL
);
-- One vote per person (signed in) and one per device (guests).
CREATE UNIQUE INDEX IF NOT EXISTS one_vote_per_member ON poll_votes(poll_id, voter_user_id) WHERE voter_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_vote_per_device ON poll_votes(poll_id, voter_device) WHERE voter_device IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users(id), action TEXT NOT NULL,
  target TEXT, details TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
`;

// ---- Official data (from the club's instructions) -------------------------
const POINT_RULES = [
  ['invite_twice', 'Inviting someone to the club twice', 'دعوة شخص للنادي مرتين', 4],
  ['recruit', 'Recruiting a new registered member', 'استقطاب عضو جديد مسجّل', 10],
  ['prop_speaker', 'Proposition speaker', 'متحدث الموالاة', 15],
  ['opp_speaker', 'Opposition speaker', 'متحدث المعارضة', 15],
  ['judge', 'Judge', 'محكّم', 15],
  ['other_role', 'Any other approved role', 'أي دور معتمد آخر', 8],
];

// Suggested levels — admins can change them.
const LEVELS = [
  [0, 'Explorer', 'المستكشف'],
  [50, 'Speaker', 'المتحدث'],
  [150, 'Thinker', 'المفكّر'],
  [250, 'Influencer', 'المؤثّر'],
  [500, 'Master Debater', 'سيّد المناظرة'],
  [1000, 'Legend', 'الأسطورة'],
];

// The only officially recognised roles. kind: speaker | judge | leadership | coordination | president
const ROLES = [
  ['president', 'Club President', 'رئيس النادي', 'leadership', null, 0, 'president',
    'Opens the session, welcomes guests and announces the results.', 'يفتتح الجلسة ويرحّب بالضيوف ويعلن النتائج والختام.'],
  ['lightning_leader', 'Lightning Debate Leader', 'رئيس المناظرات السريعة', 'leadership', 'other_role', 1, 'leadership',
    'Runs the impromptu round: picks the debaters, announces the topic, 90 seconds of preparation.', 'يدير فقرة المناظرات السريعة: يختار المتناظرين ويعلن الموضوع، و٩٠ ثانية للتحضير.'],
  ['chief_judge', 'Chief Judge', 'رئيس المحكمين', 'leadership', 'judge', 1, 'judge',
    'Leads the adjudication of the main debate and delivers the official decision with the reasons for it.', 'يقود تحكيم المناظرة الرئيسية ويعلن القرار الرسمي مع شرح أسباب الاختيار.'],
  ['moderator', 'Session Moderator', 'مدير الجلسة', 'leadership', 'other_role', 1, 'leadership',
    'Explains the route, introduces the role holders, announces the motion and keeps the session on time.', 'يشرح مسار الجلسة ويقدّم أصحاب الأدوار ويعلن القضية ويضبط سير الجلسة.'],
  ['prop_1', 'Proposition Speaker 1', 'متحدث الموالاة ١', 'proposition', 'prop_speaker', 1, 'speaker',
    'Defines the motion and builds the case.', 'التعريف وبناء الحجج.'],
  ['prop_2', 'Proposition Speaker 2', 'متحدث الموالاة ٢', 'proposition', 'prop_speaker', 1, 'speaker',
    'Rebuts the opposition and supports the team.', 'التفنيد وتدعيم الفريق.'],
  ['prop_3', 'Proposition Speaker 3', 'متحدث الموالاة ٣', 'proposition', 'prop_speaker', 1, 'speaker',
    'Full rebuttal and summary of the position.', 'التفنيد الشامل وتلخيص الموقف.'],
  ['opp_1', 'Opposition Speaker 1', 'متحدث المعارضة ١', 'opposition', 'opp_speaker', 1, 'speaker',
    'Refutes the proposition and builds the case against.', 'نقض الموالاة وبناء الرفض.'],
  ['opp_2', 'Opposition Speaker 2', 'متحدث المعارضة ٢', 'opposition', 'opp_speaker', 1, 'speaker',
    'Rebuttal and support for the case against.', 'التفنيد ودعم الرفض.'],
  ['opp_3', 'Opposition Speaker 3', 'متحدث المعارضة ٣', 'opposition', 'opp_speaker', 1, 'speaker',
    'Settles the clash with a comprehensive reply.', 'حسم النزاع والرد الشامل.'],
  ['judge_evaluator', 'Judge and General Evaluator', 'محكم ومقيم عام', 'judging', 'judge', 1, 'judge',
    'Judges the main debate and gives the general evaluation of the whole session.', 'يحكّم المناظرة الرئيسية ويقدّم التقييم العام للجلسة كاملة.'],
  ['coordinator', 'Time, Venue, Registration and Vote Collection Coordinator', 'منسق الوقت والقاعة والتسجيل وتجميع الأصوات', 'judging', 'other_role', 1, 'coordination',
    'One combined role: keeps time with signals and the bell, prepares the hall, registers attendance and collects the votes.', 'دور واحد مدمج: ضبط الوقت بالإشارات والجرس، تجهيز القاعة، تسجيل الحضور، وتجميع الأصوات.'],
];

// [key, en, ar, desc_en, desc_ar, icon, color, auto_type, auto_n]
const AWARDS = [
  ['first_debate', 'First Debate', 'أول مناظرة', 'Completed a first speaker role.', 'أكمل أول دور كمتحدث.', 'mic', 'brand', 'speaker_roles', 1],
  ['first_judging', 'First Judging Experience', 'أول تجربة تحكيم', 'Completed a first judging role.', 'أكمل أول دور تحكيم.', 'gavel', 'navy', 'judge_roles', 1],
  ['first_leadership', 'First Leadership Role', 'أول دور قيادي', 'Completed a first leadership role.', 'أكمل أول دور قيادي.', 'crown', 'navy', 'leadership_roles', 1],
  ['best_speaker', 'Best Speaker', 'أفضل متحدث', 'Named best speaker of a meeting.', 'أفضل متحدث في اجتماع.', 'star', 'gold', null, null],
  ['best_rebuttal', 'Best Rebuttal', 'أفضل تفنيد', 'Delivered the best rebuttal of a meeting.', 'قدّم أفضل تفنيد في اجتماع.', 'shield', 'accent', null, null],
  ['best_impromptu', 'Best Impromptu Speaker', 'أفضل متناظر سريع', 'Won the lightning debate.', 'فاز في المناظرة السريعة.', 'zap', 'brand', null, null],
  ['outstanding_judge', 'Outstanding Judge', 'محكّم متميز', 'Recognised for outstanding judging.', 'تقدير على تحكيم متميز.', 'scale', 'navy', null, null],
  ['club_ambassador', 'Club Ambassador', 'سفير النادي', 'Recruited 3 new registered members.', 'استقطب ٣ أعضاء جدد مسجلين.', 'users', 'accent', 'recruits', 3],
  ['rising_star', 'Rising Star', 'نجم صاعد', 'Reached 150 points.', 'وصل إلى ١٥٠ نقطة.', 'sparkle', 'gold', 'points', 150],
  ['consistent', 'Consistent Contributor', 'مساهم دائم', 'Completed roles in 5 meetings.', 'أكمل أدواراً في ٥ اجتماعات.', 'calendar', 'brand', 'meetings', 5],
  ['summit', 'Mountain Summit', 'قمة الجبل', 'Reached the top level.', 'وصل إلى أعلى مستوى.', 'flag', 'gold', 'top_level', 1],
  ['champion', 'Club Champion', 'بطل النادي', 'The club’s highest recognition.', 'أعلى تكريم في النادي.', 'trophy', 'gold', null, null],
];

const SETTINGS = {
  club_name_en: 'Sunnaa Al-Hujja Debate Club',
  club_name_ar: 'نادي صناع الحجة',
  president_name: 'لولوه البلوشي',
  president_name_en: 'Lulwa Al Balushi',
  cancel_cutoff_hours: '24',
  registration_open: '1',
  reminder_hours: '24',
};

function open(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

function now() { return new Date().toISOString(); }

function seed(db) {
  const tx = transaction(db, () => {
    const setS = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(SETTINGS)) setS.run(k, v);

    const rule = db.prepare('INSERT OR IGNORE INTO point_rules (key, label_en, label_ar, points, sort) VALUES (?, ?, ?, ?, ?)');
    POINT_RULES.forEach((r, i) => rule.run(r[0], r[1], r[2], r[3], i));

    if (!db.prepare('SELECT COUNT(*) AS n FROM levels').get().n) {
      const lv = db.prepare('INSERT INTO levels (min_points, name_en, name_ar) VALUES (?, ?, ?)');
      LEVELS.forEach(l => lv.run(l[0], l[1], l[2]));
    }

    // Roles are the official list: upsert them, and retire anything else.
    const role = db.prepare(`INSERT INTO role_types (key, name_en, name_ar, grp, rule_key, bookable, kind, sort, duty_en, duty_ar)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET name_en=excluded.name_en, name_ar=excluded.name_ar, grp=excluded.grp, rule_key=excluded.rule_key,
        bookable=excluded.bookable, kind=excluded.kind, sort=excluded.sort, duty_en=excluded.duty_en, duty_ar=excluded.duty_ar`);
    ROLES.forEach((r, i) => role.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], i, r[7], r[8]));

    const aw = db.prepare(`INSERT OR IGNORE INTO awards (key, name_en, name_ar, desc_en, desc_ar, icon, color, auto_type, auto_n, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    AWARDS.forEach((a, i) => aw.run(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], i));

    // The club's Second Official Meeting, created once.
    if (!db.prepare('SELECT COUNT(*) AS n FROM meetings').get().n) {
      const id = Number(db.prepare(`INSERT INTO meetings (title_en, title_ar, date, created_at) VALUES (?, ?, ?, ?)`)
        .run('Second Official Meeting', 'الاجتماع الرسمي الثاني', '2026-12-08', now()).lastInsertRowid);
      addMeetingRoles(db, id);
      db.prepare('INSERT INTO activity (kind, meeting_id, created_at) VALUES (?, ?, ?)').run('meeting_created', id, now());
    }
  });
  tx();
}

function addMeetingRoles(db, meetingId) {
  const president = db.prepare("SELECT value FROM settings WHERE key = 'president_name'").get().value;
  const ins = db.prepare('INSERT OR IGNORE INTO meeting_roles (meeting_id, role_key, fixed_name) VALUES (?, ?, ?)');
  for (const r of ROLES) ins.run(meetingId, r[0], r[0] === 'president' ? president : null);
}

// node:sqlite has no transaction helper; this wraps a function in BEGIN/COMMIT.
function transaction(db, fn) {
  return (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try { const out = fn(...args); db.exec('COMMIT'); return out; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
}

module.exports = { open, now, transaction, addMeetingRoles };
