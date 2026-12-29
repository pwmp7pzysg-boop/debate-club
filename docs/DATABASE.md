# Database guide

Date: 29 December 2026. **35 tables** in the private schema `club`, Supabase project `debate-club` (Mumbai), Postgres 17.
Made from the real structure. Update it whenever a table changes.

## Good to know
- Only the site's server reads these tables. Supabase's public roles have no access.
- **Dates are saved as text** (`2026-12-29`, or a full UTC time) and **yes/no as 1 and 0**. Milestone M12 changes this.
- Row Level Security is **off**. Milestone M13 turns it on.
- Most tables number their rows with `id`. Names ending in `_en` and `_ar` hold the English and Arabic text.
- `*` = must be filled in. `→` = points to a row in that table.
- On this computer the same tables live in SQLite, in `data/club.db`. The two `cloud_` tables exist only online.

## Members and sign-in

| Table | What it stores | Columns |
|---|---|---|
| `users` | Every account: profile, role, admin areas and hashed password | `id`* number, `email`* text, `name`* text, `pass`* text, `role`* text, `areas`* text, `status`* text, `bio`* text, `avatar` text, `theme`* text, `cover`* text, `visibility`* text, `lang`* text, `referral_code`* text, `referred_by` number → users, `recruit_status` text, `level_seen`* number, `joined_at`* text |
| `sessions` | Who is signed in. Only a fingerprint of the cookie is kept | `token_hash`* text, `user_id`* number → users, `expires_at`* number |
| `notifications` | Messages under the bell | `id`* number, `user_id`* number → users, `kind`* text, `text_en`* text, `text_ar`* text, `link` text, `read`* number, `created_at`* text, `dedupe` text |
| `settings` | Club name, president, limits and switches. Holds one secret: never show it | `key`* text, `value`* text |
| `audit` | Every admin action and security event. Can’t be edited or erased | `id`* number, `actor_id` number → users, `action`* text, `target` text, `details`* text, `created_at`* text |

## Sessions and booking

| Table | What it stores | Columns |
|---|---|---|
| `meetings` | Each club session: date, time, place, topic | `id`* number, `title_en`* text, `title_ar`* text, `date`* text, `time` text, `venue` text, `topic` text, `details` text, `status`* text, `booking_open`* number, `results` text, `created_at`* text, `acting_booking_id` number |
| `role_types` | The club’s official roles and their duties | `key`* text, `name_en`* text, `name_ar`* text, `grp`* text, `rule_key` text → point_rules, `bookable`* number, `kind`* text, `sort`* number, `duty_en`* text, `duty_ar`* text |
| `meeting_roles` | The places of one session, one row for each | `id`* number, `meeting_id`* number → meetings, `role_key`* text → role_types, `fixed_name` text |
| `bookings` | Who booked which place. `verified` = approved by an admin | `id`* number, `meeting_role_id`* number → meeting_roles, `meeting_id`* number → meetings, `user_id`* number → users, `status`* text, `created_at`* text, `decided_by` number → users, `decided_at` text, `verified`* number |
| `team_draws` | The random teams of a session | `meeting_id`* number → meetings, `status`* text, `teams`* text, `version`* text, `draws`* number, `drawn_by` number → users, `drawn_at`* text, `published_by` number → users, `published_at` text |
| `verdicts` | The judges’ decision for a session | `meeting_id`* number → meetings, `winner`* text, `best_user_id` number → users, `reason`* text, `decided_by`* number → users, `decided_at`* text |
| `photos` | Session pictures | `id`* number, `meeting_id`* number → meetings, `file`* text, `caption`* text, `created_at`* text |

## Voting

| Table | What it stores | Columns |
|---|---|---|
| `polls` | One vote: its question and state | `id`* number, `meeting_id`* number → meetings, `title_en`* text, `title_ar`* text, `status`* text, `allow_guests`* number, `award_id` number → awards, `sort`* number, `created_at`* text, `opened_at` text, `closed_at` text, `kind` text |
| `poll_options` | The choices of a vote | `id`* number, `poll_id`* number → polls, `label`* text, `user_id` number → users, `sort`* number |
| `poll_votes` | Votes. **Secret** until published | `id`* number, `poll_id`* number → polls, `option_id`* number → poll_options, `voter_user_id` number → users, `voter_device` text, `created_at`* text |

## Points and achievements

