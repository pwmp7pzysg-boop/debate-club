// Runs the test suites as if the site were on Vercel: a small stand-in for Turso (same HTTPS protocol, over a local SQLite file).
//   NODE_OPTIONS="--import /full/path/tests/fake-turso.mjs" node tests/journey.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const me = fileURLToPath(import.meta.url);
if (process.argv[2] === 'serve') {
  const file = process.argv[3], open = new Map();
  const connect = () => { const d = new DatabaseSync(file); d.exec('PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 4000'); return d; };
  connect().exec('PRAGMA journal_mode = WAL');
  // The suites restart the server to empty its memory, or to upgrade an older database: start those afresh here too.
  for (const q of ['DELETE FROM cloud_state', "DELETE FROM settings WHERE key = 'server_build'"]) try { connect().exec(q); } catch {}
  const enc = v => v === null ? { type: 'null' } : typeof v === 'bigint' ? { type: 'integer', value: String(v) } : typeof v === 'number' ? { type: 'float', value: v } : typeof v === 'string' ? { type: 'text', value: v } : { type: 'blob', base64: Buffer.from(v).toString('base64').replace(/=+$/, '') };
  const dec = a => a.type === 'null' ? null : a.type === 'integer' ? BigInt(a.value) : a.type === 'blob' ? Buffer.from(a.base64, 'base64') : a.value;
  createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)).on('end', () => {
      if (req.headers.authorization !== 'Bearer fake') { res.writeHead(401); return res.end(); }
      const body = JSON.parse(Buffer.concat(chunks)); let d = body.baton ? open.get(body.baton) : connect(); open.delete(body.baton);
      if (!d) { res.writeHead(400); return res.end(); }
      let closed = false;
      const results = body.requests.map(r => {
        try {
          if (r.type === 'close') { closed = true; d.close(); return { type: 'ok', response: { type: 'close' } }; }
          if (r.type === 'sequence') { d.exec(r.sql); return { type: 'ok', response: { type: 'sequence' } }; }
          const q = d.prepare(r.stmt.sql); q.setReadBigInts(true); const args = (r.stmt.args || []).map(dec), cols = q.columns().map(c => ({ name: c.name }));
          const before = d.prepare('SELECT total_changes() AS n').get().n, rows = cols.length ? q.all(...args) : (q.run(...args), []);
          const x = d.prepare('SELECT total_changes() AS n, last_insert_rowid() AS id, changes() AS c').get();
          return { type: 'ok', response: { type: 'execute', result: { cols, rows: rows.map(o => cols.map(c => enc(o[c.name]))), affected_row_count: x.n === before ? 0 : x.c, last_insert_rowid: String(x.id) } } };
        } catch (e) { return { type: 'error', error: { message: 'SQLite error: ' + e.message, code: 'SQLITE' } }; }
      });
      let baton = null; if (!closed) { baton = randomUUID(); open.set(baton, d); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ baton, base_url: null, results }));
    });
  }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
} else if (/server[\\/]server\.js$/.test(process.argv[1] || '') && process.env.CLUB_DATA) {
  mkdirSync(process.env.CLUB_DATA, { recursive: true });
  const child = spawn(process.execPath, [me, 'serve', join(process.env.CLUB_DATA, 'club.db')], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise(ok => child.stdout.once('data', b => ok(String(b).trim())));
  child.unref(); child.stdout.unref(); process.on('exit', () => child.kill());
  process.env.TURSO_DATABASE_URL = `http://127.0.0.1:${port}`; process.env.TURSO_AUTH_TOKEN = 'fake';
}
