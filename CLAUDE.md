# نادي صناع الحجة (debate club platform)

Live site where a Kuwaiti debate club books roles, runs sessions, votes, and records members' achievements.

## Read first
- [docs/PRD.md](docs/PRD.md): what we are building and why.
- [docs/PLAN.md](docs/PLAN.md): milestones and rules.
- [docs/DATABASE.md](docs/DATABASE.md): every table. [PLATFORM.md](PLATFORM.md): how today's site works.

## Stack
- `web/`: Next.js pages (from milestone M4)
- `app/`, `arena/`, `session.html`: today's pages, plain JavaScript
- `server/`: rules and API, Node.js. Supabase Postgres online, SQLite on this computer
- `tests/`: `npm test`; attacks: `npm run security`

## How to work
1. **One milestone at a time.** Finish the current one in PLAN.md first.
2. **Plan before you build.** Write a short plan and get my OK before writing code.
3. **After each milestone:** do its "Try it" step, explain the changes in simple words, commit, and tick it in PLAN.md. Then ask before pushing.
4. **Never change docs/PRD.md without asking me first.**

## Rules from the plan
- Pushing to `main` updates the live site. Ask first, back up first, and never during a session.
- Never test on the live site or its database. Use throwaway copies and made-up members.
- The server decides everything: roles, points, votes. Never trust the browser.
- Secrets stay in Vercel or Supabase. Never print, ask for or commit them.
- Don't change points, scoring, judging or the design without my approval.
- Arabic first, right to left. Digits 0–9. The teams are الموالاة and المعارضة.
