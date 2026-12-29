# PRD: نادي صناع الحجة (debate club platform)

Date: 29 December 2026. The site is live; this describes what it does today and what version 2 adds.
Marks: **(Today)** works now. **(New)** is for version 2. **(Default — see Open questions)** was chosen because the question was skipped.

## 1. Problem

Without a platform, a debate club runs on chat messages, paper and memory.

| Who | What goes wrong |
|---|---|
| Members | They don't know which roles are free. Nobody records what they achieved. |
| Session managers | Roles are double-booked or left empty. Teams and timing are arranged by hand. |
| Judges and timekeepers | Votes are counted by hand, and the result can leak early. |
| The owner | Points, awards and attendance are spread over many places. |

## 2. Users

| User | Who they are | Main need |
|---|---|---|
| Visitor | Has no account | See the next session, use the timer and arena, vote as a guest |
| Member | Joined the club | Book a role, build a portfolio |
| Role holder | A member with a role in one session | Do that job on the day |
| Admin | A member the owner trusts with some areas | Run those areas |
| Owner (super admin) | One person only | Control everything and appoint admins |

**Not included:** parents, other clubs, sponsors.
**Members under 18** have the same account and profile as everyone. See Open questions.

## 3. What each user can do

**Visitor**
- See sessions and the number of free places, without member names.
- Use the timer, the session guide and most of the arena.
- Vote where guests are allowed.
- Sign up. A role chosen before signing up is kept.

**Member**
- Book one role per session in one tap. Cancel until 24 hours before.
- Edit their profile and photo. See points, awards, certificates and the Achievement Mountain.
- Vote, invite people, suggest motions, run tournaments, store personal documents.
- **(New)** Confirm their email and reset their own password.
- **(New, optional)** Practise against an AI opponent, 3 rounds a day.

**Role holders, for their session only**

| Role | Places | Power |
|---|---|---|
| رئيس النادي | 1 | Permanent: لولوه البلوشي. Not bookable |
| مدير الجلسة | 1 | Runs the session, draws the teams, may stand in for the president. **(New)** After approval |
| منسق الوقت | 1 | The only person who sees and publishes the vote count. **(New)** After approval |
| قائد المناظرات السريعة | 1 | Leads the rapid debates |
| عداد الأصوات | 1 | Opens and closes votes, without seeing the count. After approval |
| متناظر | 6 | Debates, in a random team of 3 |
| رئيس المحكمين | 1 | Announces the judges' decision. After approval |
| محكم | 2 | Judges |

**Admin**, only in the areas the owner gives: members, meetings, bookings, voting, points and referrals, awards, reports, announcements. An admin can't approve their own points.

**Owner**: everything above, plus admins, point values, levels, settings, the audit log and erasing files. Even the owner can't see a secret vote count.

## 4. Features

### Works today
- **Sessions and booking:** one-tap booking, waiting role kept during sign-up, reminders 24 hours before.
- **Teams:** الموالاة and المعارضة, drawn at random on the day and confirmed before anyone sees them.
- **Voting:** one QR code per part of the session: best debater of the day, best rapid debater, best team. The count stays secret until published. Winner reveal with sound.
- **Timer:** consultation 10:00, both replies 1:30.
- **Points:** fixed values, once per activity, only after an admin's approval.

| Activity | Points |
|---|---|
| Inviting the same person twice | 4 |
| Recruiting a member | 10 |
| Proposition or opposition speaker | 15 |
| Judge | 15 |
| Any other approved role | 8 |

- **Levels, awards and certificates** on each profile.
- **ميدان الحجة:** live debate rooms with a 4-digit code, judges' ballots, a motion bank and tournaments.
- **Files:** private links, consent for recordings.
- **Safety:** attempt limits, security log, alerts, daily backup.

