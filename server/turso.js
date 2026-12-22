// The same small interface as node:sqlite's DatabaseSync (exec, prepare → run/get/all), for a Turso database over HTTPS.
// The site's code is synchronous, so a worker thread makes each request while this thread waits for the answer.
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

const WAIT_MS = 20000;
const WORKER = `
const { workerData: { port, flag, url, token } } = require('node:worker_threads');
port.on('message', async (body) => {
  let out;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body, signal: AbortSignal.timeout(${WAIT_MS - 2000}) });
    const text = await r.text();
    out = r.ok ? { data: JSON.parse(text) } : { status: r.status };
  } catch (e) { out = { network: true }; }
  port.postMessage(out);
  Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});`;

const FK = { type: 'execute', stmt: { sql: 'PRAGMA foreign_keys = ON', want_rows: false } };
const encode = (v) => {
  if (v === null) return { type: 'null' };
  if (typeof v === 'string') return { type: 'text', value: v };
  if (typeof v === 'number') return Number.isSafeInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  if (typeof v === 'bigint') return { type: 'integer', value: String(v) };
  if (v instanceof Uint8Array) return { type: 'blob', base64: Buffer.from(v).toString('base64') };
  throw new TypeError('Provided value cannot be bound to a SQLite parameter');
};
const decode = (v) => v.type === 'null' ? null : v.type === 'integer' ? Number(v.value) : v.type === 'blob' ? Buffer.from(v.base64, 'base64') : v.value;

class TursoDatabase {
  constructor(url, token) {
    this.flag = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.worker = new Worker(WORKER, { eval: true, workerData: { port: port2, flag: this.flag, url: url.replace(/^libsql:/, 'https:').replace(/\/$/, '') + '/v2/pipeline', token }, transferList: [port2] });
    this.worker.unref(); port1.unref();
    this.baton = null; // set while a transaction is open
  }

  send(requests) {
    Atomics.store(this.flag, 0, 0);
    this.port.postMessage(JSON.stringify({ baton: this.baton, requests }));
    if (Atomics.wait(this.flag, 0, 0, WAIT_MS) === 'timed-out') { this.baton = null; throw new Error('database timed out'); }
    const { data, status, network } = receiveMessageOnPort(this.port).message;
    if (!data) { this.baton = null; throw new Error(network ? 'database unreachable' : `database refused the request (${status})`); }
    if (this.baton) this.baton = data.baton;
    return data;
  }

  // Outside a transaction each call is its own short connection, closed in the same trip.
  call(request) {
    const open = this.baton !== null, data = this.send(open ? [request] : [FK, request, { type: 'close' }]);
    const r = data.results[open ? 0 : 1];
    if (r.type === 'error') throw new Error(r.error.message);
    return r.response.result;
  }

  exec(sql) {
    if (/^\s*BEGIN\b/i.test(sql)) {
      if (this.baton !== null) throw new Error('a transaction is already open');
      const data = this.send([FK, { type: 'execute', stmt: { sql, want_rows: false } }]);
      const r = data.results[1];
      if (r.type === 'error') throw new Error(r.error.message);
      this.baton = data.baton;
    } else if (/^\s*(COMMIT|ROLLBACK)\b/i.test(sql)) {
      const undo = /^\s*ROLLBACK/i.test(sql);
      if (this.baton === null) { if (undo) return; throw new Error('the transaction was lost'); }
      let r;
      // If a ROLLBACK can't be delivered, the server drops the unfinished transaction itself.
      try { r = this.send([{ type: 'execute', stmt: { sql, want_rows: false } }, { type: 'close' }]).results[0]; } catch (e) { if (!undo) throw e; } finally { this.baton = null; }
      if (!undo && r.type === 'error') throw new Error(r.error.message);
    } else this.call({ type: 'sequence', sql });
  }

  prepare(sql) {
    const execute = (args, want_rows) => this.call({ type: 'execute', stmt: { sql, args: args.map(encode), want_rows } });
    const rows = (args) => { const r = execute(args, true); return r.rows.map(row => Object.fromEntries(row.map((v, i) => [r.cols[i].name, decode(v)]))); };
    return {
      run: (...a) => { const r = execute(a, false); return { changes: r.affected_row_count, lastInsertRowid: Number(r.last_insert_rowid) }; },
      get: (...a) => rows(a)[0],
      all: (...a) => rows(a),
    };
  }

  close() { this.worker.terminate(); }
}

module.exports = { TursoDatabase };