| Table | What it stores | Columns |
|---|---|---|
| `point_rules` | How many points each activity gives | `key`* text, `label_en`* text, `label_ar`* text, `points`* number, `sort`* number |
| `points` | Points given to members, with the reason | `id`* number, `user_id`* number → users, `amount`* number, `rule_key` text, `source_key` text, `reason`* text, `meeting_id` number → meetings, `status`* text, `created_by` number → users, `created_at`* text |
| `levels` | Levels of the Achievement Mountain | `id`* number, `min_points`* number, `name_en`* text, `name_ar`* text |
| `awards` | The awards that exist | `id`* number, `key`* text, `name_en`* text, `name_ar`* text, `desc_en`* text, `desc_ar`* text, `icon`* text, `color`* text, `auto_type` text, `auto_n` number, `active`* number, `sort`* number |
| `user_awards` | Who received which award | `id`* number, `user_id`* number → users, `award_id`* number → awards, `meeting_id` number → meetings, `note` text, `awarded_by` number → users, `awarded_at`* text, `seen`* number |
| `certificates` | Certificates as issued | `id`* number, `user_id`* number → users, `kind`* text, `title_en`* text, `title_ar`* text, `tier`* number, `name`* text, `signer`* text, `code`* text, `issued_by` number → users, `issued_at`* text, `revoked_at` text |
| `invitations` | People invited by members | `id`* number, `inviter_id`* number → users, `invitee_name`* text, `contact`* text, `contact_norm`* text, `invited_on`* text, `status`* text, `created_at`* text, `decided_by` number → users |
| `activity` | What appears on the activity page | `id`* number, `kind`* text, `user_id` number → users, `meeting_id` number → meetings, `data`* text, `created_at`* text |

## Arena

| Table | What it stores | Columns |
|---|---|---|
| `motions` | The motion bank and suggestions | `id`* number, `text`* text, `cats`* text, `status`* text, `submitted_by` number → users, `note` text, `created_at`* text |
| `arena_rooms` | Live debate rooms | `id`* number, `code`* text, `token_hash`* text, `owner_id` number → users, `title` text, `motion` text, `prop`* text, `opp`* text, `speeches`* text, `state`* text, `result` text, `status`* text, `match_id` number, `created_at`* number, `updated_at`* number |
| `arena_controllers` | Devices allowed to control a room | `room_id`* number → arena_rooms, `token_hash`* text, `created_at`* number |
| `arena_ballots` | Judges’ ballots in a room | `id`* number, `room_id`* number → arena_rooms, `judge`* text, `device`* text, `winner`* text, `prop_score` number, `opp_score` number, `best` text, `note` text, `created_at`* number |
| `tournaments` | Tournaments and their codes | `id`* number, `name`* text, `code`* text, `owner_id`* number → users, `status`* text, `created_at`* text |
| `t_teams` | Teams of a tournament | `id`* number, `tournament_id`* number → tournaments, `name`* text, `members` text |
| `t_judges` | Judges of a tournament | `id`* number, `tournament_id`* number → tournaments, `name`* text |
| `t_rounds` | Rounds of a tournament | `id`* number, `tournament_id`* number → tournaments, `number`* number, `motion` text |
| `t_matches` | Matches and results | `id`* number, `round_id`* number → t_rounds, `prop_team` number → t_teams, `opp_team` number → t_teams, `judge_id` number → t_judges, `winner` text, `prop_score` number, `opp_score` number, `bye`* number, `result_room` number |

## Files and server

| Table | What it stores | Columns |
|---|---|---|
| `storage_files` | One row per stored file: owner, type, consent, state | `id`* text, `bucket`* text, `folder`* text, `path`* text, `kind`* text, `scope`* text, `name`* text, `ext`* text, `size`* number, `sha256` text, `fingerprint` text, `status`* text, `meeting_id` number → meetings, `tournament_id` number → tournaments, `round_id` number → t_rounds, `match_id` number → t_matches, `team_id` number → t_teams, `subject_id` number → users, `uploader_id`* number → users, `basis` text, `consent_at` text, `consent_withdrawn_at` text, `consent_withdrawn_by` number → users, `published_at` text, `published_by` number → users, `created_at`* text, `completed_at` text, `deleted_at` text, `deleted_by` number → users |
| `cloud_files` | The files themselves, in pieces. To be replaced by Supabase Storage | `path`* text, `n`* number, `data`* bytes, `size`* number |
| `cloud_state` | Short-lived counters and limits shared by the server’s copies | `kind`* text, `key`* text, `value`* text, `at`* number |

## Allowed values

| Column | Values |
|---|---|
| `users.role` | super_admin (one only), admin, member |
| `users.status` | active, deactivated |
| `users.visibility` | members, limited |
| `meetings.status` | scheduled, completed, archived |
| `bookings.status` | pending, confirmed, rejected, cancelled, completed, no_show |
| `polls.status` | draft, open, closed, published |
| `points.status` | approved, revoked |
| `invitations.status`, `users.recruit_status` | pending, verified, rejected |
| `team_draws.status` | draft, published |
| `t_matches.winner`, `verdicts.winner`, `arena_ballots.winner` | prop (الموالاة), opp (المعارضة) |
| `storage_files.status` | uploading, ready, failed, deleted, purged |
| `certificates.kind` | level, track |

## Rules the database enforces
- One email per account.
- One place per role in each session.
- One ballot per device in each arena room.
- The audit log can't be changed or erased, and a submitted ballot can't be changed.

## Who may see what

| Data | Who |
|---|---|
| Sessions and free places | Everyone |
| Members' names, photos and points | Signed-in members, less for “limited” profiles |
| Email addresses | The member; admins of Members, Points (new recruits only) and Reports (in the export) |
| A vote count before publishing | Only the holder of منسق الوقت for that session |
| Personal documents | The member and Members admins; the owner can open every file |
| Audit log | The owner |
