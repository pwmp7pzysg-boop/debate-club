# Security report: نادي صناع الحجة

Audit and hardening against OWASP Top 10:2025. Date: 29 December 2026.
Code audited: `main` at `31d7ea8` (the live version). Fixes: `c185ac7`, **published on 29 December 2026** after a backup.

This report does not say the site is "fully secure"; no test can show that. It says what was checked, how, what was fixed, and what remains.

**Evidence labels**
- **Proven**: an automated attack succeeded on the old version and fails on the new one (`tests/security.mjs`).
- **Checked**: confirmed by a test, a live read-only request or a database query, without an attack that first succeeded.
- **By reading**: concluded from the code only.

## 1. Technology

| Part | What it is |
|---|---|
| Pages | Plain HTML, CSS and JavaScript modules (`app/`, `arena/`), Arabic and English |
| Server | Node.js `http`, no framework (`server/`), one Vercel function (`api/index.js`) |
| Database | Supabase Postgres in production, SQLite on a computer |
| Sign-in | Own accounts: password + random session token in a cookie. No JWT is used |
| Files | In the database (production), private, opened through signed links |
| Packages | One: `pg` (14 with its own dependencies). One bundled library: `libheif-js` |
| Hosting | Vercel (Mumbai), deployed from GitHub `main` |

## 2. Findings

No Critical finding. Severity is for this site as it runs today.

| # | Severity | OWASP | Finding | Status | Evidence |
|---|---|---|---|---|---|
| 1 | High | A07 | One account could be guessed at without limit by spreading attempts over many addresses (40 of 40 tries went through) | Fixed | Proven |
| 2 | Medium | A07, A10 | On Vercel, wrong **setup codes** were never counted: the refused request was rolled back and the count with it (15 of 15 tries went through). It would be High on a new site; here the owner already exists, so setup is closed | Fixed | Proven |
| 3 | Medium | A07 | One internet line could look like many by changing its IPv6 address, which avoided every limit | Fixed | Proven |
| 4 | Medium | A06 | One visitor could cast unlimited guest votes by not keeping the cookie (260 of 260 accepted) | Reduced to 150 per address per hour | Proven |
| 5 | Medium | A06 | Sign-up had no limit: 90 of 90 automatic accounts from one address, each notifying the admins | Fixed | Proven |
| 6 | Medium | A06 | Any new member could reserve the whole 300 MB file space all members share | Fixed: 60 MB each | Proven |
| 7 | Medium | A09 | Failed sign-ins, lockouts, admin sign-ins and refused admin requests were not recorded, and nobody was alerted | Fixed | Proven |
| 8 | Medium | A02, A05 | The script policy (CSP) allowed inline scripts, so it would not have stopped an injected one | Fixed | Proven |
| 9 | Medium | A04 | Password hashing was below OWASP's recommended strength | Fixed, upgrades at each member's next sign-in | Proven |
| 10 | Medium | A07 | The most guessed passwords (`password123`, `12345678`) were accepted | Fixed | Proven |
| 11 | Low | A02 | Session photos uploaded by admins kept the place, date and phone hidden inside them | Fixed | Proven |
| 12 | Low | A07 | Admin sessions lasted 30 days; signing in again left the old session valid | Fixed: 14 days for admins; the old one ends | Proven |
| 13 | Low | A06 | Booking and cancelling in a loop flooded the admins with notifications | Fixed: 40 per 10 minutes | Proven |
| 14 | Low | A02 | Missing headers: Permissions-Policy, COOP, CORP, CSP on API answers; HSTS only 6 months | Fixed | Proven |
| 15 | Low | A02 | When closed, the site told visitors why (database, missing setting) | Fixed: reason only in the log | Proven |
| 16 | Low | A01 | No use of the browser's own "this comes from another site" signal. The existing cross-site protection already held | Added as a second layer | Proven |
| 17 | Low | A02 | On a computer, the database file was readable by other accounts of that computer | Fixed | Proven |
| 18 | Low | A03 | The host could run package install scripts | Fixed: `npm ci --ignore-scripts` | Checked |
| 19 | Low | A08, A09 | Some admin changes and their audit entries were saved separately, so one could exist without the other | Fixed for roles, activation and password reset | By reading |
| 20 | Low | A10 | A file disappearing while being sent, or an unexpected error outside the API, could stop a local server | Fixed | By reading |
| 21 | Low | A02 | Developers' notes were published under `/project/*.md` | Fixed: no longer public | Checked |
| 22 | Low | A06 | Unlimited live-screen connections, debate rooms and tournaments per visitor | Limited | By reading |
| 23 | Low | A07 | A member was not told when an admin reset their password; the temporary password was short | Fixed | Proven |
| 24 | Low | A08 | The daily backup gave up after 3 minutes offline. This happened on 28 December. A fresh backup was made on 29 December | Fixed: keeps trying for 5 hours | Checked |

