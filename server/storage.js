// Storage buckets: files on the club's own server, next to the database and never inside the website's folders.
// Every rule is checked here, on every request. The pages only show what this module says is allowed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream');
const { MIME, matches } = require('./filetypes');

const MB = 1024 * 1024, GB = 1024 * MB;
const DOCS = ['pdf', 'docx', 'txt'], PICS = ['png', 'jpg', 'webp'];
// scopes: what a file can belong to. consent: everyone recorded must have agreed.
const BUCKETS = {
  'debate-audio-recordings': { scopes: ['meeting', 'tournament'], types: ['mp3', 'm4a', 'wav', 'ogg', 'webm'], max: 300 * MB, consent: true },
  'debate-video-recordings': { scopes: ['meeting', 'tournament'], types: ['mp4', 'mov', 'webm'], max: 2 * GB, consent: true },
  'debate-transcripts': { scopes: ['meeting', 'tournament'], types: [...DOCS, 'srt', 'vtt'], max: 20 * MB, consent: true },
  'debate-evidence': { scopes: ['meeting', 'tournament'], types: [...DOCS, 'pptx', 'xlsx', ...PICS], max: 20 * MB },
  'participant-documents': { scopes: ['member'], types: ['pdf', 'docx', ...PICS], max: 20 * MB },
  'judging-reports': { scopes: ['meeting', 'tournament'], types: [...DOCS, 'xlsx'], max: 20 * MB },
  'debate-results': { scopes: ['meeting', 'tournament'], types: [], max: 20 * MB, generated: true },
  'certificates': { scopes: ['meeting', 'tournament'], types: ['pdf', 'png', 'jpg'], max: 20 * MB },
  'public-assets': { scopes: ['club'], types: PICS, max: 5 * MB, public: true },
};
const RECORDS = ['debate-audio-recordings', 'debate-video-recordings', 'debate-transcripts'];
const CHUNK = 4 * MB;
const LINK_MS = 5 * 60e3, MEDIA_MS = 2 * 3600e3;   // signed links: 5 minutes, or 2 hours so a recording can be played through
const UNFINISHED_MS = 24 * 3600e3, TRASH_DAYS = 30;
const MEMBER_QUOTA = 3 * GB, CLOUD_QUOTA = 60 * MB, CLOUD_MEMBERS = 200 * MB, KEEP_FREE = 2 * GB; // on Vercel all members share 300 MB

