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

-- The random split into two teams. A draft is seen only by the people running the session; 'teams' keeps who was drawn where.
CREATE TABLE IF NOT EXISTS verdicts (
  meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  winner TEXT NOT NULL CHECK (winner IN ('prop','opp')),
  best_user_id INTEGER REFERENCES users(id),
  reason TEXT NOT NULL DEFAULT '',
  decided_by INTEGER NOT NULL REFERENCES users(id),
  decided_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_draws (
  meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('draft','published')),
  teams TEXT NOT NULL, version TEXT NOT NULL, draws INTEGER NOT NULL DEFAULT 1,
  drawn_by INTEGER REFERENCES users(id), drawn_at TEXT NOT NULL,
  published_by INTEGER REFERENCES users(id), published_at TEXT
);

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

-- Electronic certificates. The names are kept as they were on the day, so changing a level later changes no certificate.
CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('level','track')),
  title_en TEXT NOT NULL, title_ar TEXT NOT NULL, tier INTEGER NOT NULL,
  name TEXT NOT NULL, signer TEXT NOT NULL, code TEXT NOT NULL UNIQUE,
  issued_by INTEGER REFERENCES users(id), issued_at TEXT NOT NULL, revoked_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_certificate_each ON certificates(user_id, kind, title_ar) WHERE revoked_at IS NULL;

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

