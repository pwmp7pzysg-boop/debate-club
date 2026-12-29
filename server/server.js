// صناع الحجة members' platform — HTTP server and API. No external packages: Node 22.5+ only.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream');
const { open, now, transaction, addMeetingRoles, CARDS } = require('./db');
const L = require('./logic');
const cloudOf = require('./cloud');
const S = require('./security');
const cleanPhoto = require('./photos');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.resolve(process.env.CLUB_DATA || (cloudOf.CLOUD ? '/tmp/club' : path.join(ROOT, 'data')));
const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const db = open(path.join(DATA, 'club.db'));
const cloud = cloudOf(db, DATA);
const tx = fn => transaction(db, fn);

const AREAS = ['members', 'meetings', 'bookings', 'voting', 'points', 'awards', 'reports', 'announcements'];
const SESSION_DAYS = 30, ADMIN_DAYS = 14; // admins sign in again after two weeks
const MAX_IMAGE = 3 * 1024 * 1024;
const MAX_PASSWORD = 200;

// ---------- helpers ----------
class HttpError extends Error { constructor(status, code, msg) { super(msg || code); this.status = status; this.code = code; } }
const bad = (code, msg) => { throw new HttpError(400, code, msg); };
const forbid = () => { throw new HttpError(403, 'forbidden'); };
const notFound = () => { throw new HttpError(404, 'not_found'); };

const { hashPassword, checkPassword } = S;
const DUMMY = hashPassword(crypto.randomBytes(16).toString('hex'));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function referralCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = 'SH-';
    for (let i = 0; i < 6; i++) c += abc[crypto.randomInt(abc.length)];
    if (!db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(c)) return c;
  }
}

const str = (v, max, name, { required = false } = {}) => {
  if (v == null || v === '') { if (required) bad('missing_' + name); return null; }
  if (typeof v !== 'string') bad('invalid_' + name);
  v = v.trim();
  if (required && !v) bad('missing_' + name);
  if (v.length > max) bad('too_long_' + name);
  return v;
};
// Whole numbers only, as a number or plain digits: true, [5], '' and '0x5' are refused instead of being converted.
const int = (v, name, min = -1e9, max = 1e9) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) bad('invalid_' + name);
  return n;
};
// A real calendar day: 31 February would otherwise roll over into March.
const isDate = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Behind a host's proxy every visitor shares the proxy's address, so the attempt limits need the header where the host puts the real one.
// Set CLIENT_IP_HEADER only to a header the host itself overwrites: otherwise visitors could write their own.
const IP_HEADER = (process.env.CLIENT_IP_HEADER || (process.env.VERCEL ? 'x-real-ip' : '')).toLowerCase();
const ipOf = req => (IP_HEADER && String(req.headers[IP_HEADER] || '').split(',')[0].trim().slice(0, 64)) || req.socket.remoteAddress || 'x';
ipOf.proxied = !!IP_HEADER;
const lineOfReq = req => S.lineOf(ipOf(req));
const guard = S.guard({ db, cloud, tx, HttpError, L, now, lineOfReq });

// Login throttling, for 15 minutes each:
//   5 wrong passwords for one account from one line (home, phone, office): nobody can lock a member out from elsewhere.
//   50 wrong passwords from one line, whatever the accounts.
//   20 wrong passwords for one account from anywhere, for guesses spread over many lines. Devices the member has used before are let through,
//   so the attacker is stopped and the member is not.
const LOCK_MS = 15 * 60 * 1000;
const fails = cloud.map('fails');
const failKeys = (req, email) => [['pair', `${lineOfReq(req)} ${email}`, 5], ['line', lineOfReq(req), 50], ['account', 'account ' + email, 20]].map(([kind, k, max]) => [kind, sha(k), max]);
function checkThrottle(req, email, trusted) {
  if (failKeys(req, email).some(([kind, k]) => !(trusted && kind === 'account') && fails.get(k)?.until > Date.now())) throw new HttpError(429, 'locked', 'Too many attempts. Try again in 15 minutes.');
}
// Returns what was locked by this wrong attempt. Never call it inside a transaction that is then refused: the count would be rolled back with it.
function failed(req, email, user) {
  if (db.depth > 0) throw new Error('wrong attempts must be counted outside a transaction');
  const hit = tx(() => failKeys(req, email).filter(([, k, max]) => {
    const old = fails.get(k), f = old && Date.now() - old.at < LOCK_MS ? old : { n: 0, until: 0, at: Date.now() };
    const lock = ++f.n >= max; if (lock) { f.until = Date.now() + LOCK_MS; f.at = Date.now(); f.n = 0; }
    fails.set(k, f); return lock;
  }).map(([kind]) => kind))();
  guard.event('login_failed', req, { userId: user?.id });
  if (!hit.length) return;
  guard.event('login_locked', req, { userId: user?.id, keep: true, what: hit.join('+') });
  if (user && user.role !== 'member') guard.alert(user.id, 'wrong-passwords', 'Many wrong passwords were tried on your account, so sign-in from there is paused for 15 minutes. If it wasn’t you, change your password.', 'جُرّبت كلمات مرور خاطئة كثيرة على حسابك، فأُوقف الدخول من هناك 15 دقيقة. إن لم تكن أنت، فغيّر كلمة المرور.');
  const boss = guard.owner();
  if (boss && boss.id !== user?.id && hit.some(k => k !== 'pair')) guard.alert(boss.id, 'attack', 'Many wrong passwords are being tried on the site. Sign-in from there is paused; the details are in the audit log.', 'تُجرَّب كلمات مرور خاطئة كثيرة على الموقع. أُوقف الدخول من هناك، والتفاصيل في سجل التدقيق.');
}
const forgive = (req, email) => fails.delete(failKeys(req, email)[0][1]);
setInterval(() => { for (const [k, f] of fails) if (Date.now() - f.at > LOCK_MS && f.until < Date.now()) fails.delete(k); }, LOCK_MS).unref();
// A device this member has signed in on before. The value can't be made up, and changing the password makes the old ones worthless.
const deviceMark = u => crypto.createHmac('sha256', u.pass).update('device:' + u.id).digest('hex');
const knownDevice = (req, u) => { const m = /(?:^|;\s*)dev=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || ''); return !!(m && u) && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(deviceMark(u))); };
const deviceCookie = (req, u) => `dev=${deviceMark(u)}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=31536000${secure(req)}`;
// A member confirming with their own password while signed in.
function confirmPassword(ctx, u, pw) {
  checkThrottle(ctx.req, u.email, true);
  if (typeof pw !== 'string' || pw.length > MAX_PASSWORD || !checkPassword(pw, u.pass).ok) { failed(ctx.req, u.email, u); bad('wrong_password'); }
  forgive(ctx.req, u.email);
}
function checkNewPassword(pw, who) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > MAX_PASSWORD) bad('weak_password', 'Use at least 8 characters.');
  if (S.weakPassword(pw, who)) bad('common_password', 'This password is too easy to guess.');
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size <= limit) return chunks.push(c);
      // Answer first, drop the rest unread; cut the connection only if the sender keeps going.
      chunks.length = 0;
      reject(new HttpError(413, 'too_large'));
      if (size > limit * 8) req.destroy();
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject); req.on('close', () => { if (!req.complete) reject(new HttpError(400, 'incomplete')); });
  });
}

function imageType(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
function saveImage(buf) {
  const ext = imageType(buf);
  if (!ext) bad('not_an_image', 'Upload a PNG, JPEG or WebP image.');
  buf = cleanPhoto(buf, ext); // no hidden location, date or device
  if (!buf) bad('not_an_image', 'This photo is damaged.');
  if (cloud.on && cloud.free() < buf.length) throw new HttpError(507, 'storage_full');
  const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), buf); cloud.save(path.join(UPLOADS, name), buf);
  return '/uploads/' + name;
}
function removeUpload(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const f = path.join(UPLOADS, path.basename(url));
  fs.rm(f, { force: true }, () => {}); cloud.remove(f);
}

const sessionToken = req => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1] || null;
const memberView = req => /(?:^|;\s*)view=member(?:;|$)/.test(req.headers.cookie || '');
function currentUser(req) {
  const token = sessionToken(req);
  if (!token) return null;
  const s = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(sha(token));
  if (!s || s.expires_at < Date.now()) return null;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
  if (!u || u.status !== 'active') return null;
  if (u.role !== 'member' && s.expires_at - Date.now() < (SESSION_DAYS - ADMIN_DAYS) * 864e5) return null;
  // An admin looking at the site as a member really is treated as one. The cookie can only take rights away.
  return u.role !== 'member' && memberView(req) ? { ...u, role: 'member', areas: '[]' } : u;
}
const secure = req => req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
function startSession({ req, res }, userId) {
  const before = sessionToken(req);
  if (before) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(before)); // the one this browser had is over
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie', [`sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure(req)}`, deviceCookie(req, db.prepare('SELECT * FROM users WHERE id = ?').get(userId))]);
}

function selfUser(u) {
  const pub = L.publicUser(db, u, u);
  const lv = L.levelFor(L.levels(db), pub.points);
  return Object.assign(pub, {
    email: u.email, role: u.role, areas: JSON.parse(u.areas || '[]'), visibility: u.visibility, lang: u.lang,
    referral_code: u.referral_code, member_view: u.role === 'member' && db.prepare('SELECT role FROM users WHERE id = ?').get(u.id).role !== 'member', progress: lv.progress, to_next: lv.toNext,
    next_level: lv.next ? { name_en: lv.next.name_en, name_ar: lv.next.name_ar, min_points: lv.next.min_points } : null,
    unread: db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0').get(u.id).n,
  });
}

// ---------- router ----------
const routes = [];
function route(method, pattern, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, opts, handler });
}
const need = (ctx) => { if (!ctx.user) throw new HttpError(401, 'sign_in'); return ctx.user; };
const needArea = (ctx, area) => { const u = need(ctx); if (!L.hasArea(u, area)) forbid(); return u; };
const needSuper = (ctx) => { const u = need(ctx); if (u.role !== 'super_admin') forbid(); return u; };

// ===== Auth =====
// On a public address anyone could reach the setup page first, so the owner proves themselves with SETUP_CODE from the host's settings.
const SETUP_CODE = process.env.SETUP_CODE || '';
route('GET', '/api/health', () => { db.prepare('SELECT 1 FROM settings LIMIT 1').get(); return { ok: true }; });
route('GET', '/api/setup', () => ({ needsSetup: !db.prepare('SELECT 1 FROM users LIMIT 1').get(), needsCode: !!SETUP_CODE,
  registrationOpen: L.setting(db, 'registration_open') === '1',
  club: { en: L.setting(db, 'club_name_en'), ar: L.setting(db, 'club_name_ar') } }));

function validateNewUser(b) {
  const name = str(b.name, 80, 'name', { required: true });
  const email = str(b.email, 160, 'email', { required: true }).toLowerCase();
  if (!EMAIL_RE.test(email)) bad('invalid_email');
  checkNewPassword(b.password, { email, name });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) bad('email_taken');
  return { name, email };
}

route('POST', '/api/setup', (ctx) => {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) forbid();
  if (SETUP_CODE) { // checked before the transaction, so that a wrong code stays counted
    checkThrottle(ctx.req, 'setup');
    const given = typeof ctx.body.setupCode === 'string' ? ctx.body.setupCode.trim() : '';
    if (!crypto.timingSafeEqual(Buffer.from(sha(given)), Buffer.from(sha(SETUP_CODE)))) { failed(ctx.req, 'setup'); bad('invalid_setup_code'); }
  }
  return tx(() => {
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) forbid();
    const { name, email } = validateNewUser(ctx.body);
    const id = Number(db.prepare(`INSERT INTO users (email, name, pass, role, theme, referral_code, joined_at) VALUES (?, ?, ?, 'super_admin', 'navy', ?, ?)`)
      .run(email, name, hashPassword(ctx.body.password), referralCode(), now()).lastInsertRowid);
    L.audit(db, id, 'setup.super_admin', `user:${id}`, {});
    L.activity(db, 'joined', id);
    startSession(ctx, id);
    return { ok: true };
  })();
});

