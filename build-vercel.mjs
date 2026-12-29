// Vercel's build step: gathers the pages and pictures the site shows (the same list the server uses) into public/. Nothing else is published.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('public', { recursive: true, force: true }); mkdirSync('public');
for (const d of ['app', 'arena', 'project', 'cards', '_blob']) cpSync(d, 'public/' + d, { recursive: true, filter: f => !f.endsWith('.md') });
for (const f of ['tokens.css', 'session.html', 'session.css', 'session.js']) cpSync(f, 'public/' + f);
cpSync('app/index.html', 'public/index.html'); cpSync('index.html', 'public/design.html');
