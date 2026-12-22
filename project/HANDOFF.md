# Build guide — for developers

Everything needed to turn these designs into a working website. Colours, type and spacing come from this system; nothing here is tied to one framework.

## 1. Use the system in code

- Load `tokens.css` (generated from `tokens.json`) first, then `components/bundle.css`. Every colour, size and radius is a CSS variable: `var(--brand)`, `var(--space-4)`, `var(--radius-md)`.
- Font: IBM Plex Sans Arabic from Google Fonts, weights 400, 500, 600, 700.
- Themes: `<html data-theme="light">` for the website; put `data-theme="stage"` on the timer page and the Calendar for Bees page (navy).
- Direction: Arabic pages `dir="rtl"`; the Calendar for Bees is English `dir="ltr"`. Use logical CSS (`margin-inline-start`, `padding-inline`) so components work both ways. Digits, times and IDs stay LTR.
- Breakpoints: `bp-tablet` 768px, `bp-desktop` 1200px (see tokens). Phones get a bottom tab bar; desktop gets the header links.
- Class names in `bundle.css` are the contract: `.btn-primary`, `.card-hero`, `.hive-cell.is-active`, `.comb-cell.coming`, `.rsvp button[aria-pressed]`… Build components that output this markup.

## 2. Pages and routes

| Route | Page | Main components | Sign-in |
|---|---|---|---|
| `/` | Home | SiteHeader, Card (hero) | no |
| `/mountain` | The Mountain – رحلة القمة | Mountain, MemberCard, Leaderboard, PointsTable | members |
| `/profile` | My Profile | LevelProgress | members |
| `/leaderboard` | Weekly Champions | Leaderboard | members |
| `/calendar` | Calendar for Bees | Bee, HiveCalendar, EventCard, MemberComb, AttendanceTally, RsvpPicker | view: anyone · answer: members |
| `/book` | Book Now | Field, Button | no |
| `/timer` | Debate timer | Timer, SpeechTabs, DebateTimeline | no |
| `/admin/*` | Club admin | same components + tables | admins |

## 3. Data model

```json
{
  "Member": { "id": "MC-001", "name": "…", "photoUrl": "…", "level": 1, "role": "member|admin", "joinedAt": "2026-09-01" },
  "Level": { "n": 1, "name": "المناظر الكفء", "description": "…", "reward": "شهادة مناظر كفء",
             "requirements": [{ "id": "debates", "label": "المشاركة في مناظرات النادي", "target": 10 }] },
  "Achievement": { "id": "…", "memberId": "MC-001", "requirementId": "debates", "status": "pending|approved|rejected",
                   "points": 10, "submittedAt": "…", "approvedBy": "admin-id" },
  "Certificate": { "id": "…", "memberId": "MC-001", "level": 1, "issuedAt": "…", "fileUrl": "…" },
  "Event": { "id": "…", "type": "pollination|meeting|bloom", "title": "…", "date": "2026-12-03",
             "start": "19:00", "end": "21:00", "allDay": false, "place": "…", "note": "…" },
  "Rsvp": { "eventDate": "2026-12-03", "memberId": "MC-001", "status": "coming|maybe|unavailable", "updatedAt": "…" }
}
```

- Weekly points = sum of approved `Achievement.points` with `approvedAt` in the current week (Sunday–Saturday, Asia/Kuwait time). Levels never reset; points do.
- A member moves up a level automatically when every requirement of their level has enough approved achievements.
- RSVP is per date (one answer covers that day's events). Change it to per event if meetings and pollination runs need separate answers.

## 4. API (suggested)

```
POST   /auth/login                 { membershipCode, password }
GET    /me                          profile, level progress, this week's points
PATCH  /me/photo                    upload a photo
POST   /me/achievements             submit for approval
GET    /members                     public fields only (see Privacy)
GET    /leaderboard?week=2026-W49
GET    /events?month=2026-12        events + RSVP counts + first 3 "coming" avatars per date
GET    /events/2026-12-03           day detail: events, all RSVPs (public fields)
PUT    /rsvp/2026-12-03             { status } — empty body clears it
— admin —
POST   /admin/members               create member + membership code
POST   /admin/achievements/:id/approve | /reject
POST   /admin/certificates
POST   /admin/members/:id/reset     reset password or photo
```

## 5. Privacy and security (must)

- Members can see each other's name, photo, level, achievements, certificates and RSVP — nothing else. Never send phone numbers, membership codes, emails or login data to the browser for anyone but the signed-in member.
- No messaging, comments or follows anywhere.
- Passwords hashed (bcrypt/argon2); rate-limit login; admins reset passwords — members never see each other's codes.
- Every admin route checks the role on the server.

## 6. Behaviour details

- **Hive:** CSS 3D as in HiveCalendar (or three.js with the same states). Auto-turn after 2.5 s idle; drag with inertia; tap turns the date to the front. Arrow keys turn one cell. Provide a "List view" toggle. `prefers-reduced-motion`: no auto-turn, no glow pulse, no bee motion.
- **RSVP:** optimistic update; on failure roll back and show a toast. Past dates read-only.
- **Timer:** count from timestamps (`Date.now()` at start + paused total), not by adding seconds in `setInterval`, so it stays exact when the tab sleeps. Request a Screen Wake Lock while running. Play a bell sound at 1:00 elapsed, at 1:00 left, and at 0. Whole screen colour = side (blue المؤيد, orange المعارض, navy prep).
- **States for every list:** loading (soft skeleton in `surface-200`), empty (one friendly line + the next action), error (one line + «حاول مرة أخرى»), offline banner in `warning`.

## 7. Accessibility checklist

- Real `<button>`, `<a href>`, `<input>` + `<label>` everywhere; touch targets ≥ 44px.
- Text contrast ≥ 4.5:1 (all token pairs here pass). Never white text on orange — use navy.
- Icon-only buttons get `aria-label`; RSVP buttons use `aria-pressed`; the open day panel is announced (`aria-live="polite"` on its title).
- Colour is never the only signal: event types also have names; RSVP rings also have the tally labels.
