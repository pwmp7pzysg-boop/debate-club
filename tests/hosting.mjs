// Runs the site as a host would: only the files Git would send, a separate data disk, a setup code, a proxy in front, and restarts.
// Run: node tests/hosting.mjs   (from the site folder)
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = mkdtempSync(join(tmpdir(), 'club-host-app-')), data = mkdtempSync(join(tmpdir(), 'club-host-data-'));
const PORT = 8700 + Math.floor(Math.random() * 200), base = `http://localhost:${PORT}`, CODE = 'test+setup/code=';
let srv, exit = null, passed = 0, failed = 0;
const ok = (c, name, got) => { c ? passed++ : failed++; console.log(`  ${c ? '✓' : '✗'} ${name}${c || got === undefined ? '' : '  → ' + JSON.stringify(got).slice(0, 200)}`); };
async function start(env = {}) {
  exit = null;
  srv = spawn(process.execPath, ['server/server.js'], { cwd: app, env: { PATH: process.env.PATH, TZ: 'UTC', PORT: String(PORT), CLUB_DATA: data, SETUP_CODE: CODE, CLIENT_IP_HEADER: 'cf-connecting-ip', ...env }, stdio: 'ignore' });
  srv.on('exit', (code, signal) => { exit = { code, signal }; });
  for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); return; } catch { await new Promise(r => setTimeout(r, 50)); } }
}
const stop = async () => { const gone = new Promise(r => srv.once('exit', r)); srv.kill('SIGTERM'); await gone; };
const send = async (path, body, { ip = '203.0.113.1', cookie, https = true, method } = {}) => {
  const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-club': '1', 'cf-connecting-ip': ip, ...(https ? { 'x-forwarded-proto': 'https' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text, headers: r.headers };
};
try {
  const files = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root }).toString().split('\0').filter(f => f && existsSync(join(root, f)));
  for (const f of files) cpSync(join(root, f), join(app, f));
  ok(!files.some(f => /^data\/|\.db|\.env/.test(f)), 'no member data or secrets among the files Git would send');
  await start();

  console.log('\nFirst start');
  ok((await send('/api/health')).status === 200, 'the health check answers');
  const s = await send('/api/setup');
  ok(s.body.needsSetup && s.body.needsCode && !s.text.includes(CODE), 'the site asks for a setup code and never reveals it', s.body);
  const owner = { name: 'المالك', email: 'owner@example.test', password: 'Test-pass-1234' };
  ok((await send('/api/setup', owner)).body.error === 'invalid_setup_code', 'a stranger without the code cannot become the owner');
  ok((await send('/api/setup', { ...owner, setupCode: ['x'] })).body.error === 'invalid_setup_code', 'nor with a malformed code');
  for (let i = 0; i < 3; i++) await send('/api/setup', { ...owner, setupCode: 'wrong' + i });
  ok((await send('/api/setup', { ...owner, setupCode: CODE })).status === 429, 'guessing the code is locked after five tries');
  const made = await send('/api/setup', { ...owner, setupCode: ` ${CODE} ` }, { ip: '203.0.113.2' });
  ok(made.status === 200, 'the right code creates the owner, from another address', made.body);
  const set = made.headers.get('set-cookie') || '', cookie = set.split(';')[0];
  ok(/; Secure/.test(set) && /HttpOnly/.test(set) && /max-age/.test(made.headers.get('strict-transport-security') || ''), 'over HTTPS the sign-in cookie is secure and browsers stay on HTTPS');
  ok(!(await send('/api/setup', null, { https: false })).headers.get('strict-transport-security'), 'plain local use is not forced to HTTPS');
  ok((await send('/api/setup', { ...owner, email: 'b@example.test', setupCode: CODE }, { ip: '203.0.113.3' })).status === 403, 'the code cannot create a second owner');

  console.log('\nPages and visitors behind the proxy');
  for (const p of ['/', '/arena/', '/session.html', '/app/main.js', '/app/files.js', '/arena/debate.js', '/tokens.css']) ok((await send(p)).status === 200, 'opens ' + p);
  for (const p of ['/package.json', '/render.yaml', '/server/server.js', '/data/club.db', '/PLATFORM.md']) ok((await send(p)).status === 404, 'keeps private ' + p);
  for (let i = 0; i < 51; i++) await send('/api/login', { email: `x${i}@example.test`, password: 'nope-nope-1' }, { ip: '198.51.100.9' });
  ok((await send('/api/login', { email: 'x@example.test', password: 'nope-nope-1' }, { ip: '198.51.100.9' })).status === 429, 'an address that keeps failing is locked');
  ok((await send('/api/login', { email: owner.email, password: owner.password }, { ip: '198.51.100.10' })).status === 200, 'other visitors are not');
  ok((await send('/api/arena/host')).body.lan === null, 'the host never gives out its internal address');

  console.log('\nUpdates and restarts');
  const live = await fetch(base + '/api/arena/motions'); await live.text();
  await stop();
  ok(exit.code === 0 && !existsSync(join(data, 'club.db-wal')), 'the host can stop it cleanly, with everything written to disk', { exit, files: readdirSync(data) });
  rmSync(app, { recursive: true }); for (const f of files) cpSync(join(root, f), join(app, f)); // an update replaces the code, not the disk
  await start();
  ok((await send('/api/me', null, { cookie })).body?.name === owner.name || (await send('/api/me', null, { cookie })).text.includes(owner.email), 'after an update the owner is still there and still signed in');
  ok(!(await send('/api/setup')).body.needsSetup, 'and setup stays closed');
  ok(!existsSync(join(app, 'data')), 'nothing is written beside the code');
  const y = readFileSync(join(root, 'render.yaml'), 'utf8');
  ok(/CLUB_DATA\s+value: \/var\/data\n/.test(y) && /mountPath: \/var\/data\n/.test(y) && /SETUP_CODE[^\n]*\n\s+generateValue: true/.test(y), 'the hosting file keeps the data on the disk and generates the code');
} finally { if (exit === null && srv) await stop(); rmSync(app, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
