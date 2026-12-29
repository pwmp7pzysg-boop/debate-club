# Build plan: version 2

Based on [PRD.md](PRD.md) · 29 December 2026

The site is live and in use. Each milestone ends with:
- **Try it:** something a person can open and use.
- **Commit:** one commit with all the work of that milestone.

Tick the box when the milestone is tried and committed. The live site keeps working after every milestone.

**Order.** The course requires only Next.js, and the submission date is not known. So two short safety steps come first, then Next.js, then the database work. Phase D is optional.

## 1. How the pieces fit

| Part | Tool | What it does |
|---|---|---|
| Pages | Next.js (new), on Vercel | What people see. Replaces `app/`, `arena/` and `session.html` |
| Server rules | Node.js, `server/` (today) | Decides who may do what. Kept, and called by the new pages |
| Database | Supabase Postgres | Members, sessions, votes, points |
| Files | Supabase Storage (new) | Photos and documents. Today they are inside the database |
| Sign-in | Supabase Auth (new) | Accounts, email check, password reset |
| Crash alerts | Sentry (new) | Reports errors from pages and server |
| AI (optional) | Supabase edge function + OpenRouter | Practice opponent |
| Payment (optional) | Supabase edge function + MyFatoorah test mode | Demo only |

### Folder layout (one repo)
```
docs/        PRD, PLAN, DATABASE
web/         the new Next.js pages (from M4)
  app/         one folder per page
  components/  shared pieces: Card, Button, Badge, Modal, Toast…
server/      rules, API and database
supabase/    database changes and edge functions (from M12)
tests/       test suites
app/ arena/ session.html   today's pages, removed after M11
```

### Rules for the whole build
- **Live data:** make a backup before any change to the live database. Test on a throwaway copy first, never on the live site.
- **Publishing:** pushing to `main` updates the live site. Ask the owner first, and never publish while a session is on.
- **Design:** same look: cream, deep blue, golden yellow, brick red, Vazirmatn. Five main places.
- **Languages:** Arabic first, right to left, with English. Digits are always 0–9.
- **Times:** Kuwait time on screen, UTC in the database.
- **Security:** the server decides, never the browser. From M13, every table has Row Level Security, new ones included.
- **Secrets:** only in Vercel or Supabase settings. The owner pastes them; never in chat, code or GitHub.
- **Fixed rules:** points, scoring and judging don't change without the owner's approval.
- **Undecided services:** email starts with a stand-in that writes to the test log. Undecided numbers go in the `settings` table.
- **Test data:** made-up members only, on this computer.

## 2. Milestones

### Phase A: Safety first

- [ ] **M1. Planning files**
  - PRD, PLAN, DATABASE and CLAUDE.md
  - Tables: none
  - **Try it:** open a new chat in the project and ask “what is the next milestone?” It should answer M2.
  - **Commit:** `Add PRD, build plan, database guide and CLAUDE.md`

- [x] **M2. Approval for key roles**
  - مدير الجلسة and منسق الوقت get their powers after an admin's approval. Booking stays one tap
  - The member sees “waiting for approval”; Bookings admins get a reminder the day before and on the day. It needs a timed job, because Vercel sleeps between visits
  - An admin who books one of these roles is approved by the owner only
  - Tables: none; uses `bookings.verified`
  - **Try it:** a new member books منسق الوقت and can't see the count. An admin approves, and now they can. With nobody approved, nobody can publish.
  - **Commit:** `Key roles need an admin's approval`

- [ ] **M3. Crash alerts with Sentry**
  - The server and today's pages report errors, without names, emails or vote counts
  - Tables: none
  - **Try it:** cause one test crash. It appears in Sentry with its file and line. Record it as a GitHub issue, fix it, test live, close it.
  - **Commit:** `Report crashes to Sentry`

### Phase B: Next.js (required by the course)

- [ ] **M4. Next.js setup**
  - `web/` with the colours, font, both languages and both directions
  - Shared components, once for club and arena: Button, Card, Badge, Chips, Modal, Toast, Stepper, Loading, Empty, Error
  - Tables: none
  - **Try it:** a sample page shows every component on phone and computer, in Arabic and English.
  - **Commit:** `Start the Next.js version with shared components`

- [ ] **M5. Sign-in, home and sessions**
  - Sign in and up, home, sessions, one session, booking, notifications, main menu, footer
  - Carousel of coming sessions
  - **Try it:** as a visitor, book a role, sign up, and see it booked. Two people book the last place at the same moment: only one gets it.
  - **Commit:** `Home, sessions and booking in Next.js`

- [ ] **M6. Debate day**
  - Timer, session voting, QR codes, guest vote, team and winner reveals
  - **Try it:** run a full pretend session with two phones. The count stays hidden from the owner.
  - **Commit:** `Timer, voting and reveals in Next.js`

- [ ] **M7. Community and profile**
  - Members, activity, leaderboard, profile, certificates, mountain, awards, invite, files
  - Photo preview with Save and Cancel
  - **Try it:** change a photo and download a certificate. Another member can't open your documents.
  - **Commit:** `Community and profiles in Next.js`

- [ ] **M8. Admin**
  - All admin areas, and “view as member”
  - **Try it:** an admin with only the Voting area can't open Members, even by typing the address.
  - **Commit:** `Admin in Next.js`

