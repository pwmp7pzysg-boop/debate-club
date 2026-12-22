// Backup: node server/backup.js <folder>
// Copies the database and every stored file, then proves the copy is good. Safe while the site is running; run it again to add only what is new.
// Nothing is ever deleted from the backup. To recover: stop the site, then start it with CLUB_DATA=<folder> or copy the folder back as data/.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA = path.resolve(process.env.CLUB_DATA || path.join(__dirname, '..', 'data'));
const to = process.argv[2] && path.resolve(process.argv[2]);
if (!to) { console.error('Usage: node server/backup.js <folder>'); process.exit(2); }
if (to === DATA || to.startsWith(DATA + path.sep)) { console.error('Choose a folder outside the data folder.'); process.exit(2); }
if (!fs.existsSync(path.join(DATA, 'club.db'))) { console.error('No database found in ' + DATA); process.exit(2); }
fs.mkdirSync(to, { recursive: true, mode: 0o700 });

const hash = p => { const h = crypto.createHash('sha256'), fd = fs.openSync(p, 'r'), b = Buffer.alloc(4 << 20); try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null));) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); };
// The database first: every file it mentions is already on disk by then.
const fresh = path.join(to, 'club.db.new');
fs.rmSync(fresh, { force: true });
const src = new DatabaseSync(path.join(DATA, 'club.db'), { readOnly: true }); // never alters the live data
src.prepare('VACUUM INTO ?').run(fresh); src.close();
const db = new DatabaseSync(fresh, { readOnly: true });
const healthy = db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
const files = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'storage_files'").get() ? db.prepare("SELECT path, sha256 FROM storage_files WHERE status IN ('ready','deleted')").all() : [];
db.close();
if (!healthy) { fs.rmSync(fresh); console.error('FAILED: the database copy is not healthy. The previous backup was kept.'); process.exit(1); }

let copied = 0; const bad = [];
function copy(rel, sum) {
  const a = path.join(DATA, rel), b = path.join(to, rel);
  try {
    if (fs.existsSync(b) && (!sum || hash(b) === sum)) return;
    fs.mkdirSync(path.dirname(b), { recursive: true, mode: 0o700 });
    const part = b + '.part'; fs.rmSync(part, { force: true });
    fs.copyFileSync(a, part);
    if (hash(part) !== (sum || hash(a))) { fs.rmSync(part, { force: true }); throw new Error('damaged'); }
    fs.renameSync(part, b); copied++;
  } catch (e) { bad.push(`${rel} (${e.code === 'ENOENT' ? 'missing' : e.message})`); }
}
for (const f of files) copy(path.join('storage', f.path), f.sha256);
const pics = path.join(DATA, 'uploads');
for (const n of fs.existsSync(pics) ? fs.readdirSync(pics) : []) if (!n.startsWith('.')) copy(path.join('uploads', n));
for (const x of ['club.db-wal', 'club.db-shm']) fs.rmSync(path.join(to, x), { force: true });
fs.renameSync(fresh, path.join(to, 'club.db'));
console.log(`${files.length} stored files, ${copied} newly copied, ${bad.length} problems`);
if (bad.length) { console.error('PROBLEMS:\n- ' + bad.join('\n- ')); process.exit(1); }
