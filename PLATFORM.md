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
- Tests: six suites in `tests/`, each run with `node tests/<name>.mjs`: `sessions` (roles, booking, teams, judges' decision, notifications), `journey` (member and admin journey), `arena`, `audit` (invalid, duplicate, simultaneous and unauthorised requests), `storage` and `hosting`. All use a throwaway database. They don't click through the pages, so check those in a browser after changing the front end.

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
| **الرئيسية**: next session, my booking, shortcuts, announcements | `#/` |
| **الجلسات**: upcoming (with roles to book) and past; one session's workspace | `#/sessions`, `#/sessions/past`, `#/book/<session>`, `#/history/<session>` |
| **أدوات المناظرة**: timer, voting, judging, rapid debates, arena, guide | `#/tools` |
| **المجتمع**: members, activity, leaderboard | `#/community/members`, `/activity`, `/leaderboard` |
| **ملفي**: portfolio, upcoming role, Achievement Mountain, records, documents | `#/profile`, `#/profile/certs` |
| Reached from those: club mountain, all awards, invite, voting | `#/mountain`, `#/awards`, `#/invite`, `#/vote/<session>` |
| Notifications (the bell) | `#/notifications` |
| Debate Timer (no sign-in needed) | `#/timer` |
| Session voting: calendar, names, QR codes (organisers and that day's timekeeper) | `#/voting/<session>` |
| Audience voting link (guests allowed) | `#/poll/<poll>` |
| Winner reveal for the big screen (that session's timekeeper) | `#/reveal/<meeting>` |
| Admin Dashboard | `#/admin` |
| Session Guide · Design system gallery | `/session.html` · `/design.html` |
| ميدان الحجة (debate arena, open to everyone) | `/arena` |

## How the main flows work

**Booking.** Every role of a session is a row on الجلسات, and can be booked from الرئيسية and ملفي too. All three read and write the same bookings (`server/booking.js`) and refresh every 8 seconds. One tap on **احجز** books a place and confirms it at once. Visitors see the schedule and the number of free places, but no member names; if they tap a role, it is booked as soon as they sign in. A member holds one role per session. Bookings can be cancelled until 24 hours before the session (a setting), or within an hour of booking if the session hasn't started. After the session, an admin marks each role **Done**, which awards the points, or **No-show**. Admins can also assign or reassign a role. Because booking is instant, a role opens the session's private files only after an admin presses **Allow file access** (`bookings.verified`).

**Teams.** Members book *متناظر* without choosing a team. On the day, the session manager (or a Bookings admin) draws two teams of three at random, may draw again, then confirms. Only then does anyone else see them. Each debater is notified, and `#/teams/<id>` announces the names one by one. Announced teams are final for the session manager; a Bookings admin can undo them until a debater is marked Done. Needs exactly six debaters.

**Judges.** One رئيس المحكمين and two محكم, each booked separately. The session manager or a Bookings admin can make a judge the chief; the two change places.

**Judges' decision.** Once the teams are announced and a Bookings admin has approved the chief judge's booking, the chief judge can announce the winning team, the best official speaker and the reasons on the session's page. It is final; a Sessions admin can reopen it, and both are in the audit log. It is a record: it changes no scores, votes or points.

**Vote counter.** On the day, once approved, عداد الأصوات can open and close that session's votes and show the codes, without seeing the count.

**Approval for key roles.** مدير الجلسة and منسق الوقت are booked in one tap, but their powers wait until a Bookings admin presses “Approve role”. Only the club owner can approve an admin for them. Bookings admins are reminded the day before and on the day; on Vercel a daily visit to `/api/health` at 8 in the morning (Kuwait) sends these. Until a timekeeper is approved, nobody can see or publish the votes.

**Secret count.** Only the member holding the timekeeper booking (منسق الوقت) for that session sees its votes, from the session day on, and only they can publish them. Nobody else gets the count from the server before that, admins and the club owner included. With no timekeeper booked, nobody can see or publish it.

**Standing in for the president.** On the day, the session manager can take this on for that session: they can prepare, open and close its votes. It gives no other admin rights, and the club owner is told.

**Design.** Colours, type and radii live in `project/tokens.json`; `python3 build.py` writes `tokens.css`. The look follows the club's poster (December 2026): cream pages, deep blue `#0a2e5d`, golden yellow `#f4b42b`, brick red `#b5491f`, Vazirmatn. On cream the main button is blue; on blue it is yellow. Yellow is never used for text on cream. The illustrations and lettering are in `app/art/`.

**Numbers.** Always 0–9. Format through `num`, `fmtDate` or `locale()` in `app/core.js`.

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

**Certificates.** Admin → إدارة الأعضاء → الشهادات (Awards area): write the member's name, choose the level or name a track, and the certificate is on their profile under الشهادات, where they can save it as a PDF or a picture. Each level has its own colour (`TIERS` in `app/cert.js`). It is drawn on the device; the database keeps only its details, frozen as issued. Certificates are never issued automatically, and an admin can withdraw one.

**Levels.** Explorer starts at 0 points, Speaker at 50, Thinker at 150, Influencer at 250, Master Debater at 500 and Legend at 1000. The super admin can edit them.

**Voting.**
1. أدوات المناظرة → تصويت الجلسة: pick the session on the calendar and write who took part. Booked debaters are filled in already.
2. Start voting. Three QR codes appear: best debater of the day, best debater in the rapid debates, best team. Show them on the hall screen; members and guests vote, one vote per device or account. Names can be added later, but not removed once voting has begun.
3. Close each vote. The timekeeper publishes the result, or opens **Winner reveal** on the projector.
4. A Voting admin can then give the linked award. Other polls can still be made in Admin → Voting.

QR codes are drawn by `app/qr.js`, on the device. When the site is opened as `localhost`, they carry this computer's Wi-Fi address.

**Roles.** The roles are the official ones only:
- رئيس النادي, permanent (لولوه البلوشي), not bookable
- مدير الجلسة: 1
- منسق الوقت: 1
- قائد المناظرات السريعة: 1
- عداد الأصوات: 1
- متناظر: 6, drawn into two teams of 3 on the day
- محكم: 3, one of them رئيس المحكمين

**Admins.** Only the super admin appoints admins and chooses their areas: members, meetings, bookings, voting, points and referrals, awards, reports, announcements. Every admin action is written to an audit log that cannot be edited.

## ميدان الحجة (`/arena`)

The debate tool, in the club's colours (deep blue, golden yellow, brick red, cream) and font. Its home page lists the next meeting's roles and the points table straight from the club site; booking happens there. **New debate** can fill in the confirmed speakers. It is Arabic-only, built for phones first, with a bottom bar on phones and a side menu on laptops. It uses the same accounts as the club.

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