- [ ] **M9. Arena rooms**
  - Home, new debate, live room, phone control, judge's card, quick timer, in Arabic and English
  - The room's control code moves from the browser's storage to a protected cookie
  - **Try it:** control the laptop's timer from a phone. A phone that was not allowed can't.
  - **Commit:** `Arena rooms in Next.js`

- [ ] **M10. Arena library, tournaments, guide and FAQ**
  - Motion bank, learning, tournaments, session guide, FAQ, English versions
  - **Try it:** run a small tournament to the end. Its results can't be changed after it is finished.
  - **Commit:** `Tournaments, guide and FAQ in Next.js`

- [ ] **M11. The switch**
  - Compare every page with the old one; run all tests on both; try it on a real phone
  - Replace the old pages at once, after a backup and the owner's approval. Keep a way back
  - **Try it:** open the live link on a phone in a private window and book a role with an old account.
  - **Commit:** `Switch the site to Next.js`

  ➡ **The course's required part is complete here.**

### Phase C: Database, files and sign-in

- [ ] **M12. Real column types**
  - Dates become dates, yes/no becomes true/false; `arena_controllers` gets an `id`
  - New records answer with status 201
  - Tables: all that hold dates or yes/no
  - **Try it:** restore a backup on a test copy, run the change, and compare: same members, dates and points.
  - **Commit:** `Use real date and true/false columns`

- [ ] **M13. Row Level Security**
  - RLS and policies on every table; the server tells the database who is asking
  - **Try it:** ask the database directly as one member: only that member's private rows come back. The secret count returns nothing to the owner.
  - **Commit:** `Turn on Row Level Security everywhere`

- [ ] **M14. Files in Supabase Storage**
  - Public bucket for photos, private bucket for documents and recordings; copy the files, check them, then switch
  - Tables: `storage_files` (path), `users` and `photos` (link)
  - **Try it:** old photos still show. A private link stops working after five minutes.
  - **Commit:** `Move files to Supabase Storage`

- [ ] **M15. Supabase sign-in**
  - Email check, forgot password, Google sign-in
  - Each current member gets an email link to choose a new password; the owner sees who has not done it
  - Tables: `users` (link to `auth.users`); `sessions` is retired
  - **Try it:** sign up with a wrong email: no access. Use “forgot password”. An old member keeps their points.
  - **Commit:** `Sign in with Supabase Auth`

### Phase D: Optional extras from the handbook

- [ ] **M16. AI practice opponent**
  - Edge function with the hidden key; Arabic; 3 rounds a day per member; a friendly message when the AI fails or the limit is reached
  - Instructions refuse “ignore your instructions”. The AI has no access to club data. Speeches are not saved
  - Tables: `practice_rounds`
  - **Try it:** play three rounds; the fourth is refused, on another device too. The key can't be found in DevTools.
  - **Commit:** `Add the AI practice opponent`

- [ ] **M17. Payment demo**
  - Clearly marked test page; MyFatoorah test mode; success and error pages. The price comes from the server
  - Tables: `demo_orders`
  - **Try it:** pay with the test card → paid. Cancel → failed. Open the success page directly → still not paid. Change the price in DevTools → ignored.
  - **Commit:** `Add a test-mode payment demo`

- [ ] **M18. One outside data source**
  - Read by the server, saved for a while, with loading, empty and error states
  - Tables: none
  - **Try it:** switch the source off: the page shows a friendly message and still works.
  - **Commit:** `Show data from an outside source`

### Phase E: Finish

- [ ] **M19. Final checks**
  - Add the SSH key to GitHub; read and run the handbook's OWASP skill; repeat the handbook audit
  - **Try it:** no open High finding; the new audit score is written down.
  - **Commit:** `Final security check and handbook audit`

- [ ] **M20. Pilot session**
  - One real session on the new version, with the backup made that day
  - **Try it:** members book, vote and see the result. Write down every problem and fix the important ones.
  - **Commit:** `Fixes from the pilot session`

## 3. Tables

The 35 tables of today are described in [DATABASE.md](DATABASE.md). New or changed in version 2:

| Table | What changes | Milestone |
|---|---|---|
| all with dates or yes/no | real types | M12 |
| `arena_controllers` | gets an `id` | M12 |
| all | Row Level Security | M13 |
| `cloud_files` | emptied after the files move | M14 |
| `users`, `sessions` | sign-in moves to Supabase Auth | M15 |
| `practice_rounds` (new) | who practised, and when, for the daily limit; no speeches | M16 |
| `demo_orders` (new) | who, what, amount in fils, and pending, paid or failed | M17 |

## 4. Decisions needed before certain milestones

Numbers are the PRD's open questions.

| Before | Decision |
|---|---|
| M3 | The owner creates the Sentry account |
| M4 | Submission date (1) |
| M14 | How long recordings are kept (5); parents' agreement for members under 18 (2) |
| M15 | Email service and sender address (3); who contacts members with a wrong email (4) |
| M16 | Speeches going to an outside company (6); size of a round (7); the shared daily limit (8) |
| M20 | Guest voting when the result matters (9) |

**Assumptions:** the server rules stay in Node.js and are reused, so points and voting behave the same. The API keeps its addresses until M11.
