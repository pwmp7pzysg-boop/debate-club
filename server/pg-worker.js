// The thread that talks to Postgres (see postgres.js).
'use strict';
const { workerData: { port, flag, config, waitMs } } = require('node:worker_threads');
const { Client, types } = require('pg');
types.setTypeParser(20, Number); types.setTypeParser(1700, Number); // counts and sums
types.setTypeParser(16, v => (v === 't' ? 1 : 0)); // yes/no answers are 1 and 0, as in SQLite

const IDLE_MS = 5000; // Vercel freezes a copy between visits, which can leave a dead connection behind
let client = null, last = 0;
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), ms); })]).finally(() => clearTimeout(t)); };
const drop = () => { const c = client; client = null; if (c) c.end().catch(() => {}); };
async function connected(open) {
  if (client && !open && Date.now() - last > IDLE_MS) { try { await within(client.query('SELECT 1'), 1500); } catch { drop(); } }
  if (client) return client;
  if (open) throw new Error('the transaction was lost');
  const c = new Client({ ...config, connectionTimeoutMillis: 8000 });
  c.on('error', () => { if (client === c) client = null; });
  await c.connect();
  return client = c;
}
port.on('message', async ({ n, steps, open }) => {
  let out; const until = Date.now() + waitMs - 2000; // for all the steps together, so the answer is there before the other thread stops waiting
  try {
    const c = await connected(open); let r;
    for (const { sql, args } of steps) r = await within(c.query(args ? { text: sql, values: args } : sql), Math.max(1, until - Date.now()));
    out = Array.isArray(r) ? { rows: [], count: 0 } : { rows: r.rows, count: r.rowCount || 0 };
  } catch (e) {
    out = { error: { message: e.message, code: e.code, constraint: e.constraint } };
    if (!e.code || !/^[0-9A-Z]{5}$/.test(e.code) || /^(08|57P)/.test(e.code)) { drop(); out.error.lost = true; } // the connection itself failed
  }
  last = Date.now();
  port.postMessage({ n, ...out });
  Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});
