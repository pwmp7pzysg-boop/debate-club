// The one function on Vercel: everything that isn't a plain page or picture (see vercel.json).
// Visitors only learn that it is closed; the reason is in the function's log on Vercel.
const closed = (res, why) => { if (why) console.error('closed:', why); res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: 'server_error', message: 'The site is not available right now. The owner can see why in the Vercel log.' })); };
// Says which kind of problem it is, never the values themselves.
const reason = e => e.code === 'ERR_INVALID_URL' ? 'SUPABASE_DB_URL is not a complete database address.'
  : e.code === 'MODULE_NOT_FOUND' ? 'A part of the server is missing from this deployment.'
  : e.message === 'database unreachable' ? 'The database did not answer or refused the sign-in.' : `The server could not start (${e.code || e.pg || e.name}).`;

let handle;
module.exports = (req, res) => {
  if (!(process.env.SUPABASE_DB_URL || process.env.POSTGRES_URL)) return closed(res, 'The database is not connected yet.');
  // Without it, whoever opens the new site first could make themselves its owner.
  if (!process.env.SETUP_CODE) return closed(res, 'SETUP_CODE is missing.');
  if (!handle) {
    try { handle = require('../server/server.js').handle; } // tried again on the next visit if it fails
    catch (e) { console.error('start failed:', e.code || e.pg || e.name, e.code === 'ERR_INVALID_URL' ? '' : e.message, (e.stack || '').split('\n').slice(1, 6).join('\n')); return closed(res, reason(e)); }
  }
  return handle(req, res);
};
