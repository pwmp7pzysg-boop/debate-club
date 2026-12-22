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
- Tests: `node tests/journey.mjs` runs the full member and admin journey (128 checks), `node tests/arena.mjs` tests ميدان الحجة (86 checks), and `node tests/audit.mjs` sends invalid, duplicate, simultaneous and unauthorised requests straight to the API (180 checks). `node tests/storage.mjs` tests file storage, permissions, links and backup (168 checks). `node tests/hosting.mjs` runs the site as a host would, with a separate data disk, a setup code and restarts (30 checks). All use a throwaway database. They don't click through the pages, so check those in a browser after changing the front end.

## Put it online

`render.yaml` sets the site up on Render, with a disk that keeps the database and files when the code is updated. Vercel does not fit: it keeps no files.

1. Push the code to GitHub. In Render, choose **New → Blueprint** and pick the repository. A paid plan is needed for the disk.
2. When it is live, open the service's **Environment** page and copy `SETUP_CODE`.
3. Open the site and create the owner account with that code. It works once; without it nobody can take the owner account.
4. Check that `CLIENT_IP_HEADER` is right: a visitor must not be able to choose its value. The limits on wrong passwords and codes rely on it.

- Each push to the main branch updates the site and stops it for a few seconds. Avoid pushing during a debate.
- Render keeps daily copies of the disk for 7 days. Keep your own backup as well.
- The host's data starts empty. It is separate from the data on this Mac.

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

The debate tool, in the club's colours (navy, terracotta, cream) and font. Its home page lists the next meeting's roles and the points table straight from the club site; booking happens there. **New debate** can fill in the confirmed speakers. It is Arabic-only, built for phones first, with a bottom bar on phones and a side menu on laptops. It uses the same accounts as the club.

- **New debate:** set the two teams, run a coin toss (قرعة) to pick sides, choose the motion (typed, from the bank, or random) and the format (the club format, a two-speaker format, or a quick one; every speech can be edited). Press start.
- **Phone ↔ laptop:** the laptop shows a 4-digit code. On the phone, open `/arena` → **انضم برمز** → enter the code → **جهاز التحكم**, then press **اسمح** on the laptop when both screens show the same two-digit number. The code alone gives no control; it lets people watch or judge. Start, pause, next speech and ±30 s update the laptop instantly. Both devices must reach the same address. When running locally, use the Mac's network address (for example `http://192.168.x.x:8000/arena`), not `localhost`.
- **Judges:** enter the same code and choose **بطاقة الحكم**. Each device sends one ballot: winner, optional scores, best speaker and a note. Scores are 0–100, for both teams or neither. Until the result is announced, others see only how many ballots arrived; the paired controller reads them in the result window. A tie is not preselected. Ballots appear when the result is announced, followed by a celebration on the big screen.
- **Motion bank:** 142 original motions in 11 categories, with search, random pick and copy. Club members can suggest motions. Admins with the Meetings area approve them under *مراجعة القضايا*.
- **Tournaments (club members):** add teams and judges, then create rounds.
  - Round 1 pairs teams at random.
  - Later rounds pair by standings, avoid rematches, balance sides, and give a bye when the number of teams is odd.
  - Results are entered by hand, or by running a live room for a match: its ballots fill in the result. A corrected room result corrects the match, but never replaces a score entered by hand. Every result, change and deletion goes to the audit log with the old values.
  - Anyone can follow a tournament with its 6-digit code.
- **مؤقت سريع:** a timer that runs on one device only. It can be turned into a phone-controlled room.
- Guests can use everything except suggesting motions and creating tournaments. Rooms expire after 12 hours. Code guessing is rate-limited.

## File storage

Files live in `data/storage/<bucket>/`, outside the website's folders, and each has a record in the `storage_files` table. `server/storage.js` holds every rule; `server/filetypes.js` checks what a file really is. Profile and meeting photos stay in `data/uploads/` as before.

| Bucket | Who uploads | Who can open |
|---|---|---|
| `debate-audio-recordings`, `debate-video-recordings`, `debate-transcripts` | Meetings admins, the session moderator and coordinator. Consent must be confirmed. | Admins, judges and the uploader. Everyone with a role in that debate once an admin shares it. |
| `debate-evidence` | Approved speakers until the end of the meeting's day, and Meetings admins | Its owner, that debate's judges, Meetings admins |
| `participant-documents` | The member, Members admins | The member, Members admins |
| `judging-reports` | That debate's judges and Meetings admins, until the meeting is completed | Its author, the chief judge, Meetings admins. Never shared. |
| `debate-results` | Nobody: the server writes it from the database once the meeting or tournament is finished | Reports admins or the organiser; members once published, while it still matches the database |
| `certificates` | Awards admins, for members with a completed role or award in that meeting | The member, Awards admins |
| `public-assets` | Super admin | Everyone, after approval |

- The super admin can open everything. An admin who is debating can't see that debate's judging reports or the other side's evidence.
- Tournament files belong to the organiser, because tournament teams and judges have no accounts.
- Private links are signed, tied to one signed-in person, and last 5 minutes (2 hours for recordings). Access is checked again each time a link is used.
- Deleted files go to the bin in Admin → Files. Only the super admin can erase them, after 30 days (personal documents at once). Nothing is erased automatically except uploads left unfinished for a day.
- **Backup:** `node server/backup.js <folder>`, on another disk. It can run while the site is running, and running it again adds only what is new. It never deletes from the backup, so a document erased from the site must also be erased there.
- **Recovery:** stop the site and start it with `CLUB_DATA=<folder>`, or copy the folder back as `data/`.

## Assumptions to confirm

- The club name stays **صناع الحجة**, not "Debate Masters International – Kuwait Chapter". It can be changed in Admin → Settings.
- Anyone can register (this is a switch in Settings). Notifications appear in the app only; email is not set up.
- A meeting with no time set is treated as starting at 18:00 Kuwait time, for the 24-hour reminder and the cancellation cutoff.
- A transfer of super admin needs only your password. Admin sign-in does not use a second step (authenticator code).
