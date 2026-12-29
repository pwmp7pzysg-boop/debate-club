// Protections shared by the whole server: password hashing, attempt limits, the security log and the headers every answer carries.
'use strict';
const crypto = require('node:crypto');
const net = require('node:net');

// ---------- headers ----------
// The same values are in vercel.json for the pages Vercel sends itself; tests/security.mjs fails if the two differ.
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
const HSTS = 'max-age=31536000';
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// ---------- passwords ----------
// scrypt at the strength OWASP asks for. Hashes made before this ("scrypt$…") still work and are replaced at the next sign-in.
const N = 32768, R = 8, P = 3, MEM = 128 * 1024 * 1024;
const derive = (pw, salt, n = N, r = R, p = P) => crypto.scryptSync(pw, salt, 64, { N: n, r, p, maxmem: MEM });
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt2$${N}-${R}-${P}$${salt.toString('hex')}$${derive(pw, salt).toString('hex')}`;
}
// → { ok, old }: old means the hash should be replaced by a stronger one.
function checkPassword(pw, stored) {
  const part = String(stored).split('$');
  if (part[0] === 'scrypt2' && part.length === 4) {
    const [n, r, p] = part[1].split('-').map(Number), hash = Buffer.from(part[3], 'hex');
    return { ok: hash.length === 64 && crypto.timingSafeEqual(derive(pw, Buffer.from(part[2], 'hex'), n, r, p), hash), old: n !== N || r !== R || p !== P };
  }
  if (part[0] !== 'scrypt' || part.length !== 3) return { ok: false, old: false };
  const hash = Buffer.from(part[2], 'hex'), ok = hash.length === 64 && crypto.timingSafeEqual(derive(pw, Buffer.from(part[1], 'hex'), 16384, 8, 1), hash);
  if (!ok) derive(pw, crypto.randomBytes(16)); // as slow as the others, so the time taken doesn't show that this account exists
  return { ok, old: true };
}
// The passwords guessed first, and ones made of the person's own details.
const COMMON = new Set(`password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword iloveyou sunshine princess football baseball superman
  qwertyui qwertyuiop qwerty123 qwerty12 qwerty1234 1q2w3e4r 1q2w3e4r5t 1qaz2wsx zaq12wsx asdfghjk asdfghjkl asdf1234 zxcvbnm1 abcd1234 abc12345 abcdefgh a1b2c3d4 aa123456 a1234567 a12345678
  12341234 11223344 12121212 88888888 123123123 123321123 147258369 987654321 87654321 q1w2e3r4 trustno1 welcome1 welcome123 letmein1 letmein123 admin123 admin1234 administrator changeme
  kuwait123 kuwait1234 kuwait2026 kuwait2027 debate123 debate1234 debateclub debate2026 debate2027`.split(/\s+/));
function weakPassword(pw, { email, name } = {}) {
  const p = pw.toLowerCase(), own = [email, email && email.split('@')[0], name].filter(x => x && x.length >= 4).map(x => x.toLowerCase());
  return COMMON.has(p) || /^(.)\1+$/.test(p) || '01234567890123456789'.includes(p) || own.includes(p);
}

// ---------- where a request comes from ----------
// One home or phone line owns 2^64 IPv6 addresses, so they count as one.
function lineOf(ip) {
  ip = String(ip).replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  if (ip === '::1') return '127.0.0.1'; // this computer itself
  if (!net.isIPv6(ip)) return ip;
  const [a, b] = ip.toLowerCase().split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  const full = b === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
// Enough to see a pattern in the log, not enough to point at one person.
const blur = line => /^\d+\.\d+\.\d+\.\d+$/.test(line) ? line.replace(/\.\d+$/, '.x') : line.split(':').slice(0, 3).join(':');

module.exports = { CSP, API_CSP, HSTS, HEADERS, hashPassword, checkPassword, weakPassword, lineOf, blur };

// ---------- limits and log (need the database) ----------
module.exports.guard = function guard({ db, cloud, tx, HttpError, L, now, lineOfReq }) {
  const locked = () => { throw new HttpError(429, 'locked', 'Too many attempts. Try again later.'); };
  const hash = s => crypto.createHash('sha256').update(s).digest('base64url').slice(0, 24); // no emails or addresses in the limits table
  const counts = cloud.map('limits');
  setInterval(() => { for (const [k, c] of counts) if (Date.now() - c.at > c.ms) counts.delete(k); }, 10 * 60e3).unref();

  // Allow `max` of something per `ms`. Call it before the work and OUTSIDE its transaction: a refused request is rolled back, and its count would go with it.
  // Read and written in one transaction, so copies of the server working at the same moment can't miss each other's.
  function take(kind, who, max, ms = 10 * 60e3) {
    if (db.depth > 0) throw new Error('limits must be counted outside a transaction');
    const k = kind + ' ' + hash(String(who));
    const n = tx(() => { const old = counts.get(k), c = old && Date.now() - old.at < ms ? old : { n: 0, at: Date.now(), ms }; c.n++; counts.set(k, c); return c.n; })();
    if (n > max) locked();
    return n;
  }
  const quiet = (kind, who, max, ms) => { try { take(kind, who, max, ms); return true; } catch (e) { if (e instanceof HttpError) return false; throw e; } };

  // A generous ceiling on changes of any kind, kept in this copy's memory so that it costs nothing.
  const writes = new Map();
  setInterval(() => { for (const [k, c] of writes) if (Date.now() - c.at > 600e3) writes.delete(k); }, 600e3).unref();
  function ceiling(req, user) {
    const k = user ? 'u' + user.id : lineOfReq(req), old = writes.get(k), c = old && Date.now() - old.at < 600e3 ? old : { n: 0, at: Date.now() };
    writes.set(k, c); if (++c.n > (user ? 900 : 1500)) locked(); // visitors may be a whole classroom behind one address
  }

  // One line per event in the host's log, without emails, names, passwords or full addresses. keep: also in the club's own audit log, which can't be edited.
  function event(name, req, { userId = null, keep = false, ...more } = {}) {
    const line = blur(lineOfReq(req));
    console.warn(JSON.stringify({ security: name, at: now(), from: line, user: userId ?? undefined, ...more }));
    // At most 60 kept entries an hour for each kind, so nobody can bury the log.
    if (keep) try { if (quiet('log', name, 60, 3600e3)) L.audit(db, userId, 'security.' + name, userId ? `user:${userId}` : null, { from: line, ...more }); } catch (e) { console.error('security log:', e.message); }
  }
  // Tell somebody in their notifications, at most once an hour about the same thing.
  function alert(userId, what, en, ar) {
    try { L.notify(db, userId, 'admin', en, ar, '#/profile', `security:${userId}:${what}:${now().slice(0, 13)}`); } catch (e) { console.error('security alert:', e.message); }
  }
  const owner = () => db.prepare("SELECT id FROM users WHERE role = 'super_admin'").get();
  return { take, ceiling, event, alert, owner };
};
