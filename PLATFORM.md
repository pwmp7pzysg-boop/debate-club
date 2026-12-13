# صناع الحجة — members' platform

A real members' site with a database: profiles, the Achievement Mountain, role booking, points, awards, leaderboard, live voting with a winner reveal, the debate timer and an admin dashboard. Arabic and English, light and dark, phone and desktop.

## Run it

Needs **Node 22.5 or newer** (this Mac has Node 26). There is nothing to install.

```bash
cd "/Users/newuser/Debate club/site"
node server/server.js
```

Open <http://localhost:8000> in Safari. **The first account created becomes the only super admin.** Create yours first. Everyone after that registers as a member.

- Data: `site/data/club.db` (SQLite) and uploaded photos in `site/data/uploads/`. Back up the whole `data` folder.
- Settings: `PORT=8080 node server/server.js` changes the port. `CLUB_DATA=/path` moves the data folder.
- Tests: `node tests/journey.mjs` runs the full member and admin journey (128 checks), and `node tests/arena.mjs` tests ميدان الحجة (75 checks). Both use a throwaway database.

## Pages

| Page | Address |
|---|---|
| Home, My Profile, Upcoming Meetings, Book a Role | `#/`, `#/profile`, `#/meetings`, `#/book` |
| Achievement Mountain, Awards & Badges, Leaderboard | `#/mountain`, `#/awards`, `#/leaderboard` |
| Members Directory, Community Activity, Invite a Friend | `#/members`, `#/activity`, `#/invite` |
| Debate History, Notifications, Voting | `#/history`, `#/notifications`, `#/vote/<meeting>` |
| Debate Timer (no sign-in needed) | `#/timer` |
| Audience voting link (guests allowed) | `#/poll/<poll>` |
| Winner reveal for the big screen (admins) | `#/reveal/<meeting>` |
| Admin Dashboard | `#/admin` |
| Session Guide · Design system gallery | `/session.html` · `/design.html` |
| ميدان الحجة (debate arena, open to everyone) | `/arena` |

## How the main flows work

**Booking.** A member books one open role per meeting and it becomes *pending*. An admin with the Bookings area approves it, and the member's name and photo appear on the board. Members can cancel until 24 hours before the meeting; this is a setting. After the meeting, the admin marks each role **Done**, which awards the points, or **No-show**. Admins can also assign or reassign a role directly.

**Points.** Points are only awarded by an admin action, and each activity can be rewarded once (the database enforces this). Admins cannot approve their own points; the super admin can.

| Activity | Points |
|---|---|
| Inviting the same person twice (both visits verified) | 4 |
| Recruiting a registered member (verified) | 10 |
| Proposition speaker | 15 |
| Opposition speaker | 15 |
| Judge (Chief Judge, Judge and General Evaluator) | 15 |
| Any other approved role | 8 |

Values can be changed by the super admin.

**Levels.** Explorer starts at 0 points, Speaker at 50, Thinker at 150, Influencer at 250, Master Debater at 500 and Legend at 1000. The super admin can edit them.

**Voting.**
1. Admin → Voting → *Create the standard polls*, which fills in the meeting's speakers.
2. Open a poll and share its link. Members vote in the app; guests vote from the link, one vote per device.
3. Close the poll and open **Winner reveal** on the projector: a drumroll, then the winner's name with a fanfare and confetti. Any admin can see the results.
4. Publish the result to members, and optionally give the linked award.

**Roles.** The roles are the official ones only:
- Club President (fixed: لولوه البلوشي)
- Lightning Debate Leader
- Chief Judge
- Session Moderator
- Proposition Speakers 1–3
- Opposition Speakers 1–3
- Judge and General Evaluator
- the single combined Time, Venue, Registration and Vote Collection Coordinator

**Admins.** Only the super admin appoints admins and chooses their areas: members, meetings, bookings, voting, points and referrals, awards, reports, announcements. Every admin action is written to an audit log that cannot be edited.

## ميدان الحجة (`/arena`)

A separate tool with its own look: forest green, cream and gold. It is Arabic-only, built for phones first, with a bottom bar on phones and a side menu on laptops. It uses the same accounts as the club.

- **New debate:** set the two teams, run a coin toss (قرعة) to pick sides, choose the motion (typed, from the bank, or random) and the format (the club format, a two-speaker format, or a quick one; every speech can be edited). Press start.
- **Phone ↔ laptop:** the laptop shows a 4-digit code. On the phone, open `/arena` → **انضم برمز** → enter the code → **جهاز التحكم**. Start, pause, next speech and ±30 s update the laptop instantly. Both devices must reach the same address. When running locally, use the Mac's network address (for example `http://192.168.x.x:8000/arena`), not `localhost`.
- **Judges:** enter the same code and choose **بطاقة الحكم**. Each device sends one ballot: winner, optional scores, best speaker and a note. Ballots appear when the result is announced, followed by a celebration on the big screen.
- **Motion bank:** 142 original motions in 11 categories, with search, random pick and copy. Club members can suggest motions. Admins with the Meetings area approve them under *مراجعة القضايا*.
- **Tournaments (club members):** add teams and judges, then create rounds.
  - Round 1 pairs teams at random.
  - Later rounds pair by standings, avoid rematches, balance sides, and give a bye when the number of teams is odd.
  - Results are entered by hand, or by running a live room for a match: its ballots fill in the result.
  - Anyone can follow a tournament with its 6-digit code.
- **مؤقت سريع:** a timer that runs on one device only. It can be turned into a phone-controlled room.
- Guests can use everything except suggesting motions and creating tournaments. Rooms expire after 12 hours. Code guessing is rate-limited.

## Assumptions to confirm

- The club name stays **صناع الحجة**, not "Debate Masters International – Kuwait Chapter". It can be changed in Admin → Settings.
- Anyone can register (this is a switch in Settings). Notifications appear in the app only; email is not set up.
- A meeting with no time set is treated as starting at 18:00 Kuwait time, for the 24-hour reminder and the cancellation cutoff.
- A transfer of super admin needs only your password. Admin sign-in does not use a second step (authenticator code).
