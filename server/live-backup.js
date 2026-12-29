// A private copy of the live site (Supabase) on this computer, and the way back.
//   node server/live-backup.js backup  <env file> <folder>    makes <folder>/<date>_<time>/ with club.db, uploads/ and storage/
//   node server/live-backup.js restore <env file> <copy>      fills an EMPTY database (no members yet) from such a copy
// A copy is an ordinary data folder: CLUB_DATA=<copy> node server/server.js opens it as a working site.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const { Client, types } = require('pg');
types.setTypeParser(20, Number); types.setTypeParser(1700, Number);

const SKIP = ['cloud_files', 'cloud_state', 'sessions']; // files are saved as files; everyone simply signs in again
const NAME = /^\d{4}-\d{2}-\d{2}_\d{4}(\d{2})?$/, KEEP = 30, PART = 512 * 1024;
const WAITS = [60e3, 60e3, ...Array(20).fill(15 * 60e3)]; // no connection: twice after a minute, then every quarter of an hour for five hours
const q = s => '"' + s.replaceAll('"', '""') + '"';

async function connect(envFile) {
  const url = new URL(/^SUPABASE_DB_URL=(.+)$/m.exec(fs.readFileSync(envFile, 'utf8'))[1].trim()), local = url.hostname === '127.0.0.1';
  const c = new Client({ host: url.hostname, port: Number(url.port), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: url.pathname.slice(1),
    ssl: local ? undefined : { ca: require('./supabase-ca'), rejectUnauthorized: true, servername: url.hostname }, connectionTimeoutMillis: 15000 });
  await c.connect(); return c;
}
const pgTables = async c => (await c.query("SELECT table_name AS t, array_agg(column_name::text ORDER BY ordinal_position) AS cols FROM information_schema.columns WHERE table_schema = 'club' GROUP BY 1 ORDER BY 1")).rows.filter(r => !SKIP.includes(r.t));
const inside = (root, rel) => { const p = path.resolve(root, rel); if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error('unexpected file path'); return p; };
const walk = (dir, base = dir) => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]);