### Version 2
1. **Approval for key roles.** Booking stays one tap. The powers of مدير الجلسة and منسق الوقت wait for an admin. Bookings admins get a reminder the day before and on the day. Until someone is approved, nobody can see or publish the votes.
2. **Next.js.** All pages rebuilt with the same design. Members switch once, when everything matches. This is the part the course requires.
3. **Crash alerts** with Sentry.
4. **Database rules** (Row Level Security), real date and true/false columns, photos and files in Supabase Storage.
5. **Supabase sign-in** with an email check. Current members get an email link to choose a new password.
6. **Small improvements:** a footer, an FAQ, a carousel of coming sessions, − / + buttons for minutes and scores, a photo preview, English in the arena and guide.

### Optional, not required by the course
- **AI practice opponent** in Arabic. Members only, 3 rounds a day. A round is one speech and one answer **(Default — see Open questions)**. If the AI is unavailable, the rest of the site works as usual.
- **Payment demo** in test mode, clearly marked as a test. No real money.
- **One outside data source**, read by the server.

### Later versions
- A second step at sign-in for admins. Member-only votes. Phone notifications. Real payments. A phone app.

## 5. Screens

**Club:** 1 Home · 2 Sessions, coming and past · 3 One session: roles, teams, votes, files, decision · 4 Debate tools · 5 Timer · 6 Session voting and QR codes · 7 Guest vote · 8 Winner reveal · 9 Team reveal · 10 Community: members, activity, leaderboard · 11 Profile and certificates · 12 Achievement Mountain · 13 Awards · 14 Invite · 15 Notifications · 16 Sign in and sign up · 17 Session guide

**Admin:** 18 Overview · 19 Sessions · 20 Bookings · 21 Members · 22 Voting · 23 Announcements · 24 Referrals · 25 Settings · 26 Points, awards, files and audit log

**Arena:** 27 Home · 28 New debate · 29 Live room and phone control · 30 Judge's card · 31 Motion bank and review · 32 Tournaments · 33 Learning · 34 Quick timer · 35 Settings

**New:** 36 Forgot password · 37 Confirm email · 38 FAQ · 39 Practice opponent (optional) · 40 Payment demo with success and error pages (optional)

The main menu always has five places: الرئيسية، الجلسات، أدوات المناظرة، المجتمع، ملفي.

## 6. Data

| Item | Key details |
|---|---|
| Member | name, email, role, areas, photo, language, visibility |
| Session | title, date, time, place, topic, status |
| Booking | member, role, status, approved or not |
| Vote | question, choice, one per member or device |
| Points | member, amount, reason, status, who approved |
| Certificate and award | member, level or track, who gave it, when |
| File | owner, type, consent, who may open it |
| Room, ballot, tournament | code, teams, judges, scores, winner |

The full list is in [DATABASE.md](DATABASE.md).

**Sensitive:** emails, passwords (never stored as text), recordings, personal documents, judges' reports, vote counts before publishing.

## 7. Out of scope for version 2
- New scoring methods or judging criteria, or changed point values.
- Real money.
- A phone app, a chat between members, more than one club.

## 8. Success

Targets are proposed; the owner has not set them.

| Goal | Measure | Target |
|---|---|---|
| Sessions are ready | Roles filled one day before | 80% |
| Booking is easy | Time from opening the site to a booked role | Under 30 seconds |
| Votes are trusted | Counts seen before publishing by anyone but the approved timekeeper | 0 |
| The new version is safe to use | Pages and tests that match the old version | 100% |
| Problems are seen | Crashes that reach Sentry within a minute | All test crashes |
| The course is covered | Score in the handbook audit | From 61% to 90% or more |

## 9. Open questions

**Course and time**
1. What is the submission date? *(Default: Next.js comes early in the plan, so the required part is ready first.)*

**Safety and trust**
2. The same rules apply to members under 18. Do their parents agree to photos and recordings? Ask the school or club what is required before the next recording.
3. Which email service sends the confirmation and password emails, and from which address?
4. Members who joined with a wrong email can't get the link. Who contacts them?
5. How long are recordings kept?

**AI practice (if built)**
6. Members' speeches go to an outside AI company. Is that acceptable for students?
7. Is one speech and one answer the right size for a round?
8. The free AI limit is shared by everyone, about 50 requests a day. What if it runs out before a tournament?

**Product**
9. Should guests be able to vote when the result matters?
