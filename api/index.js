// The one function on Vercel: everything that isn't a plain page or picture (see vercel.json).
if (!(process.env.SUPABASE_DB_URL || process.env.POSTGRES_URL)) {
  module.exports = (req, res) => { res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('{"error":"server_error","message":"The database is not connected yet."}'); };
} else if (!process.env.SETUP_CODE) {
  // Without it, whoever opens the new site first could make themselves its owner.
  module.exports = (req, res) => { res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('{"error":"server_error","message":"SETUP_CODE is missing."}'); };
} else module.exports = require('../server/server.js').handle;