route('POST', '/api/register', (ctx) => {
  if (L.setting(db, 'registration_open') !== '1') bad('registration_closed');
  if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) bad('setup_first');
  guard.take('register', lineOfReq(ctx.req), 60, 3600e3); // a full classroom may join from one address
  return tx(() => {
    const { name, email } = validateNewUser(ctx.body);
    let referrer = null;
    const code = str(ctx.body.referralCode, 20, 'referral');
    if (code) {
      referrer = db.prepare("SELECT id, email FROM users WHERE referral_code = ? AND status = 'active'").get(code.toUpperCase());
      if (!referrer) bad('invalid_referral');
      if (referrer.email === email) bad('self_referral');
    }
    const id = Number(db.prepare(`INSERT INTO users (email, name, pass, theme, referral_code, referred_by, recruit_status, joined_at, lang) VALUES (?, ?, ?, 'navy', ?, ?, ?, ?, ?)`)
      .run(email, name, hashPassword(ctx.body.password), referralCode(), referrer ? referrer.id : null, referrer ? 'pending' : null, now(),
        ctx.body.lang === 'en' ? 'en' : 'ar').lastInsertRowid);
    L.activity(db, 'joined', id);
    if (referrer) L.notify(db, referrer.id, 'referral', `${name} joined with your code — waiting for verification.`, `${name} انضم برمزك — بانتظار التحقق.`, '#/invite');
    // The owner and the admins who manage members hear about every new member (whoever invited them has just been told).
    for (const a of db.prepare("SELECT * FROM users WHERE role IN ('admin','super_admin') AND status = 'active'").all())
      if (L.hasArea(a, 'members') && a.id !== referrer?.id) L.notify(db, a.id, 'admin', `${name} joined the club.`, `عضو جديد في النادي: ${name}`, `#/u/${id}`);
    startSession(ctx, id);
    return { ok: true };
  })();
});

route('POST', '/api/login', (ctx) => {
  const email = (str(ctx.body.email, 160, 'email') || '').toLowerCase();
  const pw = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, MAX_PASSWORD + 1) : '';
  let u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const known = knownDevice(ctx.req, u);
  checkThrottle(ctx.req, email, known);
  // Unknown emails are checked against a dummy hash, so the response time doesn't reveal who is a member.
  const match = checkPassword(pw, u ? u.pass : DUMMY);
  if (!u || !match.ok) { failed(ctx.req, email, u); throw new HttpError(401, 'wrong_login'); }
  if (u.status !== 'active') throw new HttpError(403, 'deactivated');
  forgive(ctx.req, email);
  if (match.old) { // only if nobody changed the password meanwhile
    db.prepare('UPDATE users SET pass = ? WHERE id = ? AND pass = ?').run(hashPassword(pw), u.id, u.pass);
    u = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  }
  startSession(ctx, u.id);
  if (u.role !== 'member') {
    guard.event('admin_login', ctx.req, { userId: u.id, keep: true, known_device: known });
    if (!known && !match.old) guard.alert(u.id, 'new-device', 'Your admin account was opened on a new device. If it wasn’t you, change your password.', 'فُتح حسابك الإشرافي على جهاز جديد. إن لم تكن أنت، فغيّر كلمة المرور.');
  }
  return { ok: true };
});

route('POST', '/api/logout', (ctx) => {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(ctx.req.headers.cookie || '');
  if (m) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(m[1]));
  ctx.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  return { ok: true };
});

route('GET', '/api/me', (ctx) => {
  const u = need(ctx);
  // Members who signed in before devices were remembered get their mark here, so an attack on their account can't shut them out.
  if (!knownDevice(ctx.req, u)) ctx.res.setHeader('Set-Cookie', deviceCookie(ctx.req, u));
  const me = selfUser(u);
  // Celebrations not yet shown: new awards and levels reached since the last visit.
  const newAwards = db.prepare(`SELECT ua.id, a.name_en, a.name_ar, a.icon, a.color FROM user_awards ua JOIN awards a ON a.id = ua.award_id
    WHERE ua.user_id = ? AND ua.seen = 0 ORDER BY ua.id`).all(u.id);
  me.celebrate = { awards: newAwards, level: me.level.index > u.level_seen ? me.level : null };
  return me;
});
route('POST', '/api/me/celebrated', (ctx) => {
  const u = need(ctx);
  db.prepare('UPDATE user_awards SET seen = 1 WHERE user_id = ?').run(u.id);
  const lv = L.levelFor(L.levels(db), L.totalPoints(db, u.id));
  db.prepare('UPDATE users SET level_seen = ? WHERE id = ?').run(lv.index, u.id);
  return { ok: true };
});

const THEMES = ['brand', 'navy', 'accent', 'gold', 'rose', 'forest'];
const COVERS = ['dawn', 'summit', 'night', 'sand', 'sea', 'plain'];
route('PATCH', '/api/me', (ctx) => {
  const u = need(ctx); const b = ctx.body;
  const name = b.name !== undefined ? str(b.name, 80, 'name', { required: true }) : u.name;
  const bio = b.bio !== undefined ? (str(b.bio, 300, 'bio') || '') : u.bio;
  const theme = b.theme !== undefined ? (THEMES.includes(b.theme) ? b.theme : bad('invalid_theme')) : u.theme;
  const cover = b.cover !== undefined ? (COVERS.includes(b.cover) ? b.cover : bad('invalid_cover')) : u.cover;
  const visibility = b.visibility !== undefined ? (['members', 'limited'].includes(b.visibility) ? b.visibility : bad('invalid_visibility')) : u.visibility;
  const lang = b.lang !== undefined ? (['ar', 'en'].includes(b.lang) ? b.lang : bad('invalid_lang')) : u.lang;
  db.prepare('UPDATE users SET name = ?, bio = ?, theme = ?, cover = ?, visibility = ?, lang = ? WHERE id = ?')
    .run(name, bio, theme, cover, visibility, lang, u.id);
  return selfUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id));
});
route('POST', '/api/me/password', (ctx) => {
  const u = need(ctx);
  confirmPassword(ctx, u, ctx.body.current);
  checkNewPassword(ctx.body.password, u);
  return tx(() => {
    db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPassword(ctx.body.password), u.id);
    // Sign out every other device; this one stays signed in.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(u.id, sha(sessionToken(ctx.req)));
    L.audit(db, u.id, 'account.password_change', `user:${u.id}`, {});
    ctx.res.setHeader('Set-Cookie', deviceCookie(ctx.req, db.prepare('SELECT * FROM users WHERE id = ?').get(u.id)));
    return { ok: true };
  })();
});
route('POST', '/api/me/avatar', { raw: true }, (ctx) => {
  const u = need(ctx); guard.take('avatar', u.id, 30);
  const url = saveImage(ctx.raw);
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(url, u.id);
  removeUpload(u.avatar);
  return { avatar: url };
});
route('DELETE', '/api/me/avatar', (ctx) => {
  const u = need(ctx);
  db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(u.id);
  removeUpload(u.avatar);
  return { ok: true };
});

// ===== Members & profiles =====
route('GET', '/api/members', (ctx) => {
  const v = need(ctx);
  const q = String(ctx.query.get('q') || '').trim().toLowerCase();
  const rows = db.prepare("SELECT * FROM users WHERE status = 'active' ORDER BY lower(name), id").all();
  return rows.filter(u => !q || u.name.toLowerCase().includes(q)).map(u => L.publicUser(db, u, v));
});

function history(userId) {
  return db.prepare(`SELECT b.id, b.status, m.id AS meeting_id, m.title_en, m.title_ar, m.date, m.topic, rt.key AS role_key, rt.name_en, rt.name_ar, rt.grp,
      (SELECT COALESCE(SUM(p.amount),0) FROM points p WHERE p.source_key = 'booking:' || b.id AND p.status = 'approved') AS points
    FROM bookings b JOIN meetings m ON m.id = b.meeting_id JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key
    WHERE b.user_id = ? AND b.status = 'completed' ORDER BY m.date DESC`).all(userId);
}
function userAwards(userId) {
  return db.prepare(`SELECT ua.id, ua.awarded_at, ua.note, ua.meeting_id, a.key, a.name_en, a.name_ar, a.desc_en, a.desc_ar, a.icon, a.color
    FROM user_awards ua JOIN awards a ON a.id = ua.award_id WHERE ua.user_id = ? ORDER BY ua.awarded_at DESC`).all(userId);
}
function mountain(userId) {
  const lvls = L.levels(db);
  const pts = L.totalPoints(db, userId);
  const lv = L.levelFor(lvls, pts);
  return { points: pts, index: lv.index, progress: lv.progress, to_next: lv.toNext,
    levels: lvls.map((l, i) => ({ min_points: l.min_points, name_en: l.name_en, name_ar: l.name_ar, reached: i <= lv.index })) };
}

const CERT = 'id, kind, title_en, title_ar, tier, name, signer, code, issued_at';
route('GET', '/api/members/:id', (ctx) => {
  const v = need(ctx);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!u || (u.status !== 'active' && !L.isAdmin(v))) notFound();
  const pub = L.publicUser(db, u, v);
  pub.mountain = mountain(u.id);
  if (pub.limited) return pub;
  pub.history = history(u.id);
  pub.awards = userAwards(u.id);
  pub.certificates = db.prepare(`SELECT ${CERT} FROM certificates WHERE user_id = ? AND revoked_at IS NULL ORDER BY issued_at DESC, id DESC`).all(u.id);
  pub.counts = L.counts(db, u.id);
  return pub;
});

route('GET', '/api/my/points', (ctx) => {
  const u = need(ctx);
  return db.prepare(`SELECT p.id, p.amount, p.reason, p.rule_key, p.status, p.created_at, m.title_en, m.title_ar
    FROM points p LEFT JOIN meetings m ON m.id = p.meeting_id WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC`).all(u.id);
});

// ===== Levels, rules, roles, awards (read) =====
route('GET', '/api/catalog', (ctx) => {
  need(ctx);
  return {
    levels: L.levels(db),
    rules: db.prepare('SELECT * FROM point_rules ORDER BY sort').all(),
    roles: db.prepare('SELECT r.*, p.points FROM role_types r LEFT JOIN point_rules p ON p.key = r.rule_key ORDER BY r.sort').all(),
  };
});
route('GET', '/api/awards', (ctx) => {
  const v = need(ctx);
  const uid = ctx.query.get('user') ? int(ctx.query.get('user'), 'user') : v.id;
  const owner = uid === v.id ? v : db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  const hidden = !owner || L.publicUser(db, owner, v).limited; // same rule as the profile page
  const earned = new Map();
  if (!hidden) for (const a of db.prepare('SELECT award_id, COUNT(*) AS n, MAX(awarded_at) AS last FROM user_awards WHERE user_id = ? GROUP BY award_id').all(uid)) earned.set(a.award_id, a);
  return db.prepare('SELECT * FROM awards WHERE active = 1 ORDER BY sort, id').all().map(a => Object.assign(a, {
    earned: earned.has(a.id), times: earned.get(a.id)?.n || 0, last: earned.get(a.id)?.last || null,
    holders: db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM user_awards WHERE award_id = ?').get(a.id).n,
  }));
});

// ===== Meetings & booking =====
const sessions = require('./booking')({ route, db, tx, need, needArea, bad, forbid, notFound, L, now, int, guard });
const { meetingOut } = sessions;

route('GET', '/api/meetings', (ctx) => {
  const v = need(ctx);
  const scope = ctx.query.get('scope') || 'upcoming';
  const today = L.kuwaitToday();
  let rows;
  if (scope === 'upcoming') rows = db.prepare("SELECT * FROM meetings WHERE status = 'scheduled' AND date >= ? ORDER BY date").all(today);
  else if (scope === 'past') rows = db.prepare("SELECT * FROM meetings WHERE status <> 'archived' AND (date < ? OR status = 'completed') ORDER BY date DESC").all(today);
  else if (scope === 'all' && L.hasArea(v, 'meetings')) rows = db.prepare('SELECT * FROM meetings ORDER BY date DESC').all();
  else bad('invalid_scope');
  return rows.map(m => meetingOut(m, v));
});

