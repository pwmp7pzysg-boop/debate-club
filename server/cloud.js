// What changes when the site runs on Vercel: nothing written to disk lasts, and several copies of the server may run at once.
// So files and the short-lived lists (wrong passwords, devices asking for control) live in the database. On a normal computer this does nothing.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Supabase (Postgres) address. POSTGRES_URL is the name Vercel's own Supabase link uses.
// A pasted value may carry its name, quotes or spaces along; only the address itself is used.
const given = [process.env.SUPABASE_DB_URL, process.env.POSTGRES_URL].filter(Boolean).join(' ');
const CLOUD = /postgres(?:ql)?:\/\/[^\s'"]+/.exec(given)?.[0] || given;
const PART = 512 * 1024, MAX_FILE = 20 * 1024 * 1024, MAX_ALL = 300 * 1024 * 1024;

module.exports = function cloud(db, DATA) {
  if (!CLOUD) {
    const none = () => {};
    return { on: false, map: () => new Map(), pull: none, append: none, move: none, remove: none, save: none, pullFresh: none };
  }
  if (!db.ready) db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_files (path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (path, n));
    CREATE TABLE IF NOT EXISTS cloud_state (kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, key));`);
  const key = p => path.relative(DATA, p).split(path.sep).join('/');
  const append = (p, buf) => {
    let n = db.prepare('SELECT COALESCE(MAX(n), -1) + 1 AS n FROM cloud_files WHERE path = ?').get(key(p)).n;
    for (let i = 0; i < buf.length; i += PART) { const b = buf.subarray(i, i + PART); db.prepare('INSERT INTO cloud_files (path, n, data, size) VALUES (?, ?, ?, ?)').run(key(p), n++, b, b.length); }
  };
  const remove = p => db.prepare('DELETE FROM cloud_files WHERE path = ?').run(key(p));
  // Bring a file from the database to this copy's temporary disk.
  const pull = p => {
    if (fs.existsSync(p)) return;
    const parts = db.prepare('SELECT n FROM cloud_files WHERE path = ? ORDER BY n').all(key(p));
    if (!parts.length) return;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, '');
    for (const { n } of parts) fs.appendFileSync(tmp, db.prepare('SELECT data FROM cloud_files WHERE path = ? AND n = ?').get(key(p), n).data);
    fs.renameSync(tmp, p);
  };
  return {
    on: true, MAX_FILE, append, remove, pull,
    pullFresh: p => { fs.rmSync(p, { force: true }); pull(p); },
    save: (p, buf) => { remove(p); append(p, buf); },
    move: (a, b) => db.prepare('UPDATE cloud_files SET path = ? WHERE path = ?').run(key(b), key(a)),
    used: () => db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM cloud_files').get().n,
    free() { return Math.max(0, MAX_ALL - this.used()); },
    list: dir => db.prepare('SELECT DISTINCT path FROM cloud_files WHERE path LIKE ?').all(key(dir) + '/%').map(r => r.path.slice(key(dir).length + 1)),
    // The same calls as a Map, shared by every copy of the server.
    map: kind => ({
      get: k => { const r = db.prepare('SELECT value FROM cloud_state WHERE kind = ? AND key = ?').get(kind, String(k)); return r && JSON.parse(r.value); },
      set: (k, v) => { db.prepare('INSERT INTO cloud_state (kind, key, value, at) VALUES (?, ?, ?, ?) ON CONFLICT (kind, key) DO UPDATE SET value = excluded.value, at = excluded.at').run(kind, String(k), JSON.stringify(v), Date.now()); },
      delete: k => { db.prepare('DELETE FROM cloud_state WHERE kind = ? AND key = ?').run(kind, String(k)); },
      [Symbol.iterator]: () => [][Symbol.iterator](), // old entries are cleared by tidy() instead
    }),
    tidy: () => db.prepare('DELETE FROM cloud_state WHERE at < ?').run(Date.now() - 3600e3),
  };
};
module.exports.CLOUD = CLOUD;
