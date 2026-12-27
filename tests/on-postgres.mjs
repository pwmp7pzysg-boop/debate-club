// Runs the test suites as the site runs on Vercel, against a real but throwaway Postgres on this computer.
//   PGTEST=postgres://postgres@127.0.0.1:54329/postgres NODE_OPTIONS="--import /full/path/tests/on-postgres.mjs" node tests/journey.mjs
// Each data folder gets its own database, and the suites' direct look into club.db is sent there.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, resolve, basename } from 'node:path';
const require = createRequire(import.meta.url), base = process.env.PGTEST;
if (!/^postgres:\/\/[^@]*@127\.0\.0\.1:/.test(base || '')) throw new Error('PGTEST must be a Postgres on this computer');
const nameOf = dir => 'club_' + createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 20);
const urlOf = (name, user = 'club_app') => { const u = new URL(base); u.username = user; u.password = 'test'; u.pathname = '/' + name; return u.href; };

export async function database(dir) {
  const { Client } = require('pg'), name = nameOf(dir);
  const q = async (url, ...list) => { const c = new Client({ connectionString: url }); await c.connect(); try { for (const s of list) await c.query(s).catch(e => { if (!['42P04', '42710', '23505', '42P01', '3F000', '42501'].includes(e.code)) throw e; }); } finally { await c.end(); } };
  // One suite at a time: they all create the same user.
  await q(base, 'SELECT pg_advisory_lock(1)', "CREATE ROLE club_app LOGIN PASSWORD 'test'", 'ALTER ROLE club_app SET search_path = club', `CREATE DATABASE ${name}`);
  await q(urlOf(name, new URL(base).username), 'CREATE SCHEMA IF NOT EXISTS club AUTHORIZATION club_app');
  return urlOf(name);
}
if (/server[\\/]server\.js$/.test(process.argv[1] || '') && process.env.CLUB_DATA) {
  const url = await database(process.env.CLUB_DATA), { Client } = require('pg');
  // The suites restart the server to empty its memory, or to upgrade an older database: start those afresh here too.
  const c = new Client({ connectionString: url }); await c.connect();
  for (const s of ['DELETE FROM cloud_state', "DELETE FROM settings WHERE key = 'server_build'"]) await c.query(s).catch(() => {});
  await c.end(); process.env.SUPABASE_DB_URL = url;
} else {
  const sqlite = require('node:sqlite'), Real = sqlite.DatabaseSync, { PostgresDatabase } = require('../server/postgres.js');
  const spelled = db => { const p = db.prepare.bind(db); db.prepare = q => p(q.replace('DROP TRIGGER storage_original', 'DROP TRIGGER storage_original ON storage_files')); return db; };
  sqlite.DatabaseSync = function (file, ...rest) { return basename(String(file)) === 'club.db' && !/backup|copy/.test(String(file)) ? spelled(new PostgresDatabase(urlOf(nameOf(dirname(String(file)))))) : new Real(file, ...rest); };
  syncBuiltinESMExports();
}
