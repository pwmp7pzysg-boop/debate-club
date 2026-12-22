# صناع الحجة

Design system for **صناع الحجة — نادي الفريق الوطني للمناظرات**, the National Team Debate Club. It is deliberately small: a simple club website, a members' mountain with weekly points, a hive calendar, and a debate timer. Arabic first, right-to-left.

## Principles

1. **One job per screen.** Each page has one main action (start the timer, register, join a session). Give it the single brand-filled tile or button; everything else is quiet.
2. **Fewer things, more space.** Cards hold an icon, a title and one line. If a card needs a paragraph, it needs its own page.
3. **Borders, not shadows.** Cards separate with a `line` hairline. Only the hero tile and dialogs get `shadow-card`.
4. **Orange leads, navy follows.** Logo orange (`brand`) is the main colour: primary buttons, hero cards, active states, progress. Navy (`navy`) is second: the header, rewards, the timer's prep screen. Logo blue (`accent`) supports — the Proposition side and the mountain. Every screen carries colour; no all-white pages.

## Content fundamentals

- Write in Modern Standard Arabic, short and direct, addressing the reader: «سجّل الآن», «ابدأ المؤقت».
- Buttons are one or two verbs. Subtitles are one line.
- Use the middle dot ` · ` to join short facts: «الخميس · ٧ مساءً».
- Units go in labels: «الخطاب (د)».
- Debate vocabulary: المؤيد (Pro), المعارض (Con), التشاور (prep), رد سريع (quick reply), خاتمة (closing).
- Page names stay bilingual where the club uses them: **The Mountain – رحلة القمة**, **My Profile**, **Book Now**.

## Visual foundations

**Colour.** Orange first, navy second, blue third. Two themes: *Light* for the website (`surface-100` warm orange-tinted page, white cards, a navy header) and *Stage* for the timer.

| Role | Token | Light |
|---|---|---|
| Main | `brand` (text on it: `on-brand` navy) | #da8d67 |
| Orange as text | `brand-ink` | #a4532b |
| Second | `navy` | #062b4d |
| Support | `accent` (text on it: white) | #015b9a |
| Page / card | `surface-100` / `surface-000` | #fbf3ec / #ffffff |
| Text | `ink` / `ink-muted` | #13213a / #5a6478 |
| Medals (rings only) | `medal-gold` · `medal-silver` · `medal-bronze` | #c4a35a · #a7adb5 · #b08968 |

Never put white text on orange — use navy. All text pairs meet 4.5:1.

**Sides.** Proposition = `side-prop` (blue), Opposition = `side-opp` (orange). On the timer the WHOLE screen takes the side colour — blue for المؤيد, orange for المعارض, navy for prep — so the room knows whose turn it is at a glance. They differ in lightness, so they stay distinct for colour-blind viewers.

**Type.** One family: **IBM Plex Sans Arabic** (Google Fonts, weights 400–700). Headings are medium (600), body 400 with a 1.65 line height — Arabic needs the room. The timer digits are 136px / 700, tabular, always LTR.

**Space and shape.** Spacing steps 4 → 64px (`space-1`…`space-7`); card padding `space-5`, grid gap `space-4`. Radii: `radius-sm` 10px controls, `radius-md` 16px cards, `radius-pill` for pills and the round play button.

**Motion.** Colour and border transitions of 150ms. No bouncing, no page animations.

## Iconography

Simple 24px outline icons, 2px stroke, rounded ends (Lucide-style), in `accent-ink` on cards and `ink` in toolbars. Filled icons only inside buttons (play ▶). No emoji.

## Logo

The logo lives in **Assets → Logos**. Always on logo blue (`#015b9a`), never recoloured or placed on terracotta. Keep clear space equal to one diamond on every side. Below 48px, use the mark without the tagline.

## Site map (minimal)

Header links: **The Mountain** · **My Profile** · **Book Now** (primary). See SiteHeader.

1. **الرئيسية** — hero with the logo, one line about the club, and one button.
2. **The Mountain – رحلة القمة** — the club's identity: Summit of the Week, then every member on the mountain by level (Mountain, MemberCard), the weekly podium (Leaderboard) and the points list (PointsTable).
3. **My Profile** — photo, name, Membership ID, and the level journey (LevelProgress).
4. **Book Now** — book a seat at the next session.
5. **مؤقت سريع** — the Stage timer, following the official format (DebateTimeline, SpeechTabs, Timer).
6. **Calendar for Bees** — the club calendar as a 3D hive: pollination schedule, hive meetings, bloom reminders; tap a date to see What's happening? · Who's here? · Who's coming? · Join the hive (Bee, HiveCalendar, EventCard, MemberComb, AttendanceTally, RsvpPicker). English, LTR, Stage theme.

Building the real website? Start with the **Build guide** section: routes, data model, API, privacy and behaviour rules.

## The members' journey

- **Two separate systems.** The *level* (1–5) is permanent and moves only when every requirement of a level is approved. *Weekly points* reset each week, so even a new member can be Summit of the Week. Never mix the two in one number.
- **Level 1 — المناظر الكفء:** learn the basics, debate structure and timing. Requirements: 10 club debates, 3 different club roles, 3 invited visitors. Reward: شهادة مناظر كفء. Levels 2–5 are still to be filled in from the club's system.
- **Weekly points** (proposal, editable): debate 10 · win 20 · club role 10 · lead a team 15 · invite a visitor 15 · judge 20 · attend a workshop 15 · give a workshop 30 · organise an event 40 · represent the club externally 50.
- **Privacy.** Members can see each other's photo, name, level, achievements and certificates — read-only. No messages, comments, follows, phone numbers or login details appear anywhere in the UI.
- **Admin-only screens** (not public UI): create member accounts and codes, approve achievements and points, issue certificates, view all records, reset photos and passwords. Use the same components; mark pending items with `pill-neutral` «بانتظار الاعتماد».

## Debate format (official, 3 vs 3)

Opening 1 · prep 5 · six main speeches 3 each (18) · quick replies 1 each (2) · closings 1 each (2) · impromptu round 10 · judging 10 · results 8 · audience vote 5 · formal close 4 — **65 minutes**. Speaker order: Pro1, Con1, Pro2, Con2, Pro3, Con3, then reply Pro/Con, then closing Pro/Con.