route('GET', '/api/meetings/:id', (ctx) => {
  const v = need(ctx);
  const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!m || (m.status === 'archived' && !L.hasArea(v, 'meetings'))) notFound();
  const out = meetingOut(m, v);
  out.photos = db.prepare('SELECT id, file, caption FROM photos WHERE meeting_id = ? ORDER BY id').all(m.id);
  out.awards = db.prepare(`SELECT ua.id, ua.note, u.id AS user_id, u.name, u.avatar, a.name_en, a.name_ar, a.icon, a.color
    FROM user_awards ua JOIN users u ON u.id = ua.user_id JOIN awards a ON a.id = ua.award_id WHERE ua.meeting_id = ? ORDER BY ua.id`).all(m.id);
  out.points_awarded = db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM points WHERE meeting_id = ? AND status = 'approved'").get(m.id).t;
  out.cancel_cutoff_hours = Number(L.setting(db, 'cancel_cutoff_hours'));
  return out;
});

route('GET', '/api/my/bookings', (ctx) => {
  const u = need(ctx);
  return db.prepare(`SELECT b.id, b.status, b.created_at, m.id AS meeting_id, m.title_en, m.title_ar, m.date, m.time, rt.name_en, rt.name_ar
    FROM bookings b JOIN meetings m ON m.id = b.meeting_id JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key
    WHERE b.user_id = ? ORDER BY m.date DESC, b.id DESC`).all(u.id);
});

// ===== Referrals =====
route('GET', '/api/my/referrals', (ctx) => {
  const u = need(ctx);
  const rules = Object.fromEntries(db.prepare('SELECT key, points FROM point_rules').all().map(r => [r.key, r.points]));
  const invitations = db.prepare('SELECT id, invitee_name, contact, contact_norm, invited_on, status FROM invitations WHERE inviter_id = ? ORDER BY invited_on DESC, id DESC').all(u.id);
  const recruits = db.prepare('SELECT id, name, avatar, joined_at, recruit_status FROM users WHERE referred_by = ? ORDER BY joined_at DESC').all(u.id);
  const approved = db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM points WHERE user_id = ? AND rule_key IN ('invite_twice','recruit') AND status = 'approved'").get(u.id).t;
  // Pending: people with exactly one verified + some pending, or two+ invitations not yet verified; recruits not verified.
  const byContact = {};
  for (const i of invitations) if (i.status !== 'rejected') (byContact[i.contact_norm] ||= []).push(i);
  let pending = 0;
  for (const [c, list] of Object.entries(byContact)) {
    const rewarded = db.prepare("SELECT 1 FROM points WHERE rule_key = 'invite_twice' AND source_key = ? AND status = 'approved'").get(`${u.id}:${c}`);
    if (!rewarded && list.length >= 2) pending += rules.invite_twice;
  }
  pending += recruits.filter(r => r.recruit_status === 'pending').length * rules.recruit;
  return { code: u.referral_code, invitations: invitations.map(({ contact_norm, ...i }) => i), recruits, approved_points: approved, pending_points: pending, rules };
});