// The club's session roles. kind: speaker | judge | leadership | coordination | president.
// The sixth value says whether a member books the place directly. The seats of the two teams are filled by the draw, the chief judge by appointment.
const ROLES = [
  ['president', 'Club President', 'رئيس النادي', 'leadership', null, 0, 'president',
    'Opens the session, welcomes guests and announces the results.', 'يفتتح الجلسة ويرحّب بالضيوف ويعلن النتائج والختام.'],
  ['moderator', 'Session Manager', 'مدير الجلسة', 'leadership', 'other_role', 1, 'leadership',
    'Runs the session, draws the teams and stands in for the club president when needed.', 'يدير الجلسة ويسحب الفرق، وينوب عن رئيس النادي عند الحاجة.'],
  ['coordinator', 'Timekeeper', 'منسق الوقت', 'judging', 'other_role', 1, 'coordination',
    'Keeps every speech on time with signals and the bell.', 'يضبط وقت كل كلمة بالإشارات والجرس.'],
  ['lightning_leader', 'Lightning Debates Leader', 'قائد المناظرات السريعة', 'leadership', 'other_role', 1, 'leadership',
    'Runs the lightning debates: picks the debaters and announces the topic.', 'يدير المناظرات السريعة: يختار المتناظرين ويعلن الموضوع.'],
  ['vote_counter', 'Vote Counter', 'عداد الأصوات', 'judging', 'other_role', 1, 'coordination',
    'Collects and counts the votes of the audience.', 'يجمع أصوات الجمهور ويعدّها.'],
  ['debater_1', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['debater_2', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['debater_3', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['debater_4', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['debater_5', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['debater_6', 'Debater', 'متناظر', 'leadership', 'prop_speaker', 1, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['chief_judge', 'Chief Judge', 'رئيس المحكمين', 'judging', 'judge', 1, 'judge',
    'Leads the judges and announces the official decision with the reasons for it.', 'يقود المحكمين ويعلن القرار الرسمي مع أسباب الاختيار.'],
  ['judge_1', 'Judge', 'محكم', 'judging', 'judge', 1, 'judge', 'Judges the main debate and gives feedback to the speakers.', 'يحكّم المناظرة الرئيسية ويقدّم ملاحظاته للمتناظرين.'],
  ['judge_2', 'Judge', 'محكم', 'judging', 'judge', 1, 'judge', 'Judges the main debate and gives feedback to the speakers.', 'يحكّم المناظرة الرئيسية ويقدّم ملاحظاته للمتناظرين.'],
  ['judge_3', 'Judge', 'محكم', 'judging', 'judge', 1, 'judge', 'Judges the main debate and gives feedback to the speakers.', 'يحكّم المناظرة الرئيسية ويقدّم ملاحظاته للمتناظرين.'],
  ['prop_1', 'Debater, Proposition team', 'متناظر في فريق الموالاة', 'proposition', 'prop_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['prop_2', 'Debater, Proposition team', 'متناظر في فريق الموالاة', 'proposition', 'prop_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['prop_3', 'Debater, Proposition team', 'متناظر في فريق الموالاة', 'proposition', 'prop_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['opp_1', 'Debater, Opposition team', 'متناظر في فريق المعارضة', 'opposition', 'opp_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['opp_2', 'Debater, Opposition team', 'متناظر في فريق المعارضة', 'opposition', 'opp_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  ['opp_3', 'Debater, Opposition team', 'متناظر في فريق المعارضة', 'opposition', 'opp_speaker', 0, 'speaker', 'Joins one of the two teams of three. The teams are drawn at random on the day.', 'ينضم إلى أحد الفريقين. تُسحب الفرق عشوائياً يوم الجلسة.'],
  // Kept for the history of sessions held before the three-judge panel.
  ['judge_evaluator', 'Judge and General Evaluator', 'محكم ومقيم عام', 'judging', 'judge', 0, 'judge', 'Judges the main debate and gives feedback to the speakers.', 'يحكّم المناظرة الرئيسية ويقدّم ملاحظاته للمتناظرين.'],
];
const RETIRED = ['judge_evaluator'];

// What members see and book: one card per role, with its number of places.
const range = (k, n) => Array.from({ length: n }, (_, i) => `${k}_${i + 1}`);
const CARDS = [
  { key: 'president', cap: 1, slots: ['president'], seats: [] },
  { key: 'moderator', cap: 1, slots: ['moderator'], seats: [] },
  { key: 'coordinator', cap: 1, slots: ['coordinator'], seats: [] },
  { key: 'lightning_leader', cap: 1, slots: ['lightning_leader'], seats: [] },
  { key: 'vote_counter', cap: 1, slots: ['vote_counter'], seats: [] },
  { key: 'debater', cap: 6, slots: range('debater', 6), seats: [...range('prop', 3), ...range('opp', 3)] },
  // Three judges in all: one chief and two others. judge_3 is the spare seat used while two judges swap places.
  { key: 'chief_judge', cap: 1, slots: ['chief_judge'], seats: [] },
  { key: 'judge', cap: 2, slots: range('judge', 2), seats: ['judge_3', 'judge_evaluator'] },
].map(c => { const r = ROLES.find(x => x[0] === c.slots[0]); return Object.assign(c, { en: r[1], ar: r[2], duty: [r[7], r[8]] }); });

// [key, en, ar, desc_en, desc_ar, icon, color, auto_type, auto_n]
const AWARDS = [
  ['first_debate', 'First Debate', 'أول مناظرة', 'Completed a first speaker role.', 'أكمل أول دور كمتحدث.', 'mic', 'brand', 'speaker_roles', 1],
  ['first_judging', 'First Judging Experience', 'أول تجربة تحكيم', 'Completed a first judging role.', 'أكمل أول دور تحكيم.', 'gavel', 'navy', 'judge_roles', 1],
  ['first_leadership', 'First Leadership Role', 'أول دور قيادي', 'Completed a first leadership role.', 'أكمل أول دور قيادي.', 'crown', 'navy', 'leadership_roles', 1],
  ['best_speaker', 'Best Speaker', 'أفضل متحدث', 'Named best speaker of a meeting.', 'أفضل متحدث في جلسة.', 'star', 'gold', null, null],
  ['best_rebuttal', 'Best Rebuttal', 'أفضل تفنيد', 'Delivered the best rebuttal of a meeting.', 'قدّم أفضل تفنيد في جلسة.', 'shield', 'accent', null, null],
  ['best_impromptu', 'Best Impromptu Speaker', 'أفضل متناظر سريع', 'Won the lightning debate.', 'فاز في المناظرة السريعة.', 'zap', 'brand', null, null],
  ['outstanding_judge', 'Outstanding Judge', 'محكّم متميز', 'Recognised for outstanding judging.', 'تقدير على تحكيم متميز.', 'scale', 'navy', null, null],
  ['club_ambassador', 'Club Ambassador', 'سفير النادي', 'Recruited 3 new registered members.', 'استقطب 3 أعضاء جدد مسجلين.', 'users', 'accent', 'recruits', 3],
  ['rising_star', 'Rising Star', 'نجم صاعد', 'Reached 150 points.', 'وصل إلى 150 نقطة.', 'sparkle', 'gold', 'points', 150],
  ['consistent', 'Consistent Contributor', 'مساهم دائم', 'Completed roles in 5 meetings.', 'أكمل أدواراً في 5 جلسات.', 'calendar', 'brand', 'meetings', 5],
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
  const { CLOUD } = require('./cloud');
  let db;
  if (CLOUD) {
    const { PostgresDatabase } = require('./postgres');
    db = new PostgresDatabase(CLOUD);
    // Preparing the tables takes many trips over the network, so it is done once per version of the server's code, by one copy while the others wait.
    const h = require('node:crypto').createHash('sha256');
    for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.js')).sort()) h.update(fs.readFileSync(path.join(__dirname, f)));
    db.build = h.digest('hex');
    const ready = () => { try { return db.prepare("SELECT value FROM settings WHERE key = 'server_build'").get()?.value === db.build; } catch (e) { if (!/no such table/.test(e.message)) throw e; return false; } };
    db.ready = ready();
    if (!db.ready) { db.exec('BEGIN IMMEDIATE'); db.helpers(); db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); if (ready()) { db.exec('COMMIT'); db.ready = true; } }
    if (db.ready) return db;
  } else {
    db = new DatabaseSync(file);
    try { fs.chmodSync(file, 0o600); } catch {} // members' details: only the account running the site reads them (its -wal and -shm files follow)
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA);
  const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
  // verified: an admin has checked who took this place. Booking is instant; opening private files still waits for this.
  if (!has('bookings', 'verified')) db.exec("ALTER TABLE bookings ADD COLUMN verified INTEGER NOT NULL DEFAULT 0; UPDATE bookings SET verified = 1 WHERE status IN ('confirmed','completed')");
  if (!has('meetings', 'acting_booking_id')) db.exec('ALTER TABLE meetings ADD COLUMN acting_booking_id INTEGER');
  // kind: the three votes every session has (best debater, best rapid debater, best team). Other polls have none.
  if (!has('polls', 'kind')) db.exec('ALTER TABLE polls ADD COLUMN kind TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS one_poll_per_kind ON polls(meeting_id, kind) WHERE kind IS NOT NULL');
  seed(db);
  transaction(db, () => { newRoles(db); chiefRole(db); })();
  return db;
}

// Once per database: give the sessions still to come the new places, and move bookings made under the old roles into them.
function newRoles(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'roles_version'").get()) return;
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  for (const m of db.prepare("SELECT id, date FROM meetings WHERE status = 'scheduled'").all()) {
    addMeetingRoles(db, m.id);
    if (m.date < today) continue;
    const slot = k => db.prepare('SELECT id FROM meeting_roles WHERE meeting_id = ? AND role_key = ?').get(m.id, k).id;
    const old = db.prepare(`SELECT b.id, mr.role_key FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id
      WHERE b.meeting_id = ? AND b.status IN ('pending','confirmed') AND (mr.role_key LIKE 'prop\\__' ESCAPE '\\' OR mr.role_key LIKE 'opp\\__' ESCAPE '\\' OR mr.role_key = 'judge_evaluator') ORDER BY b.id`).all(m.id);
    const done = db.prepare("SELECT 1 FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id WHERE b.meeting_id = ? AND b.status = 'completed' AND mr.role_key IN ('prop_1','prop_2','prop_3','opp_1','opp_2','opp_3')").get(m.id);
    let n = 0;
    for (const b of old) {
      if (b.role_key === 'judge_evaluator') db.prepare('UPDATE bookings SET meeting_role_id = ? WHERE id = ?').run(slot('judge_1'), b.id);
      else if (!done) db.prepare('UPDATE bookings SET meeting_role_id = ? WHERE id = ?').run(slot(`debater_${++n}`), b.id);
    }
  }
  // The club writes numbers as 0-9.
  for (const a of db.prepare('SELECT id, desc_ar FROM awards').all()) {
    const d = String(a.desc_ar || '').replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) & 15);
    if (d !== (a.desc_ar || '')) db.prepare('UPDATE awards SET desc_ar = ? WHERE id = ?').run(d, a.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('roles_version', '2')").run();
}

// Once per database: the panel used to be three equal judges, one of them named chief later. Now the chief is a place of its own,
// so in sessions still to come a third judge moves to a free judge's place, or to the chief's place if that is the free one.
function chiefRole(db) {
  if (db.prepare("SELECT value FROM settings WHERE key = 'roles_version'").get().value !== '2') return;
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  for (const m of db.prepare("SELECT id FROM meetings WHERE status = 'scheduled' AND date >= ?").all(today)) {
    const seat = k => db.prepare(`SELECT mr.id, b.id AS booking FROM meeting_roles mr LEFT JOIN bookings b ON b.meeting_role_id = mr.id AND b.status IN ('pending','confirmed','completed')
      WHERE mr.meeting_id = ? AND mr.role_key = ?`).get(m.id, k);
    const third = seat('judge_3'), to = ['judge_1', 'judge_2', 'chief_judge'].map(seat).find(x => x && !x.booking);
    if (third?.booking && to) db.prepare("UPDATE bookings SET meeting_role_id = ? WHERE id = ? AND status <> 'completed'").run(to.id, third.booking);
  }
  for (const a of AWARDS) for (const old of [a[4].replace('جلسات', 'اجتماعات').replace('جلسة', 'اجتماع')]) if (old !== a[4]) db.prepare('UPDATE awards SET desc_ar = ? WHERE key = ? AND desc_ar = ?').run(a[4], a[0], old);
  db.prepare("UPDATE settings SET value = '3' WHERE key = 'roles_version'").run();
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
  for (const r of ROLES) if (!RETIRED.includes(r[0])) ins.run(meetingId, r[0], r[0] === 'president' ? president : null);
}

// node:sqlite has no transaction helper; this wraps a function in BEGIN/COMMIT.
function transaction(db, fn) {
  return (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try { const out = fn(...args); db.exec('COMMIT'); return out; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
}

module.exports = { open, now, transaction, addMeetingRoles, CARDS };