### Found by the re-audit
After the fixes, an independent reviewer attacked the new code. It found six more problems. Two (26 and 28) came from the first round of fixes.

| # | Severity | OWASP | Finding | Status | Evidence |
|---|---|---|---|---|---|
| 25 | High | A10, A01 | After a database timeout, the server could take a late answer for the answer to the **next** question, so one visitor could have been treated as another. Reproduced against a simulated slow database; no sign was looked for or seen of it happening live, and no way to trigger it on purpose was found. It is in the version that is live now | Fixed: answers are numbered, and a stuck connection is replaced | Proven |
| 26 | Medium | A07 | The new account-wide sign-in limit could shut out members who had signed in before the update, or who had just been given a new password | Fixed | Proven |
| 27 | Medium | A01, A06 | **Open, needs the owner's decision.** Anyone who books timekeeper sees the secret vote count and can publish it, and anyone who books session manager can run that session, without approval. A brand-new account can do both if the role is free. This follows the club's rule that booking is instant, so it was not changed | Open | Shown by an attack |
| 28 | Low | A08 | The photo cleaner dropped the last two bytes of a JPEG. Browsers still showed the photo | Fixed | Proven |
| 29 | Low | A01 | Somebody still holding a debate room's control could change the result of a finished tournament | Fixed | Proven |
| 30 | Low | A06 | Many new accounts together could fill the shared file space | Fixed: members share 200 of the 300 MB | Proven |


### Checked and found sound
- **Access control**: an ordinary member and a visitor were refused at every `/api/admin/` address found in the code (`tests/security.mjs` takes the list from the code, so new ones are covered). A member cannot open another member's documents, use their links or raise their own role.
- **SQL injection**: all values are sent separately from the SQL. The few places that build SQL use fixed text only.
- **XSS**: text is escaped by one template function; every `innerHTML` and `raw()` use was read.
- **CSRF**: `SameSite=Strict` cookie plus a header other sites cannot send. The API allows no other origin.
- **SSRF**: the server never fetches an address given by a user.
- **Path traversal**: 12 attempts, none reached a private file.
- **Uploads**: type decided from the content; SVG and HTML refused; private files opened only through signed, personal, short-lived links.
- **Secrets**: 277 stored file versions in Git history scanned. No real key, token or database password; the matches are made-up test passwords. The production database address is only in Vercel and in one file on the owner's computer, outside Git.
- **Packages**: `npm audit` 0 known vulnerabilities, 14 of 14 signatures valid, OSV lists nothing for the main ones or for the bundled library, whose file equals the published one.
- **Database**: the site's account is not an administrator and reaches only the private schema `club`. Supabase's public roles have no access to it, the public schema is empty, and Supabase's security advisor reports nothing.

## 3. What changed

| File | Change |
|---|---|
| `server/security.js` (new) | Password hashing, limits, security log, alerts, headers |
| `server/photos.js` (new) | Removes hidden data from photos |
| `server/server.js` | Sign-in, sessions, sign-up, votes, uploads, error handling |
| `server/arena.js`, `booking.js`, `storage.js`, `db.js` | Limits, file space, file permissions, finished tournaments |
| `server/postgres.js`, `pg-worker.js` | Answers matched to questions; recovery after a timeout |
| `server/live-backup.js` | Longer retries |
| `api/index.js`, `vercel.json`, `build-vercel.mjs`, `.vercelignore`, `.npmrc`, `package.json` | Hosting, headers, safe install |
| `.github/dependabot.yml` (new) | Weekly package update proposals |
| `app/index.html`, `app/boot.js`, `app/core.js`, `app/strings.js`, `arena/index.html`, `arena/boot.js`, `arena/lib.js`, `session.html`, `session.js`, 3 files in `cards/`, 3 previews in `project/components/` | Inline scripts moved to files; one new message |
| `tests/security.mjs` (new), `tests/arena.mjs` | The attacks above, as regression tests |