module.exports = function storage({ route, db, cloud, tx, need, needSuper, bad, forbid, notFound, HttpError, L, now, str, int, csv, arena, DATA, UPLOADS }) {
  const ROOT = path.join(DATA, 'storage'), INCOMING = path.join(ROOT, '.incoming');
  for (const d of [ROOT, INCOMING, ...Object.keys(BUCKETS).map(b => path.join(ROOT, b))]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

  if (!db.ready) db.exec(`
  CREATE TABLE IF NOT EXISTS storage_files (
    id TEXT PRIMARY KEY, bucket TEXT NOT NULL, folder TEXT NOT NULL, path TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('original','generated')), scope TEXT NOT NULL CHECK (scope IN ('meeting','tournament','member','club')),
    name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT, fingerprint TEXT,
    status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready','failed','deleted','purged')),
    meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
    tournament_id INTEGER REFERENCES tournaments(id) ON DELETE SET NULL,
    round_id INTEGER REFERENCES t_rounds(id) ON DELETE SET NULL,
    match_id INTEGER REFERENCES t_matches(id) ON DELETE SET NULL,
    team_id INTEGER REFERENCES t_teams(id) ON DELETE SET NULL,
    subject_id INTEGER REFERENCES users(id), uploader_id INTEGER NOT NULL REFERENCES users(id),
    basis TEXT, consent_at TEXT, consent_withdrawn_at TEXT, consent_withdrawn_by INTEGER REFERENCES users(id),
    published_at TEXT, published_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL, completed_at TEXT, deleted_at TEXT, deleted_by INTEGER REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS storage_meeting ON storage_files(meeting_id);
  CREATE INDEX IF NOT EXISTS storage_tournament ON storage_files(tournament_id);
  CREATE INDEX IF NOT EXISTS storage_subject ON storage_files(subject_id);
  -- The same content can't be stored twice in one place.
  CREATE UNIQUE INDEX IF NOT EXISTS storage_no_duplicates ON storage_files(folder, sha256) WHERE status = 'ready';
  -- A finished file is never replaced or re-labelled, and its record is never erased.
  CREATE TRIGGER IF NOT EXISTS storage_original BEFORE UPDATE OF id, bucket, folder, path, kind, scope, name, ext, size, sha256, uploader_id, subject_id, basis, created_at ON storage_files
    WHEN OLD.status <> 'uploading' BEGIN SELECT RAISE(ABORT, 'stored files are read-only'); END;
  CREATE TRIGGER IF NOT EXISTS storage_no_delete BEFORE DELETE ON storage_files BEGIN SELECT RAISE(ABORT, 'file records are kept'); END;`);

  // ---------- signed links ----------
  const SECRET_FILE = path.join(ROOT, '.secret');
  if (cloud.on && !fs.existsSync(SECRET_FILE)) { // one secret for every copy of the server
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('storage_secret', ?)").run(crypto.randomBytes(32).toString('hex'));
    fs.writeFileSync(SECRET_FILE, db.prepare("SELECT value FROM settings WHERE key = 'storage_secret'").get().value, { mode: 0o600 });
  }
  if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const secret = fs.readFileSync(SECRET_FILE, 'utf8');
  const sign = (id, uid, exp, dl) => crypto.createHmac('sha256', secret).update(`${id}|${uid}|${exp}|${dl}`).digest('hex');

  const get = id => db.prepare('SELECT * FROM storage_files WHERE id = ?').get(String(id));
  const disk = f => path.join(ROOT, f.path);
  const temp = f => path.join(INCOMING, f.id);
  const sizeOf = p => { try { return fs.statSync(p).size; } catch { return -1; } };
  const isSuper = u => u.role === 'super_admin';
  const log = (u, action, f, extra) => L.audit(db, u && u.id, 'storage.' + action, 'file:' + f.id, Object.assign({ bucket: f.bucket, name: f.name, path: f.path }, extra));

  // ---------- who is who ----------
  const meetingOf = t => t.meeting_id ? db.prepare('SELECT * FROM meetings WHERE id = ?').get(t.meeting_id) : null;
  const tournamentOf = t => t.tournament_id ? db.prepare('SELECT * FROM tournaments WHERE id = ?').get(t.tournament_id) : null;
  const userOf = id => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  // The role a member really holds in a debate: only approved bookings count.
  // Booking is instant, so a place opens private files only after an admin has approved who took it.
  const roleIn = (meetingId, uid, any) => meetingId && db.prepare(`SELECT rt.key, rt.kind FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key
    WHERE b.meeting_id = ? AND b.user_id = ? AND b.status IN ('confirmed','completed')${any ? '' : ' AND b.verified = 1'}`).get(meetingId, uid) || null;
  const AREA = { 'debate-results': 'reports', 'certificates': 'awards' };
  function manages(u, t) {
    if (isSuper(u)) return true;
    if (t.scope === 'member') return L.hasArea(u, 'members') && userOf(t.subject_id)?.role === 'member';
    if (t.scope === 'tournament') return !!t.tournament_id && arena.canEdit(tournamentOf(t), u);
    if (t.scope !== 'meeting' || !t.meeting_id || !L.hasArea(u, AREA[t.bucket] || 'meetings')) return false;
    // An admin who debates in this meeting must not see its judging papers or the other side's evidence.
    return !(['judging-reports', 'debate-evidence'].includes(t.bucket) && roleIn(t.meeting_id, u.id, true)?.kind === 'speaker');
  }
  // Results are final once the meeting is marked completed or the tournament finished.
  const isFinal = t => meetingOf(t)?.status === 'completed' || tournamentOf(t)?.status === 'finished';

  // What proves a certificate: a recognition from that meeting, or a completed role in it.
  function basisFor(meetingId, uid) {
    const a = db.prepare('SELECT id FROM user_awards WHERE meeting_id = ? AND user_id = ? ORDER BY id LIMIT 1').get(meetingId, uid);
    if (a) return 'award:' + a.id;
    const b = db.prepare("SELECT id FROM bookings WHERE meeting_id = ? AND user_id = ? AND status = 'completed'").get(meetingId, uid);
    return b ? 'booking:' + b.id : null;
  }
  function basisHolds(f) {
    if (!f.basis) return f.scope === 'tournament';
    const [k, id] = f.basis.split(':');
    return k === 'award' ? !!db.prepare('SELECT 1 FROM user_awards WHERE id = ? AND user_id = ?').get(+id, f.subject_id)
      : !!db.prepare("SELECT 1 FROM bookings WHERE id = ? AND user_id = ? AND status = 'completed'").get(+id, f.subject_id);
  }

  // ---------- results: always written by the server from the database, never uploaded ----------
  function resultsBody(t) {
    const rows = [], m = meetingOf(t), c = tournamentOf(t);
    if (m) {
      rows.push(['الاجتماع', m.title_ar, m.date], ['القضية', m.topic, ''], ['النتائج', m.results, '']);
      const v = db.prepare('SELECT v.*, u.name FROM verdicts v LEFT JOIN users u ON u.id = v.best_user_id WHERE v.meeting_id = ?').get(m.id);
      if (v) rows.push(['قرار المحكمين', v.winner === 'prop' ? 'فريق الموالاة' : 'فريق المعارضة', v.name || ''], ['أسباب القرار', v.reason, '']);
      for (const p of db.prepare("SELECT * FROM polls WHERE meeting_id = ? AND status = 'published' ORDER BY sort, id").all(m.id))
        for (const o of db.prepare('SELECT o.label, COUNT(v.id) AS n FROM poll_options o LEFT JOIN poll_votes v ON v.option_id = o.id WHERE o.poll_id = ? GROUP BY o.id ORDER BY n DESC, o.sort, o.id').all(p.id)) rows.push([p.title_ar, o.label, o.n]);
      for (const a of db.prepare('SELECT a.name_ar, u.name FROM user_awards ua JOIN awards a ON a.id = ua.award_id JOIN users u ON u.id = ua.user_id WHERE ua.meeting_id = ? ORDER BY ua.id').all(m.id)) rows.push(['تكريم: ' + a.name_ar, a.name, '']);
      return csv(rows, [['البند', 0], ['القيمة', 1], ['التفاصيل', 2]]);
    }
    const d = arena.full(c, null), name = new Map(d.teams.map(x => [x.id, x.name]));
    d.standings.forEach((s, i) => rows.push(['الترتيب', i + 1, s.name, '', '', s.points, '', s.wins]));
    for (const r of d.rounds) for (const x of r.matches) rows.push(['الجولة ' + r.number, '', name.get(x.prop_team), x.bye ? 'استراحة' : name.get(x.opp_team), x.winner ? name.get(x.winner === 'prop' ? x.prop_team : x.opp_team) : '', x.prop_score, x.opp_score, '']);
    return csv(rows, ['القسم', 'المركز', 'الفريق / الموالاة', 'المعارضة', 'الفائز', 'نقاط الفريق / الموالاة', 'نقاط المعارضة', 'مرات الفوز'].map((h, i) => [h, i]));
  }
  const sha = b => crypto.createHash('sha256').update(b).digest('hex');
  // A saved result that no longer equals the database (a score was corrected since) is never shown as official.
  const isCurrent = f => (f.meeting_id || f.tournament_id) && isFinal(f) && sha(Buffer.from(resultsBody(f))) === f.sha256;

  // ---------- permissions ----------
  // Returns null when allowed, or the reason it is refused.
  function uploadRefusal(u, t) {
    const B = t.bucket, m = meetingOf(t), c = tournamentOf(t), boss = manages(u, t), role = t.scope === 'meeting' ? roleIn(t.meeting_id, u.id) : null;
    if (BUCKETS[B].generated) return 'generated_only';
    if (m && m.status === 'archived') return 'meeting_closed';
    if (RECORDS.includes(B)) return boss || ['moderator', 'coordinator'].includes(role?.key) ? null : 'forbidden';
    if (B === 'debate-evidence') {
      if (c && c.status === 'finished') return 'tournament_finished';
      if (boss) return null;
      if (role?.kind !== 'speaker') return 'forbidden';
      return m.status === 'scheduled' && m.date >= L.kuwaitToday() ? null : 'files_deadline'; // the same cut-off as booking a role
    }
    if (B === 'participant-documents') return t.subject_id === u.id || boss ? null : 'forbidden';
    if (B === 'judging-reports') {
      if (!boss && role?.kind !== 'judge') return 'forbidden';
      return isFinal(t) ? 'results_final' : null;
    }
    if (B === 'certificates') return !boss ? 'forbidden' : isFinal(t) ? null : 'results_not_final';
    return B === 'public-assets' && isSuper(u) ? null : 'forbidden';
  }
  function canRead(u, f) {
    if (f.status !== 'ready') return false;
    if (isSuper(u)) return true;
    if ((f.scope === 'meeting' && !f.meeting_id) || (f.scope === 'tournament' && !f.tournament_id)) return false; // its debate is gone: super admin only
    if (manages(u, f)) return true;
    const role = f.scope === 'meeting' ? roleIn(f.meeting_id, u.id) : null, judge = role?.kind === 'judge', archived = meetingOf(f)?.status === 'archived';
    switch (f.bucket) {
      case 'debate-evidence': return f.uploader_id === u.id || (judge && !archived);
      case 'participant-documents': return f.subject_id === u.id;
      case 'judging-reports': return judge && !archived && (f.uploader_id === u.id || role.key === 'chief_judge');
      case 'certificates': return f.subject_id === u.id && meetingOf(f)?.status !== 'scheduled' && basisHolds(f); // archiving keeps it
      case 'debate-results': return !!f.published_at && isCurrent(f);
      case 'public-assets': return false;
      default: return !!role && !archived && !f.consent_withdrawn_at && (!!f.published_at || judge || f.uploader_id === u.id);
    }
  }
  function canRemove(u, f) {
    if (isSuper(u)) return true;
    if (['judging-reports', 'debate-results', 'public-assets'].includes(f.bucket)) return false;
    if (manages(u, f)) return true;
    if (f.bucket === 'participant-documents') return f.subject_id === u.id;
    return f.bucket === 'debate-evidence' && f.uploader_id === u.id && !uploadRefusal(u, f);
  }
  const publishable = f => f.bucket === 'debate-results' || f.bucket === 'public-assets' || (RECORDS.includes(f.bucket) && f.scope === 'meeting');
  const canPublish = (u, f) => publishable(f) && (f.bucket === 'public-assets' ? isSuper(u) : manages(u, f));
  const canObject = (u, f) => RECORDS.includes(f.bucket) && !f.consent_withdrawn_at && !!roleIn(f.meeting_id, u.id);

  // Probing for other people's files is recorded, at most 20 times per person per 10 minutes.
  const denials = cloud.map('denials');
  function denied(u, f, what) {
    const d = denials.get(u.id), w = d && Date.now() - d.at < 600e3 ? d : { n: 0, at: Date.now() };
    w.n++; denials.set(u.id, w);
    if (w.n <= 20) log(u, 'denied', f, { what });
    forbid();
  }
  function fileFor(ctx, allowed, what) {
    const u = need(ctx), f = get(ctx.params.id);
    if (!f || f.status !== 'ready') notFound();
    if (!allowed(u, f)) denied(u, f, what);
    return { u, f };
  }

  function out(u, f) {
    const name = (id, t) => id ? db.prepare(`SELECT name FROM ${t} WHERE id = ?`).get(id)?.name : undefined;
    const r = f.bucket === 'debate-results';
    return { id: f.id, bucket: f.bucket, name: f.name, ext: f.ext, size: f.size, created_at: f.completed_at, uploader: name(f.uploader_id, 'users'), subject: name(f.subject_id, 'users'),
      team: name(f.team_id, 't_teams'), round: f.round_id ? db.prepare('SELECT number FROM t_rounds WHERE id = ?').get(f.round_id)?.number : undefined,
      published: !!f.published_at, withdrawn: !!f.consent_withdrawn_at, outdated: r ? !isCurrent(f) : undefined, unsupported: f.bucket === 'certificates' ? !basisHolds(f) : undefined,
      url: f.bucket === 'public-assets' && f.published_at ? '/storage/public/' + f.id : undefined,
      can: { publish: canPublish(u, f), remove: canRemove(u, f), object: canObject(u, f) } };
  }

  // ---------- where a file belongs ----------
  // Turns IDs from the request into checked ones: each must exist and belong to the others.
  function targetOf(b, u, bucket) {
    const t = { bucket, scope: null, meeting_id: null, tournament_id: null, round_id: null, match_id: null, team_id: null, subject_id: null };
    const id = k => b[k] === undefined || b[k] === null || b[k] === '' ? null : int(b[k], k, 1);
    if (id('meetingId') && id('tournamentId')) bad('invalid_target');
    if (id('meetingId')) { t.scope = 'meeting'; t.meeting_id = id('meetingId'); if (!meetingOf(t)) notFound(); }
    else if (id('tournamentId')) {
      t.scope = 'tournament'; t.tournament_id = id('tournamentId'); if (!tournamentOf(t)) notFound();
      if (id('matchId')) {
        const m = db.prepare('SELECT m.*, r.tournament_id FROM t_matches m JOIN t_rounds r ON r.id = m.round_id WHERE m.id = ?').get(id('matchId'));
        if (!m || m.tournament_id !== t.tournament_id) bad('invalid_matchId');
        t.match_id = m.id; t.round_id = m.round_id;
        if (id('teamId') && ![m.prop_team, m.opp_team].includes(id('teamId'))) bad('invalid_teamId');
      }
      if (id('teamId')) { if (!db.prepare('SELECT 1 FROM t_teams WHERE id = ? AND tournament_id = ?').get(id('teamId'), t.tournament_id)) bad('invalid_teamId'); t.team_id = id('teamId'); }
    } else if (bucket === 'public-assets') t.scope = 'club';
    else { t.scope = 'member'; t.subject_id = id('memberId') || u.id; if (!userOf(t.subject_id)) bad('invalid_user'); }
    if (!BUCKETS[bucket].scopes.includes(t.scope)) bad('invalid_target');
    return t;
  }
  const folderOf = (t, kind, u) => [t.bucket,
    t.scope === 'meeting' ? `debate-${t.meeting_id}` : t.scope === 'tournament' ? `competition-${t.tournament_id}` : t.scope === 'club' ? 'club' : `participant-${t.subject_id}`,
    t.round_id && `round-${t.round_id}`, t.match_id && `debate-${t.match_id}`, t.team_id && `team-${t.team_id}`,
    t.scope !== 'member' && t.subject_id && `participant-${t.subject_id}`, t.bucket === 'debate-evidence' && `participant-${u.id}`, t.bucket === 'judging-reports' && `judge-${u.id}`,
    kind === 'generated' ? 'generated' : 'originals'].filter(Boolean).join('/');
  const COLS = ['id', 'bucket', 'folder', 'path', 'kind', 'scope', 'name', 'ext', 'size', 'sha256', 'fingerprint', 'status', 'meeting_id', 'tournament_id', 'round_id', 'match_id', 'team_id', 'subject_id', 'uploader_id', 'basis', 'consent_at', 'created_at', 'completed_at'];
  const insert = f => db.prepare(`INSERT INTO storage_files (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`).run(...COLS.map(c => f[c] ?? null));
  function place(from, f) { // into its final position, read-only, never over another file
    const to = disk(f);
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    if (fs.existsSync(to)) throw new Error('storage path taken: ' + f.path);
    fs.renameSync(from, to); fs.chmodSync(to, 0o400);
    cloud.move(from, to);
  }
  function room(size) {
    if (cloud.on) { if (cloud.free() < size) throw new HttpError(507, 'storage_full'); return; }
    const s = fs.statfsSync(ROOT); if (s.bavail * s.bsize - size < KEEP_FREE) throw new HttpError(507, 'storage_full'); }

  // ---------- uploading, in pieces so an interrupted upload continues where it stopped ----------
  // Names are shown to people: no paths, control characters or direction tricks that disguise the extension.
  const cleanName = v => { const s = str(v, 400, 'name', { required: true }).replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '').split(/[\\/]/).pop().trim(); if (!s || s.startsWith('.')) bad('invalid_name'); return s; };
  const progress = f => ({ id: f.id, status: f.status, size: f.size, offset: f.status === 'uploading' ? Math.max(0, sizeOf(temp(f))) : f.size, chunk: CHUNK });
  const fail = f => { db.prepare("UPDATE storage_files SET status = 'failed' WHERE id = ? AND status = 'uploading'").run(f.id); fs.rmSync(temp(f), { force: true }); cloud.remove(temp(f)); };

  route('POST', '/api/storage/uploads', (ctx) => {
    const u = need(ctx), b = ctx.body, bucket = b.bucket;
    if (typeof bucket !== 'string' || !Object.hasOwn(BUCKETS, bucket)) bad('invalid_bucket');
    const B = BUCKETS[bucket], t = targetOf(b, u, bucket);
    if (bucket === 'certificates' && t.scope === 'meeting') { t.subject_id = int(b.memberId, 'user', 1); if (!userOf(t.subject_id)) bad('invalid_user'); }
    const no = uploadRefusal(u, t);
    if (no) { if (no === 'forbidden') forbid(); bad(no); }
    let basis = null;
    if (bucket === 'certificates') {
      if (t.scope === 'tournament' && !t.team_id) bad('missing_team');
      if (t.scope === 'meeting' && !(basis = basisFor(t.meeting_id, t.subject_id))) bad('not_in_debate');
    }
    let name = cleanName(b.name), ext = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1].toLowerCase();
    if (ext === 'jpeg') ext = 'jpg';
    if (!B.types.includes(ext)) bad('file_type');
    if (name.length > 150) name = name.slice(0, 140) + '.' + ext;
    const size = int(b.size, 'size', 0, 1e12);
    if (!size) bad('file_empty');
    if (size > B.max || (cloud.on && size > cloud.MAX_FILE)) throw new HttpError(413, 'file_too_large');
    if (B.consent && b.consent !== true) bad('consent_required');
    const folder = folderOf(t, 'original', u), fingerprint = str(b.fingerprint, 200, 'fingerprint');
    // The same file again after an interruption: carry on with it instead of starting a second copy.
    const old = fingerprint && db.prepare("SELECT * FROM storage_files WHERE uploader_id = ? AND folder = ? AND name = ? AND size = ? AND fingerprint = ? AND status = 'uploading'").get(u.id, folder, name, size, fingerprint);
    if (old) { if (cloud.on) fresh(old); return progress(old); }
    const mine = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS total, COALESCE(SUM(CASE WHEN status = 'uploading' THEN 1 ELSE 0 END), 0) AS open FROM storage_files WHERE uploader_id = ? AND status IN ('uploading','ready','deleted')").get(u.id);
    if (mine.open >= 5) bad('too_many_uploads');
    if (!L.isAdmin(u) && (mine.total + size > (cloud.on ? CLOUD_QUOTA : MEMBER_QUOTA) || mine.n >= 300)) bad('storage_quota');
    // On Vercel, members' files together leave room for photos and the admins' files, however many accounts somebody makes.
    if (cloud.on && !L.isAdmin(u) && db.prepare("SELECT COALESCE(SUM(f.size), 0) AS n FROM storage_files f JOIN users x ON x.id = f.uploader_id WHERE x.role = 'member' AND f.status IN ('uploading','ready','deleted')").get().n + size > CLOUD_MEMBERS) throw new HttpError(507, 'storage_full');
    room(size);
    const id = crypto.randomUUID();
    const f = Object.assign(t, { id, folder, path: `${folder}/${id}.${ext}`, kind: 'original', name, ext, size, fingerprint, status: 'uploading', uploader_id: u.id, basis, consent_at: B.consent ? now() : null, created_at: now() });
    fs.writeFileSync(temp(f), '', { mode: 0o600, flag: 'wx' });
    insert(f);
    return progress(f);
  });
  const mineUpload = (ctx) => { const u = need(ctx), f = get(ctx.params.id); if (!f || f.uploader_id !== u.id || !['uploading', 'ready'].includes(f.status)) notFound(); if (cloud.on && f.status === 'uploading') fresh(f); return { u, f }; };
  // The last piece may have gone to another copy of the server.
  const fresh = f => { cloud.pullFresh(temp(f)); if (!fs.existsSync(temp(f))) fs.writeFileSync(temp(f), '', { mode: 0o600 }); };
  route('GET', '/api/storage/uploads/:id', (ctx) => progress(mineUpload(ctx).f));
  route('DELETE', '/api/storage/uploads/:id', (ctx) => { const { f } = mineUpload(ctx); if (f.status !== 'uploading' || busy.has(f.id)) bad('upload_busy'); fail(f); return { ok: true }; });

  const busy = new Set();
  route('PUT', '/api/storage/uploads/:id', { raw: true, limit: CHUNK }, async (ctx) => {
    const { u, f } = mineUpload(ctx);
    if (f.status === 'ready') return progress(f); // the last answer was lost: it did arrive
    if (busy.has(f.id)) throw new HttpError(409, 'upload_busy');
    busy.add(f.id);
    try {
      const no = uploadRefusal(u, f); // roles and deadlines may have changed since it started
      if (no) { fail(f); if (no === 'forbidden') forbid(); bad(no); }
      const have = sizeOf(temp(f));
      if (have < 0) { fail(f); bad('upload_lost'); }
      if (int(ctx.query.get('offset'), 'offset', 0, 1e12) !== have) throw new HttpError(409, 'wrong_offset');
      if (have + ctx.raw.length > f.size) bad('wrong_size');
      room(ctx.raw.length); // others may have filled it since this began
      fs.appendFileSync(temp(f), ctx.raw); cloud.append(temp(f), ctx.raw);
      if (have + ctx.raw.length < f.size) return progress(f);
      return await finish(u, f);
    } finally { busy.delete(f.id); }
  });
  const hashFile = p => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(p).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
  async function finish(u, f) {
    if (!matches(temp(f), f.ext)) { fail(f); log(u, 'rejected', f, { reason: 'file_damaged' }); bad('file_damaged'); }
    const sum = await hashFile(temp(f));
    const no = uploadRefusal(u, f);
    if (no) { fail(f); if (no === 'forbidden') forbid(); bad(no); }
    if (db.prepare("SELECT 1 FROM storage_files WHERE folder = ? AND sha256 = ? AND status = 'ready'").get(f.folder, sum)) { fail(f); throw new HttpError(409, 'duplicate_file'); }
    place(temp(f), f);
    try {
      tx(() => {
        db.prepare("UPDATE storage_files SET sha256 = ?, status = 'ready', completed_at = ? WHERE id = ?").run(sum, now(), f.id);
        log(u, 'upload', f, { size: f.size, sha256: sum, subject: f.subject_id || undefined, consent: f.consent_at ? true : undefined });
        if (f.bucket === 'certificates' && f.subject_id) L.notify(db, f.subject_id, 'award', 'A new certificate was added to your profile.', 'أُضيفت شهادة جديدة إلى ملفك.', '#/profile');
      })();
    } catch (e) { fs.rmSync(disk(f), { force: true }); cloud.remove(disk(f)); throw e; }
    return progress(get(f.id));
  }

  // ---------- lists ----------
  route('GET', '/api/storage/files', (ctx) => {
    const u = need(ctx), q = Object.fromEntries(ctx.query);
    if (q.code) { // following a tournament by its public code shows its published results only
      const c = db.prepare('SELECT id FROM tournaments WHERE code = ?').get(q.code); if (!c) return { uploads: [], files: [] }; // says nothing about whether the code exists
      return { uploads: [], files: db.prepare("SELECT * FROM storage_files WHERE tournament_id = ? AND bucket = 'debate-results' AND status = 'ready' AND published_at IS NOT NULL ORDER BY completed_at DESC").all(c.id).filter(f => canRead(u, f)).map(f => out(u, f)) };
    }
    const t = targetOf(q, u, q.assets ? 'public-assets' : q.meetingId || q.tournamentId ? 'debate-evidence' : 'participant-documents');
    if (t.scope === 'club' && !isSuper(u)) forbid();
    if (t.scope === 'member' && t.subject_id !== u.id && !manages(u, t)) forbid();
    if (t.scope === 'tournament' && !manages(u, t)) forbid();
    if (t.scope === 'meeting' && meetingOf(t).status === 'archived' && !L.hasArea(u, 'meetings')) notFound();
    const rows = t.scope === 'meeting' ? db.prepare("SELECT * FROM storage_files WHERE meeting_id = ? AND status = 'ready' ORDER BY completed_at DESC").all(t.meeting_id)
      : t.scope === 'tournament' ? db.prepare("SELECT * FROM storage_files WHERE tournament_id = ? AND status = 'ready' ORDER BY completed_at DESC").all(t.tournament_id)
      : t.scope === 'club' ? db.prepare("SELECT * FROM storage_files WHERE bucket = 'public-assets' AND status = 'ready' ORDER BY completed_at DESC").all()
      : db.prepare("SELECT * FROM storage_files WHERE subject_id = ? AND status = 'ready' AND bucket IN ('participant-documents','certificates') ORDER BY completed_at DESC").all(t.subject_id);
    const uploads = [];
    for (const [k, B] of Object.entries(BUCKETS)) if (B.scopes.includes(t.scope) && !B.generated) {
      const no = uploadRefusal(u, Object.assign({}, t, { bucket: k }));
      if (no === 'forbidden') continue;
      uploads.push({ bucket: k, types: B.types, max: B.max, consent: !!B.consent, closed: no || undefined,
        members: k === 'certificates' && t.scope === 'meeting' && !no ? db.prepare(`SELECT DISTINCT u.id, u.name FROM users u WHERE u.id IN (SELECT user_id FROM bookings WHERE meeting_id = ? AND status = 'completed')
          OR u.id IN (SELECT user_id FROM user_awards WHERE meeting_id = ?) ORDER BY u.name`).all(t.meeting_id, t.meeting_id) : undefined });
    }
    const c = t.scope === 'tournament' ? arena.full(tournamentOf(t), u) : null, name = c && new Map(c.teams.map(x => [x.id, x.name]));
    return { uploads, files: rows.filter(f => canRead(u, f)).map(f => out(u, f)),
      results: ['meeting', 'tournament'].includes(t.scope) && manages(u, Object.assign({}, t, { bucket: 'debate-results' })) ? { final: isFinal(t) } : undefined,
      teams: c ? c.teams.map(x => ({ id: x.id, name: x.name })) : undefined,
      matches: c ? c.rounds.flatMap(r => r.matches.filter(m => !m.bye).map(m => ({ id: m.id, round: r.number, prop: name.get(m.prop_team), opp: name.get(m.opp_team) }))) : undefined };
  });

  // Save a results file from the database's own scores. The request carries no scores.
  route('POST', '/api/storage/results', (ctx) => {
    const u = need(ctx), t = targetOf({ meetingId: ctx.body.meetingId, tournamentId: ctx.body.tournamentId }, u, 'debate-results');
    if (!manages(u, t)) forbid();
    if (!isFinal(t)) bad('results_not_final');
    const body = Buffer.from(resultsBody(t)), sum = sha(body), folder = folderOf(t, 'generated', u);
    const same = db.prepare("SELECT * FROM storage_files WHERE folder = ? AND sha256 = ? AND status = 'ready'").get(folder, sum);
    if (same) return out(u, same);
    room(body.length);
    const id = crypto.randomUUID(), f = Object.assign(t, { id, folder, path: `${folder}/${id}.csv`, kind: 'generated', name: t.meeting_id ? `results-${meetingOf(t).date}.csv` : `results-tournament-${t.tournament_id}.csv`, ext: 'csv', size: body.length, sha256: sum, status: 'ready', uploader_id: u.id, created_at: now(), completed_at: now() });
    fs.writeFileSync(temp(f), body, { mode: 0o600, flag: 'wx' });
    cloud.save(temp(f), body); place(temp(f), f);
    try { tx(() => { insert(f); log(u, 'generate', f, { sha256: sum }); })(); } catch (e) { fs.rmSync(disk(f), { force: true }); cloud.remove(disk(f)); throw e; }
    return out(u, get(id));
  });

  // ---------- opening ----------
  const media = f => /^(audio|video)\//.test(MIME[f.ext]);
  route('POST', '/api/storage/files/:id/link', (ctx) => {
    const { u, f } = fileFor(ctx, canRead, 'read');
    const exp = Date.now() + (media(f) ? MEDIA_MS : LINK_MS), dl = ctx.body.download === false ? 0 : 1;
    if (['participant-documents', 'judging-reports'].includes(f.bucket) && ![f.uploader_id, f.subject_id].includes(u.id)) log(u, 'open', f);
    return { url: `/storage/private/${f.id}?u=${u.id}&e=${exp}&d=${dl}&s=${sign(f.id, u.id, exp, dl)}`, expires_at: new Date(exp).toISOString() };
  });
  // A link works only until it expires, only for the signed-in person it was made for, and only while they still have access.
  function serve(req, res, url, user) {
    const stop = (status, code) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: code })); };
    const m = /^\/storage\/(private|public)\/([0-9a-f-]{36})$/.exec(url.pathname), f = m && get(m[2]);
    if (!f || f.status !== 'ready') return stop(404, 'not_found');
    let dl = 0;
    if (m[1] === 'public') { if (f.bucket !== 'public-assets' || !f.published_at) return stop(404, 'not_found'); }
    else {
      const q = url.searchParams, uid = q.get('u') || '', exp = q.get('e') || '', s = q.get('s') || ''; dl = q.get('d') === '1' ? 1 : 0;
      const good = sign(f.id, uid, exp, dl);
      if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s.replace(/[^0-9a-f]/g, 'x')), Buffer.from(good))) return stop(403, 'invalid_link');
      if (Number(exp) < Date.now()) return stop(403, 'link_expired');
      if (!user || String(user.id) !== uid || !canRead(user, f)) return stop(403, 'forbidden');
    }
    cloud.pull(disk(f));
    if (sizeOf(disk(f)) !== f.size) { console.error('storage: missing or damaged file', f.path); return stop(410, 'file_damaged'); }
    const inline = !dl && (media(f) || PICS.includes(f.ext));
    const h = { 'Content-Type': MIME[f.ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': m[1] === 'public' ? 'public, max-age=300' : 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="file.${f.ext}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}` };
    let from = 0, to = f.size - 1, status = 200;
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (r && (r[1] || r[2])) {
      if (r[1]) { from = Number(r[1]); if (r[2]) to = Math.min(to, Number(r[2])); } else from = Math.max(0, f.size - Number(r[2]));
      if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${f.size}` }); return res.end(); }
      status = 206; h['Content-Range'] = `bytes ${from}-${to}/${f.size}`;
    }
    h['Content-Length'] = to - from + 1;
    res.writeHead(status, h);
    if (req.method === 'HEAD') return res.end();
    pipeline(fs.createReadStream(disk(f), { start: from, end: to }), res, () => {});
  }

  // ---------- sharing, consent, deleting ----------
  route('POST', '/api/storage/files/:id/publish', (ctx) => {
    const { u, f } = fileFor(ctx, canPublish, 'publish'), on = ctx.body.published !== false;
    if (on && f.consent_withdrawn_at) bad('consent_withdrawn');
    if (on && f.bucket === 'debate-results') { if (!isFinal(f)) bad('results_not_final'); if (!isCurrent(f)) bad('results_changed'); }
    if (on === !!f.published_at) return out(u, f);
    return tx(() => {
      db.prepare('UPDATE storage_files SET published_at = ?, published_by = ? WHERE id = ?').run(on ? now() : null, on ? u.id : null, f.id);
      log(u, on ? 'publish' : 'unpublish', f);
      return out(u, get(f.id));
    })();
  });
  // Someone who took part takes back their consent: the recording is hidden from everyone but its managers, for good.
  route('POST', '/api/storage/files/:id/withdraw-consent', (ctx) => {
    const { u, f } = fileFor(ctx, canObject, 'withdraw_consent');
    return tx(() => {
      db.prepare('UPDATE storage_files SET consent_withdrawn_at = ?, consent_withdrawn_by = ?, published_at = NULL, published_by = NULL WHERE id = ?').run(now(), u.id, f.id);
      log(u, 'consent_withdrawn', f);
      for (const a of db.prepare("SELECT * FROM users WHERE role IN ('admin','super_admin') AND status = 'active'").all()) if (L.hasArea(a, 'meetings') && a.id !== u.id)
        L.notify(db, a.id, 'admin', `${u.name} withdrew consent for a recording. It is now hidden.`, `سحب ${u.name} موافقته على تسجيل، وأصبح مخفياً.`, `#/admin/meetings/${f.meeting_id}`);
      return { ok: true };
    })();
  });
  route('DELETE', '/api/storage/files/:id', (ctx) => { // to the bin: the file itself stays on disk
    const { u, f } = fileFor(ctx, canRemove, 'delete');
    return tx(() => { db.prepare("UPDATE storage_files SET status = 'deleted', deleted_at = ?, deleted_by = ?, published_at = NULL, published_by = NULL WHERE id = ?").run(now(), u.id, f.id); log(u, 'delete', f); return { ok: true }; })();
  });
  const binned = (ctx) => { const u = needSuper(ctx), f = get(ctx.params.id); if (!f || f.status !== 'deleted') notFound(); return { u, f }; };
  // Personal documents can be erased at once; everything else waits 30 days in the bin.
  const purgeFrom = f => f.bucket === 'participant-documents' ? f.deleted_at : new Date(Date.parse(f.deleted_at) + TRASH_DAYS * 864e5).toISOString();
  route('POST', '/api/admin/storage/:id/restore', (ctx) => {
    const { u, f } = binned(ctx);
    if (db.prepare("SELECT 1 FROM storage_files WHERE folder = ? AND sha256 = ? AND status = 'ready'").get(f.folder, f.sha256)) throw new HttpError(409, 'duplicate_file');
    return tx(() => { db.prepare("UPDATE storage_files SET status = 'ready', deleted_at = NULL, deleted_by = NULL WHERE id = ?").run(f.id); log(u, 'restore', f); return { ok: true }; })();
  });
  route('POST', '/api/admin/storage/:id/purge', (ctx) => {
    const { u, f } = binned(ctx);
    if (ctx.body.confirm !== true) bad('missing_confirm');
    if (purgeFrom(f) > now()) bad('too_early_to_purge');
    tx(() => { db.prepare("UPDATE storage_files SET status = 'purged' WHERE id = ?").run(f.id); log(u, 'purge', f, { sha256: f.sha256 }); })();
    fs.rmSync(disk(f), { force: true }); cloud.remove(disk(f));
    return { ok: true };
  });

  // ---------- overview and health check (super admin) ----------
  route('GET', '/api/admin/storage', (ctx) => {
    const u = needSuper(ctx);
    const n = new Map(db.prepare("SELECT bucket, COUNT(*) AS files, SUM(size) AS bytes FROM storage_files WHERE status = 'ready' GROUP BY bucket").all().map(r => [r.bucket, r]));
    const s = cloud.on || fs.statfsSync(ROOT);
    return { free: cloud.on ? cloud.free() : s.bavail * s.bsize, buckets: Object.entries(BUCKETS).map(([k, B]) => ({ bucket: k, public: !!B.public, files: n.get(k)?.files || 0, bytes: n.get(k)?.bytes || 0 })),
      bin: db.prepare("SELECT * FROM storage_files WHERE status = 'deleted' ORDER BY deleted_at DESC").all().map(f => Object.assign(out(u, f), { deleted_at: f.deleted_at, purgeable: purgeFrom(f) <= now() })) };
  });
  const list = dir => cloud.on ? cloud.list(dir).filter(p => !p.split('/').some(x => x.startsWith('.'))) : walk(dir);
  const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]);
  let checking = false;
  route('POST', '/api/admin/storage/check', async (ctx) => { // reads everything, changes nothing
    const u = needSuper(ctx);
    if (checking) throw new HttpError(409, 'upload_busy');
    checking = true;
    try {
      const rows = db.prepare("SELECT * FROM storage_files WHERE status IN ('ready','deleted')").all(), issues = [], add = (type, f) => issues.push({ type, id: f.id, bucket: f.bucket, name: f.name, path: f.path });
      const seen = new Map();
      for (const f of rows) {
        cloud.pullFresh(disk(f));
        const size = sizeOf(disk(f));
        if (size < 0) add('missing', f);
        else if (size !== f.size || await hashFile(disk(f)) !== f.sha256) add('corrupted', f);
        if (f.status !== 'ready') continue;
        if ((f.scope === 'meeting' && !f.meeting_id) || (f.scope === 'tournament' && !f.tournament_id)) add('orphaned', f);
        else if (f.bucket === 'certificates' && !basisHolds(f)) add('unsupported', f);
        else if (f.bucket === 'debate-results' && !isCurrent(f)) add('outdated', f);
        if (seen.has(f.sha256)) add('duplicate', f); else seen.set(f.sha256, f);
      }
      // Files nobody has a record of. Read again here, in case something arrived during the check.
      const known = new Set(db.prepare("SELECT path FROM storage_files WHERE status IN ('ready','deleted')").all().map(r => r.path));
      for (const p of list(ROOT)) if (!known.has(p)) issues.push({ type: 'unrecorded', path: p, name: path.basename(p), bucket: p.split('/')[0] });
      const pics = new Set([...db.prepare('SELECT avatar AS f FROM users WHERE avatar IS NOT NULL').all(), ...db.prepare('SELECT file AS f FROM photos').all()].map(r => path.basename(r.f)));
      const have = new Set(list(UPLOADS));
      for (const p of pics) if (!have.has(p)) issues.push({ type: 'missing', path: 'uploads/' + p, name: p, bucket: 'uploads' });
      for (const p of have) if (!pics.has(p)) issues.push({ type: 'unrecorded', path: 'uploads/' + p, name: p, bucket: 'uploads' });
      L.audit(db, u.id, 'storage.check', 'storage', { files: rows.length, issues: issues.length });
      return { files: rows.length + have.size, issues };
    } finally { checking = false; }
  });

  // Uploads never completed within a day are dropped; they were never files anyone submitted.
  function sweep() {
    for (const f of db.prepare("SELECT * FROM storage_files WHERE status = 'uploading' AND created_at < ?").all(new Date(Date.now() - UNFINISHED_MS).toISOString())) if (!busy.has(f.id)) fail(f);
    const open = new Set(db.prepare("SELECT id FROM storage_files WHERE status = 'uploading'").all().map(r => r.id));
    if (cloud.on) for (const n of cloud.list(INCOMING)) if (!open.has(n)) cloud.remove(path.join(INCOMING, n));
    for (const n of fs.readdirSync(INCOMING)) if (!open.has(n)) fs.rmSync(path.join(INCOMING, n), { force: true });
  }
  if (!cloud.on) { sweep(); setInterval(sweep, 3600e3).unref(); }

  return { serve, sweep, BUCKETS };
};