route('POST', '/api/my/invitations', (ctx) => {
  const u = need(ctx); guard.take('invite', u.id, 60);
  const name = str(ctx.body.name, 80, 'name', { required: true });
  const contact = str(ctx.body.contact, 120, 'contact', { required: true });
  const norm = L.normContact(contact);
  if (norm.length < 6) bad('invalid_contact', 'Enter the person’s email or phone number.');
  if (norm === u.email.toLowerCase()) bad('self_referral');
  const member = db.prepare('SELECT 1 FROM users WHERE email = ?').get(norm);
  if (member) bad('already_member');
  if (ctx.body.date && !isDate(ctx.body.date)) bad('invalid_date');
  const on = ctx.body.date || L.kuwaitToday();
  if (on > L.kuwaitToday()) bad('future_date');
  try {
    db.prepare('INSERT INTO invitations (inviter_id, invitee_name, contact, contact_norm, invited_on, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(u.id, name, contact, norm, on, now());
  } catch (e) { if (/UNIQUE/.test(e.message)) bad('duplicate_invitation'); throw e; }
  return { ok: true };
});

// ===== Leaderboard, feed, notifications =====
route('GET', '/api/leaderboard', (ctx) => {
  const v = need(ctx);
  const period = ctx.query.get('period') || 'all';
  if (!['all', 'month', 'year'].includes(period)) bad('invalid_period');
  const since = period === 'all' ? '0000' : L.periodStart(period);
  const users = db.prepare("SELECT * FROM users WHERE status = 'active' ORDER BY id").all();
  const byId = new Map(users.map(u => [u.id, u]));
  const pts = db.prepare("SELECT user_id, SUM(amount) AS t FROM points WHERE status = 'approved' AND created_at >= ? GROUP BY user_id").all(since);
  const ptsMap = new Map(pts.map(p => [p.user_id, p.t]));
  const ranking = users.map(u => Object.assign(L.publicUser(db, u, v), { period_points: ptsMap.get(u.id) || 0 }))
    .sort((a, b) => b.period_points - a.period_points || b.points - a.points || a.name.localeCompare(b.name));
  const top = (sql) => {
    const r = db.prepare(sql).get(since);
    return r && r.n && byId.has(r.user_id) ? Object.assign(L.publicUser(db, byId.get(r.user_id), v), { count: r.n }) : null;
  };
  const roleTop = kinds => top(`SELECT b.user_id, COUNT(*) AS n FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key
    JOIN users u ON u.id = b.user_id AND u.status = 'active'
    WHERE b.status = 'completed' AND b.decided_at >= ? ${kinds ? `AND rt.kind IN (${kinds})` : ''} GROUP BY b.user_id ORDER BY n DESC, user_id LIMIT 1`);
  return {
    ranking,
    spotlight: {
      most_active: roleTop(null),
      top_debater: roleTop("'speaker'"),
      top_judge: roleTop("'judge'"),
      top_recruiter: top(`SELECT referred_by AS user_id, COUNT(*) AS n FROM users WHERE recruit_status = 'verified' AND joined_at >= ?
        AND referred_by IN (SELECT id FROM users WHERE status = 'active') GROUP BY referred_by ORDER BY n DESC, user_id LIMIT 1`),
    },
    recent_awards: db.prepare(`SELECT ua.awarded_at, u.id AS user_id, u.name, u.avatar, a.name_en, a.name_ar, a.icon, a.color FROM user_awards ua
      JOIN users u ON u.id = ua.user_id JOIN awards a ON a.id = ua.award_id WHERE u.status = 'active' AND u.visibility = 'members' ORDER BY ua.awarded_at DESC LIMIT 8`).all(),
  };
});

route('GET', '/api/feed', (ctx) => {
  need(ctx);
  const before = ctx.query.get('before') ? int(ctx.query.get('before'), 'before') : 1e12;
  const kind = ctx.query.get('kind') === 'announcement' ? 'announcement' : null;
  const rows = db.prepare(`SELECT a.id, a.kind, a.data, a.created_at, a.meeting_id, u.id AS user_id, u.name, u.avatar, u.visibility,
      m.title_en, m.title_ar, m.date
    FROM activity a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN meetings m ON m.id = a.meeting_id
    WHERE a.id < ? AND (CAST(? AS TEXT) IS NULL OR a.kind = ?) AND (u.id IS NULL OR (u.status = 'active' AND u.visibility = 'members'))
      AND (m.id IS NULL OR m.status <> 'archived')
    ORDER BY a.id DESC LIMIT 30`).all(before, kind, kind);
  return rows.map(r => Object.assign(r, { data: JSON.parse(r.data || '{}') }));
});

route('GET', '/api/notifications', (ctx) => {
  const u = need(ctx);
  return db.prepare('SELECT id, kind, text_en, text_ar, link, read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(u.id);
});
route('POST', '/api/notifications/read', (ctx) => {
  const u = need(ctx), id = ctx.body && ctx.body.id;
  if (id) db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND id = ?').run(u.id, int(id, 'id'));
  else db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(u.id);
  return { ok: true, unread: db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0').get(u.id).n };
});

// =================== Admin ===================
route('GET', '/api/admin/overview', (ctx) => {
  const u = need(ctx); if (!L.isAdmin(u)) forbid();
  const today = L.kuwaitToday();
  const months = [];
  const k = new Date(Date.now() + 3 * 3600e3);
  for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  const per = (sql) => { const m = new Map(db.prepare(sql).all().map(r => [r.ym, r.n])); return months.map(ym => ({ ym, n: m.get(ym) || 0 })); };
  const kuwaitYm = col => `substr(datetime(${col}, '+3 hours'), 1, 7)`;
  const active = db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get().n;
  const engaged = db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM bookings WHERE status = 'completed' AND decided_at >= datetime('now', '-90 days')").get().n;
  return {
    counts: {
      members: active,
      engaged_90d: engaged,
      pending_bookings: db.prepare("SELECT COUNT(*) AS n FROM bookings b JOIN meetings m ON m.id = b.meeting_id WHERE b.status = 'pending' OR (b.status = 'confirmed' AND b.verified = 0 AND m.status = 'scheduled')").get().n,
      pending_invitations: db.prepare("SELECT COUNT(*) AS n FROM invitations WHERE status = 'pending'").get().n,
      pending_recruits: db.prepare("SELECT COUNT(*) AS n FROM users WHERE recruit_status = 'pending'").get().n,
      upcoming_meetings: db.prepare("SELECT COUNT(*) AS n FROM meetings WHERE status = 'scheduled' AND date >= ?").get(today).n,
      unfilled_roles: db.prepare("SELECT * FROM meetings WHERE status = 'scheduled' AND date >= ?").all(today).reduce((n, m) => n + sessions.board(m, u).cards.reduce((k, c) => k + c.free, 0), 0),
      to_confirm: db.prepare("SELECT COUNT(*) AS n FROM bookings b JOIN meetings m ON m.id = b.meeting_id WHERE b.status = 'confirmed' AND m.date <= ?").get(today).n,
    },
    charts: {
      joined: per(`SELECT ${kuwaitYm('joined_at')} AS ym, COUNT(*) AS n FROM users GROUP BY ym`),
      roles: per(`SELECT ${kuwaitYm('decided_at')} AS ym, COUNT(*) AS n FROM bookings WHERE status = 'completed' GROUP BY ym`),
      recruits: per(`SELECT ${kuwaitYm('joined_at')} AS ym, COUNT(*) AS n FROM users WHERE recruit_status = 'verified' GROUP BY ym`),
      points: per(`SELECT ${kuwaitYm('created_at')} AS ym, SUM(amount) AS n FROM points WHERE status = 'approved' GROUP BY ym`),
    },
    participation: db.prepare(`SELECT m.id, m.title_en, m.title_ar, m.date,
        (SELECT COUNT(*) FROM bookings b WHERE b.meeting_id = m.id AND b.status = 'completed') AS completed,
        ${CARDS.reduce((n, c) => n + (c.key === 'president' ? 0 : c.cap), 0)} AS roles
      FROM meetings m WHERE m.status <> 'archived' ORDER BY m.date DESC LIMIT 8`).all(),
    me: { role: u.role, areas: u.role === 'super_admin' ? AREAS : JSON.parse(u.areas) },
  };
});

// --- Meetings ---
function meetingFields(b, current) {
  const f = {};
  const title_en = b.title_en !== undefined ? str(b.title_en, 120, 'title_en', { required: true }) : current?.title_en;
  const title_ar = b.title_ar !== undefined ? str(b.title_ar, 120, 'title_ar', { required: true }) : current?.title_ar;
  if (!title_en || !title_ar) bad('missing_title');
  const date = b.date !== undefined ? b.date : current?.date;
  if (!isDate(date)) bad('invalid_date');
  const time = b.time !== undefined ? (b.time ? (isTime(b.time) ? b.time : bad('invalid_time')) : null) : current?.time ?? null;
  Object.assign(f, { title_en, title_ar, date, time,
    venue: b.venue !== undefined ? str(b.venue, 160, 'venue') : current?.venue ?? null,
    topic: b.topic !== undefined ? str(b.topic, 300, 'topic') : current?.topic ?? null,
    details: b.details !== undefined ? str(b.details, 2000, 'details') : current?.details ?? null,
    results: b.results !== undefined ? str(b.results, 4000, 'results') : current?.results ?? null,
    booking_open: b.booking_open !== undefined ? (b.booking_open ? 1 : 0) : current?.booking_open ?? 1,
    status: b.status !== undefined ? (['scheduled', 'completed', 'archived'].includes(b.status) ? b.status : bad('invalid_status')) : current?.status ?? 'scheduled' });
  return f;
}
route('POST', '/api/admin/meetings', (ctx) => {
  const u = needArea(ctx, 'meetings');
  return tx(() => {
    const f = meetingFields(ctx.body, null);
    const id = Number(db.prepare(`INSERT INTO meetings (title_en, title_ar, date, time, venue, topic, details, results, booking_open, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(f.title_en, f.title_ar, f.date, f.time, f.venue, f.topic, f.details, f.results, f.booking_open, f.status, now()).lastInsertRowid);
    addMeetingRoles(db, id);
    L.activity(db, 'meeting_created', null, id);
    L.audit(db, u.id, 'meeting.create', `meeting:${id}`, f);
    return { id };
  })();
});
route('PATCH', '/api/admin/meetings/:id', (ctx) => {
  const u = needArea(ctx, 'meetings');
  return tx(() => {
    const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!m) notFound();
    const f = meetingFields(ctx.body, m);
    db.prepare(`UPDATE meetings SET title_en=?, title_ar=?, date=?, time=?, venue=?, topic=?, details=?, results=?, booking_open=?, status=? WHERE id=?`)
      .run(f.title_en, f.title_ar, f.date, f.time, f.venue, f.topic, f.details, f.results, f.booking_open, f.status, m.id);
    if (ctx.body.president_name !== undefined)
      db.prepare("UPDATE meeting_roles SET fixed_name = ? WHERE meeting_id = ? AND role_key = 'president'").run(str(ctx.body.president_name, 80, 'president_name'), m.id);
    const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => m[k] !== v).map(([k, v]) => [k, [m[k], v]])); // [old, new]
    L.audit(db, u.id, 'meeting.update', `meeting:${m.id}`, changed);
    // Whoever has a role is told when the session moves or is called off. Other edits don't disturb anybody.
    if (m.status === 'scheduled' && m.date >= L.kuwaitToday()) {
      const off = f.status === 'archived', moved = ['date', 'time', 'venue'].some(k => (m[k] || '') !== (f[k] || ''));
      const at = [f.date, f.time, f.venue].filter(Boolean).join(' · ');
      if (off || moved) for (const b of db.prepare("SELECT DISTINCT user_id FROM bookings WHERE meeting_id = ? AND status IN ('pending','confirmed')").all(m.id))
        if (b.user_id !== u.id) L.notify(db, b.user_id, 'booking', off ? `${f.title_en} was called off.` : `${f.title_en} has changed: ${at}.`, off ? `أُلغيت ${f.title_ar}.` : `تغيّر موعد أو مكان ${f.title_ar}: ${at}.`, off ? '#/bookings' : `#/book/${m.id}`);
    }
    return { ok: true };
  })();
});
route('POST', '/api/admin/meetings/:id/photos', { raw: true }, (ctx) => {
  const u = needArea(ctx, 'meetings');
  const m = db.prepare('SELECT id FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!m) notFound();
  const url = saveImage(ctx.raw);
  const caption = (ctx.query.get('caption') || '').slice(0, 200);
  const id = Number(db.prepare('INSERT INTO photos (meeting_id, file, caption, created_at) VALUES (?, ?, ?, ?)').run(m.id, url, caption, now()).lastInsertRowid);
  L.audit(db, u.id, 'meeting.photo_add', `meeting:${m.id}`, { photo: id });
  return { id, file: url };
});
route('DELETE', '/api/admin/photos/:id', (ctx) => {
  const u = needArea(ctx, 'meetings');
  const p = db.prepare('SELECT * FROM photos WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!p) notFound();
  db.prepare('DELETE FROM photos WHERE id = ?').run(p.id);
  removeUpload(p.file);
  L.audit(db, u.id, 'meeting.photo_remove', `meeting:${p.meeting_id}`, { photo: p.id });
  return { ok: true };
});

// --- Bookings ---
route('GET', '/api/admin/bookings', (ctx) => {
  needArea(ctx, 'bookings');
  const status = ctx.query.get('status');
  return db.prepare(`SELECT b.id, b.status, b.created_at, b.decided_at, m.id AS meeting_id, m.title_en, m.title_ar, m.date, mr.id AS meeting_role_id,
      rt.key AS role_key, rt.name_en, rt.name_ar, b.verified, u.id AS user_id, u.name, u.avatar
    FROM bookings b JOIN meetings m ON m.id = b.meeting_id JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key JOIN users u ON u.id = b.user_id
    ${status ? 'WHERE b.status = ?' : ''} ORDER BY b.id DESC LIMIT 300`).all(...(status ? [status] : []));
});

function bookingFor(id) {
  const b = db.prepare(`SELECT b.*, m.title_en, m.title_ar, m.date, m.time, m.status AS meeting_status, rt.name_en, rt.name_ar, rt.rule_key, rt.key AS role_key
    FROM bookings b JOIN meetings m ON m.id = b.meeting_id JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key WHERE b.id = ?`).get(id);
  if (!b) notFound();
  return b;
}
route('POST', '/api/admin/bookings/:id/:action', (ctx) => {
  const u = needArea(ctx, 'bookings');
  const action = ctx.params.action;
  return tx(() => {
    const b = bookingFor(int(ctx.params.id, 'id'));
    const set = (status) => db.prepare('UPDATE bookings SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(status, u.id, now(), b.id);
    const verify = () => db.prepare('UPDATE bookings SET verified = 1 WHERE id = ?').run(b.id);
    // Marking a role as done approves it too, so both are refused.
    if (['approve', 'complete'].includes(action) && !b.verified && !sessions.canApprove(u, db.prepare('SELECT role FROM users WHERE id = ?').get(b.user_id), b.role_key)) bad('owner_approves');
    if (action === 'approve') {
      // Bookings are confirmed at once; approving one gives its holder the role's powers and the session's private files.
      if (b.status !== 'pending' && !(b.status === 'confirmed' && !b.verified)) bad('not_pending');
      if (b.meeting_status === 'archived') bad('meeting_closed');
      set('confirmed'); verify();
      if (b.status === 'pending') L.notify(db, b.user_id, 'booking', `Confirmed: you are ${b.name_en} at ${b.title_en} (${b.date}).`, `تم التأكيد: أنت ${b.name_ar} في ${b.title_ar} (${b.date}).`, `#/book/${b.meeting_id}`);
      else if (sessions.KEY_ROLES.includes(b.role_key)) L.notify(db, b.user_id, 'booking', `Approved: your role as ${b.name_en} is ready (${b.title_en}, ${b.date}).`, `تم اعتماد دورك: ${b.name_ar} في ${b.title_ar} (${b.date}).`, `#/book/${b.meeting_id}`);
    } else if (action === 'reject') {
      if (b.status !== 'pending') bad('not_pending');
      set('rejected');
      L.notify(db, b.user_id, 'booking', `Your request for ${b.name_en} (${b.title_en}) was not approved.`, `لم يُعتمد طلبك لدور ${b.name_ar} (${b.title_ar}).`, `#/book/${b.meeting_id}`);
    } else if (action === 'cancel') {
      if (!['pending', 'confirmed'].includes(b.status)) bad('cannot_cancel');
      set('cancelled');
      L.notify(db, b.user_id, 'booking', `Your booking for ${b.name_en} (${b.title_en}) was cancelled by the club.`, `ألغى النادي حجزك لدور ${b.name_ar} (${b.title_ar}).`, `#/book/${b.meeting_id}`);
    } else if (action === 'complete' || action === 'no_show') {
      if (b.status !== 'confirmed') bad('not_confirmed');
      if (b.date > L.kuwaitToday()) bad('meeting_not_held');
      if (b.user_id === u.id && u.role !== 'super_admin') bad('no_self_approval');
      if (action === 'no_show') { set('no_show'); }
      else {
        set('completed'); verify();
        if (b.rule_key) L.award(db, { userId: b.user_id, ruleKey: b.rule_key, sourceKey: `booking:${b.id}`, meetingId: b.meeting_id, by: u.id,
          reason: `${b.name_en} — ${b.title_en}` });
        L.activity(db, 'role_completed', b.user_id, b.meeting_id, { name_en: b.name_en, name_ar: b.name_ar });
        L.recalc(db, b.user_id);
      }
    } else notFound();
    L.audit(db, u.id, `booking.${action}`, `booking:${b.id}`, { user: b.user_id, meeting: b.meeting_id, role: b.role_key });
    return { ok: true };
  })();
});

// Manual assign / reassign: replaces any live booking on that role.
route('POST', '/api/admin/meeting-roles/:id/assign', (ctx) => {
  const u = needArea(ctx, 'bookings');
  return tx(() => {
    const mr = db.prepare('SELECT mr.*, rt.bookable, rt.name_en, rt.name_ar, m.title_en, m.title_ar, m.date, m.status AS meeting_status FROM meeting_roles mr JOIN role_types rt ON rt.key = mr.role_key JOIN meetings m ON m.id = mr.meeting_id WHERE mr.id = ?')
      .get(int(ctx.params.id, 'id'));
    if (!mr) notFound();
    if (mr.meeting_status === 'archived') bad('meeting_closed');
    const no = sessions.assignRefusal(mr, mr.meeting_id); if (no) bad(no);
    const target = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(int(ctx.body.userId, 'userId'));
    if (!target) bad('invalid_user');
    if (!sessions.canApprove(u, target, mr.role_key)) bad('owner_approves');
    const live = db.prepare("SELECT * FROM bookings WHERE meeting_role_id = ? AND status IN ('pending','confirmed','completed')").get(mr.id);
    if (live && live.status === 'completed') bad('already_completed');
    const other = db.prepare("SELECT b.id FROM bookings b WHERE b.meeting_id = ? AND b.user_id = ? AND b.status IN ('pending','confirmed','completed') AND b.meeting_role_id <> ?").get(mr.meeting_id, target.id, mr.id);
    if (other) bad('member_has_other_role');
    if (live) {
      db.prepare("UPDATE bookings SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?").run(u.id, now(), live.id);
      if (live.user_id !== target.id) L.notify(db, live.user_id, 'booking', `Your role ${mr.name_en} (${mr.title_en}) was reassigned.`, `أُعيد إسناد دور ${mr.name_ar} (${mr.title_ar}).`, `#/book/${mr.meeting_id}`);
    }
    const id = Number(db.prepare(`INSERT INTO bookings (meeting_role_id, meeting_id, user_id, status, created_at, decided_by, decided_at, verified) VALUES (?, ?, ?, 'confirmed', ?, ?, ?, 1)`)
      .run(mr.id, mr.meeting_id, target.id, now(), u.id, now()).lastInsertRowid);
    L.notify(db, target.id, 'booking', `You were assigned ${mr.name_en} at ${mr.title_en} (${mr.date}).`, `تم إسناد دور ${mr.name_ar} إليك في ${mr.title_ar} (${mr.date}).`, `#/book/${mr.meeting_id}`);
    L.audit(db, u.id, live ? 'booking.reassign' : 'booking.assign', `meeting_role:${mr.id}`, { user: target.id, replaced: live ? live.user_id : null });
    return { id };
  })();
});

// --- Members & permissions ---
route('GET', '/api/admin/members', (ctx) => {
  needArea(ctx, 'members');
  return db.prepare('SELECT id, email, name, avatar, role, areas, status, joined_at, referred_by, recruit_status, referral_code FROM users ORDER BY joined_at DESC').all()
    .map(u => Object.assign(u, { areas: JSON.parse(u.areas), points: L.totalPoints(db, u.id), counts: L.counts(db, u.id) }));
});
route('PATCH', '/api/admin/members/:id', (ctx) => {
  const a = needArea(ctx, 'members');
  const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!t) notFound();
  if (t.role === 'super_admin') forbid();
  if (t.role === 'admin' && a.role !== 'super_admin') forbid();
  const status = ctx.body.status;
  if (!['active', 'deactivated'].includes(status)) bad('invalid_status');
  return tx(() => {
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, t.id);
    if (status === 'deactivated') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    L.audit(db, a.id, `member.${status === 'active' ? 'activate' : 'deactivate'}`, `user:${t.id}`, {});
    return { ok: true };
  })();
});
route('POST', '/api/admin/members/:id/reset-password', (ctx) => {
  const a = needArea(ctx, 'members');
  const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!t) notFound();
  if (t.role === 'super_admin' || (t.role === 'admin' && a.role !== 'super_admin')) forbid();
  const temp = crypto.randomBytes(9).toString('base64url'), pass = hashPassword(temp);
  return tx(() => {
    db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(pass, t.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    fails.delete(failKeys(ctx.req, t.email)[2][1]); // their devices are no longer known: the new password must work even during an attack
    L.audit(db, a.id, 'member.reset_password', `user:${t.id}`, {});
    L.notify(db, t.id, 'admin', 'An admin gave you a temporary password. Choose your own in your profile.', 'أعطاك أحد المشرفين كلمة مرور مؤقتة. اختر كلمة مرورك من ملفك.', '#/profile');
    return { temporary_password: temp };
  })();
});
route('POST', '/api/admin/members/:id/reset-photo', (ctx) => {
  const a = needArea(ctx, 'members');
  const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!t) notFound();
  if (a.role !== 'super_admin' && t.role !== 'member' && t.id !== a.id) forbid();
  db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(t.id);
  removeUpload(t.avatar);
  L.audit(db, a.id, 'member.reset_photo', `user:${t.id}`, {});
  return { ok: true };
});
// Only the super admin appoints, limits or removes admins.
route('POST', '/api/admin/members/:id/role', (ctx) => {
  const s = needSuper(ctx);
  const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!t || t.id === s.id) bad('invalid_user');
  const role = ctx.body.role;
  if (!['admin', 'member'].includes(role)) bad('invalid_role');
  if (role === 'admin' && ctx.body.areas !== undefined && !Array.isArray(ctx.body.areas)) bad('invalid_areas');
  const areas = role === 'admin' ? [...new Set((ctx.body.areas || []).filter(x => AREAS.includes(x)))] : [];
  return tx(() => {
  db.prepare('UPDATE users SET role = ?, areas = ? WHERE id = ?').run(role, JSON.stringify(areas), t.id);
  L.audit(db, s.id, t.role === role ? 'admin.areas' : (role === 'admin' ? 'admin.appoint' : 'admin.remove'), `user:${t.id}`, { areas });
  L.notify(db, t.id, 'admin', role === 'admin' ? 'You are now a club admin.' : 'Your admin access was removed.', role === 'admin' ? 'أصبحت مشرفاً في النادي.' : 'تمت إزالة صلاحيات الإشراف.', '#/');
  return { ok: true };
  })();
});
route('POST', '/api/admin/transfer', (ctx) => {
  const s = needSuper(ctx);
  confirmPassword(ctx, s, ctx.body.password);
  return tx(() => {
    const t = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(int(ctx.body.userId, 'userId'));
    if (!t) bad('must_be_admin');
    db.prepare("UPDATE users SET role = 'admin', areas = ? WHERE id = ?").run(JSON.stringify(AREAS), s.id);
    db.prepare("UPDATE users SET role = 'super_admin', areas = '[]' WHERE id = ?").run(t.id);
    L.audit(db, s.id, 'super_admin.transfer', `user:${t.id}`, {});
    return { ok: true };
  })();
});

// --- Points ---
route('GET', '/api/admin/points', (ctx) => {
  needArea(ctx, 'points');
  const uid = ctx.query.get('user');
  return db.prepare(`SELECT p.*, u.name, m.title_en, m.title_ar, c.name AS by_name FROM points p JOIN users u ON u.id = p.user_id
    LEFT JOIN meetings m ON m.id = p.meeting_id LEFT JOIN users c ON c.id = p.created_by
    ${uid ? 'WHERE p.user_id = ?' : ''} ORDER BY p.id DESC LIMIT 300`).all(...(uid ? [int(uid, 'user')] : []));
});
route('POST', '/api/admin/points', (ctx) => {
  const a = needArea(ctx, 'points');
  return tx(() => {
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.body.userId, 'userId'));
    if (!t) bad('invalid_user');
    if (t.id === a.id && a.role !== 'super_admin') bad('no_self_approval');
    const amount = int(ctx.body.amount, 'amount', -1000, 1000);
    if (!amount) bad('invalid_amount');
    const reason = str(ctx.body.reason, 200, 'reason', { required: true });
    const id = L.award(db, { userId: t.id, amount, reason, by: a.id, ruleKey: 'manual' });
    L.audit(db, a.id, 'points.adjust', `user:${t.id}`, { amount, reason, point: id });
    return { id };
  })();
});
route('POST', '/api/admin/points/:id/revoke', (ctx) => {
  const a = needArea(ctx, 'points');
  return tx(() => {
    const p = db.prepare("SELECT * FROM points WHERE id = ? AND status = 'approved'").get(int(ctx.params.id, 'id'));
    if (!p) notFound();
    if (p.user_id === a.id && p.amount < 0 && a.role !== 'super_admin') bad('no_self_approval');
    db.prepare("UPDATE points SET status = 'revoked' WHERE id = ?").run(p.id);
    L.notify(db, p.user_id, 'points', `${p.amount} points were revoked: ${p.reason}`, `تم سحب ${p.amount} نقطة: ${p.reason}`, '#/profile');
    L.audit(db, a.id, 'points.revoke', `point:${p.id}`, { user: p.user_id, amount: p.amount });
    return { ok: true };
  })();
});
route('PUT', '/api/admin/point-rules', (ctx) => {
  const s = needSuper(ctx);
  return tx(() => {
    const upd = db.prepare('UPDATE point_rules SET points = ? WHERE key = ?');
    const changes = {};
    for (const [k, v] of Object.entries(ctx.body || {})) {
      const r = db.prepare('SELECT * FROM point_rules WHERE key = ?').get(k);
      if (!r) bad('invalid_rule');
      const n = int(v, 'points', 0, 1000);
      if (n !== r.points) { upd.run(n, k); changes[k] = [r.points, n]; }
    }
    L.audit(db, s.id, 'settings.point_rules', 'point_rules', changes);
    return { ok: true };
  })();
});
route('PUT', '/api/admin/levels', (ctx) => {
  const s = needSuper(ctx);
  const list = ctx.body;
  if (!Array.isArray(list) || list.length < 2 || list.length > 12 || list.some(l => !l || typeof l !== 'object')) bad('invalid_levels');
  const clean = list.map(l => ({ min_points: int(l.min_points, 'min_points', 0, 100000),
    name_en: str(l.name_en, 60, 'name_en', { required: true }), name_ar: str(l.name_ar, 60, 'name_ar', { required: true }) }))
    .sort((a, b) => a.min_points - b.min_points);
  if (clean[0].min_points !== 0) bad('first_level_zero');
  if (new Set(clean.map(l => l.min_points)).size !== clean.length) bad('duplicate_threshold');
  return tx(() => {
    db.prepare('DELETE FROM levels').run();
    const ins = db.prepare('INSERT INTO levels (min_points, name_en, name_ar) VALUES (?, ?, ?)');
    clean.forEach(l => ins.run(l.min_points, l.name_en, l.name_ar));
    L.audit(db, s.id, 'settings.levels', 'levels', { levels: clean });
    for (const u of db.prepare('SELECT id FROM users').all()) L.recalc(db, u.id);
    return { ok: true };
  })();
});

// --- Referrals ---
route('GET', '/api/admin/referrals', (ctx) => {
  needArea(ctx, 'points');
  return {
    invitations: db.prepare(`SELECT i.*, u.name AS inviter_name,
        (SELECT COUNT(*) FROM invitations j WHERE j.inviter_id = i.inviter_id AND j.contact_norm = i.contact_norm AND j.status = 'verified') AS verified_same
      FROM invitations i JOIN users u ON u.id = i.inviter_id ORDER BY i.status = 'pending' DESC, i.id DESC LIMIT 300`).all(),
    recruits: db.prepare(`SELECT n.id, n.name, n.email, n.joined_at, n.recruit_status, r.id AS referrer_id, r.name AS referrer_name
      FROM users n JOIN users r ON r.id = n.referred_by ORDER BY n.recruit_status = 'pending' DESC, n.joined_at DESC LIMIT 300`).all(),
  };
});
route('POST', '/api/admin/invitations/:id/:action', (ctx) => {
  const a = needArea(ctx, 'points');
  return tx(() => {
    const i = db.prepare('SELECT * FROM invitations WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!i) notFound();
    if (i.status !== 'pending') bad('not_pending');
    if (i.inviter_id === a.id && a.role !== 'super_admin') bad('no_self_approval');
    const action = ctx.params.action;
    if (!['verify', 'reject'].includes(action)) notFound();
    db.prepare('UPDATE invitations SET status = ?, decided_by = ? WHERE id = ?').run(action === 'verify' ? 'verified' : 'rejected', a.id, i.id);
    let point = null;
    if (action === 'verify') point = L.checkInviteReward(db, i.inviter_id, i.contact_norm, a.id);
    L.audit(db, a.id, `invitation.${action}`, `invitation:${i.id}`, { inviter: i.inviter_id, point });
    return { ok: true, rewarded: !!point };
  })();
});
route('POST', '/api/admin/recruits/:id/:action', (ctx) => {
  const a = needArea(ctx, 'points');
  return tx(() => {
    const n = db.prepare('SELECT * FROM users WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!n || !n.referred_by) notFound();
    if (n.recruit_status !== 'pending') bad('not_pending');
    if (n.referred_by === a.id && a.role !== 'super_admin') bad('no_self_approval');
    const action = ctx.params.action;
    if (!['verify', 'reject'].includes(action)) notFound();
    db.prepare('UPDATE users SET recruit_status = ? WHERE id = ?').run(action === 'verify' ? 'verified' : 'rejected', n.id);
    let point = null;
    if (action === 'verify') {
      point = L.award(db, { userId: n.referred_by, ruleKey: 'recruit', sourceKey: `recruit:${n.id}`, reason: `Recruited ${n.name}`, by: a.id });
      L.recalc(db, n.referred_by);
    }
    L.audit(db, a.id, `recruit.${action}`, `user:${n.id}`, { referrer: n.referred_by, point });
    return { ok: true };
  })();
});

// --- Awards ---
route('GET', '/api/admin/awards', (ctx) => {
  needArea(ctx, 'awards');
  return db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM user_awards ua WHERE ua.award_id = a.id) AS given FROM awards a ORDER BY a.sort, a.id`).all();
});
const ICONS = ['star', 'mic', 'gavel', 'crown', 'shield', 'zap', 'scale', 'users', 'sparkle', 'calendar', 'flag', 'trophy', 'book', 'heart', 'medal'];
const COLORS = ['brand', 'navy', 'accent', 'gold', 'rose', 'forest'];
const AUTO = ['speaker_roles', 'judge_roles', 'leadership_roles', 'recruits', 'meetings', 'points', 'top_level'];
function awardFields(b, cur) {
  return {
    name_en: b.name_en !== undefined ? str(b.name_en, 60, 'name_en', { required: true }) : cur.name_en,
    name_ar: b.name_ar !== undefined ? str(b.name_ar, 60, 'name_ar', { required: true }) : cur.name_ar,
    desc_en: b.desc_en !== undefined ? (str(b.desc_en, 200, 'desc_en') || '') : cur.desc_en,
    desc_ar: b.desc_ar !== undefined ? (str(b.desc_ar, 200, 'desc_ar') || '') : cur.desc_ar,
    icon: b.icon !== undefined ? (ICONS.includes(b.icon) ? b.icon : bad('invalid_icon')) : cur.icon,
    color: b.color !== undefined ? (COLORS.includes(b.color) ? b.color : bad('invalid_color')) : cur.color,
    auto_type: b.auto_type !== undefined ? (b.auto_type ? (AUTO.includes(b.auto_type) ? b.auto_type : bad('invalid_auto')) : null) : cur.auto_type,
    auto_n: b.auto_n !== undefined ? (b.auto_n === null || b.auto_n === '' ? null : int(b.auto_n, 'auto_n', 1, 100000)) : cur.auto_n,
    active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
  };
}
route('POST', '/api/admin/awards', (ctx) => {
  const a = needArea(ctx, 'awards');
  const f = awardFields(ctx.body, { desc_en: '', desc_ar: '', icon: 'star', color: 'brand', auto_type: null, auto_n: null, active: 1 });
  if (!f.name_en || !f.name_ar) bad('missing_name');
  const key = 'custom_' + crypto.randomBytes(4).toString('hex');
  const id = Number(db.prepare(`INSERT INTO awards (key, name_en, name_ar, desc_en, desc_ar, icon, color, auto_type, auto_n, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(key, f.name_en, f.name_ar, f.desc_en, f.desc_ar, f.icon, f.color, f.auto_type, f.auto_n, f.active).lastInsertRowid);
  L.audit(db, a.id, 'award.create', `award:${id}`, f);
  return { id };
});
route('PATCH', '/api/admin/awards/:id', (ctx) => {
  const a = needArea(ctx, 'awards');
  const cur = db.prepare('SELECT * FROM awards WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!cur) notFound();
  const f = awardFields(ctx.body, cur);
  db.prepare('UPDATE awards SET name_en=?, name_ar=?, desc_en=?, desc_ar=?, icon=?, color=?, auto_type=?, auto_n=?, active=? WHERE id=?')
    .run(f.name_en, f.name_ar, f.desc_en, f.desc_ar, f.icon, f.color, f.auto_type, f.auto_n, f.active, cur.id);
  L.audit(db, a.id, 'award.update', `award:${cur.id}`, f);
  return { ok: true };
});
route('POST', '/api/admin/awards/:id/grant', (ctx) => {
  const a = needArea(ctx, 'awards');
  return tx(() => {
    const aw = db.prepare('SELECT * FROM awards WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!aw) notFound();
    const t = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(int(ctx.body.userId, 'userId'));
    if (!t) bad('invalid_user');
    if (t.id === a.id && a.role !== 'super_admin') bad('no_self_approval');
    const meetingId = ctx.body.meetingId ? int(ctx.body.meetingId, 'meetingId') : null;
    if (meetingId && !db.prepare('SELECT 1 FROM meetings WHERE id = ?').get(meetingId)) bad('invalid_meetingId');
    const id = L.grantAward(db, { userId: t.id, awardId: aw.id, meetingId, note: str(ctx.body.note, 200, 'note'), by: a.id });
    if (!id) bad('already_awarded');
    L.audit(db, a.id, 'award.grant', `user:${t.id}`, { award: aw.key, meeting: meetingId });
    return { id };
  })();
});
route('POST', '/api/admin/user-awards/:id/revoke', (ctx) => {
  const a = needArea(ctx, 'awards');
  const ua = db.prepare('SELECT * FROM user_awards WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!ua) notFound();
  db.prepare('DELETE FROM user_awards WHERE id = ?').run(ua.id);
  L.audit(db, a.id, 'award.revoke', `user:${ua.user_id}`, { award: ua.award_id, meeting: ua.meeting_id });
  return { ok: true };
});

// --- Certificates: pick a member and a level (or name a track) and it is on their profile ---
const signer = () => db.prepare("SELECT mr.fixed_name AS n FROM meeting_roles mr WHERE mr.role_key = 'president' AND mr.fixed_name IS NOT NULL ORDER BY mr.id DESC LIMIT 1").get()?.n || 'لولوه البلوشي';
route('GET', '/api/admin/certificates', (ctx) => {
  needArea(ctx, 'awards');
  const lvls = L.levels(db);
  return { signer: signer(), levels: lvls.map(l => ({ name_en: l.name_en, name_ar: l.name_ar, min_points: l.min_points })),
    members: db.prepare("SELECT id, name, avatar FROM users WHERE status = 'active' ORDER BY name").all().map(u => ({ ...u, level: L.levelFor(lvls, L.totalPoints(db, u.id)).index })),
    issued: db.prepare(`SELECT ${CERT}, user_id FROM certificates WHERE revoked_at IS NULL ORDER BY id DESC LIMIT 200`).all() };
});
route('POST', '/api/admin/certificates', (ctx) => {
  const a = needArea(ctx, 'awards'), b = ctx.body;
  return tx(() => {
    const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(int(b.userId, 'userId'));
    if (!u) bad('invalid_user');
    if (u.id === a.id && a.role !== 'super_admin') bad('no_self_approval');
    let title_ar, title_en, tier;
    if (b.kind === 'level') {
      tier = int(b.level, 'level'); const l = L.levels(db)[tier];
      if (!l) bad('invalid_level');
      title_ar = l.name_ar; title_en = l.name_en;
    } else if (b.kind === 'track') {
      title_ar = str(b.title, 60, 'title', { required: true }).replace(/\s+/g, ' '); title_en = title_ar; tier = int(b.color, 'color');
      if (tier < 0 || tier > 11) bad('invalid_color');
    } else bad('invalid_kind');
    if (db.prepare('SELECT 1 FROM certificates WHERE user_id = ? AND kind = ? AND title_ar = ? AND revoked_at IS NULL').get(u.id, b.kind, title_ar)) bad('already_certified');
    const name = (str(b.name, 80, 'name') || u.name).replace(/\s+/g, ' '), code = `SH-${L.kuwaitToday().slice(0, 4)}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const id = Number(db.prepare('INSERT INTO certificates (user_id, kind, title_en, title_ar, tier, name, signer, code, issued_by, issued_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(u.id, b.kind, title_en, title_ar, tier, name, signer(), code, a.id, now()).lastInsertRowid);
    L.notify(db, u.id, 'award', `New certificate: ${title_en}`, `شهادة جديدة: ${title_ar}`, '#/profile/certs');
    L.audit(db, a.id, 'certificate.issue', `user:${u.id}`, { kind: b.kind, title: title_ar, code });
    return db.prepare(`SELECT ${CERT}, user_id FROM certificates WHERE id = ?`).get(id);
  })();
});
route('POST', '/api/admin/certificates/:id/revoke', (ctx) => {
  const a = needArea(ctx, 'awards');
  const c = db.prepare('SELECT * FROM certificates WHERE id = ? AND revoked_at IS NULL').get(int(ctx.params.id, 'id'));
  if (!c) notFound();
  db.prepare('UPDATE certificates SET revoked_at = ? WHERE id = ?').run(now(), c.id);
  L.audit(db, a.id, 'certificate.revoke', `user:${c.user_id}`, { title: c.title_ar, code: c.code });
  return { ok: true };
});

// --- Announcements ---
route('POST', '/api/admin/announcements', (ctx) => {
  const a = needArea(ctx, 'announcements');
  const title = str(ctx.body.title, 120, 'title', { required: true });
  const body = str(ctx.body.body, 1000, 'body') || '';
  return tx(() => {
    L.activity(db, 'announcement', null, null, { title, body, by: a.name });
    for (const u of db.prepare("SELECT id FROM users WHERE status = 'active'").all())
      L.notify(db, u.id, 'announcement', `📣 ${title}`.replace('📣 ', ''), title, '#/activity');
    L.audit(db, a.id, 'announcement.send', null, { title });
    return { ok: true };
  })();
});

// --- Live voting ---
function pollResults(pollId) {
  const opts = db.prepare(`SELECT o.id, o.label, o.user_id, u.avatar, COUNT(v.id) AS votes FROM poll_options o
    LEFT JOIN poll_votes v ON v.option_id = o.id LEFT JOIN users u ON u.id = o.user_id
    WHERE o.poll_id = ? GROUP BY o.id, u.avatar ORDER BY o.sort, o.id`).all(pollId);
  const total = opts.reduce((s, o) => s + o.votes, 0);
  const max = Math.max(0, ...opts.map(o => o.votes));
  return { total, options: opts, winners: max > 0 ? opts.filter(o => o.votes === max).map(o => o.id) : [] };
}
function pollOut(p, viewer, device) {
  const out = { id: p.id, meeting_id: p.meeting_id, title_en: p.title_en, title_ar: p.title_ar, status: p.status, allow_guests: !!p.allow_guests, award_id: p.award_id, kind: p.kind,
    options: db.prepare('SELECT o.id, o.label, o.user_id, u.avatar FROM poll_options o LEFT JOIN users u ON u.id = o.user_id WHERE o.poll_id = ? ORDER BY o.sort, o.id').all(p.id) };
  const mine = viewer ? db.prepare('SELECT option_id FROM poll_votes WHERE poll_id = ? AND voter_user_id = ?').get(p.id, viewer.id) : null;
  const dev = !mine && device ? db.prepare('SELECT option_id FROM poll_votes WHERE poll_id = ? AND voter_device = ?').get(p.id, device) : null;
  out.my_vote = (mine || dev)?.option_id ?? null;
  // Nobody but the session's timekeeper sees a count before it is announced, admins included.
  if (p.status === 'published' || (viewer && sessions.canSeeVotes(viewer, p.meeting_id))) out.results = pollResults(p.id);
  return out;
}
function deviceId(req) { const m = /(?:^|;\s*)vid=([a-f0-9]{32})/.exec(req.headers.cookie || ''); return m ? m[1] : null; }
function newDevice({ req, res }) {
  const id = crypto.randomBytes(16).toString('hex');
  res.setHeader('Set-Cookie', `vid=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure(req)}`);
  return id;
}

route('GET', '/api/meetings/:id/polls', (ctx) => {
  const v = need(ctx);
  const mid = int(ctx.params.id, 'id');
  const where = L.hasArea(v, 'voting') || sessions.canCountVotes(v, mid) ? '' : "AND status <> 'draft'";
  return db.prepare(`SELECT * FROM polls WHERE meeting_id = ? ${where} ORDER BY sort, id`).all(mid).map(p => pollOut(p, v, deviceId(ctx.req)));
});
// Open to guests when the poll allows it, so the audience can vote from a shared link.
route('GET', '/api/polls/:id', (ctx) => {
  const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!p || p.status === 'draft') notFound();
  if (!ctx.user && !p.allow_guests) throw new HttpError(401, 'sign_in');
  const m = db.prepare('SELECT title_en, title_ar, date FROM meetings WHERE id = ?').get(p.meeting_id);
  return Object.assign(pollOut(p, ctx.user, deviceId(ctx.req)), { meeting: m });
});
route('POST', '/api/polls/:id/vote', (ctx) => {
  // A guest is only known by their browser, so one address gets as many votes as a full hall, not more.
  if (!ctx.user) guard.take('vote', `${int(ctx.params.id, 'id')} ${lineOfReq(ctx.req)}`, 150, 3600e3);
  return tx(() => {
    const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!p || p.status === 'draft') notFound();
    if (p.status !== 'open') bad('poll_closed');
    if (!ctx.user && !p.allow_guests) throw new HttpError(401, 'sign_in');
    const opt = db.prepare('SELECT id FROM poll_options WHERE id = ? AND poll_id = ?').get(int(ctx.body.optionId, 'optionId'), p.id);
    if (!opt) bad('invalid_option');
    let dev = deviceId(ctx.req);
    if (!dev) dev = newDevice(ctx);
    const already = db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ? AND (voter_device = ? OR (voter_user_id IS NOT NULL AND voter_user_id = ?))').get(p.id, dev, ctx.user ? ctx.user.id : -1);
    if (already) bad('already_voted');
    db.prepare('INSERT INTO poll_votes (poll_id, option_id, voter_user_id, voter_device, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(p.id, opt.id, ctx.user ? ctx.user.id : null, dev, now());
    return { ok: true };
  })();
});

route('POST', '/api/admin/meetings/:id/polls', (ctx) => {
  const a = needArea(ctx, 'voting');
  return tx(() => {
    const m = db.prepare('SELECT id FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
    if (!m) notFound();
    const awardId = ctx.body.awardId ? int(ctx.body.awardId, 'awardId') : null;
    if (awardId && !db.prepare('SELECT 1 FROM awards WHERE id = ?').get(awardId)) bad('invalid_awardId');
    const id = createPoll(m.id, {
      title_en: str(ctx.body.title_en, 120, 'title_en', { required: true }), title_ar: str(ctx.body.title_ar, 120, 'title_ar', { required: true }),
      allow_guests: ctx.body.allow_guests !== false, award_id: awardId,
      options: (Array.isArray(ctx.body.options) ? ctx.body.options : []).slice(0, 30) });
    L.audit(db, a.id, 'poll.create', `poll:${id}`, { meeting: m.id });
    return { id };
  })();
});
function createPoll(meetingId, p) {
  const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM polls WHERE meeting_id = ?').get(meetingId).s;
  const id = Number(db.prepare('INSERT INTO polls (meeting_id, title_en, title_ar, allow_guests, award_id, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(meetingId, p.title_en, p.title_ar, p.allow_guests ? 1 : 0, p.award_id, sort, now()).lastInsertRowid);
  p.options.forEach((o, i) => addOption(id, o, i));
  return id;
}
function addOption(pollId, o, sort) {
  if (!o || typeof o !== 'object') bad('invalid_option');
  let label = null, userId = null;
  if (o.userId) {
    const u = db.prepare("SELECT id, name FROM users WHERE id = ? AND status = 'active'").get(int(o.userId, 'userId'));
    if (!u) bad('invalid_user');
    label = u.name; userId = u.id;
  } else label = str(o.label, 80, 'label', { required: true });
  // Listing somebody twice would split their votes.
  if (db.prepare('SELECT 1 FROM poll_options WHERE poll_id = ? AND (label = ? AND user_id IS ? OR user_id = ?)').get(pollId, label, userId, userId)) bad('duplicate_option');
  return Number(db.prepare('INSERT INTO poll_options (poll_id, label, user_id, sort) VALUES (?, ?, ?, ?)').run(pollId, label, userId, sort ?? 99).lastInsertRowid);
}
// The three votes of a session: each part of the session has its own names and its own code, opened when that part ends (open: 'best' | 'quick' | 'team').
const VOTES = [['best', 'Best debater of the day', 'أفضل متناظر/ة اليوم', 'best_speaker'], ['quick', 'Best rapid debater', 'أفضل متناظر/ة في المناظرات السريعة', 'best_impromptu'], ['team', 'Best team', 'أفضل فريق', null]];
function votesOf(ctx) {
  const u = need(ctx), m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!m) notFound();
  if (!sessions.canCountVotes(u, m.id)) forbid();
  return { u, m };
}
function votesOut(u, m) {
  const polls = db.prepare('SELECT * FROM polls WHERE meeting_id = ? AND kind IS NOT NULL ORDER BY id').all(m.id);
  return { meeting: { id: m.id, title_en: m.title_en, title_ar: m.title_ar, date: m.date }, can_set: sessions.canSetVotes(u, m.id), can_see: sessions.canSeeVotes(u, m.id), timekeeper: sessions.timekeeperOf(m.id)?.name || null, timekeeper_waiting: !sessions.timekeeperOf(m.id) && !!sessions.bookedBy(m.id, 'coordinator'),
    booked: db.prepare(`SELECT u.name FROM bookings b JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key JOIN users u ON u.id = b.user_id
      WHERE b.meeting_id = ? AND b.status IN ('confirmed','completed') AND rt.kind = 'speaker' ORDER BY rt.sort`).all(m.id).map(x => x.name),
    votes: VOTES.map(([kind, title_en, title_ar]) => { const p = polls.find(x => x.kind === kind); return { kind, title_en, title_ar, poll: p ? Object.assign(pollOut(p, u, null), { started: !!db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ?').get(p.id) }) : null }; }) };
}
route('GET', '/api/meetings/:id/votes', (ctx) => { const { u, m } = votesOf(ctx); return votesOut(u, m); });
route('POST', '/api/meetings/:id/votes', (ctx) => {
  return tx(() => {
    const { u, m } = votesOf(ctx);
    if (!sessions.canSetVotes(u, m.id)) forbid();
    if (m.status === 'archived') bad('meeting_closed');
    const changed = [];
    VOTES.forEach(([kind, title_en, title_ar, award], i) => {
      if (ctx.body[kind] === undefined) return;
      if (!Array.isArray(ctx.body[kind]) || ctx.body[kind].length > 40) bad('invalid_names');
      const names = [...new Set(ctx.body[kind].map(n => str(n, 80, 'label', { required: true }).replace(/\s+/g, ' ')))];
      let p = db.prepare('SELECT * FROM polls WHERE meeting_id = ? AND kind = ?').get(m.id, kind);
      const have = p ? db.prepare('SELECT id, label FROM poll_options WHERE poll_id = ? ORDER BY id').all(p.id) : [];
      const add = names.filter(n => !have.some(o => o.label === n)), drop = have.filter(o => !names.includes(o.label));
      if (add.length || drop.length) {
        if (p && !['draft', 'open'].includes(p.status)) bad('poll_closed');
        // Once somebody has voted, names can be added but not taken away.
        if (drop.length && db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ?').get(p.id)) bad('names_locked');
        if (!p) {
          const id = createPoll(m.id, { title_en, title_ar, allow_guests: true, award_id: award ? db.prepare('SELECT id FROM awards WHERE key = ?').get(award)?.id ?? null : null, options: [] });
          db.prepare('UPDATE polls SET kind = ?, sort = ? WHERE id = ?').run(kind, i - 10, id);
          p = db.prepare('SELECT * FROM polls WHERE id = ?').get(id);
        }
        for (const o of drop) db.prepare('DELETE FROM poll_options WHERE id = ?').run(o.id);
        for (const label of add) {
          // A name that belongs to exactly one member is linked to their profile.
          const who = kind === 'team' ? [] : db.prepare("SELECT id FROM users WHERE name = ? AND status = 'active'").all(label);
          addOption(p.id, who.length === 1 ? { userId: who[0].id } : { label }, names.indexOf(label));
        }
        changed.push(kind);
      }
      if (!p) return;
      if (names.length < 2 && (p.status === 'open' || ctx.body.open === kind)) bad('need_two_options');
      if ((ctx.body.open === true || ctx.body.open === kind) && p.status === 'draft' && names.length >= 2) { db.prepare("UPDATE polls SET status = 'open', opened_at = ? WHERE id = ?").run(now(), p.id); changed.push(kind + ':open'); }
    });
    if (changed.length) L.audit(db, u.id, 'poll.session_votes', `meeting:${m.id}`, { changed });
    return votesOut(u, m);
  })();
});
route('POST', '/api/admin/polls/:id/options', (ctx) => {
  const a = needArea(ctx, 'voting');
  const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!p) notFound();
  if (!['draft', 'open'].includes(p.status)) bad('poll_closed');
  const id = addOption(p.id, ctx.body);
  L.audit(db, a.id, 'poll.option_add', `poll:${p.id}`, { option: id });
  return { id };
});
route('DELETE', '/api/admin/poll-options/:id', (ctx) => {
  const a = needArea(ctx, 'voting');
  const o = db.prepare('SELECT o.*, p.status FROM poll_options o JOIN polls p ON p.id = o.poll_id WHERE o.id = ?').get(int(ctx.params.id, 'id'));
  if (!o) notFound();
  if (db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ?').get(o.poll_id)) bad('names_locked'); // about the poll, not this name: that would give the count away
  db.prepare('DELETE FROM poll_options WHERE id = ?').run(o.id);
  L.audit(db, a.id, 'poll.option_remove', `poll:${o.poll_id}`, { option: o.id });
  return { ok: true };
});
route('POST', '/api/admin/polls/:id/:action', (ctx) => {
  const a = need(ctx);
  return tx(() => {
    const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(int(ctx.params.id, 'id')), action = ctx.params.action;
    // Opening and closing: voting admins, the acting session manager, the timekeeper and the vote counter. Announcing: whoever may see the count.
    // An award is given only once the result is announced, or it would reveal the winner.
    if (action === 'publish' ? !(p && sessions.canSeeVotes(a, p.meeting_id)) : !L.hasArea(a, 'voting') && !(p && ['open', 'close'].includes(action) && sessions.canCountVotes(a, p.meeting_id))) forbid();
    if (!p) notFound();
    const set = (s, col) => db.prepare(`UPDATE polls SET status = ?${col ? `, ${col} = ?` : ''} WHERE id = ?`).run(...(col ? [s, now(), p.id] : [s, p.id]));
    let extra = {};
    if (action === 'open') {
      if (!['draft', 'closed'].includes(p.status)) bad('invalid_state');
      if (db.prepare('SELECT COUNT(*) AS n FROM poll_options WHERE poll_id = ?').get(p.id).n < 2) bad('need_two_options');
      set('open', 'opened_at');
    } else if (action === 'close') { if (p.status !== 'open') bad('invalid_state'); set('closed', 'closed_at'); }
    else if (action === 'publish') {
      if (!['closed', 'open'].includes(p.status)) bad('invalid_state');
      set('published', p.status === 'open' ? 'closed_at' : null);
      const r = pollResults(p.id);
      const m = db.prepare('SELECT title_en, title_ar FROM meetings WHERE id = ?').get(p.meeting_id);
      const names = r.options.filter(o => r.winners.includes(o.id)).map(o => o.label).join(' / ');
      if (names) L.activity(db, 'poll_winner', null, p.meeting_id, { title_en: p.title_en, title_ar: p.title_ar, winner: names });
      extra = { winners: names, meeting: m };
    } else if (action === 'grant') {
      if (p.status !== 'published') bad('invalid_state');
      if (!p.award_id) bad('no_award_linked');
      const r = pollResults(p.id);
      const granted = [];
      for (const o of r.options.filter(o => r.winners.includes(o.id) && o.user_id))
        if (L.grantAward(db, { userId: o.user_id, awardId: p.award_id, meetingId: p.meeting_id, by: a.id, note: p.title_en })) granted.push(o.user_id);
      extra = { granted };
    } else if (action === 'delete') {
      if (p.status !== 'draft' && db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ?').get(p.id)) bad('poll_has_votes');
      db.prepare('DELETE FROM polls WHERE id = ?').run(p.id);
    } else notFound();
    L.audit(db, a.id, `poll.${action}`, `poll:${p.id}`, extra);
    return Object.assign({ ok: true }, extra);
  })();
});

// --- ميدان الحجة (arena) ---
const arena = require('./arena')({ route, db, cloud, tx, need, bad, forbid, notFound, HttpError, L, now, str, int, deviceId, newDevice, ipOf, lineOfReq, guard });

// --- Storage buckets: recordings, evidence, documents, reports, certificates ---
const storage = require('./storage')({ route, db, cloud, tx, need, needSuper, bad, forbid, notFound, HttpError, L, now, str, int, csv, arena, DATA, UPLOADS });

// --- Settings & audit ---
const SETTING_KEYS = ['club_name_en', 'club_name_ar', 'president_name', 'president_name_en', 'cancel_cutoff_hours', 'registration_open', 'reminder_hours'];
route('GET', '/api/admin/settings', (ctx) => {
  need(ctx); if (!L.isAdmin(ctx.user)) forbid();
  return Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().filter(r => SETTING_KEYS.includes(r.key)).map(r => [r.key, r.value]));
});
route('PATCH', '/api/admin/settings', (ctx) => {
  const s = needSuper(ctx);
  return tx(() => {
    const changes = {};
    for (const [k, v] of Object.entries(ctx.body || {})) {
      if (!SETTING_KEYS.includes(k)) bad('invalid_setting');
      let val;
      if (['cancel_cutoff_hours', 'reminder_hours'].includes(k)) val = String(int(v, k, 0, 720));
      else if (k === 'registration_open') val = v ? '1' : '0';
      else val = str(v, 120, k, { required: k !== 'president_name_en' }) || '';
      const old = L.setting(db, k);
      db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(val, k);
      if (old !== val) changes[k] = [old, val];
    }
    L.audit(db, s.id, 'settings.update', 'settings', changes);
    return { ok: true };
  })();
});
route('GET', '/api/admin/audit', (ctx) => {
  const u = need(ctx); if (!L.isAdmin(u)) forbid();
  const sql = `SELECT a.*, u.name AS actor_name FROM audit a LEFT JOIN users u ON u.id = a.actor_id ${u.role === 'super_admin' ? '' : 'WHERE a.actor_id = ?'} ORDER BY a.id DESC LIMIT 300`;
  return db.prepare(sql).all(...(u.role === 'super_admin' ? [] : [u.id]));
});

// --- Exports (CSV, UTF-8 with BOM so Excel shows Arabic) ---
function csv(rows, cols) {
  const esc = v => { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  return '﻿' + [cols.map(c => c[0]).join(','), ...rows.map(r => cols.map(c => esc(r[c[1]])).join(','))].join('\n');
}
route('GET', '/api/admin/export/meeting/:id', { file: true }, (ctx) => {
  const u = needArea(ctx, 'reports');
  const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(int(ctx.params.id, 'id'));
  if (!m) notFound();
  const rows = sessions.board(m, u).roles.map(r => ({ role_en: r.name_en, role_ar: r.name_ar, group: r.grp, points: r.points ?? '',
    state: r.state, member: r.member ? r.member.name : (r.fixed_name || '') }));
  L.audit(db, u.id, 'export.meeting', `meeting:${m.id}`, {});
  return { filename: `meeting-${m.date}-roles.csv`, body: csv(rows, [['Role', 'role_en'], ['الدور', 'role_ar'], ['Group', 'group'], ['Points', 'points'], ['Status', 'state'], ['Member', 'member']]) };
});
route('GET', '/api/admin/export/members', { file: true }, (ctx) => {
  const u = needArea(ctx, 'reports');
  const rows = db.prepare('SELECT id, name, email, role, status, joined_at FROM users ORDER BY name').all().map(m => {
    const c = L.counts(db, m.id), pts = L.totalPoints(db, m.id);
    const lv = L.levelFor(L.levels(db), pts);
    return Object.assign(m, { points: pts, level: lv.level.name_en, speaker: c.speaker, judge: c.judge, leadership: c.leadership, meetings: c.meetings, recruits: c.recruits,
      awards: db.prepare('SELECT COUNT(*) AS n FROM user_awards WHERE user_id = ?').get(m.id).n });
  });
  L.audit(db, u.id, 'export.members', null, {});
  return { filename: 'members-activity.csv', body: csv(rows, [['ID', 'id'], ['Name', 'name'], ['Email', 'email'], ['Role', 'role'], ['Status', 'status'], ['Joined', 'joined_at'],
    ['Points', 'points'], ['Level', 'level'], ['Speaker roles', 'speaker'], ['Judge roles', 'judge'], ['Leadership roles', 'leadership'], ['Meetings', 'meetings'], ['Recruits', 'recruits'], ['Awards', 'awards']]) };
});
route('GET', '/api/admin/export/points', { file: true }, (ctx) => {
  const u = needArea(ctx, 'reports');
  const rows = db.prepare(`SELECT p.id, p.created_at, u.name, p.amount, p.reason, p.rule_key, p.status, c.name AS by_name FROM points p JOIN users u ON u.id = p.user_id
    LEFT JOIN users c ON c.id = p.created_by ORDER BY p.id`).all();
  L.audit(db, u.id, 'export.points', null, {});
  return { filename: 'points-transactions.csv', body: csv(rows, [['ID', 'id'], ['Date', 'created_at'], ['Member', 'name'], ['Points', 'amount'], ['Reason', 'reason'], ['Rule', 'rule_key'], ['Status', 'status'], ['By', 'by_name']]) };
});

// ---------- reminders ----------
function sendReminders() {
  sessions.remindApprovals();
  const hours = Number(L.setting(db, 'reminder_hours')) || 24;
  const rows = db.prepare(`SELECT b.id, b.user_id, m.id AS meeting_id, m.title_en, m.title_ar, m.date, m.time, rt.name_en, rt.name_ar
    FROM bookings b JOIN meetings m ON m.id = b.meeting_id JOIN meeting_roles mr ON mr.id = b.meeting_role_id JOIN role_types rt ON rt.key = mr.role_key
    WHERE b.status = 'confirmed' AND m.status = 'scheduled'`).all();
  for (const r of rows) {
    const left = L.meetingStart(r) - Date.now();
    if (left > 0 && left <= hours * 3600e3)
      L.notify(db, r.user_id, 'reminder', `Reminder: you are ${r.name_en} at ${r.title_en} on ${r.date}${r.time ? ' ' + r.time : ''}.`,
        `تذكير: أنت ${r.name_ar} في ${r.title_ar} يوم ${r.date}${r.time ? ' ' + r.time : ''}.`, `#/book/${r.meeting_id}`, `reminder:${r.id}:${r.date}`);
  }
}

// On Vercel nothing runs between visits, so the regular jobs run with a visit, at most every 10 minutes.
// Vercel itself visits /api/health every morning ("crons" in vercel.json, 8 o'clock in Kuwait), so reminders go out on quiet days too.
let lastJobs = 0;
function jobs() {
  if (Date.now() - lastJobs < 600e3) return;
  lastJobs = Date.now();
  try { sendReminders(); db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()); storage.sweep(); cloud.tidy(); } catch (e) { console.error(e); }
}

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
const STATIC = [
  ['/uploads/', UPLOADS],
  ['/app/', path.join(ROOT, 'app')],
  ['/project/', path.join(ROOT, 'project')],
  ['/cards/', path.join(ROOT, 'cards')],
  ['/_blob/', path.join(ROOT, '_blob')],
  ['/arena/', path.join(ROOT, 'arena')],
];
const SINGLE = { '/': 'app/index.html', '/tokens.css': 'tokens.css', '/session.html': 'session.html', '/session.css': 'session.css',
  '/session.js': 'session.js', '/design.html': 'index.html', '/arena/': 'arena/index.html', '/arena': 'arena/index.html' };

function serveStatic(req, res, pathname) {
  let file = null;
  if (SINGLE[pathname]) file = path.join(ROOT, SINGLE[pathname]);
  else for (const [prefix, dir] of STATIC) {
    if (pathname.startsWith(prefix)) {
      const f = path.resolve(dir, '.' + pathname.slice(prefix.length - 1));
      if (f.startsWith(dir + path.sep)) file = f;
      break;
    }
  }
  if (cloud.on && file && pathname.startsWith('/uploads/')) { try { cloud.pull(file); } catch (e) { console.error(e); } }
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  const ext = path.extname(file);
  if (ext === '.md') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); } // developers' notes
  const type = MIME[ext] || (pathname.startsWith('/_blob/') ? 'image/png' : 'application/octet-stream');
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': pathname.startsWith('/uploads/') ? 'public, max-age=86400' : 'no-cache' });
  pipeline(fs.createReadStream(file), res, () => {}); // a file removed meanwhile ends this answer, not the server
}

// ---------- main handler ----------
// Whatever goes wrong while answering one visitor must never stop the server for the others.
async function handle(req, res) {
  try { return await answer(req, res); }
  catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(); }
}
async function answer(req, res) {
  // A malformed address must never throw out of here: that would stop the whole server.
  let url, pathname;
  try { url = new URL('http://localhost' + req.url); pathname = decodeURIComponent(url.pathname); if (pathname.includes('\0')) throw new Error(); }
  catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
  for (const k in S.HEADERS) res.setHeader(k, S.HEADERS[k]);
  if (secure(req)) res.setHeader('Strict-Transport-Security', S.HSTS);
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (url.pathname.startsWith('/storage/')) {
      try { return storage.serve(req, res, url, currentUser(req)); }
      catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); return res.end(); }
    }
    res.setHeader('Content-Security-Policy', S.CSP);
    return serveStatic(req, res, pathname);
  }
  res.setHeader('Content-Security-Policy', S.API_CSP);
  let ctx;
  const send = (status, obj) => { if (res.headersSent) return res.end(); if (status === 413) res.setHeader('Connection', 'close'); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  try {
    // Mutating requests must come from this app (blocks cross-site form posts).
    if (req.method !== 'GET' && (req.headers['x-club'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site')) throw new HttpError(403, 'bad_origin');
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'not_found');
    const params = {}; const m = r.re.exec(url.pathname); r.keys.forEach((k, i) => params[k] = decodeURIComponent(m[i + 1]));
    ctx = { req, res, params, query: url.searchParams, user: currentUser(req), body: {} };
    if (cloud.on) jobs();
    if (req.method !== 'GET') guard.ceiling(req, ctx.user);
    if (r.opts.stream) return await r.handler(ctx);
    if (r.opts.raw) ctx.raw = await readBody(req, r.opts.limit || MAX_IMAGE);
    else if (req.method !== 'GET') {
      const buf = await readBody(req, 64 * 1024);
      if (buf.length) { try { ctx.body = JSON.parse(buf.toString('utf8')); } catch { bad('invalid_json'); } }
      if (typeof ctx.body !== 'object' || ctx.body === null) bad('invalid_json');
    }
    const out = await r.handler(ctx);
    if (r.opts.file) {
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"`, 'Cache-Control': 'no-store' });
      return res.end(out.body);
    }
    send(200, out ?? { ok: true });
  } catch (e) {
    // Somebody signed in trying a door that isn't theirs (files keep their own record of this).
    if (e instanceof HttpError && e.status === 403 && e.code === 'forbidden' && ctx?.user && !url.pathname.startsWith('/api/storage/')) {
      try { guard.take('denied', ctx.user.id, 20); guard.event('denied', req, { userId: ctx.user.id, keep: true, tried: `${req.method} ${url.pathname.slice(0, 80)}` }); } catch (x) { if (!(x instanceof HttpError)) console.error(x); }
    }
    if (e instanceof HttpError) return send(e.status, { error: e.code, message: e.message !== e.code ? e.message : undefined });
    if (/UNIQUE constraint/.test(e.message)) return send(409, { error: 'conflict' });
    if (/FOREIGN KEY constraint/.test(e.message)) return send(400, { error: 'invalid_reference' });
    const ref = crypto.randomBytes(4).toString('hex'); // ties what the visitor saw to the line in the log
    console.error('error', ref, req.method, url.pathname, e);
    send(500, { error: 'server_error', ref });
  }
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8000);
  const server = http.createServer(handle).listen(port, () => console.log(`صناع الحجة platform running at http://localhost:${port}`));
  // Hosts stop the old copy with SIGTERM before starting a new one: finish the open requests, then close the database cleanly.
  process.once('SIGTERM', () => {
    const done = () => { try { db.close(); } catch {} process.exit(0); };
    server.close(done); server.closeIdleConnections();
    setTimeout(done, 5000).unref();
  });
  sendReminders();
  setInterval(sendReminders, 10 * 60 * 1000).unref();
  setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 3600e3).unref();
}

if (cloud.on && !db.ready) { db.prepare("INSERT INTO settings (key, value) VALUES ('server_build', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(db.build); db.exec('COMMIT'); db.ready = true; }

module.exports = { handle, db, sendReminders };