No table was changed and no member data was deleted or altered. The design is the same.

### What people will notice
- The owner and admins sign in again after 14 days instead of 30.
- Very common passwords are refused for new passwords. Existing passwords keep working.
- The owner gets a notification when their account opens on a new device, or when somebody is guessing passwords.

## 4. Test results

Run on 29 December 2026 on throwaway databases, after the last code change.

| Suite | SQLite | Postgres (as in production) |
|---|---|---|
| Security attacks | 86 passed, 0 failed (one run covers both) | included |
| Member and admin journey | 139 / 0 | 139 / 0 |
| Sessions, booking, voting | 105 / 0 | 105 / 0 |
| Arena and tournaments | 87 / 0 | 87 / 0 |
| Invalid and simultaneous requests | 180 / 0 | 180 / 0 |
| File storage | 170 / 0 | 163 / 7, see below |
| Hosting | 30 / 0 | – |
| Vercel mode | – | 16 / 0 |
| Daily backup and restore | – | 16 / 0 |

- **Before the fixes**, the attack suite gave 43 passed and 34 failed on the live version's code.
- **The 7 storage failures** are tests that damage, remove or back up files on a disk. On Postgres the files are in the database, so these tests do not fit it. The live version's code fails the same 7 when run the same way.
- **In a browser**: before the re-audit fixes, 30 pages opened without a script-policy error and looked the same. The re-audit fixes changed no page that members use, so this was not repeated.
- **On the live site after publishing**: headers, public pages, refusals and member data were checked without signing in.
- **Not tested**: signing in on the live site with the new version, a real phone scanning the session codes, and heavy traffic.

## 5. Remaining risks

| Risk | Why it remains | What would remove it |
|---|---|---|
| Guest votes can still be influenced: up to 150 per address per hour, and more from several addresses | Guests have no account | Members-only voting when the result matters |
| Anyone may create an account, with an email that is not theirs, and then see members' names and photos | The site cannot send email | Close sign-up in Settings between events, or add an email service |
| The sign-up form reveals that an email is already registered | Same reason. It is now limited | Email confirmation |
| No second step at sign-in for the owner | Not built | An authenticator-app code for admins; the most useful next step |
| During an attack on one account, that member may wait 15 minutes on a **new** device. Known devices are not affected | The price of stopping the attack | – |
| A debate room's 4-digit code lets anyone who has it send a judge's ballot | Made for judges without accounts; the room's controller sees the ballots before announcing | Judges with accounts |
| Inline **styles** are still allowed | The pages set sizes and colours this way | A larger rewrite |
| The font comes from Google, which sees visitors' addresses | Kept the design as it is | Hosting the font on the site |
| The audit log cannot be edited through the site, but somebody with the database password could remove its protection | The site's account owns its tables | A separate copy; the daily backup is one |
| The ceiling on changes and on open screens is counted per server copy | Costs nothing this way; sign-in limits are shared by all copies | Vercel's firewall |
| Backups on the owner's computer are not encrypted by themselves | Only the owner's account can read them, and FileVault is on | An encrypted external copy |

## 6. Recommended production settings

These need the owner; none was changed.

1. **Vercel**: turn on two-step sign-in; turn on Attack Challenge Mode during an attack; add a firewall rate limit for `/api/login` and `/api/register` if the plan has it.
2. **GitHub**: turn on two-step sign-in, Dependabot alerts and secret scanning. Protecting `main` needs a paid plan for a private project.
3. **Supabase**: turn on two-step sign-in, and "Enforce SSL on incoming connections" (the site already uses verified TLS). Change the database password if it was ever shared.
4. **Automatic tests**: run `npm test` and `npm run security` on GitHub at each change. It needs one extra permission for the GitHub sign-in used here.
5. **With an own domain**: add `includeSubDomains` to HSTS and name the cookie `__Host-sid`.
6. **Every month**: read the audit log for `security.` entries, run `npm run security`, and open one backup to check it.

### Deploying and going back
Make a backup first, then update `main`. **Going back needs care:** members who signed in after the update have a stronger password hash that the old version cannot read, so they could not sign in there. If going back is needed, keep `server/security.js` and its use at sign-in.

## 7. Repeating the checks

```bash
npm run security
```

`SITE=/path/to/another/version node tests/security.mjs` runs the same attacks on another copy. The tests use throwaway databases on this computer and never the live site.