async function backup(envFile, folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); fs.chmodSync(folder, 0o700);
  const older = fs.readdirSync(folder).filter(n => NAME.test(n)).sort(), d = new Date(), two = n => String(n).padStart(2, '0');
  let name = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}`; if (older.includes(name)) name += two(d.getSeconds());
  const work = path.join(folder, `.unfinished-${process.pid}`), prev = older.length ? path.join(folder, older.at(-1)) : null;
  const c = await connect(envFile);
  fs.mkdirSync(work, { mode: 0o700 });
  try {
    // The site's own code makes the empty tables, so a copy always fits the site.
    const made = spawnSync(process.execPath, ['-e', "require('./server/server.js').db.close()"], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, CLUB_DATA: work }, encoding: 'utf8' });
    if (made.status !== 0) throw new Error('could not prepare the copy: ' + made.stderr.slice(0, 300));
    fs.rmSync(path.join(work, 'storage', '.secret'), { force: true });
    // One moment in time for everything, without holding anyone up.
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const db = new DatabaseSync(path.join(work, 'club.db')); db.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = OFF');
    const guards = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all(); for (const g of guards) db.exec('DROP TRIGGER ' + q(g.name));
    const tables = await pgTables(c), counts = {};
    if (!tables.some(t => t.t === 'users')) throw new Error('the live database has no members table');
    db.exec('BEGIN');
    for (const { t, cols } of tables) {
      const have = db.prepare(`PRAGMA table_info(${q(t)})`).all().map(x => x.name), lost = cols.filter(x => !have.includes(x));
      if (lost.length) throw new Error(`this version of the site doesn't know ${t}: ${lost.join(', ') || 'table'}`);
      db.exec('DELETE FROM ' + q(t));
      const rows = (await c.query(`SELECT ${cols.map(q).join(', ')} FROM club.${q(t)}`)).rows, ins = db.prepare(`INSERT INTO ${q(t)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const r of rows) ins.run(...cols.map(k => r[k]));
      counts[t] = rows.length;
    }
    db.exec("DELETE FROM settings WHERE key = 'server_build'; COMMIT"); for (const g of guards) db.exec(g.sql);
    const files = (await c.query("SELECT path, SUM(size) AS size FROM club.cloud_files WHERE path NOT LIKE 'storage/.incoming/%' GROUP BY path ORDER BY path")).rows; let fresh = 0;
    for (const f of files) {
      const to = inside(work, f.path), was = prev && inside(prev, f.path); fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      if (was && fs.existsSync(was) && fs.statSync(was).size === f.size) { fs.linkSync(was, to); continue; } // a stored file never changes, so an unchanged one takes no extra space
      const fd = fs.openSync(to, 'wx', 0o600);
      try { for (let n = -1; ;) { const r = (await c.query('SELECT n, data FROM club.cloud_files WHERE path = $1 AND n > $2 ORDER BY n LIMIT 4', [f.path, n])).rows; if (!r.length) break; for (const x of r) { fs.writeSync(fd, x.data); n = x.n; } } } finally { fs.closeSync(fd); }
      fresh++;
    }
    await c.query('COMMIT');
    // Check the copy itself before calling it a backup.
    const bad = [];
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') bad.push('the copied database is damaged');
    if (db.prepare('PRAGMA foreign_key_check').all().length) bad.push('some records point to missing ones');
    for (const [t, n] of Object.entries(counts)) if (t !== 'settings' && db.prepare(`SELECT COUNT(*) AS n FROM ${q(t)}`).get().n !== n) bad.push('not every row of ' + t + ' was copied');
    for (const f of files) if (fs.statSync(inside(work, f.path)).size !== f.size) bad.push(f.path + ' is incomplete');
    for (const f of db.prepare("SELECT path, sha256 FROM storage_files WHERE status IN ('ready','deleted')").all()) { const p = inside(path.join(work, 'storage'), f.path); if (!fs.existsSync(p)) bad.push(f.path + ' is missing on the live site'); else if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== f.sha256) bad.push(f.path + ' is damaged'); }
    for (const f of db.prepare('SELECT avatar AS f FROM users WHERE avatar IS NOT NULL UNION SELECT file FROM photos').all()) if (f.f.startsWith('/uploads/') && !fs.existsSync(inside(work, f.f.slice(1)))) bad.push(f.f + ' is missing on the live site');
    db.close(); fs.chmodSync(path.join(work, 'club.db'), 0o600);
    fs.renameSync(work, path.join(folder, name));
    // Keep the latest 30 copies and the first of every month. Only this tool's own dated folders are ever removed, and none after a problem.
    const all = [...older, name].sort(), months = new Set(), first = all.filter(n => !months.has(n.slice(0, 7)) && months.add(n.slice(0, 7)));
    const old = bad.length ? [] : all.slice(0, -KEEP).filter(n => !first.includes(n)); for (const n of old) fs.rmSync(path.join(folder, n), { recursive: true });
    return { name, bad, text: `${counts.users} members, ${counts.meetings} sessions, ${counts.bookings} bookings, ${files.length} files (${fresh} new)` };
  } catch (e) { fs.rmSync(work, { recursive: true, force: true }); throw e; } finally { await c.end().catch(() => {}); }
}

async function restore(envFile, copy) {
  const db = new DatabaseSync(path.join(copy, 'club.db'), { readOnly: true }), c = await connect(envFile);
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(7264519)');
    if ((await c.query('SELECT COUNT(*) AS n FROM club.users')).rows[0].n) throw new Error('that database already has members; nothing was changed');
    const tables = await pgTables(c);
    for (const { t } of tables) await c.query(`ALTER TABLE club.${q(t)} DISABLE TRIGGER USER`);
    for (const { t } of tables) await c.query(`DELETE FROM club.${q(t)}` + (t === 'settings' ? " WHERE key <> 'server_build'" : ''));
    for (const { t, cols } of tables) {
      const have = db.prepare(`PRAGMA table_info(${q(t)})`).all().map(x => x.name), use = cols.filter(x => have.includes(x));
      if (!use.length) continue; // a table newer than the copy
      const rows = db.prepare(`SELECT ${use.map(q).join(', ')} FROM ${q(t)}`).all(), step = Math.floor(5000 / use.length);
      for (let i = 0; i < rows.length; i += step) { const part = rows.slice(i, i + step); let n = 0; await c.query(`INSERT INTO club.${q(t)} (${use.map(q).join(', ')}) VALUES ${part.map(() => `(${use.map(() => '$' + ++n).join(', ')})`).join(', ')}`, part.flatMap(r => use.map(k => r[k]))); }
      if ((await c.query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'club' AND table_name = $1 AND column_name = 'id' AND is_identity = 'YES'", [t])).rows.length) await c.query(`SELECT setval(pg_get_serial_sequence('club.${t}', 'id'), COALESCE((SELECT MAX(id) FROM club.${q(t)}), 0) + 1, false)`);
    }
    await c.query('SET CONSTRAINTS ALL IMMEDIATE');
    for (const { t } of tables) await c.query(`ALTER TABLE club.${q(t)} ENABLE TRIGGER USER`);
    await c.query('DELETE FROM club.cloud_files'); let files = 0;
    for (const top of ['uploads', 'storage']) for (const rel of walk(path.join(copy, top))) {
      const b = fs.readFileSync(path.join(copy, top, rel)); files++;
      for (let i = 0, n = 0; i < b.length; i += PART) { const x = b.subarray(i, i + PART); await c.query('INSERT INTO club.cloud_files (path, n, data, size) VALUES ($1, $2, $3, $4)', [top + '/' + rel.split(path.sep).join('/'), n++, x, x.length]); }
    }
    await c.query('COMMIT'); return `${db.prepare('SELECT COUNT(*) AS n FROM users').get().n} members and ${files} files restored`;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { await c.end().catch(() => {}); db.close(); }
}

if (require.main === module) (async () => {
  const [what, envFile, folder] = process.argv.slice(2);
  if (!['backup', 'restore'].includes(what) || !envFile || !folder) { console.error('Use: live-backup.js backup|restore <env file> <folder>'); process.exit(2); }
  const say = (line, ok) => {
    console[ok ? 'log' : 'error'](line);
    if (what !== 'backup') return;
    try { fs.writeFileSync(path.join(folder, 'LAST BACKUP.txt'), `${new Date().toLocaleString('en-GB')}\n${ok ? 'OK' : 'PROBLEM'}: ${line}\n`, { mode: 0o600 }); } catch {}
    if (!ok && process.platform === 'darwin' && !process.env.QUIET) spawnSync('osascript', ['-e', 'display notification "Open LAST BACKUP.txt in the backups folder" with title "Debate club backup needs attention"']);
  };
  try {
    if (what === 'restore') return say(await restore(envFile, folder), true);
    let r; for (let i = 0; ; i++) { try { r = await backup(envFile, folder); break; } catch (e) { if (i >= WAITS.length || !/ENOTFOUND|ETIMEDOUT|ECONN|EAI_AGAIN|timeout|terminated/i.test(e.code + e.message)) throw e; await new Promise(ok => setTimeout(ok, process.env.QUIET ? 50 : WAITS[i])); } } // the Mac may only just have woken up, or be offline for a while
    say(`${r.name}: ${r.text}${r.bad.length ? '. ' + r.bad.join('; ') : ''}`, !r.bad.length); if (r.bad.length) process.exitCode = 1;
  } catch (e) { say(`no backup was made: ${e.message}`.replace(/postgres:\/\/\S+/g, '…'), false); process.exitCode = 1; }
})();
module.exports = { backup, restore };
